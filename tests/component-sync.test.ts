import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentDef } from "../src/model/types";
import { emptyCircuit } from "../src/model/types";
import { deleteComponent, saveComponent, syncComponents, useComponents } from "../src/io/components";
import { useAuth } from "../src/io/auth";

/** A stand-in for /api/components: newest version of each id wins. */
let server: Map<string, ComponentDef>;
const calls: string[] = [];
const fetchMock = vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
  const method = init.method ?? "GET";
  const id = decodeURIComponent(url.split("/api/components")[1].slice(1));
  calls.push(`${method} ${id}`);
  const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
  if (method === "GET") return ok({ components: [...server.values()] });
  if (method === "DELETE") return server.delete(id), new Response(null, { status: 204 });
  const c = JSON.parse(init.body!).component as ComponentDef;
  if ((server.get(id)?.rev ?? 0) <= c.rev) server.set(id, c);
  return ok({ component: server.get(id) });
});

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

const def = (id: string, rev: number, name = id): ComponentDef => ({
  id, rev, name, prefix: "U", description: "", ports: [{ name: "a", side: "left" }], params: [], circuit: emptyCircuit(), spice: ".subckt x a\nR1 a 0 1k\n.ends", updated: rev,
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("My components sync", () => {
  beforeEach(() => {
    server = new Map();
    calls.length = 0;
    vi.stubGlobal("fetch", fetchMock);
  });

  it("merges both ways on sign-in: the newest version of each wins", async () => {
    const store = memStore();
    useAuth.setState({ status: "signedOut" });
    saveComponent(def("mine", 1), store);
    saveComponent(def("both", 3, "local v3"), store);
    server.set("both", def("both", 2));
    server.set("theirs", def("theirs", 4));
    expect(calls).toEqual([]); // signed out: nothing sent
    useAuth.setState({ status: "signedIn" });
    await syncComponents(store);
    expect([...server.keys()].sort()).toEqual(["both", "mine", "theirs"]);
    expect(server.get("both")!.name).toBe("local v3");
    expect(useComponents.getState().list.map((c) => `${c.id}@${c.rev}`).sort()).toEqual(["both@3", "mine@1", "theirs@4"]);
  });

  it("sends saves and deletions while signed in, and remembers deletions made while signed out", async () => {
    const store = memStore();
    useAuth.setState({ status: "signedIn" });
    saveComponent(def("a", 1), store);
    saveComponent(def("b", 1), store);
    await flush();
    expect([...server.keys()].sort()).toEqual(["a", "b"]);
    deleteComponent("a", store);
    await flush();
    expect([...server.keys()]).toEqual(["b"]);
    // signed out: the deletion waits for the next sync, and b doesn't come back
    useAuth.setState({ status: "signedOut" });
    deleteComponent("b", store);
    expect(server.has("b")).toBe(true);
    useAuth.setState({ status: "signedIn" });
    await syncComponents(store);
    expect(server.size).toBe(0);
    expect(useComponents.getState().list).toEqual([]);
  });

  it("never sends one account's components to the next account on a shared browser", async () => {
    const store = memStore();
    const signIn = (id: string) => useAuth.setState({ status: "signedIn", user: { id, name: id, email: `${id}@example.test` } });
    useAuth.setState({ status: "signedOut", user: null });
    saveComponent(def("before", 1), store);
    signIn("alice");
    await syncComponents(store);
    saveComponent(def("private", 1), store);
    await flush();
    const alices = server;
    expect([...alices.keys()].sort()).toEqual(["before", "private"]);

    // alice signs out and deletes one; bob signs in
    useAuth.setState({ status: "signedOut", user: null });
    deleteComponent("before", store);
    saveComponent(def("made-later", 1), store);
    server = new Map();
    signIn("bob");
    await syncComponents(store);
    expect([...server.keys()]).toEqual(["made-later"]);
    // it stays in the browser, and becomes bob's only if he saves it himself
    expect(useComponents.getState().list.map((c) => c.id).sort()).toEqual(["made-later", "private"]);

    // back to alice: her deletion waited for her, and bob's stays his
    server = alices;
    signIn("alice");
    await syncComponents(store);
    expect([...server.keys()]).toEqual(["private"]);
    useAuth.setState({ status: "signedOut", user: null });
  });
});

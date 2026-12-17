import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { MAX_BODY, handleCircuits, type DB, type Stmt } from "../worker/circuits";
import { EXAMPLES } from "../src/io/examples";

/** A D1-shaped wrapper around node:sqlite, with the real migrations applied. */
function testDb(): DB & { raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec("pragma foreign_keys = on");
  for (const f of readdirSync("migrations").sort()) raw.exec(readFileSync(`migrations/${f}`, "utf8"));
  const now = new Date().toISOString();
  for (const u of ["alice", "bob"])
    raw.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 0, ?, ?)`).run(u, u, `${u}@test`, now, now);
  const stmt = (sql: string, args: unknown[] = []): Stmt => ({
    bind: (...v) => stmt(sql, v),
    first: async <T,>() => (raw.prepare(sql).get(...(args as never[])) as T) ?? null,
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return { raw, prepare: (sql) => stmt(sql) };
}

function client(db: DB, user: string) {
  let t = 1_000_000;
  const clock = () => (t += 1000);
  return async (method: string, path: string, body?: unknown) => {
    const url = new URL(`https://oc.test/api/circuits${path}`);
    const req = new Request(url, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const res = await handleCircuits(req, url, db, user, clock);
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
}

const ex = (i: number) => EXAMPLES[i].build();

describe("circuits API (worker)", () => {
  it("adds, lists newest first, opens, and keeps each user's circuits apart", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const bob = client(db, "bob");
    const c0 = ex(0);
    const a = await alice("POST", "", { circuit: c0 });
    expect(a.status).toBe(201);
    expect(a.data).toMatchObject({ title: EXAMPLES[0].title, circuit: { parts: c0.parts } });
    const b = await alice("POST", "", { circuit: ex(1), title: "Mine" });
    const list = await alice("GET", "");
    expect(list.data.circuits.map((c: { id: string }) => c.id)).toEqual([b.data.id, a.data.id]);
    expect(list.data.circuits[0]).toEqual({ id: b.data.id, title: "Mine", created: b.data.created, updated: b.data.updated, parts: ex(1).parts.length, wires: ex(1).wires.length });
    expect((await alice("GET", `/${a.data.id}`)).data.circuit.wires).toEqual(c0.wires);

    // bob sees nothing of alice's, and can't open, change or delete her circuits
    expect((await bob("GET", "")).data.circuits).toEqual([]);
    expect((await bob("GET", `/${a.data.id}`)).status).toBe(404);
    expect((await bob("PUT", `/${a.data.id}`, { circuit: ex(2) })).status).toBe(404);
    expect((await bob("PATCH", `/${a.data.id}`, { title: "x" })).status).toBe(404);
    expect((await bob("POST", `/${a.data.id}/duplicate`)).status).toBe(404);
    await bob("DELETE", `/${a.data.id}`);
    expect((await alice("GET", `/${a.data.id}`)).status).toBe(200);
  });

  it("refuses a save based on an old version (409) and accepts one based on the current version", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const a = (await alice("POST", "", { circuit: ex(0) })).data;
    const first = await alice("PUT", `/${a.id}`, { circuit: { ...ex(0), title: "Tab 1" }, base: a.updated });
    expect(first.status).toBe(200);
    expect(first.data.updated).toBeGreaterThan(a.updated);
    // a second tab still holds the original version
    const stale = await alice("PUT", `/${a.id}`, { circuit: { ...ex(0), title: "Tab 2" }, base: a.updated });
    expect(stale.status).toBe(409);
    expect(stale.data.current).toMatchObject({ title: "Tab 1", updated: first.data.updated });
    // overwriting on purpose: no base
    expect((await alice("PUT", `/${a.id}`, { circuit: { ...ex(0), title: "Tab 2" } })).data.title).toBe("Tab 2");
  });

  it("renames (title in the list and in the circuit), duplicates and deletes", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const a = (await alice("POST", "", { circuit: ex(0) })).data;
    expect((await alice("PATCH", `/${a.id}`, { title: "  Renamed  " })).data.title).toBe("Renamed");
    expect((await alice("GET", `/${a.id}`)).data.circuit.title).toBe("Renamed");
    const copy = await alice("POST", `/${a.id}/duplicate`);
    expect(copy.data).toMatchObject({ title: "Renamed (copy)", circuit: { title: "Renamed (copy)" } });
    expect((await alice("DELETE", `/${a.id}`)).status).toBe(204);
    expect((await alice("GET", "")).data.circuits.map((c: { id: string }) => c.id)).toEqual([copy.data.id]);
  });

  it("full=1 returns every circuit body, for Export all", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const c0 = ex(0);
    await alice("POST", "", { circuit: c0 });
    const all = await alice("GET", "?full=1");
    expect(all.data.circuits[0].circuit.parts).toEqual(c0.parts);
  });

  it("rejects things that aren't circuits, bad JSON and oversized bodies", async () => {
    const alice = client(testDb(), "alice");
    expect((await alice("POST", "", { circuit: { parts: "nope" } })).status).toBe(400);
    expect((await alice("POST", "", "{not json")).status).toBe(400);
    const huge = { circuit: { ...ex(0), title: "x".repeat(MAX_BODY) } };
    expect((await alice("POST", "", huge)).status).toBe(413);
  });

  it("deleting a user deletes their circuits", async () => {
    const db = testDb();
    await client(db, "alice")("POST", "", { circuit: ex(0) });
    await client(db, "bob")("POST", "", { circuit: ex(1) });
    db.raw.prepare(`delete from "user" where id = ?`).run("alice");
    expect(db.raw.prepare(`select user_id from circuits`).all()).toEqual([{ user_id: "bob" }]);
  });
});

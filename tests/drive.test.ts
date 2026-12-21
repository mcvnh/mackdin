import { beforeEach, describe, expect, it } from "vitest";
import { driveStore, setDriveFetch, setLocalComponents, syncDriveComponents, useDrive } from "../src/io/drive";
import { ConflictError } from "../src/io/circuitStore";
import { EXAMPLES } from "../src/io/examples";
import { emptyCircuit, type ComponentDef } from "../src/model/types";

interface F {
  id: string;
  name: string;
  mimeType?: string;
  parents?: string[];
  appProperties?: Record<string, string>;
  trashed: boolean;
  createdTime: string;
  modifiedTime: string;
  content: string;
}

/** Enough of the Drive v3 REST API for src/io/drive.ts, in memory. */
function fakeDrive() {
  const files = new Map<string, F>();
  let n = 0;
  let clock = Date.parse("2026-12-17T10:00:00Z");
  const tick = () => new Date((clock += 1000)).toISOString();
  const calls: string[] = [];
  const out = (f: F) => ({ id: f.id, name: f.name, createdTime: f.createdTime, modifiedTime: f.modifiedTime, appProperties: f.appProperties });
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });
  const matches = (f: F, q: string) => {
    if (/trashed=false/.test(q) && f.trashed) return false;
    const name = /name='([^']+)'/.exec(q)?.[1];
    if (name && f.name !== name) return false;
    if (/mimeType='application\/vnd.google-apps.folder'/.test(q) && f.mimeType !== "application/vnd.google-apps.folder") return false;
    const parent = /'([^']+)' in parents/.exec(q)?.[1];
    if (parent && !f.parents?.includes(parent)) return false;
    const kind = /key='kind' and value='(\w+)'/.exec(q)?.[1];
    if (kind && f.appProperties?.kind !== kind) return false;
    return true;
  };
  const multipart = (body: string) => {
    const parts = body.split(/--oc\w+(?:--)?/).filter((p) => p.trim());
    const [meta, content] = parts.map((p) => p.slice(p.indexOf("\r\n\r\n") + 4).replace(/\r\n$/, ""));
    return { meta: JSON.parse(meta), content };
  };
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-token");
    const id = /\/files\/([^/]+)$/.exec(url.pathname)?.[1];
    if (url.pathname.endsWith("/files") && method === "GET") {
      const q = url.searchParams.get("q") ?? "";
      const list = [...files.values()].filter((f) => matches(f, q)).sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
      return json({ files: list.map(out) });
    }
    if (url.pathname === "/drive/v3/files" && method === "POST") {
      const meta = JSON.parse(String(init.body));
      const f: F = { id: `f${++n}`, trashed: false, createdTime: tick(), modifiedTime: tick(), content: "", ...meta };
      files.set(f.id, f);
      return json(out(f));
    }
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      const { meta, content } = multipart(String(init.body));
      const t = tick();
      const f: F = { id: `f${++n}`, trashed: false, createdTime: t, modifiedTime: t, content, ...meta };
      files.set(f.id, f);
      return json(out(f));
    }
    const f = id ? files.get(decodeURIComponent(id)) : undefined;
    if (!f) return json({ error: { message: "File not found" } }, 404);
    if (url.pathname.startsWith("/upload/") && method === "PATCH") {
      const { meta, content } = multipart(String(init.body));
      Object.assign(f, meta, { content, modifiedTime: tick() });
      return json(out(f));
    }
    if (method === "PATCH") {
      Object.assign(f, JSON.parse(String(init.body)), { modifiedTime: tick() });
      return json(out(f));
    }
    if (method === "GET") return url.searchParams.get("alt") === "media" ? new Response(f.content) : json(out(f));
    return json({ error: { message: "unsupported" } }, 400);
  }) as typeof globalThis.fetch;
  return { files, fetch, calls, touch: (fid: string) => (files.get(fid)!.modifiedTime = tick()) };
}

const circuit = (i = 0) => EXAMPLES[i].build();

describe("Google Drive store", () => {
  let d: ReturnType<typeof fakeDrive>;
  beforeEach(() => {
    d = fakeDrive();
    setDriveFetch(d.fetch);
    useDrive.setState({ available: true, connected: true });
  });

  it("saves boards into one MackDin folder, lists them newest first and opens them", async () => {
    const c0 = circuit(0);
    const a = await driveStore.save(c0, null);
    const b = await driveStore.save({ ...circuit(1), title: "Big one" }, null);
    const folders = [...d.files.values()].filter((f) => f.mimeType === "application/vnd.google-apps.folder");
    expect(folders.map((f) => f.name)).toEqual(["MackDin"]);
    expect(d.files.get(a.id)!.parents).toEqual([folders[0].id]);
    expect(d.files.get(b.id)!.name).toBe("Big one.json");
    const list = await driveStore.list();
    expect(list.map((x) => x.title)).toEqual(["Big one", EXAMPLES[0].title]);
    expect(list[0].parts).toBe(circuit(1).parts.length);
    const opened = await driveStore.get(a.id);
    expect(opened?.circuit.parts).toEqual(c0.parts);
    expect(await driveStore.get("nope")).toBeNull();
  });

  it("renames the folder from when the app was called OpenCircuits, keeping its boards", async () => {
    const a = await driveStore.save(circuit(0), null);
    const old = [...d.files.values()].find((f) => f.mimeType === "application/vnd.google-apps.folder")!;
    old.name = "OpenCircuits";
    setDriveFetch(d.fetch);
    expect((await driveStore.list()).map((x) => x.id)).toEqual([a.id]);
    const folders = [...d.files.values()].filter((f) => f.mimeType === "application/vnd.google-apps.folder");
    expect(folders.map((f) => [f.id, f.name])).toEqual([[old.id, "MackDin"]]);
  });

  it("has no part limit (a board far over the account's)", async () => {
    const c = circuit(0);
    const big = { ...c, parts: Array.from({ length: 120 }, (_, i) => ({ ...c.parts[0], id: `p${i}`, name: `R${i + 1}` })) };
    const e = await driveStore.save(big, null);
    expect((await driveStore.get(e.id))?.circuit.parts).toHaveLength(120);
  });

  it("updates in place, and refuses to overwrite a file changed elsewhere unless asked", async () => {
    const a = await driveStore.save(circuit(0), null);
    const a2 = await driveStore.save({ ...circuit(0), title: "Edited" }, a.id, a.updated);
    expect(a2.id).toBe(a.id);
    expect((await driveStore.list()).map((x) => x.title)).toEqual(["Edited"]);
    d.touch(a.id); // another device saved it
    await expect(driveStore.save(circuit(0), a.id, a2.updated)).rejects.toBeInstanceOf(ConflictError);
    expect((await driveStore.save(circuit(0), a.id)).id).toBe(a.id);
  });

  it("renames (file and circuit title), duplicates, and deletes to Drive's trash", async () => {
    const a = await driveStore.save(circuit(0), null);
    await driveStore.rename(a.id, "Renamed");
    expect(d.files.get(a.id)!.name).toBe("Renamed.json");
    expect((await driveStore.get(a.id))?.circuit.title).toBe("Renamed");
    const copy = await driveStore.duplicate(a.id);
    expect(copy?.title).toBe("Renamed (copy)");
    await driveStore.remove(a.id);
    expect(d.files.get(a.id)!.trashed).toBe(true); // recoverable, not deleted
    expect((await driveStore.list()).map((x) => x.title)).toEqual(["Renamed (copy)"]);
  });

  it("exports and imports like the other stores", async () => {
    await driveStore.save(circuit(0), null);
    await driveStore.save(circuit(1), null);
    const text = await driveStore.exportAll();
    expect(JSON.parse(text).circuits).toHaveLength(2);
    const d2 = fakeDrive();
    setDriveFetch(d2.fetch);
    expect((await driveStore.importText(text)).map((x) => x.title).sort()).toEqual([EXAMPLES[0].title, EXAMPLES[1].title].sort());
  });
});

describe("My components in Google Drive", () => {
  const comp = (id: string, rev: number, name = id): ComponentDef => ({
    id, rev, name, prefix: "U", description: "", ports: [{ name: "a", side: "left" }], params: [], circuit: emptyCircuit(), updated: rev,
  });
  /** one browser's My components */
  const browser = (start: ComponentDef[]) => {
    const s = { list: start, deleted: [] as string[] };
    return {
      s,
      use: () =>
        setLocalComponents({
          list: () => s.list,
          deleted: () => s.deleted,
          replace: (l) => {
            s.list = l;
            s.deleted = [];
          },
        }),
    };
  };

  it("merges two browsers newest-version-first and carries deletions across", async () => {
    const d = fakeDrive();
    setDriveFetch(d.fetch);
    const a = browser([comp("amp", 1), comp("div", 1)]);
    const b = browser([comp("amp", 3, "Amp v3"), comp("led", 1)]);
    a.use();
    await syncDriveComponents();
    b.use();
    await syncDriveComponents();
    const ids = (l: ComponentDef[]) => l.map((c) => `${c.id}@${c.rev}`).sort();
    expect(ids(b.s.list)).toEqual(["amp@3", "div@1", "led@1"]);
    a.use();
    await syncDriveComponents();
    expect(ids(a.s.list)).toEqual(["amp@3", "div@1", "led@1"]);
    expect([...d.files.values()].filter((f) => f.name === "My components.json")).toHaveLength(1);

    // browser A deletes "div"; B, which still has it, loses it at its next sync instead of bringing it back
    a.s.list = a.s.list.filter((c) => c.id !== "div");
    a.s.deleted = ["div"];
    await syncDriveComponents();
    b.use();
    await syncDriveComponents();
    expect(ids(b.s.list)).toEqual(["amp@3", "led@1"]);
  });

  it("doesn't rewrite the file when nothing changed", async () => {
    const d = fakeDrive();
    setDriveFetch(d.fetch);
    browser([comp("amp", 1)]).use();
    await syncDriveComponents();
    const writes = () => d.calls.filter((c) => c.startsWith("PATCH /upload") || c.startsWith("POST /upload")).length;
    const before = writes();
    await syncDriveComponents();
    expect(writes()).toBe(before);
  });
});

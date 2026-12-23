import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { MAX_BODY, handleCircuits, type AccountLimits, type DB, type Stmt } from "../worker/circuits";
import { deleteUserData } from "../worker/accountCleanup";
import { EXAMPLES } from "../src/io/examples";
import { handleComponents } from "../worker/components";
import { handleCircuitShare, openCircuitImage, openSharedCircuit, sharedCircuitMeta } from "../worker/circuitShares";
import { CIRCUIT_ID, circuitRoute, newCircuitId } from "../src/io/circuitId";
import { SHARE_ID, handleShares, imageType, openShare, openShareImage, shareMeta, type Bucket } from "../worker/shares";
import { UNLIMITED, isUnlimited } from "../worker/unlimited";
import { LIMITS } from "../src/io/limits";
import { googleCaptcha, handleRequests, type CaptchaCheck } from "../worker/requests";
import { applyVote } from "../src/io/requests";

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

function client(db: DB, user: string, limits?: AccountLimits) {
  let t = 1_000_000;
  const clock = () => (t += 1000);
  return async (method: string, path: string, body?: unknown) => {
    const url = new URL(`https://oc.test/api/circuits${path}`);
    const req = new Request(url, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const res = await handleCircuits(req, url, db, user, clock, undefined, limits);
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
}

const ex = (i: number) => EXAMPLES[i].build();

describe("circuit addresses (/c/<id>)", () => {
  it("new ids are 10 letters and digits without look-alikes; old UUIDs still count", () => {
    const ids = new Set(Array.from({ length: 200 }, newCircuitId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{10}$/);
    expect(CIRCUIT_ID.test(crypto.randomUUID())).toBe(true);
    expect(circuitRoute("/c/abcdEFGH23")).toBe("abcdEFGH23");
    expect(circuitRoute("/c/abcdEFGH23/")).toBe("abcdEFGH23");
    expect(circuitRoute("/c/ab")).toBeNull();
    expect(circuitRoute("/s/abcdEFGH")).toBeNull();
  });

  it("PUT adds a circuit under the id the browser picked, once; create refuses to replace; a gone base is 404", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const id = newCircuitId();
    const made = await alice("PUT", `/${id}`, { circuit: ex(0), create: true });
    expect(made.status).toBe(201);
    expect(made.data.id).toBe(id);
    // another tab made it first: create says it exists, with the current version
    const again = await alice("PUT", `/${id}`, { circuit: ex(1), create: true });
    expect(again).toMatchObject({ status: 409, data: { current: { id, updated: made.data.updated } } });
    // saving on top of the version it's based on works as before
    expect((await alice("PUT", `/${id}`, { circuit: ex(1), base: made.data.updated })).status).toBe(200);
    // deleted elsewhere: a save based on it doesn't bring it back
    await alice("DELETE", `/${id}`);
    expect((await alice("PUT", `/${id}`, { circuit: ex(1), base: made.data.updated })).status).toBe(404);
    // ids that can't be addresses are refused
    expect((await alice("PUT", "/a.b", { circuit: ex(1) })).status).toBe(404);
  });

  it("the account's board limit applies to boards added by PUT", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const small = { title: "Small", parts: [], wires: [] };
    for (let i = 0; i < LIMITS.circuits; i++) expect((await alice("PUT", `/${newCircuitId()}`, { circuit: small, create: true })).status).toBe(201);
    expect(await alice("PUT", `/${newCircuitId()}`, { circuit: small, create: true })).toMatchObject({ status: 403, data: { limit: "circuits" } });
  });

  it("an address that was shared stays its owner's after the circuit, or the account, is deleted", async () => {
    const db = testDb();
    const [alice, bob] = [client(db, "alice"), client(db, "bob")];
    const circuit = { title: "Board", parts: [], wires: [] };
    const share = (id: string, shared: boolean) => {
      const url = new URL(`https://oc.test/api/circuits/${id}/share`);
      return handleCircuitShare(new Request(url, { method: "POST", body: JSON.stringify({ shared }) }), url, db, "bob");
    };
    const [once, never] = [newCircuitId(), newCircuitId()];
    for (const id of [once, never]) expect((await bob("PUT", `/${id}`, { circuit })).status).toBe(201);
    await share(once, true);
    await share(once, false); // links made while it was shared are still out there
    for (const id of [once, never]) await bob("DELETE", `/${id}`);

    expect(await alice("PUT", `/${once}`, { circuit })).toMatchObject({ status: 409, data: { taken: true } });
    expect((await alice("PUT", `/${never}`, { circuit })).status).toBe(201);
    // its owner can put a board back there
    expect((await bob("PUT", `/${once}`, { circuit })).status).toBe(201);

    // the account goes: nothing left says whose it was, and the address stays closed
    await deleteUserData("bob", db);
    db.raw.prepare(`delete from "user" where id = 'bob'`).run();
    expect({ ...db.raw.prepare("select * from shared_addresses").get() }).toEqual({ id: once, user_id: null });
    expect((await alice("PUT", `/${once}`, { circuit })).status).toBe(409);
  });

  it("the migration remembers circuits that were shared before it", () => {
    const raw = new DatabaseSync(":memory:");
    const files = readdirSync("migrations").sort();
    const at = files.indexOf("0008_shared_addresses.sql");
    for (const f of files.slice(0, at)) raw.exec(readFileSync(`migrations/${f}`, "utf8"));
    raw.exec(`insert into "user" values ('u', 'u', 'u@test', 0, null, '', '')`);
    const add = (id: string, shared: number, description: string) =>
      raw.prepare("insert into circuits (id, user_id, title, body, parts, wires, created, updated, shared, description) values (?, 'u', '', '{}', 0, 0, 0, 0, ?, ?)").run(id, shared, description);
    add("shared-now", 1, "");
    add("shared-once", 0, "Blinks");
    add("private", 0, "");
    raw.exec(readFileSync(`migrations/${files[at]}`, "utf8"));
    expect(raw.prepare("select id from shared_addresses order by id").all().map((r) => r.id)).toEqual(["shared-now", "shared-once"]);
  });

  it("only its owner shares it; anyone can open it while shared, and not after", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const id = newCircuitId();
    const circuit = { title: "Blinker", parts: [], wires: [] };
    await alice("PUT", `/${id}`, { circuit, create: true });
    const share = async (user: string, method: string, body?: unknown) => {
      const url = new URL(`https://oc.test/api/circuits/${id}/share`);
      const res = await handleCircuitShare(new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }), url, db, user);
      return { status: res.status, data: await res.json() };
    };
    const pub = async () => {
      const res = await openSharedCircuit(id, db);
      return { status: res.status, data: await res.json() };
    };

    expect(await share("alice", "GET")).toMatchObject({ status: 200, data: { shared: false } });
    expect((await pub()).status).toBe(404);
    expect(await sharedCircuitMeta(id, db)).toBeNull();

    expect((await share("bob", "POST", { shared: true })).status).toBe(404);
    expect((await pub()).status).toBe(404);

    expect(await share("alice", "POST", { shared: true, description: "  Blinks\n an LED ", listed: true })).toMatchObject({ status: 200, data: { shared: true, description: "Blinks an LED", listed: true } });
    expect(await pub()).toMatchObject({ status: 200, data: { id, title: "Blinker", circuit } });
    expect(await sharedCircuitMeta(id, db)).toEqual({ id, title: "Blinker", description: "Blinks an LED", image: false, listed: true });

    // later saves show up: it's the circuit, not a snapshot
    const cur = await alice("GET", `/${id}`);
    await alice("PUT", `/${id}`, { circuit: { ...circuit, title: "Blinker 2" }, base: cur.data.updated });
    expect((await pub()).data.title).toBe("Blinker 2");

    // turning it off keeps the description for next time
    expect(await share("alice", "POST", { shared: false })).toMatchObject({ data: { shared: false, description: "Blinks an LED" } });
    expect((await pub()).status).toBe(404);
    expect((await openCircuitImage(id, db)).status).toBe(404);
  });
});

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
    // a PUT to her id can't add his own circuit there either: the id is taken (his browser picks another)
    expect(await bob("PUT", `/${a.data.id}`, { circuit: ex(2) })).toMatchObject({ status: 409, data: { taken: true } });
    expect((await alice("GET", `/${a.data.id}`)).data.circuit.wires).toEqual(c0.wires);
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
    const huge = { circuit: { ...ex(0), analysis: { extra: "x".repeat(MAX_BODY) } } };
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

/** An R2 bucket in memory. */
function fakeBucket() {
  const objects = new Map<string, { bytes: Uint8Array; type?: string }>();
  const bucket: Bucket = {
    put: async (k, v, o) => void objects.set(k, { bytes: new Uint8Array(v), type: o?.httpMetadata?.contentType }),
    get: async (k) => {
      const o = objects.get(k);
      return o ? { body: new Response(o.bytes as Uint8Array<ArrayBuffer>).body, httpMetadata: { contentType: o.type } } : null;
    },
    delete: async (k) => void [k].flat().forEach((x) => objects.delete(x)),
  };
  return { bucket, objects };
}

/** Like client(), for another API area. */
function area(db: DB, user: string, name: "components" | "shares", images?: Bucket, limits?: AccountLimits) {
  return async (method: string, path: string, body?: unknown) => {
    const url = new URL(`https://oc.test/api/${name}${path}`);
    const raw = body instanceof Uint8Array;
    const req = new Request(url, { method, body: body === undefined ? undefined : raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) });
    const res = name === "components" ? await handleComponents(req, url, db, user, Date.now, limits) : await handleShares(req, url, db, user, Date.now, images, limits);
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
}

const comp = (id: string, rev: number, name = "Amp") => ({ id, rev, name, prefix: "U", ports: [], params: [], circuit: { title: "", parts: [], wires: [] }, updated: rev });

describe("components API (worker)", () => {
  it("keeps the newest version of each, per user", async () => {
    const db = testDb();
    const alice = area(db, "alice", "components");
    const bob = area(db, "bob", "components");
    expect((await alice("PUT", "/amp1", { component: comp("amp1", 1) })).status).toBe(200);
    expect((await alice("PUT", "/amp1", { component: comp("amp1", 3, "Amp v3") })).data.component.rev).toBe(3);
    // an older version arriving late doesn't replace the newer one
    expect((await alice("PUT", "/amp1", { component: comp("amp1", 2) })).data.component).toMatchObject({ rev: 3, name: "Amp v3" });
    await alice("PUT", "/div", { component: comp("div", 1, "Divider") });
    expect((await alice("GET", "")).data.components.map((c: { id: string }) => c.id)).toEqual(["amp1", "div"]);
    expect((await bob("GET", "")).data.components).toEqual([]);
    await bob("DELETE", "/amp1");
    expect((await alice("GET", "")).data.components).toHaveLength(2);
    expect((await alice("DELETE", "/amp1")).status).toBe(204);
    expect((await alice("GET", "")).data.components.map((c: { id: string }) => c.id)).toEqual(["div"]);
  });

  it("rejects mismatched ids and non-components", async () => {
    const alice = area(testDb(), "alice", "components");
    expect((await alice("PUT", "/a", { component: comp("b", 1) })).status).toBe(400);
    expect((await alice("PUT", "/a", { component: { id: "a", rev: 0 } })).status).toBe(400);
    expect((await alice("PUT", "/bad id!", { component: comp("bad id!", 1) })).status).toBe(404);
  });
});

describe("shares API (worker)", () => {
  it("makes short links anyone can open, that only the owner can delete", async () => {
    const db = testDb();
    const alice = area(db, "alice", "shares");
    const bob = area(db, "bob", "shares");
    const c0 = ex(0);
    const made = await alice("POST", "", { circuit: c0 });
    expect(made.status).toBe(201);
    expect(made.data.id).toMatch(SHARE_ID);
    const opened = await openShare(made.data.id, db);
    expect(opened.headers.get("cache-control")).toContain("public");
    expect((await opened.json()).circuit.parts).toEqual(c0.parts);
    expect((await alice("GET", "")).data.shares.map((x: { id: string }) => x.id)).toEqual([made.data.id]);
    expect((await bob("GET", "")).data.shares).toEqual([]);
    await bob("DELETE", `/${made.data.id}`);
    expect((await openShare(made.data.id, db)).status).toBe(200);
    await alice("DELETE", `/${made.data.id}`);
    expect((await openShare(made.data.id, db)).status).toBe(404);
    expect((await openShare("../../x", db)).status).toBe(404);
  });

  it("rejects things that aren't circuits", async () => {
    const alice = area(testDb(), "alice", "shares");
    expect((await alice("POST", "", { circuit: { parts: 1 } })).status).toBe(400);
  });

  it("deleting a user deletes their links and components", async () => {
    const db = testDb();
    await area(db, "alice", "shares")("POST", "", { circuit: ex(0) });
    await area(db, "alice", "components")("PUT", "/a", { component: comp("a", 1) });
    db.raw.prepare(`delete from "user" where id = ?`).run("alice");
    expect(db.raw.prepare(`select count(*) as n from shares`).get()).toEqual({ n: 0 });
    expect(db.raw.prepare(`select count(*) as n from components`).get()).toEqual({ n: 0 });
  });
});

/** A board with n parts, padded to about `size` bytes of JSON. */
const board = (n: number, size = 0, title = "Board") => ({
  title,
  parts: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, type: "resistor", name: `R${i + 1}`, x: 0, y: 0, rot: 0, mirror: false, params: {} })),
  wires: [],
  analysis: { extra: "*".repeat(size) },
});

describe("account limits (worker)", () => {
  it("keeps 3 boards of up to 20 parts and 32 KB, and says which limit was hit", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const parts = await alice("POST", "", { circuit: board(LIMITS.parts + 1) });
    expect(parts).toMatchObject({ status: 403, data: { limit: "parts" } });
    const bytes = await alice("POST", "", { circuit: board(1, LIMITS.bytes) });
    expect(bytes).toMatchObject({ status: 403, data: { limit: "bytes" } });
    const ids: string[] = [];
    for (let i = 0; i < LIMITS.circuits; i++) ids.push((await alice("POST", "", { circuit: board(LIMITS.parts) })).data.id);
    expect(await alice("POST", "", { circuit: board(1) })).toMatchObject({ status: 403, data: { limit: "circuits", error: expect.stringMatching(/3 boards/) } });
    expect((await alice("POST", `/${ids[0]}/duplicate`)).data.limit).toBe("circuits");
    // updating a saved board must still fit; renaming and deleting always work
    expect((await alice("PUT", `/${ids[0]}`, { circuit: board(LIMITS.parts + 5) })).data.limit).toBe("parts");
    expect((await alice("PUT", `/${ids[0]}`, { circuit: board(3) })).status).toBe(200);
    expect((await alice("PATCH", `/${ids[0]}`, { title: "Renamed" })).status).toBe(200);
    expect((await alice("DELETE", `/${ids[0]}`)).status).toBe(204);
    expect((await alice("POST", "", { circuit: board(1) })).status).toBe(201);
    // another user has their own allowance
    expect((await client(db, "bob")("POST", "", { circuit: board(1) })).status).toBe(201);
  });

  it("holds when many requests arrive at once", async () => {
    const db = testDb();
    const alice = client(db, "alice");
    const boards = await Promise.all(Array.from({ length: 12 }, () => alice("PUT", `/${newCircuitId()}`, { circuit: board(1) })));
    expect(boards.filter((r) => r.status === 201)).toHaveLength(LIMITS.circuits);
    for (const r of boards.filter((x) => x.status !== 201)) expect(r).toMatchObject({ status: 403, data: { limit: "circuits" } });

    const send = (handle: typeof handleShares | typeof handleComponents, method: string, path: string, body: unknown) => {
      const url = new URL(`https://oc.test/api${path}`);
      return handle(new Request(url, { method, body: JSON.stringify(body) }), url, db, "alice");
    };
    const links = await Promise.all(Array.from({ length: 25 }, () => send(handleShares, "POST", "/shares", { circuit: board(1) })));
    expect(links.filter((r) => r.status === 201)).toHaveLength(LIMITS.shares);
    const put = (i: number, rev = 1) => send(handleComponents, "PUT", `/components/c${i}`, { component: { id: `c${i}`, rev, name: "x" } });
    const comps = await Promise.all(Array.from({ length: 30 }, (_, i) => put(i)));
    expect(comps.filter((r) => r.status === 200)).toHaveLength(LIMITS.components);
    // at the limit, a new version of one already there still saves
    const { id } = db.raw.prepare("select id from components limit 1").get() as { id: string };
    expect((await put(Number(id.slice(1)), 2)).status).toBe(200);

    const url = new URL("https://oc.test/api/requests");
    const asks = await Promise.all(Array.from({ length: 8 }, () => handleRequests(new Request(url, { method: "POST", body: JSON.stringify({ title: "A new part" }) }), url, db, "alice", null)));
    expect(asks.filter((r) => r.status === 201)).toHaveLength(LIMITS.openRequests);
  });

  it("measures size in bytes, not characters", async () => {
    const wide = { ...board(1), notes: "€".repeat(LIMITS.bytes / 2) };
    expect(await client(testDb(), "alice")("POST", "", { circuit: wide })).toMatchObject({ status: 403, data: { limit: "bytes" } });
  });

  it("an unlimited account keeps any number of boards, components and links, of any size the database holds", async () => {
    const db = testDb();
    const alice = client(db, "alice", UNLIMITED);
    const big = board(LIMITS.parts + 100, MAX_BODY * 2);
    let id = "";
    for (let i = 0; i < LIMITS.circuits + 3; i++) {
      const made = await alice("POST", "", { circuit: big });
      expect(made.status).toBe(201);
      id = made.data.id;
    }
    expect((await alice("PUT", `/${newCircuitId()}`, { circuit: big, create: true })).status).toBe(201);
    expect((await alice("PUT", `/${id}`, { circuit: big })).status).toBe(200);
    expect((await alice("POST", `/${id}/duplicate`)).status).toBe(201);
    // over what a database row can hold: a clear refusal, counted in bytes
    expect((await alice("POST", "", { circuit: board(1, UNLIMITED.body) })).status).toBe(413);
    expect((await alice("POST", "", { circuit: { ...board(1), title: "Ω".repeat(UNLIMITED.body / 2) } })).status).toBe(413);

    const comps = area(db, "alice", "components", undefined, UNLIMITED);
    for (let i = 0; i < LIMITS.components + 2; i++) expect((await comps("PUT", `/c${i}`, { component: { ...comp(`c${i}`, 1), spice: "*".repeat(MAX_BODY) } })).status).toBe(200);
    const shares = area(db, "alice", "shares", undefined, UNLIMITED);
    for (let i = 0; i < LIMITS.shares + 2; i++) expect((await shares("POST", "", { circuit: big })).status).toBe(201);
  });

  it("matches unlimited accounts by whole, verified email", () => {
    const user = (email: string, emailVerified = true) => ({ email, emailVerified });
    const list = "Ann@Example.com, bob@example.com\ncy@example.com";
    for (const e of ["ann@example.com", "BOB@example.com", "cy@example.com"]) expect(isUnlimited(user(e), list)).toBe(true);
    for (const e of ["n@example.com", "bob@example.co", "dee@example.com", ""]) expect(isUnlimited(user(e), list)).toBe(false);
    expect(isUnlimited(user("bob@example.com", false), list)).toBe(false);
    for (const l of [undefined, "", " , "]) expect(isUnlimited(user("bob@example.com"), l)).toBe(false);
    expect(isUnlimited(user(""), "a@example.com,")).toBe(false);
  });

  it("boards saved before the limits stay readable and renamable", async () => {
    const db = testDb();
    const body = JSON.stringify(board(80, 0, "Old big one"));
    db.raw.prepare(`insert into circuits (id, user_id, title, body, parts, wires, created, updated) values ('old', 'alice', 'Old big one', ?, 80, 0, 1, 1)`).run(body);
    const alice = client(db, "alice");
    expect((await alice("GET", "/old")).data.circuit.parts).toHaveLength(80);
    expect((await alice("PATCH", "/old", { title: "Still mine" })).status).toBe(200);
    expect((await alice("PUT", "/old", { circuit: board(80) })).data.limit).toBe("parts");
  });

  it("caps components and share links, and their size", async () => {
    const db = testDb();
    const comps = area(db, "alice", "components");
    for (let i = 0; i < LIMITS.components; i++) expect((await comps("PUT", `/c${i}`, { component: comp(`c${i}`, 1) })).status).toBe(200);
    expect((await comps("PUT", "/more", { component: comp("more", 1) })).data.limit).toBe("components");
    // new versions of kept ones are still accepted
    expect((await comps("PUT", "/c0", { component: comp("c0", 2) })).status).toBe(200);
    const big = { ...comp("c1", 2), spice: "*".repeat(LIMITS.bytes) };
    expect((await comps("PUT", "/c1", { component: big })).data.limit).toBe("bytes");

    const shares = area(db, "alice", "shares");
    // a share isn't held to the part limit (a board kept in Drive can be shared), only to the size
    expect((await shares("POST", "", { circuit: board(60) })).status).toBe(201);
    expect((await shares("POST", "", { circuit: board(1, LIMITS.bytes) })).data.limit).toBe("bytes");
    for (let i = 1; i < LIMITS.shares; i++) await shares("POST", "", { circuit: board(1) });
    expect((await shares("POST", "", { circuit: board(1) })).data.limit).toBe("shares");
  });
});

describe("share link previews (worker)", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

  it("stores a description and the search choice, and a picture only its owner can set", async () => {
    const db = testDb();
    const { bucket, objects } = fakeBucket();
    const alice = area(db, "alice", "shares", bucket);
    const bob = area(db, "bob", "shares", bucket);
    const made = (await alice("POST", "", { circuit: board(2), description: "  An   RC filter\n", listed: true })).data;
    expect(await shareMeta(made.id, db)).toEqual({ id: made.id, title: "Board", description: "An RC filter", image: false, listed: true });

    expect((await bob("PUT", `/${made.id}/image`, jpeg)).status).toBe(404);
    expect((await alice("PUT", `/${made.id}/image`, new TextEncoder().encode("<svg onload=x>"))).status).toBe(400);
    expect((await alice("PUT", `/${made.id}/image`, new Uint8Array(LIMITS.imageBytes + 1).fill(0xff))).status).toBe(413);
    expect((await alice("PUT", `/${made.id}/image`, jpeg)).status).toBe(204);
    expect(objects.get(`shares/${made.id}`)?.type).toBe("image/jpeg");
    expect((await shareMeta(made.id, db))?.image).toBe(true);

    const pic = await openShareImage(made.id, db, bucket);
    expect(pic.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await pic.arrayBuffer())).toEqual(jpeg);

    // deleting the link deletes its picture
    await alice("DELETE", `/${made.id}`);
    expect(objects.size).toBe(0);
    expect((await openShareImage(made.id, db, bucket)).status).toBe(404);
  });

  it("links are unlisted by default; long descriptions are cut", async () => {
    const db = testDb();
    const alice = area(db, "alice", "shares");
    const made = (await alice("POST", "", { circuit: board(1), description: "x".repeat(1000) })).data;
    const m = await shareMeta(made.id, db);
    expect(m?.listed).toBe(false);
    expect(m?.description).toHaveLength(LIMITS.description);
    // no bucket on this site: the link works, the picture is refused politely
    expect((await alice("PUT", `/${made.id}/image`, jpeg)).status).toBe(501);
  });

  it("recognizes pictures by their bytes", () => {
    expect(imageType(jpeg)).toBe("image/jpeg");
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe("image/png");
    expect(imageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(imageType(new TextEncoder().encode("GIF89a"))).toBeNull();
  });
});

function requests(db: DB, user: string, captcha: CaptchaCheck | null = null, clock = () => 1_000_000) {
  return async (method: string, path: string, body?: unknown) => {
    const url = new URL(`https://oc.test/api/requests${path}`);
    const req = new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    const res = await handleRequests(req, url, db, user, captcha, clock);
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
}

describe("feature requests API (worker)", () => {
  it("makes requests, lists them with votes, and never shows who wrote them", async () => {
    const db = testDb();
    const alice = requests(db, "alice");
    const bob = requests(db, "bob");
    const made = await alice("POST", "", { title: "  KiCad   export ", body: "For my PCB\r\n\n\n\nworkflow  " });
    expect(made.status).toBe(201);
    expect(made.data).toMatchObject({ title: "KiCad export", body: "For my PCB\n\nworkflow", up: 1, down: 0, score: 1, myVote: 1, mine: true, status: "open" });
    const list = (await bob("GET", "")).data.requests;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: made.data.id, mine: false, myVote: 0, score: 1 });
    expect(JSON.stringify(list)).not.toMatch(/alice/);
    expect((await bob("GET", `/${made.data.id}`)).data).toEqual(list[0]);
    expect((await alice("GET", `/${made.data.id}`)).data).toMatchObject({ mine: true, myVote: 1, body: "For my PCB\n\nworkflow" });
    expect((await bob("GET", "/nope")).status).toBe(404);
    expect((await alice("POST", "", { title: "ab" })).status).toBe(400);
    expect((await bob("POST", "", { title: "x".repeat(500) })).data.title).toHaveLength(LIMITS.requestTitle);
  });

  it("keeps one vote per user, which can flip or be taken back", async () => {
    const db = testDb();
    const alice = requests(db, "alice");
    const bob = requests(db, "bob");
    const { id } = (await alice("POST", "", { title: "Dark mode plots" })).data;
    expect((await bob("POST", `/${id}/vote`, { value: -1 })).data).toEqual({ id, up: 1, down: 1, score: 0, myVote: -1 });
    expect((await bob("POST", `/${id}/vote`, { value: -1 })).data.score).toBe(0);
    expect((await bob("POST", `/${id}/vote`, { value: 1 })).data).toMatchObject({ up: 2, down: 0, score: 2 });
    expect((await bob("POST", `/${id}/vote`, { value: 0 })).data).toMatchObject({ up: 1, down: 0, myVote: 0 });
    expect((await alice("POST", `/${id}/vote`, { value: 0 })).data.score).toBe(0);
    expect((await bob("POST", `/${id}/vote`, { value: 5 })).status).toBe(400);
    expect((await bob("POST", `/nope/vote`, { value: 1 })).status).toBe(404);
  });

  it("sorts by score or by date", async () => {
    const db = testDb();
    let t = 0;
    const alice = requests(db, "alice", null, () => (t += 1000));
    const bob = requests(db, "bob", null, () => (t += 1000));
    const a = (await alice("POST", "", { title: "Older one" })).data;
    const b = (await bob("POST", "", { title: "Newer one" })).data;
    await bob("POST", `/${a.id}/vote`, { value: 1 });
    await bob("POST", `/${b.id}/vote`, { value: -1 });
    expect((await bob("GET", "?sort=top")).data.requests.map((r: { id: string }) => r.id)).toEqual([a.id, b.id]);
    expect((await bob("GET", "?sort=new")).data.requests.map((r: { id: string }) => r.id)).toEqual([b.id, a.id]);
  });

  it("lets only the author delete a request, votes and all", async () => {
    const db = testDb();
    const alice = requests(db, "alice");
    const bob = requests(db, "bob");
    const { id } = (await alice("POST", "", { title: "Delete me" })).data;
    await bob("POST", `/${id}/vote`, { value: 1 });
    await bob("DELETE", `/${id}`);
    expect((await alice("GET", "")).data.requests).toHaveLength(1);
    expect((await alice("DELETE", `/${id}`)).status).toBe(204);
    expect((await alice("GET", "")).data.requests).toEqual([]);
    expect(db.raw.prepare("select count(*) as n from request_votes").get()).toEqual({ n: 0 });
  });

  it("allows one open request per user at a time", async () => {
    const db = testDb();
    const alice = requests(db, "alice");
    const first = (await alice("POST", "", { title: "First idea" })).data;
    const again = await alice("POST", "", { title: "Second idea" });
    expect(again.status).toBe(409);
    expect(again.data).toMatchObject({ open: first.id });
    expect(again.data.error).toContain("“First idea”");
    // someone else still can
    expect((await requests(db, "bob")("POST", "", { title: "Bob's idea" })).status).toBe(201);
    // once it's handled, or deleted, there's room for another
    db.raw.prepare(`update requests set status = 'planned' where id = ?`).run(first.id);
    const second = await alice("POST", "", { title: "Second idea" });
    expect(second.status).toBe(201);
    await alice("DELETE", `/${second.data.id}`);
    expect((await alice("POST", "", { title: "Third idea" })).status).toBe(201);
  });

  it("limits how many requests one account makes in a day, deleted ones included", async () => {
    const db = testDb();
    let t = 1_000_000;
    const alice = requests(db, "alice", null, () => (t += 1000));
    for (let i = 0; i < LIMITS.requestsPerDay; i++) {
      const r = await alice("POST", "", { title: `Idea ${i}` });
      expect(r.status).toBe(201);
      await alice("DELETE", `/${r.data.id}`);
    }
    expect((await alice("POST", "", { title: "One more" })).status).toBe(429);
    t += 24 * 60 * 60 * 1000;
    expect((await alice("POST", "", { title: "Next day" })).status).toBe(201);
  });

  it("checks the reCAPTCHA token when the site has a secret", async () => {
    const db = testDb();
    const seen: string[] = [];
    const check: CaptchaCheck = async (token) => (seen.push(token), token === "good");
    const alice = requests(db, "alice", check);
    expect((await alice("POST", "", { title: "No token" })).status).toBe(400);
    expect((await alice("POST", "", { title: "Bad token", captcha: "bad" })).status).toBe(400);
    expect((await alice("POST", "", { title: "Good token", captcha: "good" })).status).toBe(201);
    expect(seen).toEqual(["", "bad", "good"]);
    expect((await alice("GET", "")).data.requests).toHaveLength(1);
  });

  it("asks Google to verify the token, and fails closed", async () => {
    const calls: { url: string; body: string }[] = [];
    const ok = googleCaptcha("s3cret", (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      return new Response(JSON.stringify({ success: true }));
    }) as typeof fetch);
    expect(await ok("tok")).toBe(true);
    expect(calls[0].url).toBe("https://www.google.com/recaptcha/api/siteverify");
    expect(calls[0].body).toBe("secret=s3cret&response=tok");
    expect(await ok("")).toBe(false);
    const down = googleCaptcha("s", (async () => { throw new Error("offline"); }) as typeof fetch);
    expect(await down("tok")).toBe(false);
    const no = googleCaptcha("s", (async () => new Response(JSON.stringify({ success: false }))) as typeof fetch);
    expect(await no("tok")).toBe(false);
  });

  it("updates a request's score when the app votes before the server answers", () => {
    const r = { id: "x", title: "t", body: "", status: "open" as const, created: 0, up: 3, down: 1, score: 2, myVote: 1, mine: false };
    expect(applyVote(r, -1)).toMatchObject({ up: 2, down: 2, score: 0, myVote: -1 });
    expect(applyVote(r, 0)).toMatchObject({ up: 2, down: 1, score: 1, myVote: 0 });
    expect(applyVote({ ...r, myVote: 0 }, 1)).toMatchObject({ up: 4, score: 3 });
  });
});

describe("deleting an account (worker)", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const small = { title: "Small", parts: [], wires: [] };

  /** A circuit and a share link, each with a preview picture, made through the API. */
  async function withPictures(db: DB, user: string, bucket: Bucket) {
    const circuit = newCircuitId();
    await client(db, user)("PUT", `/${circuit}`, { circuit: small, create: true });
    const url = new URL(`https://oc.test/api/circuits/${circuit}/image`);
    expect((await handleCircuitShare(new Request(url, { method: "PUT", body: jpeg }), url, db, user, bucket)).status).toBe(204);
    const shares = area(db, user, "shares", bucket);
    const share = (await shares("POST", "", { circuit: small })).data.id;
    expect((await shares("PUT", `/${share}/image`, jpeg)).status).toBe(204);
    return [`circuits/${circuit}`, `shares/${share}`];
  }
  const owners = (db: ReturnType<typeof testDb>) => db.raw.prepare(`select user_id from circuits order by user_id`).all().map((r) => r.user_id);

  it("deletes the pictures of the user's circuits and share links, and nobody else's", async () => {
    const db = testDb();
    const { bucket, objects } = fakeBucket();
    const alices = await withPictures(db, "alice", bucket);
    const bobs = await withPictures(db, "bob", bucket);
    expect([...objects.keys()].sort()).toEqual([...alices, ...bobs].sort());
    await deleteUserData("alice", db, bucket);
    expect([...objects.keys()].sort()).toEqual([...bobs].sort());
    expect(owners(db)).toEqual(["bob"]);
  });

  it("works on a site without a picture bucket", async () => {
    const db = testDb();
    const { bucket } = fakeBucket();
    await withPictures(db, "alice", bucket);
    await withPictures(db, "bob", bucket);
    await deleteUserData("alice", db);
    expect(owners(db)).toEqual(["bob"]);
  });

  it("asks R2 for at most 1000 pictures at a time", async () => {
    const db = testDb();
    const add = db.raw.prepare(`insert into circuits (id, user_id, title, body, parts, wires, created, updated, image) values (?, 'alice', '', '{}', 0, 0, 0, 0, 1)`);
    for (let i = 0; i < 2001; i++) add.run(`c${i}`);
    const batches: string[][] = [];
    await deleteUserData("alice", db, { ...fakeBucket().bucket, delete: async (k) => void batches.push([k].flat()) });
    expect(batches.map((b) => b.length)).toEqual([1000, 1000, 1]);
    expect(new Set(batches.flat()).size).toBe(2001);
  });

  it("keeps the circuits if the pictures can't be deleted, so trying again finds them", async () => {
    const db = testDb();
    const { bucket, objects } = fakeBucket();
    await withPictures(db, "alice", bucket);
    const down: Bucket = { ...bucket, delete: async () => { throw new Error("R2 is down"); } };
    await expect(deleteUserData("alice", db, down)).rejects.toThrow("R2 is down");
    expect(owners(db)).toEqual(["alice"]);
    await deleteUserData("alice", db, bucket);
    expect(objects.size).toBe(0);
  });
});

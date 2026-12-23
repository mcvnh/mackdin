/**
 * The circuits API: each signed-in user's saved circuits. Every query is limited to the caller's
 * user id, so one user can never read or change another's circuits.
 *
 *   GET    /api/circuits                list (newest first); ?full=1 includes each circuit, for Export all
 *   POST   /api/circuits                add { circuit, title?, created? }
 *   GET    /api/circuits/:id            one circuit
 *   PUT    /api/circuits/:id            replace { circuit, base? }: 409 if `base` isn't the stored `updated`.
 *                                       With no `base`, a new id is added under that id (the browser picks
 *                                       ids, so a circuit's address /c/<id> exists before it syncs);
 *                                       `create: true` refuses to replace one that exists (409).
 *   PATCH  /api/circuits/:id            rename { title }
 *   POST   /api/circuits/:id/duplicate  copy
 *   DELETE /api/circuits/:id            remove
 *
 * Kept free of Workers types (only the small DB interface below) so tests can run it on node:sqlite.
 * Saves must fit the account limits (src/io/limits.ts); boards saved before the limits stay
 * readable, renamable and deletable.
 */
import { LIMITS, limitMessage, type LimitCode } from "../src/io/limits";
import { CIRCUIT_ID, newCircuitId } from "../src/io/circuitId";

export interface Stmt {
  bind(...values: unknown[]): Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface DB {
  prepare(sql: string): Stmt;
}

/** Largest request read at all; what is stored is limited by LIMITS.bytes. */
export const MAX_BODY = 128 * 1024;
const MAX_TITLE = 200;

/** What one account can keep, and the largest request (`body`) read from it. */
export type AccountLimits = Record<LimitCode | "body", number>;
export const STANDARD: AccountLimits = { circuits: LIMITS.circuits, parts: LIMITS.parts, components: LIMITS.components, shares: LIMITS.shares, bytes: LIMITS.bytes, body: MAX_BODY };

interface Row {
  id: string;
  title: string;
  body: string;
  parts: number;
  wires: number;
  created: number;
  updated: number;
}

export interface CircuitLike {
  title: string;
  parts: unknown[];
  wires: unknown[];
  [k: string]: unknown;
}

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const fail = (status: number, error: string) => json({ error }, status);
/** A save refused by the account limits: the code tells the app to offer Google Drive. */
export const overLimit = (code: LimitCode) => json({ error: limitMessage(code), limit: code }, 403);

/** Size as stored (UTF-8): a character can take up to 4 bytes. */
export const byteLength = (s: string) => new TextEncoder().encode(s).byteLength;
/** A limit as an SQL value: the database has no Infinity. */
export const sqlLimit = (n: number) => Math.min(n, Number.MAX_SAFE_INTEGER);

/** The limits every stored board (or share) must meet. */
export function checkBoard(c: CircuitLike, body: string, limits: AccountLimits, parts = true): Response | null {
  if (parts && c.parts.length > limits.parts) return overLimit("parts");
  if (byteLength(body) > limits.bytes) return overLimit("bytes");
  return null;
}

const info = (r: Row) => ({ id: r.id, title: r.title, created: r.created, updated: r.updated, parts: r.parts, wires: r.wires });
const full = (r: Row) => ({ id: r.id, title: r.title, created: r.created, updated: r.updated, circuit: JSON.parse(r.body) as CircuitLike });

export const cleanTitle = (t: unknown, fallback: string) => (typeof t === "string" && t.trim() ? t.trim().slice(0, MAX_TITLE) : fallback);

/** Light shape check: the app normalizes circuits fully (parseCircuit) whenever it opens one. */
export function readCircuit(c: unknown): CircuitLike | string {
  const x = c as CircuitLike;
  if (!x || typeof x !== "object" || !Array.isArray(x.parts) || !Array.isArray(x.wires)) return "Not a circuit.";
  return { ...x, title: cleanTitle(x.title, "Untitled circuit") };
}

export async function readJson(req: Request, max = MAX_BODY): Promise<Record<string, unknown> | Response> {
  const tooLarge = () => fail(413, `The circuit is too large to save (over ${max / 1024} KB).`);
  // refuse by the declared size where there is one, without reading it all
  if (Number(req.headers.get("content-length")) > max) return tooLarge();
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > max) return tooLarge();
  try {
    const d = JSON.parse(new TextDecoder().decode(bytes));
    return d && typeof d === "object" ? d : fail(400, "Expected a JSON object.");
  } catch {
    return fail(400, "Not valid JSON.");
  }
}

/** Deletes a circuit's link-preview picture (worker/circuitShares.ts) along with it. */
export interface ImageStore {
  delete(keys: string | string[]): Promise<void>;
}

export async function handleCircuits(req: Request, url: URL, db: DB, userId: string, now = Date.now, images?: ImageStore, limits = STANDARD): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, "").split("/").slice(3); // after /api/circuits
  const [id, action] = path;
  const method = req.method;

  const get = (cid: string) => db.prepare(`select * from circuits where id = ? and user_id = ?`).bind(cid, userId).first<Row>();

  const insert = async (c: CircuitLike, title: string, created: number, newId: string = newCircuitId()) => {
    const body = JSON.stringify({ ...c, title });
    const bad = checkBoard(c, body, limits);
    if (bad) return bad;
    const atLimit = async () => ((await db.prepare(`select count(*) as n from circuits where user_id = ?`).bind(userId).first<{ n: number }>())?.n ?? 0) >= limits.circuits;
    if (await atLimit()) return overLimit("circuits");
    const t = now();
    const row: Row = { id: newId, title, body, parts: c.parts.length, wires: c.wires.length, created: Math.min(created, t), updated: t };
    // ids are global: one the browser picked may (very rarely) belong to someone else's circuit.
    // The count is checked again as part of the insert, so requests sent at once can't all get in. An
    // address someone else once shared stays theirs, even deleted: old links must not show this circuit.
    const res = await db
      .prepare(`insert into circuits (id, user_id, title, body, parts, wires, created, updated) select ?, ?, ?, ?, ?, ?, ?, ?
         where (select count(*) from circuits where user_id = ?) < ?
           and not exists (select 1 from shared_addresses where id = ? and user_id is not ?)
         on conflict (id) do nothing`)
      .bind(row.id, userId, row.title, row.body, row.parts, row.wires, row.created, row.updated, userId, sqlLimit(limits.circuits), row.id, userId)
      .run();
    if (!res.meta.changes && (await atLimit())) return overLimit("circuits");
    if (!res.meta.changes) return json({ error: "That circuit address is taken.", taken: true }, 409);
    return json(full(row), 201);
  };

  if (!id) {
    if (method === "GET") {
      const withBody = url.searchParams.get("full") === "1";
      const { results } = await db
        .prepare(`select id, title, parts, wires, created, updated${withBody ? ", body" : ""} from circuits where user_id = ? order by updated desc`)
        .bind(userId)
        .all<Row>();
      return json({ circuits: withBody ? results.map(full) : results.map(info) });
    }
    if (method === "POST") {
      const d = await readJson(req, limits.body);
      if (d instanceof Response) return d;
      const c = readCircuit(d.circuit);
      if (typeof c === "string") return fail(400, c);
      const created = Number(d.created);
      return insert(c, cleanTitle(d.title, c.title), Number.isFinite(created) && created > 0 ? created : now());
    }
    return fail(405, "Method not allowed.");
  }

  if (action === "duplicate" && method === "POST") {
    const r = await get(id);
    if (!r) return fail(404, "Not found.");
    const title = cleanTitle(`${r.title} (copy)`, r.title);
    return insert(JSON.parse(r.body), title, now());
  }
  if (action) return fail(404, "Not found.");

  if (method === "GET") {
    const r = await get(id);
    return r ? json(full(r)) : fail(404, "Not found.");
  }

  if (method === "PUT") {
    const d = await readJson(req, limits.body);
    if (d instanceof Response) return d;
    const c = readCircuit(d.circuit);
    if (typeof c === "string") return fail(400, c);
    const r = await get(id);
    const base = d.base == null ? null : Number(d.base);
    if (!r) {
      // a save based on a version that's gone was deleted elsewhere: don't bring it back unasked
      if (base !== null || !CIRCUIT_ID.test(id)) return fail(404, "Not found.");
      return insert(c, c.title, now(), id);
    }
    if (d.create === true) return json({ error: "This circuit was changed somewhere else since you opened it.", current: info(r) }, 409);
    const bad = checkBoard(c, JSON.stringify(c), limits);
    if (bad) return bad;
    if (base !== null && base !== r.updated) return json({ error: "This circuit was changed somewhere else since you opened it.", current: info(r) }, 409);
    const updated = Math.max(now(), r.updated + 1);
    // the `updated = ?` condition makes the check-and-write atomic: a save that lands in between wins, this one gets 409
    const res = await db
      .prepare(`update circuits set title = ?, body = ?, parts = ?, wires = ?, updated = ? where id = ? and user_id = ? and updated = ?`)
      .bind(c.title, JSON.stringify(c), c.parts.length, c.wires.length, updated, id, userId, r.updated)
      .run();
    if (!res.meta.changes) {
      const cur = await get(id);
      return cur ? json({ error: "This circuit was changed somewhere else since you opened it.", current: info(cur) }, 409) : fail(404, "Not found.");
    }
    return json(full({ ...r, title: c.title, body: JSON.stringify(c), parts: c.parts.length, wires: c.wires.length, updated }));
  }

  if (method === "PATCH") {
    const d = await readJson(req, limits.body);
    if (d instanceof Response) return d;
    const r = await get(id);
    if (!r) return fail(404, "Not found.");
    const title = cleanTitle(d.title, r.title);
    const updated = Math.max(now(), r.updated + 1);
    const body = JSON.stringify({ ...JSON.parse(r.body), title });
    await db.prepare(`update circuits set title = ?, body = ?, updated = ? where id = ? and user_id = ?`).bind(title, body, updated, id, userId).run();
    return json(info({ ...r, title, updated }));
  }

  if (method === "DELETE") {
    const res = await db.prepare(`delete from circuits where id = ? and user_id = ?`).bind(id, userId).run();
    if (res.meta.changes && images) await images.delete(`circuits/${id}`);
    return new Response(null, { status: 204 });
  }

  return fail(405, "Method not allowed.");
}

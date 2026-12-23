/**
 * Short share links and embeds: a snapshot of a circuit under a short id, opened at /s/<id> (in the
 * editor) or /e/<id> (an embeddable viewer). Only signed-in users can make them, so every link has an
 * owner who can delete it; anyone with the link can open it.
 *
 *   POST   /api/shares            make one { circuit, description?, listed? } (signed in)
 *   GET    /api/shares            your links, newest first (signed in)
 *   GET    /api/shares/:id        open one (anyone)
 *   PUT    /api/shares/:id/image  its preview picture, made in the browser: JPEG, PNG or WebP (owner)
 *   GET    /api/shares/:id/image  the preview picture (anyone: link previews fetch it)
 *   DELETE /api/shares/:id        delete one of yours, with its picture (signed in)
 *
 * Preview pictures live in an R2 bucket (key "shares/<id>"), not in D1. Kept free of Workers types
 * (the small Bucket interface below) so tests run on node.
 */
import { LIMITS } from "../src/io/limits";
import { STANDARD, checkBoard, cleanTitle, fail, json, overLimit, readCircuit, readJson, sqlLimit, type DB } from "./circuits";

const ID_LEN = 8;
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alikes (l 1 I O 0 o)
export const SHARE_ID = /^[a-zA-Z0-9]{8}$/;

interface Row {
  id: string;
  title: string;
  body: string;
  created: number;
  description: string;
  image: number;
  listed: number;
}

/** The part of an R2 bucket used here. */
export interface Bucket {
  put(key: string, value: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream | null; httpMetadata?: { contentType?: string } } | null>;
  delete(keys: string | string[]): Promise<void>;
}

export const imageKey = (id: string) => `shares/${id}`;

/** What a picture really is, from its first bytes (never trust the declared type). */
export function imageType(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  const ascii = (i: number, n: number) => String.fromCharCode(...b.slice(i, i + n));
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  return null;
}

const cleanDescription = (d: unknown) => (typeof d === "string" ? d.replace(/\s+/g, " ").trim().slice(0, LIMITS.description) : "");

/** What a share page needs for its link preview. */
export interface ShareMeta {
  id: string;
  title: string;
  description: string;
  image: boolean;
  listed: boolean;
}

export async function shareMeta(id: string, db: DB): Promise<ShareMeta | null> {
  if (!SHARE_ID.test(id)) return null;
  const r = await db.prepare(`select id, title, description, image, listed from shares where id = ?`).bind(id).first<Row>();
  return r ? { id: r.id, title: r.title, description: r.description, image: !!r.image, listed: !!r.listed } : null;
}

/** GET /api/shares/:id/image: public, cacheable. */
export async function openShareImage(id: string, db: DB, images?: Bucket): Promise<Response> {
  if (!images || !SHARE_ID.test(id)) return fail(404, "No picture.");
  const o = await images.get(imageKey(id));
  if (!o?.body) return fail(404, "No picture.");
  // the share may have been deleted while its picture lingered: check it still exists
  if (!(await db.prepare(`select id from shares where id = ?`).bind(id).first())) return fail(404, "No picture.");
  return new Response(o.body, {
    headers: { "content-type": o.httpMetadata?.contentType ?? "image/jpeg", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" },
  });
}

export function newShareId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ID_LEN));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

/** GET /api/shares/:id: public, cacheable for a few minutes (a share never changes, but can be deleted). */
export async function openShare(id: string, db: DB): Promise<Response> {
  if (!SHARE_ID.test(id)) return fail(404, "This link doesn't exist.");
  const r = await db.prepare(`select id, title, body, created from shares where id = ?`).bind(id).first<Row>();
  if (!r) return fail(404, "This link doesn't exist or was deleted by its owner.");
  return new Response(JSON.stringify({ id: r.id, title: r.title, created: r.created, circuit: JSON.parse(r.body) }), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=300" },
  });
}

/** Everything but opening a share: needs the signed-in user. */
export async function handleShares(req: Request, url: URL, db: DB, userId: string, now = Date.now, images?: Bucket, limits = STANDARD): Promise<Response> {
  const [id, extra] = url.pathname.replace(/\/+$/, "").split("/").slice(3);
  const method = req.method;

  if (extra === "image" && id && method === "PUT") {
    const own = await db.prepare(`select id from shares where id = ? and user_id = ?`).bind(id, userId).first();
    if (!own) return fail(404, "Not found.");
    if (!images) return fail(501, "Link previews aren't set up on this site.");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > LIMITS.imageBytes) return fail(413, `The picture is over ${LIMITS.imageBytes / 1024} KB.`);
    const type = imageType(bytes);
    if (!type) return fail(400, "The picture must be a JPEG, PNG or WebP.");
    await images.put(imageKey(id), bytes.buffer as ArrayBuffer, { httpMetadata: { contentType: type } });
    await db.prepare(`update shares set image = 1 where id = ? and user_id = ?`).bind(id, userId).run();
    return new Response(null, { status: 204 });
  }
  if (extra) return fail(404, "Not found.");

  if (!id) {
    if (method === "GET") {
      const { results } = await db.prepare(`select id, title, created from shares where user_id = ? order by created desc`).bind(userId).all<Row>();
      return json({ shares: results });
    }
    if (method === "POST") {
      const d = await readJson(req, limits.body);
      if (d instanceof Response) return d;
      const c = readCircuit(d.circuit);
      if (typeof c === "string") return fail(400, c);
      const title = cleanTitle(c.title, "Untitled circuit");
      const body = JSON.stringify({ ...c, title });
      // any size of board can be shared (a Drive board too), as long as the snapshot fits
      const bad = checkBoard(c, body, limits, false);
      if (bad) return bad;
      const atLimit = async () => ((await db.prepare(`select count(*) as n from shares where user_id = ?`).bind(userId).first<{ n: number }>())?.n ?? 0) >= limits.shares;
      if (await atLimit()) return overLimit("shares");
      const created = now();
      // 56^8 ids: a clash is very unlikely, but never overwrite one. The count is checked again as part
      // of the insert, so requests sent at once can't all get in.
      for (let i = 0; i < 5; i++) {
        const sid = newShareId();
        const res = await db
          .prepare(`insert into shares (id, user_id, title, body, created, description, listed) select ?, ?, ?, ?, ?, ?, ?
             where (select count(*) from shares where user_id = ?) < ? on conflict (id) do nothing`)
          .bind(sid, userId, title, body, created, cleanDescription(d.description), d.listed === true ? 1 : 0, userId, sqlLimit(limits.shares))
          .run();
        if (res.meta.changes) return json({ id: sid, title, created }, 201);
        if (await atLimit()) return overLimit("shares");
      }
      return fail(500, "Couldn't make a link. Try again.");
    }
    return fail(405, "Method not allowed.");
  }

  if (method === "DELETE") {
    const res = await db.prepare(`delete from shares where id = ? and user_id = ?`).bind(id, userId).run();
    if (res.meta.changes && images) await images.delete(imageKey(id));
    return new Response(null, { status: 204 });
  }
  return fail(405, "Method not allowed.");
}

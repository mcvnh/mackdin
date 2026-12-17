/**
 * Short share links and embeds: a snapshot of a circuit under a short id, opened at /s/<id> (in the
 * editor) or /e/<id> (an embeddable viewer). Only signed-in users can make them, so every link has an
 * owner who can delete it; anyone with the link can open it.
 *
 *   POST   /api/shares       make one { circuit } (signed in)
 *   GET    /api/shares       your links, newest first (signed in)
 *   GET    /api/shares/:id   open one (anyone)
 *   DELETE /api/shares/:id   delete one of yours (signed in)
 */
import { LIMITS } from "../src/io/limits";
import { checkBoard, cleanTitle, fail, json, overLimit, readCircuit, readJson, type DB } from "./circuits";

const ID_LEN = 8;
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alikes (l 1 I O 0 o)
export const SHARE_ID = /^[a-zA-Z0-9]{8}$/;

interface Row {
  id: string;
  title: string;
  body: string;
  created: number;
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
export async function handleShares(req: Request, url: URL, db: DB, userId: string, now = Date.now): Promise<Response> {
  const [id, extra] = url.pathname.replace(/\/+$/, "").split("/").slice(3);
  if (extra) return fail(404, "Not found.");
  const method = req.method;

  if (!id) {
    if (method === "GET") {
      const { results } = await db.prepare(`select id, title, created from shares where user_id = ? order by created desc`).bind(userId).all<Row>();
      return json({ shares: results });
    }
    if (method === "POST") {
      const d = await readJson(req);
      if (d instanceof Response) return d;
      const c = readCircuit(d.circuit);
      if (typeof c === "string") return fail(400, c);
      const title = cleanTitle(c.title, "Untitled circuit");
      const body = JSON.stringify({ ...c, title });
      // any size of board can be shared (a Drive board too), as long as the snapshot fits
      const bad = checkBoard(c, body, false);
      if (bad) return bad;
      const count = await db.prepare(`select count(*) as n from shares where user_id = ?`).bind(userId).first<{ n: number }>();
      if ((count?.n ?? 0) >= LIMITS.shares) return overLimit("shares");
      const created = now();
      // 56^8 ids: a clash is very unlikely, but never overwrite one
      for (let i = 0; i < 5; i++) {
        const sid = newShareId();
        const res = await db
          .prepare(`insert into shares (id, user_id, title, body, created) values (?, ?, ?, ?, ?) on conflict (id) do nothing`)
          .bind(sid, userId, title, body, created)
          .run();
        if (res.meta.changes) return json({ id: sid, title, created }, 201);
      }
      return fail(500, "Couldn't make a link. Try again.");
    }
    return fail(405, "Method not allowed.");
  }

  if (method === "DELETE") {
    await db.prepare(`delete from shares where id = ? and user_id = ?`).bind(id, userId).run();
    return new Response(null, { status: 204 });
  }
  return fail(405, "Method not allowed.");
}

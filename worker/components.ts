/**
 * My components in the signed-in user's account: the newest version of each, so they follow the user
 * to other devices. Every query is limited to the caller's user id.
 *
 *   GET    /api/components       all of them
 *   PUT    /api/components/:id   store { component } unless the account already has a newer version
 *   DELETE /api/components/:id   remove
 *
 * Definitions are checked fully by the app (parseComponents) whenever it loads them; this only checks
 * their shape and size.
 */
import { STANDARD, byteLength, fail, json, overLimit, readJson, sqlLimit, type DB } from "./circuits";



interface Row {
  id: string;
  rev: number;
  body: string;
}

const ID = /^[\w-]{1,64}$/;

export async function handleComponents(req: Request, url: URL, db: DB, userId: string, now = Date.now, limits = STANDARD): Promise<Response> {
  const [id, extra] = url.pathname.replace(/\/+$/, "").split("/").slice(3);
  const method = req.method;
  if (extra) return fail(404, "Not found.");

  if (!id) {
    if (method !== "GET") return fail(405, "Method not allowed.");
    const { results } = await db.prepare(`select body from components where user_id = ? order by name`).bind(userId).all<Row>();
    return json({ components: results.map((r) => JSON.parse(r.body)) });
  }
  if (!ID.test(id)) return fail(404, "Not found.");

  if (method === "PUT") {
    const d = await readJson(req, limits.body);
    if (d instanceof Response) return d;
    const c = d.component as { id?: unknown; rev?: unknown; name?: unknown } | undefined;
    const rev = Number(c?.rev);
    if (!c || typeof c !== "object" || c.id !== id || !Number.isInteger(rev) || rev < 1) return fail(400, "Not a component.");
    const name = typeof c.name === "string" ? c.name.slice(0, 80) : "Component";
    const cur = await db.prepare(`select id, rev, body from components where user_id = ? and id = ?`).bind(userId, id).first<Row>();
    if (cur && cur.rev > rev) return json({ component: JSON.parse(cur.body) });
    const body = JSON.stringify(c);
    if (byteLength(body) > limits.bytes) return overLimit("bytes");
    if (!cur) {
      const count = await db.prepare(`select count(*) as n from components where user_id = ?`).bind(userId).first<{ n: number }>();
      if ((count?.n ?? 0) >= limits.components) return overLimit("components");
    }
    // only replace an older (or the same) version, even if another save lands in between; the count is
    // checked again here, so new ones sent at once can't all get in
    await db
      .prepare(
        `insert into components (user_id, id, rev, name, body, updated) select ?, ?, ?, ?, ?, ?
         where (select count(*) from components where user_id = ? and id <> ?) < ? or exists (select 1 from components where user_id = ? and id = ?)
         on conflict (user_id, id) do update set rev = excluded.rev, name = excluded.name, body = excluded.body, updated = excluded.updated
         where excluded.rev >= components.rev`,
      )
      .bind(userId, id, rev, name, body, now(), userId, id, sqlLimit(limits.components), userId, id)
      .run();
    const stored = await db.prepare(`select body from components where user_id = ? and id = ?`).bind(userId, id).first<Row>();
    return stored ? json({ component: JSON.parse(stored.body) }) : overLimit("components");
  }

  if (method === "DELETE") {
    await db.prepare(`delete from components where user_id = ? and id = ?`).bind(userId, id).run();
    return new Response(null, { status: 204 });
  }
  return fail(405, "Method not allowed.");
}

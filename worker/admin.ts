/**
 * The owner's dashboard (/admin, src/admin/): what every account keeps, and the means to clean it up.
 * Only accounts without limits (UNLIMITED_EMAILS, worker/unlimited.ts) can use it. To anyone else,
 * signed in or not, these addresses answer exactly like ones that don't exist.
 *
 *   GET    /api/admin/overview             totals, the last 30 days, and which optional parts are set up
 *   GET    /api/admin/users                accounts; ?sort=new|seen|boards|storage
 *   POST   /api/admin/users/:id/signout    end all of an account's sessions
 *   DELETE /api/admin/users/:id            delete an account and everything in it (never an unlimited one)
 *   GET    /api/admin/circuits             saved boards; ?sort=new|size
 *   PATCH  /api/admin/circuits/:id         { shared: false } stops sharing, { listed: false } hides from search engines
 *   DELETE /api/admin/circuits/:id
 *   GET    /api/admin/shares               snapshot links; ?sort=new|size
 *   PATCH  /api/admin/shares/:id           { listed: false }
 *   DELETE /api/admin/shares/:id
 *   GET    /api/admin/components           ?sort=new|size
 *   DELETE /api/admin/components/:user/:id
 *   GET    /api/admin/requests             feature requests, with who made them; ?sort=new|top&status=
 *   PATCH  /api/admin/requests/:id         { status }
 *   DELETE /api/admin/requests/:id
 *   GET    /api/admin/posts                blog posts; ?sort=new|old|title&level=&hidden=0|1
 *   PATCH  /api/admin/posts/:slug          { hidden } takes a post down, or puts it back
 *   DELETE /api/admin/posts/:slug          the post, what it was made from, and its pictures
 *
 * Every list takes ?q= (search), ?user= (one account's) and ?offset=, and answers { items, total }.
 * What a board or component contains is never returned, nor are IP addresses, tokens or browsers: the
 * dashboard shows titles and sizes, and opens only what its owner has shared.
 */
import { PLACES, type Place } from "../src/io/boardPlaces";
import { deleteUserData } from "./accountCleanup";
import { circuitImageKey } from "./circuitShares";
import { fail, json, readJson, type DB } from "./circuits";
import { STATUSES } from "./requests";
import { assetsPath } from "./blogPages.ts";
import { imageKey, type Bucket } from "./shares";
import { isUnlimited } from "./unlimited";

export const PAGE = 50;
const DAY = 24 * 60 * 60 * 1000;
export const CHART_DAYS = 30;

export interface AdminOptions {
  /** the UNLIMITED_EMAILS secret */
  unlimited: string | undefined;
  /** the site's own origin: writes from any other are refused */
  origin: string;
  images?: Bucket;
  /** which optional parts of the site are set up, for the overview */
  site?: Record<string, unknown>;
  /** drops the cached public copies of a board, link or blog post that changed */
  purge?: (kind: "circuits" | "shares" | "posts", id: string) => void;
  now?: () => number;
}

export interface AdminUser {
  id: string;
  email: string;
  emailVerified: boolean;
}

const notFound = () => fail(404, "Not found.");
const gone = () => fail(404, "That no longer exists.");
const done = () => new Response(null, { status: 204 });

/** What a list can be sorted by: only these reach the SQL. */
const pick = (sorts: Record<string, string>, asked: string | null) => (asked && Object.hasOwn(sorts, asked) ? sorts[asked] : Object.values(sorts)[0]);

/** The where clause for ?q= and ?user=. instr rather than like: D1 refuses like patterns over 50 bytes. */
function filters(url: URL, columns: string[], userColumn: string) {
  const where: string[] = [];
  const args: unknown[] = [];
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
  if (q) {
    where.push(`(${columns.map((c) => `instr(lower(${c}), lower(?)) > 0`).join(" or ")})`);
    args.push(...columns.map(() => q));
  }
  const user = url.searchParams.get("user");
  if (user) {
    where.push(`${userColumn} = ?`);
    args.push(user);
  }
  return { where, args, sql: () => (where.length ? `where ${where.join(" and ")}` : "") };
}

export async function handleAdmin(req: Request, url: URL, db: DB, me: AdminUser | null, opts: AdminOptions): Promise<Response> {
  if (!me || !isUnlimited(me, opts.unlimited)) return notFound();
  const method = req.method;
  const origin = req.headers.get("origin");
  if (method !== "GET" && origin && origin !== opts.origin) return fail(403, "Forbidden.");

  const [area, id, extra, more] = url.pathname.replace(/\/+$/, "").split("/").slice(3).map(decode);
  if (more !== undefined) return notFound();
  const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset"))) || 0);
  const sort = url.searchParams.get("sort");
  const count = async (sql: string, args: unknown[]) => (await db.prepare(sql).bind(...args).first<{ n: number }>())?.n ?? 0;

  if (area === "overview" && !id) return method === "GET" ? overview(db, opts) : fail(405, "Method not allowed.");

  if (area === "users") {
    if (!id) {
      if (method !== "GET") return fail(405, "Method not allowed.");
      const f = filters(url, ["u.name", "u.email"], "u.id");
      const stored = (t: string) => `(select coalesce(sum(length(x.body)), 0) from ${t} x where x.user_id = u.id)`;
      const n = (t: string) => `(select count(*) from ${t} x where x.user_id = u.id)`;
      const seen = `(select max(s."updatedAt") from "session" s where s."userId" = u.id)`;
      const storage = `(${stored("circuits")} + ${stored("shares")} + ${stored("components")})`;
      const order = pick({ new: `u."createdAt" desc`, seen: `${seen} desc`, boards: `${n("circuits")} desc`, storage: `${storage} desc` }, sort);
      // pick the page's accounts first, so what each one keeps is only counted for those
      const { results } = await db
        .prepare(
          `with page as (select u.* from "user" u ${f.sql()} order by ${order}, u.id limit ${PAGE} offset ?)
           select u.id, u.name, u.email, u."emailVerified" as verified, u."createdAt" as created, ${seen} as seen,
             (select group_concat(distinct a."providerId") from "account" a where a."userId" = u.id) as providers,
             (select count(*) from "session" s where s."userId" = u.id) as sessions,
             ${n("circuits")} as circuits, ${n("shares")} as shares, ${n("components")} as components, ${n("requests")} as requests, ${storage} as bytes
           from page u order by ${order}, u.id`,
        )
        .bind(...f.args, offset)
        .all<{ id: string; email: string; verified: number; providers: string | null; created: string; seen: string | null }>();
      return json({
        items: results.map(({ verified, ...u }) => ({
          ...u,
          created: Date.parse(u.created),
          seen: u.seen ? Date.parse(u.seen) : null,
          providers: u.providers?.split(",") ?? [],
          unlimited: isUnlimited({ email: u.email, emailVerified: !!verified }, opts.unlimited),
          me: u.id === me.id,
        })),
        total: await count(`select count(*) as n from "user" u ${f.sql()}`, f.args),
      });
    }
    const u = await db.prepare(`select id, email, "emailVerified" as verified from "user" where id = ?`).bind(id).first<{ id: string; email: string; verified: number }>();
    if (extra === "signout" && method === "POST") {
      if (!u) return gone();
      await db.prepare(`delete from "session" where "userId" = ?`).bind(id).run();
      return done();
    }
    if (extra !== undefined) return notFound();
    if (method !== "DELETE") return fail(405, "Method not allowed.");
    if (!u) return gone();
    if (u.id === me.id || isUnlimited({ email: u.email, emailVerified: !!u.verified }, opts.unlimited))
      return fail(403, "An account without limits can't be deleted here. Take its email out of UNLIMITED_EMAILS first.");
    // sessions first, so nothing new is saved while the rest goes; what's left goes with the user row (foreign keys)
    await db.prepare(`delete from "session" where "userId" = ?`).bind(id).run();
    await deleteUserData(id, db, opts.images);
    await db.prepare(`delete from "user" where id = ?`).bind(id).run();
    return done();
  }

  if (area === "circuits" || area === "shares") {
    const table = area;
    const board = table === "circuits";
    if (!id) {
      if (method !== "GET") return fail(405, "Method not allowed.");
      const f = filters(url, ["c.title", "c.description", "c.id", "u.email"], "c.user_id");
      if (url.searchParams.get("public") === "1" && board) f.where.push("c.shared = 1");
      const time = board ? "updated" : "created";
      const order = pick({ new: `c.${time} desc`, size: "length(c.body) desc" }, sort);
      const from = `from ${table} c join "user" u on u.id = c.user_id ${f.sql()}`;
      const { results } = await db
        .prepare(
          `select c.id, c.title, c.description, c.listed, c.image, c.created, c.${time} as updated, length(c.body) as bytes, ${board ? "c.shared, c.parts," : "1 as shared, null as parts,"}
             c.user_id as userId, u.email ${from} order by ${order}, c.id limit ${PAGE} offset ?`,
        )
        .bind(...f.args, offset)
        .all<{ listed: number; image: number; shared: number }>();
      return json({
        items: results.map((r) => ({ ...r, listed: !!r.listed, image: !!r.image, shared: !!r.shared })),
        total: await count(`select count(*) as n ${from}`, f.args),
      });
    }
    if (extra !== undefined) return notFound();
    if (method === "PATCH") {
      const d = await readJson(req);
      if (d instanceof Response) return d;
      // only ever less public: sharing something is its owner's choice
      const set = [d.listed === false && "listed = 0", board && d.shared === false && "shared = 0"].filter(Boolean);
      if (!set.length) return fail(400, "Nothing to change.");
      const res = await db.prepare(`update ${table} set ${set.join(", ")} where id = ?`).bind(id).run();
      if (!res.meta.changes) return gone();
      opts.purge?.(table, id);
      return done();
    }
    if (method === "DELETE") {
      const res = await db.prepare(`delete from ${table} where id = ?`).bind(id).run();
      if (!res.meta.changes) return gone();
      await opts.images?.delete(board ? circuitImageKey(id) : imageKey(id));
      opts.purge?.(table, id);
      return done();
    }
    return fail(405, "Method not allowed.");
  }

  if (area === "components") {
    if (!id) {
      if (method !== "GET") return fail(405, "Method not allowed.");
      const f = filters(url, ["c.name", "u.email"], "c.user_id");
      const order = pick({ new: "c.updated desc", size: "length(c.body) desc" }, sort);
      const from = `from components c join "user" u on u.id = c.user_id ${f.sql()}`;
      const { results } = await db
        .prepare(`select c.id, c.name as title, c.rev, c.updated, length(c.body) as bytes, c.user_id as userId, u.email ${from} order by ${order}, c.user_id, c.id limit ${PAGE} offset ?`)
        .bind(...f.args, offset)
        .all();
      return json({ items: results, total: await count(`select count(*) as n ${from}`, f.args) });
    }
    if (extra === undefined) return notFound();
    if (method !== "DELETE") return fail(405, "Method not allowed.");
    const res = await db.prepare(`delete from components where user_id = ? and id = ?`).bind(id, extra).run();
    return res.meta.changes ? done() : gone();
  }

  if (area === "requests") {
    if (!id) {
      if (method !== "GET") return fail(405, "Method not allowed.");
      const f = filters(url, ["r.title", "r.body", "u.email"], "r.user_id");
      const status = url.searchParams.get("status");
      if (status) {
        f.where.push("r.status = ?");
        f.args.push(status);
      }
      const votes = (v: number) => `(select count(*) from request_votes v where v.request_id = r.id and v.value = ${v})`;
      const order = pick({ new: "r.created desc", top: `${votes(1)} - ${votes(-1)} desc, r.created desc` }, sort);
      const from = `from requests r join "user" u on u.id = r.user_id ${f.sql()}`;
      const { results } = await db
        .prepare(`select r.id, r.title, r.body, r.status, r.created, ${votes(1)} as up, ${votes(-1)} as down, r.user_id as userId, u.email ${from} order by ${order}, r.id limit ${PAGE} offset ?`)
        .bind(...f.args, offset)
        .all();
      return json({ items: results, total: await count(`select count(*) as n ${from}`, f.args) });
    }
    if (extra !== undefined) return notFound();
    if (method === "PATCH") {
      const d = await readJson(req);
      if (d instanceof Response) return d;
      if (!STATUSES.includes(d.status as (typeof STATUSES)[number])) return fail(400, `A status is one of ${STATUSES.join(", ")}.`);
      const res = await db.prepare(`update requests set status = ? where id = ?`).bind(d.status, id).run();
      return res.meta.changes ? done() : gone();
    }
    if (method === "DELETE") {
      await db.prepare(`delete from request_votes where request_id = ?`).bind(id).run();
      const res = await db.prepare(`delete from requests where id = ?`).bind(id).run();
      return res.meta.changes ? done() : gone();
    }
    return fail(405, "Method not allowed.");
  }

  // only what readers may see changes here: the text is written, reviewed and published with `pnpm blog`
  if (area === "posts") {
    if (!id) {
      if (method !== "GET") return fail(405, "Method not allowed.");
      const f = filters(url, ["p.title", "p.description", "p.slug"], "null");
      for (const k of ["level", "hidden"]) {
        const v = url.searchParams.get(k);
        if (!v) continue;
        f.where.push(`p.${k} = ?`);
        f.args.push(k === "hidden" ? Number(v) : v);
      }
      const order = pick({ new: "p.date desc", old: "p.date", title: "lower(p.title)" }, sort);
      const from = `from blog_posts p ${f.sql()}`;
      const { results } = await db
        .prepare(`select p.slug as id, p.title, p.description, p.level, p.date, p.minutes, p.hidden ${from} order by ${order}, p.slug limit ${PAGE} offset ?`)
        .bind(...f.args, offset)
        .all<{ hidden: number }>();
      return json({ items: results.map((r) => ({ ...r, hidden: !!r.hidden })), total: await count(`select count(*) as n ${from}`, f.args) });
    }
    if (extra !== undefined) return notFound();
    if (method === "PATCH") {
      const d = await readJson(req);
      if (d instanceof Response) return d;
      if (typeof d.hidden !== "boolean") return fail(400, "Nothing to change.");
      const res = await db.prepare(`update blog_posts set hidden = ? where slug = ?`).bind(d.hidden ? 1 : 0, id).run();
      if (!res.meta.changes) return gone();
      opts.purge?.("posts", id);
      return done();
    }
    if (method === "DELETE") {
      const { results } = await db.prepare(`select name, version from blog_files where slug = ? and content is null`).bind(id).all<{ name: string; version: string }>();
      const res = await db.prepare(`delete from blog_posts where slug = ?`).bind(id).run();
      if (!res.meta.changes) return gone();
      await db.prepare(`delete from blog_files where slug = ?`).bind(id).run();
      if (results.length) await opts.images?.delete(results.map((f) => `${assetsPath({ slug: id, version: f.version })}/${f.name}`));
      opts.purge?.("posts", id);
      return done();
    }
    return fail(405, "Method not allowed.");
  }
  return notFound();
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

async function overview(db: DB, opts: AdminOptions): Promise<Response> {
  const now = (opts.now ?? Date.now)();
  // whole days (UTC), today included
  const since = Math.floor(now / DAY) * DAY - (CHART_DAYS - 1) * DAY;
  const totals = await db
    .prepare(
      `select (select count(*) from "user") as users,
         (select count(distinct "userId") from "session" where "updatedAt" >= ?) as active,
         (select count(*) from circuits) as circuits,
         (select count(*) from circuits where shared = 1) as shared,
         (select count(*) from shares) as shares,
         (select count(*) from components) as components,
         (select count(*) from requests) as requests,
         (select count(*) from requests where status = 'open') as openRequests,
         (select count(*) from blog_posts) as posts,
         (select count(*) from blog_posts where hidden = 1) as hiddenPosts,
         (select coalesce(sum(length(body)), 0) from circuits) + (select coalesce(sum(length(body)), 0) from shares) + (select coalesce(sum(length(body)), 0) from components) as bytes`,
    )
    .bind(new Date(now - 7 * DAY).toISOString())
    .first();
  const perDay = async (sql: string, from: unknown) => {
    const { results } = await db.prepare(sql).bind(from).all<{ day: string; n: number }>();
    const byDay = new Map(results.map((r) => [r.day, r.n]));
    return Array.from({ length: CHART_DAYS }, (_, i) => byDay.get(new Date(since + i * DAY).toISOString().slice(0, 10)) ?? 0);
  };
  const byMs = (t: string) => `select date(created / 1000, 'unixepoch') as day, count(*) as n from ${t} where created >= ? group by day`;
  const { results: places } = await db.prepare(`select place, sum(n) as n from board_counts group by place`).all<{ place: Place; n: number }>();
  const outside = Object.fromEntries(PLACES.map((p) => [p, places.find((r) => r.place === p)?.n ?? 0]));
  return json({
    totals: { ...totals, outside },
    since,
    // Better Auth keeps its times as ISO text, the app's own tables as milliseconds
    perDay: {
      users: await perDay(`select substr("createdAt", 1, 10) as day, count(*) as n from "user" where "createdAt" >= ? group by day`, new Date(since).toISOString()),
      circuits: await perDay(byMs("circuits"), since),
      shares: await perDay(byMs("shares"), since),
      // boards from before the count began have no day ('')
      outside: await perDay(`select day, sum(n) as n from board_counts where day >= ? group by day`, new Date(since).toISOString().slice(0, 10)),
    },
    site: opts.site ?? {},
  });
}

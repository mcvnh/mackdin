/**
 * Feature requests: signed-in users suggest features, list everyone's suggestions, and vote each one
 * up or down (one vote per user per request). New requests are checked with Google reCAPTCHA
 * (invisible v2) when the site has a secret for it.
 *
 *   GET    /api/requests?sort=top|new  every request with its votes and your own vote (signed in)
 *   GET    /api/requests/:id           one request, for its details page (signed in)
 *   POST   /api/requests               make one { title, body?, captcha? } (signed in)
 *   POST   /api/requests/:id/vote      { value: 1 | -1 | 0 } (0 takes your vote back)
 *   DELETE /api/requests/:id           delete one of yours, with its votes
 *
 * Anti-spam: each user can have one open request at a time (until it is planned, done or declined,
 * or they delete it) and make at most 5 a day.
 *
 * Authors' names and emails are never returned: a request shows only whether it is yours.
 * Kept free of Workers types (the DB interface from circuits.ts) so tests run on node.
 */
import { LIMITS } from "../src/io/limits";
import { fail, json, readJson, type DB } from "./circuits";

/** Checks a reCAPTCHA token; true when it passes. Injected so tests don't call Google. */
export type CaptchaCheck = (token: string) => Promise<boolean>;

const DAY = 24 * 60 * 60 * 1000;
const MAX_LIST = 500;
export const STATUSES = ["open", "planned", "done", "declined"] as const;

interface Row {
  id: string;
  title: string;
  body: string;
  status: string;
  created: number;
  mine: number;
  up: number;
  down: number;
  my: number;
}

const oneLine = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");
// keep the writer's paragraphs, but no runs of blank lines or trailing spaces
const text = (s: unknown, max: number) =>
  typeof s === "string" ? s.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, max) : "";

const out = (r: Row) => ({
  id: r.id,
  title: r.title,
  body: r.body,
  status: r.status,
  created: r.created,
  up: r.up,
  down: r.down,
  score: r.up - r.down,
  myVote: r.my,
  mine: !!r.mine,
});

/** Verifies a token with Google. The remote IP is optional; we don't send it. */
export function googleCaptcha(secret: string, fetcher: typeof fetch = fetch): CaptchaCheck {
  return async (token) => {
    if (!token) return false;
    try {
      const res = await fetcher("https://www.google.com/recaptcha/api/siteverify", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ secret, response: token }),
      });
      const d = (await res.json()) as { success?: boolean };
      return d.success === true;
    } catch {
      return false;
    }
  };
}

const dailyLimit = () => fail(429, `You can make ${LIMITS.requestsPerDay} requests a day. Try again tomorrow.`);

const SELECT = `select r.id, r.title, r.body, r.status, r.created, (r.user_id = ?) as mine,
    coalesce(sum(case when v.value = 1 then 1 else 0 end), 0) as up,
    coalesce(sum(case when v.value = -1 then 1 else 0 end), 0) as down,
    coalesce(max(case when v.user_id = ? then v.value end), 0) as my
  from requests r left join request_votes v on v.request_id = r.id`;

export async function handleRequests(req: Request, url: URL, db: DB, userId: string, captcha: CaptchaCheck | null, now = Date.now): Promise<Response> {
  const [id, extra] = url.pathname.replace(/\/+$/, "").split("/").slice(3);
  const method = req.method;

  if (!id) {
    if (method === "GET") {
      const order = url.searchParams.get("sort") === "new" ? "r.created desc" : "(up - down) desc, up desc, r.created desc";
      const { results } = await db.prepare(`${SELECT} group by r.id order by ${order} limit ${MAX_LIST}`).bind(userId, userId).all<Row>();
      return json({ requests: results.map(out) });
    }
    if (method === "POST") {
      const d = await readJson(req);
      if (d instanceof Response) return d;
      const title = oneLine(d.title, LIMITS.requestTitle);
      const body = text(d.body, LIMITS.requestBody);
      if (title.length < 4) return fail(400, "Give your request a short title.");
      const open = await db
        .prepare(`select id, title from requests where user_id = ? and status = 'open' order by created desc limit ?`)
        .bind(userId, LIMITS.openRequests)
        .all<{ id: string; title: string }>();
      if (open.results.length >= LIMITS.openRequests) {
        const o = open.results[0];
        return json({ error: `You already have an open request, “${o.title}”. You can make another once it's planned, done or declined, or if you delete it.`, open: o.id }, 409);
      }
      if (captcha && !(await captcha(typeof d.captcha === "string" ? d.captcha : ""))) return fail(400, "The reCAPTCHA check failed. Try again.");
      const t = now();
      const recent = await db.prepare(`select count(*) as n from request_posts where user_id = ? and created > ?`).bind(userId, t - DAY).first<{ n: number }>();
      if ((recent?.n ?? 0) >= LIMITS.requestsPerDay) return dailyLimit();
      // older entries are no longer needed for the limit
      await db.prepare(`delete from request_posts where user_id = ? and created <= ?`).bind(userId, t - DAY).run();
      // both limits are checked again as part of the inserts, so requests sent at once can't all get in
      const post = await db
        .prepare(`insert into request_posts (user_id, created) select ?, ? where (select count(*) from request_posts where user_id = ?) < ?`)
        .bind(userId, t, userId, LIMITS.requestsPerDay)
        .run();
      if (!post.meta.changes) return dailyLimit();
      const rid = crypto.randomUUID();
      const made = await db
        .prepare(`insert into requests (id, user_id, title, body, created) select ?, ?, ?, ?, ? where (select count(*) from requests where user_id = ? and status = 'open') < ?`)
        .bind(rid, userId, title, body, t, userId, LIMITS.openRequests)
        .run();
      if (!made.meta.changes) return fail(409, "You already have an open request.");
      // your own request starts with your up vote
      await db.prepare(`insert into request_votes (request_id, user_id, value) values (?, ?, 1)`).bind(rid, userId).run();
      return json(out({ id: rid, title, body, status: "open", created: t, mine: 1, up: 1, down: 0, my: 1 }), 201);
    }
    return fail(405, "Method not allowed.");
  }

  if (extra === "vote" && method === "POST") {
    const d = await readJson(req);
    if (d instanceof Response) return d;
    const value = d.value;
    if (value !== 1 && value !== -1 && value !== 0) return fail(400, "A vote is 1, -1 or 0.");
    if (!(await db.prepare(`select id from requests where id = ?`).bind(id).first())) return fail(404, "That request was deleted.");
    if (value === 0) await db.prepare(`delete from request_votes where request_id = ? and user_id = ?`).bind(id, userId).run();
    else
      await db
        .prepare(`insert into request_votes (request_id, user_id, value) values (?, ?, ?) on conflict (request_id, user_id) do update set value = excluded.value`)
        .bind(id, userId, value)
        .run();
    const v = await db
      .prepare(
        `select coalesce(sum(case when value = 1 then 1 else 0 end), 0) as up, coalesce(sum(case when value = -1 then 1 else 0 end), 0) as down from request_votes where request_id = ?`,
      )
      .bind(id)
      .first<{ up: number; down: number }>();
    const up = v?.up ?? 0;
    const down = v?.down ?? 0;
    return json({ id, up, down, score: up - down, myVote: value });
  }
  if (extra) return fail(404, "Not found.");

  if (method === "GET") {
    const r = await db.prepare(`${SELECT} where r.id = ? group by r.id`).bind(userId, userId, id).first<Row>();
    return r ? json(out(r)) : fail(404, "This request doesn't exist or was deleted.");
  }
  if (method === "DELETE") {
    await db.prepare(`delete from request_votes where request_id = (select id from requests where id = ? and user_id = ?)`).bind(id, userId).run();
    await db.prepare(`delete from requests where id = ? and user_id = ?`).bind(id, userId).run();
    return new Response(null, { status: 204 });
  }
  return fail(405, "Method not allowed.");
}

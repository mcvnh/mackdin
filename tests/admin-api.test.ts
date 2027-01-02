/** The owner's dashboard API (worker/admin.ts): who gets in, and what each action touches. */
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { CHART_DAYS, PAGE, handleAdmin, type AdminUser } from "../worker/admin";
import { handleBoardCount } from "../worker/boardCounts";
import type { DB, Stmt } from "../worker/circuits";

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 23, 12);
const SITE = "https://oc.test";

let raw: DatabaseSync;
let db: DB;
let deleted: string[];
let purged: string[];

const user = (id: string, emailVerified = true): AdminUser => ({ id, email: `${id}@test`, emailVerified });

async function call(who: AdminUser | null, method: string, path: string, body?: unknown, origin?: string, unlimited: string | undefined = "Owner@test, second@test") {
  const url = new URL(`${SITE}/api/admin${path}`);
  const req = new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: origin ? { origin } : undefined });
  const res = await handleAdmin(req, url, db, who, {
    unlimited,
    origin: SITE,
    images: { put: async () => {}, get: async () => null, delete: async (k) => void deleted.push(...[k].flat()) },
    purge: (kind, id) => purged.push(`${kind}/${id}`),
    now: () => NOW,
  });
  return { status: res.status, data: res.status === 204 ? null : await res.json() };
}
const owner = (method: string, path: string, body?: unknown, origin?: string) => call(user("owner"), method, path, body, origin);
const ids = (r: { data: { items: { id: string }[] } }) => r.data.items.map((x) => x.id);
const count = (table: string, where = "1") => (raw.prepare(`select count(*) as n from "${table}" where ${where}`).get() as { n: number }).n;

beforeEach(() => {
  raw = new DatabaseSync(":memory:");
  raw.exec("pragma foreign_keys = on");
  for (const f of readdirSync("migrations").sort()) raw.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []): Stmt => ({
    bind: (...v) => stmt(sql, v),
    first: async <T,>() => (raw.prepare(sql).get(...(args as never[])) as T) ?? null,
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...(args as never[])).changes) } }),
  });
  db = { prepare: (sql) => stmt(sql) };
  deleted = [];
  purged = [];
  ["owner", "second", "alice", "bob"].forEach((u, i) => {
    const t = new Date(NOW - (40 - i * 13) * DAY).toISOString(); // 40, 27, 14 and 1 days ago
    raw.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(u, u, `${u}@test`, t, t);
    raw.prepare(`insert into "session" (id, expiresAt, token, createdAt, updatedAt, ipAddress, userAgent, userId) values (?, ?, ?, ?, ?, '9.9.9.9', 'Secret Browser', ?)`).run(`s-${u}`, t, `token-${u}`, t, t, u);
  });
  const board = raw.prepare(`insert into circuits (id, user_id, title, body, parts, wires, created, updated, shared, listed, image) values (?, ?, ?, ?, 2, 1, ?, ?, ?, ?, ?)`);
  board.run("board-a", "alice", "RC filter 100%", '{"secret":"private contents"}', NOW - DAY, NOW - DAY, 1, 1, 1);
  board.run("board-b", "bob", "Blinker", "{}", NOW, NOW, 0, 0, 0);
  raw.prepare(`insert into shares (id, user_id, title, body, created, listed, image) values ('shareAAA', 'alice', 'Snapshot', '{}', ?, 1, 1)`).run(NOW);
  raw.prepare(`insert into components (user_id, id, rev, name, body, updated) values ('alice', 'c1', 1, 'Amp', '{}', 5), ('bob', 'c1', 1, 'Amp too', '{}', 6)`).run();
  raw.prepare(`insert into requests (id, user_id, title, body, created) values ('r1', 'alice', 'Dark mode', '', 1), ('r2', 'bob', 'Export', '', 2)`).run();
  const post = raw.prepare(`insert into blog_posts (slug, title, description, level, date, minutes, cover_alt, version, html) values (?, ?, 'About it', ?, ?, 7, 'A circuit', '0123456789abcdef', '<p>Text</p>')`);
  post.run("led", "LED resistor", "beginner", "2026-12-23");
  post.run("filter", "Active filter", "advanced", "2026-12-20");
  raw.prepare(`insert into blog_files (slug, name, version, content) values ('led', 'post.md', '0123456789abcdef', 'text'), ('led', 'cover.png', '0123456789abcdef', null), ('led', 'images/a.png', '0123456789abcdef', null), ('filter', 'cover.png', '0123456789abcdef', null)`).run();
  raw.prepare(`insert into request_votes (request_id, user_id, value) values ('r1', 'alice', 1), ('r1', 'bob', 1), ('r2', 'bob', 1)`).run();
});

describe("who can use the dashboard", () => {
  it("doesn't exist for anyone but a verified unlimited account, whatever they ask for", async () => {
    const nothing = { status: 404, data: { error: "Not found." } };
    for (const who of [null, user("alice"), user("owner", false)])
      for (const [method, path, body] of [
        ["GET", "/overview"],
        ["GET", "/users"],
        ["GET", "/circuits"],
        ["POST", "/users/bob/signout"],
        ["DELETE", "/users/bob"],
        ["DELETE", "/circuits/board-b"],
        ["PATCH", "/requests/r1", { status: "done" }],
        ["GET", "/posts"],
        ["PATCH", "/posts/led", { hidden: true }],
        ["DELETE", "/posts/led"],
        ["GET", "/no-such-page"],
      ] as const)
        expect(await call(who, method, path, body, "https://evil.test")).toEqual(nothing);
    expect(await call(user("owner"), "GET", "/users", undefined, undefined, "")).toEqual(nothing);
    expect([count("user"), count("circuits"), count("session"), count("blog_posts", "hidden = 0")]).toEqual([4, 2, 4, 2]);
    expect((await owner("GET", "/overview")).status).toBe(200);
  });

  it("refuses writes from other sites", async () => {
    expect((await owner("DELETE", "/circuits/board-b", undefined, "https://evil.test")).status).toBe(403);
    expect(count("circuits")).toBe(2);
    expect((await owner("DELETE", "/circuits/board-b", undefined, SITE)).status).toBe(204);
  });
});

describe("dashboard lists", () => {
  it("counts everything, and what was made on each of the last days", async () => {
    const { data } = await owner("GET", "/overview");
    expect(data.totals).toMatchObject({ users: 4, active: 1, circuits: 2, shared: 1, shares: 1, components: 2, requests: 2, openRequests: 2, posts: 2, hiddenPosts: 0 });
    expect(data.perDay.users).toHaveLength(CHART_DAYS);
    expect(data.perDay.users.reduce((a: number, b: number) => a + b)).toBe(3); // the owner joined before that
    expect(data.perDay.users.at(-2)).toBe(1);
    expect(data.perDay.circuits.slice(-2)).toEqual([1, 1]);
  });

  it("counts boards made outside accounts, as numbers only", async () => {
    const say = async (body: unknown, origin = SITE, now = NOW) =>
      (await handleBoardCount(new Request(`${SITE}/api/board-counts`, { method: "POST", body: JSON.stringify(body), headers: { origin } }), db, SITE, () => now)).status;
    expect((await owner("GET", "/overview")).data.totals.outside).toEqual({ guest: 0, browser: 0, drive: 0 });
    expect(await say({ place: "guest" })).toBe(204);
    expect(await say({ place: "guest", n: 2 })).toBe(204);
    expect(await say({ place: "drive" }, SITE, NOW - DAY)).toBe(204);
    expect(await say({ place: "browser", n: 7, earlier: true })).toBe(204);
    for (const bad of [{}, { place: "cloud" }, { place: "guest", n: 0 }, { place: "guest", n: 1.5 }, { place: "guest", n: 501 }, { place: "guest", n: "3" }]) expect(await say(bad)).toBe(400);
    expect(await say({ place: "guest" }, "https://evil.test")).toBe(403);
    const { data } = await owner("GET", "/overview");
    expect(data.totals).toMatchObject({ circuits: 2, outside: { guest: 3, browser: 7, drive: 1 } });
    // those from before the count began belong to no day
    expect(data.perDay.outside).toHaveLength(CHART_DAYS);
    expect(data.perDay.outside.slice(-2)).toEqual([1, 3]);
    expect(data.perDay.outside.reduce((a: number, b: number) => a + b)).toBe(4);
  });

  it("shows what each account keeps, without contents, tokens, addresses or browsers", async () => {
    const users = await owner("GET", "/users");
    expect(ids(users)).toEqual(["bob", "alice", "second", "owner"]);
    expect(users.data.items[1]).toMatchObject({ email: "alice@test", circuits: 1, shares: 1, components: 1, requests: 1, sessions: 1, unlimited: false, me: false });
    expect(users.data.items[3]).toMatchObject({ unlimited: true, me: true });
    let all = "";
    for (const area of ["users", "circuits", "shares", "components", "requests"]) all += JSON.stringify((await owner("GET", `/${area}`)).data);
    expect(all).not.toMatch(/private contents|token-|9\.9\.9\.9|Secret Browser/);
  });

  it("searches, filters, sorts and pages", async () => {
    expect(ids(await owner("GET", "/circuits?q=100%25"))).toEqual(["board-a"]);
    expect(ids(await owner("GET", "/circuits?q=%25"))).toEqual(["board-a"]); // a plain character, not a wildcard
    expect(ids(await owner("GET", "/circuits?q=BOB@"))).toEqual(["board-b"]);
    expect(ids(await owner("GET", "/circuits?user=alice"))).toEqual(["board-a"]);
    expect(ids(await owner("GET", "/circuits?public=1"))).toEqual(["board-a"]);
    expect(ids(await owner("GET", "/circuits?sort=size"))).toEqual(["board-a", "board-b"]);
    expect(ids(await owner("GET", "/circuits?sort=id;drop"))).toEqual(["board-b", "board-a"]);
    for (const s of ["seen", "boards", "storage"]) expect((await owner("GET", `/users?sort=${s}`)).data.total).toBe(4);
    expect(ids(await owner("GET", "/users?sort=storage"))[0]).toBe("alice");
    expect(ids(await owner("GET", "/requests?sort=top"))).toEqual(["r1", "r2"]);
    expect(ids(await owner("GET", "/requests?status=done"))).toEqual([]);
    for (let i = 0; i < PAGE; i++) raw.prepare(`insert into shares (id, user_id, title, body, created) values (?, 'bob', 'x', '{}', 1)`).run(`s${i}`);
    expect((await owner("GET", "/shares")).data).toMatchObject({ total: PAGE + 1, items: { length: PAGE } });
    expect(ids(await owner("GET", `/shares?offset=${PAGE}`))).toHaveLength(1);
  });
});

describe("dashboard actions", () => {
  it("signs an account out everywhere, and only that one", async () => {
    expect((await owner("POST", "/users/alice/signout")).status).toBe(204);
    expect([count("session"), count("session", `"userId" = 'alice'`), count("user")]).toEqual([3, 0, 4]);
  });

  it("deletes an account with everything in it, pictures too", async () => {
    expect((await owner("DELETE", "/users/alice")).status).toBe(204);
    expect(deleted.sort()).toEqual(["circuits/board-a", "shares/shareAAA"]);
    for (const t of ["circuits", "shares", "components", "requests", "request_votes"]) expect(count(t, `user_id = 'alice'`)).toBe(0);
    expect([count("user"), count("circuits"), count("components")]).toEqual([3, 1, 1]);
    expect((await owner("DELETE", "/users/alice")).status).toBe(404);
  });

  it("never deletes an account without limits, your own or another", async () => {
    for (const id of ["owner", "second"]) expect((await owner("DELETE", `/users/${id}`)).status).toBe(403);
    expect([count("user"), count("session")]).toEqual([4, 4]);
  });

  it("stops sharing, unlists and deletes boards and links, but never makes one public", async () => {
    expect((await owner("PATCH", "/circuits/board-b", { shared: true, listed: true })).status).toBe(400);
    expect(count("circuits", "shared = 1")).toBe(1);
    expect((await owner("PATCH", "/circuits/board-a", { shared: false })).status).toBe(204);
    expect(count("circuits", "shared = 1")).toBe(0);
    expect((await owner("PATCH", "/shares/shareAAA", { listed: false })).status).toBe(204);
    expect(count("shares", "listed = 1")).toBe(0);
    expect((await owner("DELETE", "/shares/shareAAA")).status).toBe(204);
    expect(deleted).toEqual(["shares/shareAAA"]);
    expect(purged).toEqual(["circuits/board-a", "shares/shareAAA", "shares/shareAAA"]);
    expect((await owner("DELETE", "/shares/shareAAA")).status).toBe(404);
  });

  it("deletes one account's component, not another's with the same id", async () => {
    expect((await owner("DELETE", "/components/alice/c1")).status).toBe(204);
    expect(ids(await owner("GET", "/components"))).toEqual(["c1"]);
    expect(count("components", `user_id = 'bob'`)).toBe(1);
  });

  it("answers feature requests, with the known statuses only", async () => {
    expect((await owner("PATCH", "/requests/r1", { status: "planned" })).status).toBe(204);
    expect(ids(await owner("GET", "/requests?status=planned"))).toEqual(["r1"]);
    expect((await owner("PATCH", "/requests/r1", { status: "maybe" })).status).toBe(400);
    expect((await owner("PATCH", "/requests/nope", { status: "done" })).status).toBe(404);
    expect((await owner("DELETE", "/requests/r1")).status).toBe(204);
    expect(count("request_votes")).toBe(1);
  });

  it("lists blog posts, searched, filtered and sorted", async () => {
    const all = await owner("GET", "/posts");
    expect(ids(all)).toEqual(["led", "filter"]);
    expect(all.data.items[0]).toEqual({ id: "led", title: "LED resistor", description: "About it", level: "beginner", date: "2026-12-23", minutes: 7, hidden: false });
    expect(ids(await owner("GET", "/posts?sort=title"))).toEqual(["filter", "led"]);
    expect(ids(await owner("GET", "/posts?q=ACTIVE"))).toEqual(["filter"]);
    expect(ids(await owner("GET", "/posts?level=beginner"))).toEqual(["led"]);
    expect((await owner("GET", "/posts?hidden=1")).data).toEqual({ items: [], total: 0 });
  });

  it("hides a blog post and shows it again, and changes nothing else about it", async () => {
    expect((await owner("PATCH", "/posts/led", { hidden: true })).status).toBe(204);
    expect(ids(await owner("GET", "/posts?hidden=1"))).toEqual(["led"]);
    expect(ids(await owner("GET", "/posts?hidden=0"))).toEqual(["filter"]);
    expect((await owner("PATCH", "/posts/led", { hidden: false })).status).toBe(204);
    expect(count("blog_posts", "hidden = 1")).toBe(0);
    expect(purged).toEqual(["posts/led", "posts/led"]);
    expect((await owner("PATCH", "/posts/led", { title: "New" })).status).toBe(400);
    expect((await owner("PATCH", "/posts/nope", { hidden: true })).status).toBe(404);
  });

  it("deletes a blog post with its files and pictures, and no other post's", async () => {
    expect((await owner("DELETE", "/posts/led")).status).toBe(204);
    expect(deleted.sort()).toEqual(["blog/led/0123456789abcdef/cover.png", "blog/led/0123456789abcdef/images/a.png"]);
    expect([count("blog_posts"), count("blog_files")]).toEqual([1, 1]);
    expect((await owner("DELETE", "/posts/led")).status).toBe(404);
  });
});

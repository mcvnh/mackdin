/**
 * MackDin' Worker. Cloudflare serves the built app (dist/) as static files; only the addresses
 * below reach this code (see run_worker_first in wrangler.jsonc).
 *
 *   /assets/*        the build's own files, only to say "not found" for a missing one (worker/assets.ts)
 *   /videos/*.mp4    the landing page's videos, in the pieces a browser asks for (worker/videos.ts)
 *   /api/auth/*      sign in, sign out, session, delete account (Better Auth)
 *   /api/config      which sign-in methods this deployment offers, and its Google client ID (for Drive)
 *   /api/circuits*   the signed-in user's saved circuits (worker/circuits.ts)
 *   /api/components* the signed-in user's components (worker/components.ts)
 *   /api/shares*     short share links: anyone can open one, only signed-in users make them (worker/shares.ts)
 *   /api/requests*   feature requests and votes, for signed-in users (worker/requests.ts)
 *   /api/board-counts  how many boards are made outside accounts, as a number only (worker/boardCounts.ts)
 *   /api/admin*      the owner's dashboard, for accounts without limits only (worker/admin.ts)
 *   /c/<id>          a circuit's page: the app, with the circuit's preview tags if its owner shared it
 *                    (worker/circuitShares.ts)
 *   /blog*           the blog: posts from the database, pictures from R2 (worker/blog.ts)
 *   /s/<id>          a share link's page: the app, with that link's title, description and preview
 *                    picture in its tags, for link previews and search engines (worker/sharePage.ts)
 */
import { handleAdmin } from "./admin";
import { serveAsset } from "./assets";
import { blogKey, handleBlog } from "./blog";
import { LEVELS, listUrl, readFilter } from "./blogPages";
import { forBrowser } from "./browserCache";
import { makeAuth, providers } from "./auth";
import { STANDARD, handleCircuits, type DB } from "./circuits";
import { handleBoardCount } from "./boardCounts";
import { handleComponents } from "./components";
import { handleShares, openShare, openShareImage, shareMeta, type Bucket, type ShareMeta } from "./shares";
import { sharePage } from "./sharePage";
import { handleCircuitShare, openCircuitImage, openSharedCircuit, sharedCircuitMeta, PUBLIC_MAX_AGE } from "./circuitShares";
import { CIRCUIT_ID } from "../src/io/circuitId";
import { googleCaptcha, handleRequests } from "./requests";
import { UNLIMITED, isUnlimited } from "./unlimited";
import { serveVideo } from "./videos";
import { withSecurityHeaders } from "./securityHeaders";
import type { Env } from "./env";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const tooMany = () => json({ error: "Too many requests. Wait a moment and try again." }, 429);

const purgeCircuit = (edge: Cache, origin: string, id: string) =>
  Promise.all(["public", "meta", "image"].map((s) => edge.delete(new Request(`${origin}/api/circuits/${encodeURIComponent(id)}/${s}`))));

const purgeShare = (edge: Cache, origin: string, id: string) =>
  Promise.all(["", "/meta", "/image"].map((s) => edge.delete(new Request(`${origin}/api/shares/${encodeURIComponent(id)}${s}`))));

/** The list's later pages, searches and the neighbours' links to it follow within BLOG_MAX_AGE. */
const purgePost = (edge: Cache, origin: string, slug: string) =>
  Promise.all(["/blog/", ...LEVELS.map((level) => listUrl(1, { q: "", level })), "/blog/sitemap.xml", `/blog/${encodeURIComponent(slug)}`].map((p) => edge.delete(new Request(origin + p))));

const app = {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith("/assets/") && env.ASSETS) return await serveAsset(req, env.ASSETS);
      if (/^\/videos\/.+\.mp4$/.test(url.pathname) && env.ASSETS) return await serveVideo(req, env.ASSETS);

      // a Google client ID isn't secret: the browser needs it to ask for Google Drive access
      if (url.pathname === "/api/config") return json({ providers: providers(env), devLogin: env.DEV_LOGIN === "1", googleClientId: env.GOOGLE_CLIENT_ID ?? null, recaptchaSiteKey: env.RECAPTCHA_SITE_KEY ?? null });


      const area = /^\/api\/(circuits|components|shares|requests)(?:\/|$)/.exec(url.pathname)?.[1];
      const db = env.DB as unknown as DB;
      const images = env.SHARE_IMAGES as unknown as Bucket | undefined;
      const edge = typeof caches === "undefined" ? null : caches.default;
      /** 120 requests a minute per address, counted apart for each kind of request */
      const limitedByAddress = async (area: string) =>
        !!env.API_LIMITER && !(await env.API_LIMITER.limit({ key: `${area}:${req.headers.get("cf-connecting-ip") ?? "?"}` })).success;
      const auth = makeAuth(env);
      if (url.pathname.startsWith("/api/auth/")) {
        // Signing in writes to the database before we know who it is. Asking who is signed in doesn't, and
        // every page asks: limiting that would sign out a class that shares one address.
        if (url.pathname !== "/api/auth/get-session" && (await limitedByAddress("auth"))) return tooMany();
        return auth.handler(req);
      }
      /** a public answer, kept at each Cloudflare location for as long as its max-age says, but not in browsers */
      const cached = async (key: string, make: () => Promise<Response>) => {
        const k = new Request(`${url.origin}${key}`);
        const hit = await edge?.match(k);
        if (hit) return forBrowser(hit);
        if (await limitedByAddress("ip")) return tooMany();
        const res = await make();
        if (res.ok && edge) ctx.waitUntil(edge.put(k, res.clone()));
        return forBrowser(res);
      };

      if (/^\/blog(?:\/|$)/.test(url.pathname) && (req.method === "GET" || req.method === "HEAD")) return cached(blogKey(url), () => handleBlog(url.pathname, url.origin, db, images, readFilter(url.searchParams)));

      // a share link's page: the app's index.html with this link's preview tags. The page itself is
      // never cached (it names the current build's files); the link's details are.
      const page = /^\/s\/([a-zA-Z0-9]{8})\/?$/.exec(url.pathname)?.[1];
      if (page && req.method === "GET" && env.ASSETS) {
        const [app, meta] = await Promise.all([
          env.ASSETS.fetch(new Request(`${url.origin}/`)),
          cached(`/api/shares/${page}/meta`, async () => {
            const m = await shareMeta(page, db);
            return m ? new Response(JSON.stringify(m), { headers: { "content-type": "application/json", "cache-control": "public, max-age=300" } }) : json({ error: "Not found." }, 404);
          }),
        ]);
        const share = meta.ok ? ((await meta.json()) as ShareMeta) : null;
        return new Response(sharePage(await app.text(), share, url.origin, "open"), {
          status: share ? 200 : meta.status === 429 ? 429 : 404,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", ...(share?.listed ? {} : { "x-robots-tag": "noindex" }) },
        });
      }

      // a circuit's page (/c/<id>): its preview tags when shared; otherwise just the app, which opens
      // it for its owner. Never "not found": the address of a board that hasn't synced is still valid.
      const circuitPage = /^\/c\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
      if (circuitPage && req.method === "GET" && env.ASSETS) {
        const [app, meta] = await Promise.all([
          env.ASSETS.fetch(new Request(`${url.origin}/`)),
          CIRCUIT_ID.test(circuitPage)
            ? cached(`/api/circuits/${circuitPage}/meta`, async () => {
                const m = await sharedCircuitMeta(circuitPage, db);
                return m ? new Response(JSON.stringify(m), { headers: { "content-type": "application/json", "cache-control": `public, max-age=${PUBLIC_MAX_AGE}` } }) : json({ error: "Not found." }, 404);
              })
            : Promise.resolve(json({ error: "Not found." }, 404)),
        ]);
        const share = meta.ok ? ((await meta.json()) as ShareMeta) : null;
        return new Response(sharePage(await app.text(), share, url.origin, "open", "circuit"), {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", ...(share?.listed ? {} : { "x-robots-tag": "noindex" }) },
        });
      }
      const pub = /^\/api\/circuits\/([^/]+)\/(public|image)\/?$/.exec(url.pathname);
      if (pub && req.method === "GET")
        return cached(`/api/circuits/${encodeURIComponent(pub[1])}/${pub[2]}`, () => (pub[2] === "public" ? openSharedCircuit(pub[1], db) : openCircuitImage(pub[1], db, images)));

      const imageOf = /^\/api\/shares\/([^/]+)\/image\/?$/.exec(url.pathname)?.[1];
      if (imageOf && req.method === "GET") return cached(`/api/shares/${encodeURIComponent(imageOf)}/image`, () => openShareImage(imageOf, db, images));

      // opening a share link needs no account; limit it per address instead
      const shareId = /^\/api\/shares\/([^/]+)\/?$/.exec(url.pathname)?.[1];
      // shares never change, so each Cloudflare location keeps a copy for 5 minutes: a popular embed
      // costs one database read per location, not one per view
      if (shareId && req.method === "GET") return cached(`/api/shares/${encodeURIComponent(shareId)}`, () => openShare(shareId, db));

      if (url.pathname === "/api/board-counts") {
        if (await limitedByAddress("count")) return tooMany();
        return handleBoardCount(req, db, new URL(env.BETTER_AUTH_URL).origin);
      }

      // every other address, the dashboard's and ones that don't exist alike, so the limit doesn't tell
      // them apart; before the session is looked up, which costs a database read
      if (!area && (await limitedByAddress("other"))) return tooMany();

      if (/^\/api\/admin(?:\/|$)/.test(url.pathname)) {
        const session = await auth.api.getSession({ headers: req.headers });
        // who may use it is checked there: for anyone else the answer is the "Not found." below
        return handleAdmin(req, url, db, session?.user ?? null, {
          unlimited: env.UNLIMITED_EMAILS,
          origin: new URL(env.BETTER_AUTH_URL).origin,
          images,
          site: { providers: providers(env), captcha: !!(env.RECAPTCHA_SITE_KEY && env.RECAPTCHA_SECRET), pictures: !!images, rateLimit: !!env.API_LIMITER, devLogin: env.DEV_LOGIN === "1" },
          purge: (kind, id) => {
            if (edge) ctx.waitUntil({ circuits: purgeCircuit, shares: purgeShare, posts: purgePost }[kind](edge, url.origin, id));
          },
        });
      }

      if (area) {
        // the session cookie is SameSite=Lax; also refuse writes from other sites outright
        const origin = req.headers.get("origin");
        if (req.method !== "GET" && origin && origin !== new URL(env.BETTER_AUTH_URL).origin) return json({ error: "Forbidden." }, 403);
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session) return json({ error: area === "shares" ? "Sign in to make share links." : area === "requests" ? "Sign in to see and make feature requests." : "Sign in to use your account." }, 401);
        if (env.API_LIMITER) {
          const { success } = await env.API_LIMITER.limit({ key: session.user.id });
          if (!success) return tooMany();
        }
        const limits = isUnlimited(session.user, env.UNLIMITED_EMAILS) ? UNLIMITED : STANDARD;
        if (area === "components") return handleComponents(req, url, db, session.user.id, Date.now, limits);
        if (area === "requests") return handleRequests(req, url, db, session.user.id, env.RECAPTCHA_SECRET ? googleCaptcha(env.RECAPTCHA_SECRET) : null);
        if (area === "shares") {
          const res = await handleShares(req, url, db, session.user.id, Date.now, images, limits);
          // a deleted link stops at once here; other locations drop their copies within 5 minutes
          if (shareId && req.method === "DELETE" && edge)
            ctx.waitUntil(purgeShare(edge, url.origin, shareId));
          return res;
        }
        if (/^\/api\/circuits\/[^/]+\/(share|image)\/?$/.test(url.pathname)) {
          const res = await handleCircuitShare(req, url, db, session.user.id, images);
          if (res.ok && edge) ctx.waitUntil(purgeCircuit(edge, url.origin, url.pathname.split("/")[3]));
          return res;
        }
        const res = await handleCircuits(req, url, db, session.user.id, Date.now, images, limits);
        // a save or delete shows up for others at once here; other locations within a minute
        const cid = url.pathname.split("/")[3];
        if (cid && req.method !== "GET" && res.ok && edge) ctx.waitUntil(purgeCircuit(edge, url.origin, cid));
        return res;
      }
      return json({ error: "Not found." }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "Server error." }, 500);
    }
  },
};

export default {
  async fetch(req, env, ctx) {
    const res = await app.fetch(req, env, ctx);
    // sign-in answers go out exactly as Better Auth made them
    return new URL(req.url).pathname.startsWith("/api/auth/") ? res : withSecurityHeaders(res);
  },
} satisfies ExportedHandler<Env>;

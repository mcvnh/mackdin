/**
 * OpenCircuits' Worker. Cloudflare serves the built app (dist/) as static files; only /api/* reaches
 * this code (see run_worker_first in wrangler.jsonc).
 *
 *   /api/auth/*      sign in, sign out, session, delete account (Better Auth)
 *   /api/config      which sign-in methods this deployment offers
 *   /api/circuits*   the signed-in user's saved circuits (worker/circuits.ts)
 *   /api/components* the signed-in user's components (worker/components.ts)
 *   /api/shares*     short share links: anyone can open one, only signed-in users make them (worker/shares.ts)
 */
import { makeAuth, providers } from "./auth";
import { handleCircuits, type DB } from "./circuits";
import { handleComponents } from "./components";
import { handleShares, openShare } from "./shares";
import type { Env } from "./env";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/api/config") return json({ providers: providers(env), devLogin: env.DEV_LOGIN === "1" });

      const auth = makeAuth(env);
      if (url.pathname.startsWith("/api/auth/")) return auth.handler(req);

      const area = /^\/api\/(circuits|components|shares)(?:\/|$)/.exec(url.pathname)?.[1];
      const db = env.DB as unknown as DB;

      // opening a share link needs no account; limit it per address instead
      const shareId = /^\/api\/shares\/([^/]+)\/?$/.exec(url.pathname)?.[1];
      if (shareId && req.method === "GET") {
        if (env.API_LIMITER) {
          const { success } = await env.API_LIMITER.limit({ key: `ip:${req.headers.get("cf-connecting-ip") ?? "?"}` });
          if (!success) return json({ error: "Too many requests. Wait a moment and try again." }, 429);
        }
        return openShare(shareId, db);
      }

      if (area) {
        // the session cookie is SameSite=Lax; also refuse writes from other sites outright
        const origin = req.headers.get("origin");
        if (req.method !== "GET" && origin && origin !== new URL(env.BETTER_AUTH_URL).origin) return json({ error: "Forbidden." }, 403);
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session) return json({ error: area === "shares" ? "Sign in to make share links." : "Sign in to use your account." }, 401);
        if (env.API_LIMITER) {
          const { success } = await env.API_LIMITER.limit({ key: session.user.id });
          if (!success) return json({ error: "Too many requests. Wait a moment and try again." }, 429);
        }
        if (area === "components") return handleComponents(req, url, db, session.user.id);
        if (area === "shares") return handleShares(req, url, db, session.user.id);
        return handleCircuits(req, url, db, session.user.id);
      }
      return json({ error: "Not found." }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "Server error." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

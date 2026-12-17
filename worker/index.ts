/**
 * OpenCircuits' Worker. Cloudflare serves the built app (dist/) as static files; only /api/* reaches
 * this code (see run_worker_first in wrangler.jsonc).
 *
 *   /api/auth/*      sign in, sign out, session, delete account (Better Auth)
 *   /api/config      which sign-in methods this deployment offers
 *   /api/circuits*   the signed-in user's saved circuits (worker/circuits.ts)
 */
import { makeAuth, providers } from "./auth";
import { handleCircuits, type DB } from "./circuits";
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

      if (url.pathname === "/api/circuits" || url.pathname.startsWith("/api/circuits/")) {
        // the session cookie is SameSite=Lax; also refuse writes from other sites outright
        const origin = req.headers.get("origin");
        if (req.method !== "GET" && origin && origin !== new URL(env.BETTER_AUTH_URL).origin) return json({ error: "Forbidden." }, 403);
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session) return json({ error: "Sign in to use saved circuits in your account." }, 401);
        if (env.API_LIMITER) {
          const { success } = await env.API_LIMITER.limit({ key: session.user.id });
          if (!success) return json({ error: "Too many requests. Wait a moment and try again." }, 429);
        }
        return handleCircuits(req, url, env.DB as unknown as DB, session.user.id);
      }
      return json({ error: "Not found." }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "Server error." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

import { betterAuth } from "better-auth";
import { deleteUserData } from "./accountCleanup";
import type { DB } from "./circuits";
import type { Env } from "./env";
import type { Bucket } from "./shares";

/** Sign-in methods this deployment has credentials for. */
export function providers(env: Env): string[] {
  const out: string[] = [];
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) out.push("google");
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) out.push("github");
  return out;
}

/**
 * Better Auth, built per request because Workers only hand out bindings (the D1 database, secrets)
 * with each request. Sessions are kept in D1 and identified by an HttpOnly cookie.
 */
export function makeAuth(env: Env) {
  return betterAuth({
    database: env.DB,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    basePath: "/api/auth",
    trustedOrigins: [env.BETTER_AUTH_URL],
    socialProviders: {
      ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } } : {}),
      ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? { github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } } : {}),
    },
    emailAndPassword: { enabled: env.DEV_LOGIN === "1" },
    // the app never calls Google or GitHub on the user's behalf, but Better Auth keeps their tokens: encrypt them at rest
    account: { encryptOAuthTokens: true },
    // Cloudflare puts the visitor's address here; Better Auth uses it to rate-limit sign-in attempts
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: (user) => deleteUserData(user.id, env.DB as unknown as DB, env.SHARE_IMAGES as unknown as Bucket | undefined),
      },
    },
  });
}

export type Auth = ReturnType<typeof makeAuth>;

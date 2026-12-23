import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { SECURITY_HEADERS } from "../worker/securityHeaders";

// loaded by a computed path: the Worker's own types (Cloudflare's) aren't part of the tests' type check
const entry = "../worker/index";
const worker = (await import(entry)).default as { fetch(req: Request, env: unknown, ctx: unknown): Promise<Response> };

const call = (path: string, env: Record<string, unknown> = {}, init?: RequestInit) => {
  const DB = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) DB.exec(readFileSync(`migrations/${f}`, "utf8"));
  return worker.fetch(new Request(`https://oc.test${path}`, init), { BETTER_AUTH_URL: "https://oc.test", BETTER_AUTH_SECRET: "a-secret-only-for-this-test-0123456789", DB, ...env }, { waitUntil() {} });
};

describe("protective headers", () => {
  it("public/_headers sends the same ones as the Worker", () => {
    const all = /^\/\*\n((?: {2}.+\n)+)/m.exec(readFileSync("public/_headers", "utf8"))![1];
    const inFile = Object.fromEntries(all.trim().split("\n").map((l) => [l.trim().split(": ")[0], l.trim().split(": ").slice(1).join(": ")]));
    expect(inFile).toEqual(SECURITY_HEADERS);
  });

  it("are on the Worker's own answers", async () => {
    const res = await call("/api/config");
    expect(res.status).toBe(200);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(res.headers.get(k)).toBe(v);
  });
});

describe("request limit by address", () => {
  it("covers the dashboard, and answers addresses that don't exist the same way", async () => {
    const API_LIMITER = { limit: async () => ({ success: false }) };
    const [admin, missing] = await Promise.all(["/api/admin/overview", "/api/nothing"].map((p) => call(p, { API_LIMITER })));
    expect([admin.status, missing.status]).toEqual([429, 429]);
    expect(await admin.text()).toBe(await missing.text());
    // below the limit both are simply not there
    const [a, m] = await Promise.all(["/api/admin/overview", "/api/nothing"].map((p) => call(p)));
    expect([a.status, m.status]).toEqual([404, 404]);
  });

  it("covers signing in, but not asking who is signed in", async () => {
    const keys: string[] = [];
    const API_LIMITER = { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) };
    const signIn = await call("/api/auth/sign-in/social", { API_LIMITER }, { method: "POST", headers: { "cf-connecting-ip": "192.0.2.1" }, body: "{}" });
    expect(signIn.status).toBe(429);
    expect((await signIn.json()).error).toMatch(/Too many requests/);
    expect((await call("/api/auth/callback/google?state=x", { API_LIMITER })).status).toBe(429);
    expect(keys[0]).toBe("auth:192.0.2.1");
    expect((await call("/api/auth/get-session", { API_LIMITER })).status).toBe(200);
  });
});

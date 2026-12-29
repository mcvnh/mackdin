import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("the sandbox for programs may load and send nothing, and its script is the one the policy names", () => {
    const page = readFileSync("public/python-frame.html", "utf8");
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(page)![1];
    const script = /<script>([^]*?)<\/script>/.exec(page)![1];
    expect(policy).toContain(`'sha256-${createHash("sha256").update(script).digest("base64")}'`);
    const rules = Object.fromEntries(policy.split("; ").map((r) => [r.split(" ")[0], r.split(" ").slice(1)]));
    expect(rules["default-src"]).toEqual(["'none'"]);
    // blobs are the page's own: nothing here names a place on the network
    for (const [name, from] of Object.entries(rules)) for (const f of from) expect(f, name).toMatch(/^('none'|'wasm-unsafe-eval'|blob:|'sha256-.+')$/);
    const headers = readFileSync("public/_headers", "utf8");
    for (const path of ["/python-frame", "/python-frame.html"]) expect(headers).toContain(`\n${path}\n  ! Content-Security-Policy\n  Content-Security-Policy: ${policy}\n`);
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

describe("public answers in browsers", () => {
  afterEach(() => vi.unstubAllGlobals());
  const HOURS = "public, max-age=14400";

  // Cloudflare raises a short max-age on the copies it keeps to 4 hours
  const kept = (cacheControl: string) =>
    vi.stubGlobal("caches", { default: { match: async () => new Response("{}", { headers: { "cache-control": cacheControl } }), put: async () => {} } });

  it.each(["/api/circuits/abcdEFGH23/public", "/api/circuits/abcdEFGH23/image", "/api/shares/ab3dEf9h", "/api/shares/ab3dEf9h/image", "/blog/"])("%s is asked for again every time", async (path) => {
    kept(HOURS);
    const res = await call(path);
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "no-cache"]);
  });

  it("a blog picture, whose address changes with it, stays in the browser", async () => {
    const forGood = "public, max-age=31536000, immutable";
    kept(forGood);
    expect((await call("/blog/a-post/0123456789abcdef/cover.png")).headers.get("cache-control")).toBe(forGood);
  });

  it("Cloudflare is given the answer with its own time", async () => {
    const put: Response[] = [];
    vi.stubGlobal("caches", { default: { match: async () => undefined, put: async (_: Request, r: Response) => void put.push(r) } });
    const first = { bind: () => first, first: async () => ({ n: 0 }), all: async () => ({ results: [] }) };
    const res = await call("/blog/", { DB: { prepare: () => first, batch: async () => [], exec: async () => ({}) } });
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(put.map((r) => r.headers.get("cache-control"))).toEqual(["public, max-age=300"]);
  });
});

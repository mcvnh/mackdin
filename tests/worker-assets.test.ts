import { expect, it } from "vitest";
import { serveAsset } from "../worker/assets";

const YEAR = "public, max-age=31536000, immutable";
const answer = (body: string | null, type: string, status = 200) => ({ fetch: async () => new Response(body, { status, headers: { "content-type": type, "cache-control": YEAR } }) });
const get = (method = "GET") => new Request("https://example.test/assets/index-abc.css", { method });

it("sends a build file as it is, kept for a year", async () => {
  const res = await serveAsset(get(), answer("a{}", "text/css"));
  expect([res.status, res.headers.get("cache-control"), await res.text()]).toEqual([200, YEAR, "a{}"]);
  // the browser's copy is still good
  expect((await serveAsset(get(), { fetch: async () => new Response(null, { status: 304 }) })).status).toBe(304);
});

it("says a missing file isn't there, and lets nothing keep that", async () => {
  // Cloudflare's single-page fallback: the app's page, with the headers of /assets/
  for (const assets of [answer("<!doctype html>", "text/html; charset=utf-8"), answer("", "text/plain", 404)])
    for (const method of ["GET", "HEAD"]) {
      const res = await serveAsset(get(method), assets);
      expect([res.status, res.headers.get("cache-control"), res.headers.get("content-type")]).toEqual([404, "no-store", "text/plain; charset=utf-8"]);
    }
});

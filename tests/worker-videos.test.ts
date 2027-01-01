import { expect, it } from "vitest";
import { serveVideo } from "../worker/videos";

const assets = { fetch: async (_: Request) => new Response("0123456789", { headers: { "content-type": "video/mp4", etag: '"v1"', "cache-control": "public, max-age=86400" } }) };
const ask = async (headers: Record<string, string> = {}, method = "GET") => {
  const res = await serveVideo(new Request("https://example.test/videos/a.mp4", { method, headers }), assets);
  return [res.status, res.headers.get("content-range"), await res.text()];
};

it("sends the part of a video that is asked for", async () => {
  expect(await ask({ range: "bytes=0-1" })).toEqual([206, "bytes 0-1/10", "01"]);
  expect(await ask({ range: "bytes=4-" })).toEqual([206, "bytes 4-9/10", "456789"]);
  expect(await ask({ range: "bytes=7-99" })).toEqual([206, "bytes 7-9/10", "789"]);
  expect(await ask({ range: "bytes=-3" })).toEqual([206, "bytes 7-9/10", "789"]);
  expect(await ask({ range: "bytes=-99" })).toEqual([206, "bytes 0-9/10", "0123456789"]);
  expect(await ask({ range: "bytes=2-3", "if-range": '"v1"' })).toEqual([206, "bytes 2-3/10", "23"]);
});

it("says so when a part is past the end", async () => {
  for (const range of ["bytes=10-", "bytes=50-60", "bytes=-0"]) expect(await ask({ range })).toEqual([416, "bytes */10", ""]);
});

it("sends the whole video otherwise, and says that parts can be had", async () => {
  const all = [200, null, "0123456789"];
  expect(await ask()).toEqual(all);
  for (const range of ["bytes=0-1,4-5", "bytes=-", "lines=1-2", "bytes=5-2"]) expect(await ask({ range })).toEqual(all);
  expect(await ask({ range: "bytes=2-3", "if-range": '"v0"' })).toEqual(all);
  const res = await serveVideo(new Request("https://example.test/videos/a.mp4"), assets);
  expect([res.headers.get("accept-ranges"), res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual(["bytes", "video/mp4", "public, max-age=86400"]);
});

it("says a missing video isn't there", async () => {
  const page = { fetch: async () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } }) };
  expect((await serveVideo(new Request("https://example.test/videos/b.mp4", { headers: { range: "bytes=0-1" } }), page)).status).toBe(404);
});

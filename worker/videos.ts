import { serveAsset } from "./assets";

/**
 * The landing page's videos (/videos/*.mp4), in the pieces a browser asks for. Cloudflare's static files
 * always come whole, and Safari doesn't play a video from a server that can't send a part of it.
 */
export async function serveVideo(req: Request, assets: { fetch(req: Request): Promise<Response> }): Promise<Response> {
  const res = await serveAsset(req, assets);
  if (res.status !== 200) return res;
  const headers = new Headers(res.headers);
  headers.set("accept-ranges", "bytes");
  const whole = () => new Response(res.body, { status: 200, headers });

  // one range; several at once, or a unit we don't know, may be answered with the whole file
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range")?.trim() ?? "");
  if (req.method !== "GET" || !range || (!range[1] && !range[2])) return whole();
  // the browser has a part of another version: it needs all of this one
  const ifRange = req.headers.get("if-range");
  if (ifRange && ifRange !== headers.get("etag") && ifRange !== headers.get("last-modified")) return whole();

  const file = await res.arrayBuffer();
  const size = file.byteLength;
  // "-500" is the last 500 bytes
  const from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const to = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  headers.delete("content-length");
  if (range[1] && range[2] && Number(range[2]) < from) return new Response(file, { status: 200, headers });
  if (from >= size) {
    headers.set("content-range", `bytes */${size}`);
    headers.set("cache-control", "no-store");
    return new Response(null, { status: 416, headers });
  }
  headers.set("content-range", `bytes ${from}-${to}/${size}`);
  return new Response(new Uint8Array(file, from, to - from + 1), { status: 206, headers });
}

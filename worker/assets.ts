/**
 * The build's files (/assets/*), whose names change with their contents and which browsers keep for a year
 * (public/_headers). For an address with no file, Cloudflare sends the app's page (not_found_handling in
 * wrangler.jsonc), and under /assets/ that page would be kept for a year too, as a script or stylesheet.
 * It happens for a moment at each deploy, when a page and the server asked next are from different builds.
 * So a missing file is a plain 404 that nothing keeps, and the next load asks again.
 */
export async function serveAsset(req: Request, assets: { fetch(req: Request): Promise<Response> }): Promise<Response> {
  const res = await assets.fetch(req);
  const missing = res.status === 404 || res.headers.get("content-type")?.startsWith("text/html");
  if (!missing) return res;
  await res.body?.cancel();
  return new Response(req.method === "HEAD" ? null : "Not found.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

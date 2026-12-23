/**
 * A public answer as it goes to the browser, which must ask for it again every time. Cloudflare raises a
 * short max-age on the copies it keeps to hours (the zone's Browser Cache TTL), so a browser would go on
 * showing a circuit after it was changed or no longer shared, or miss a new blog post. Cloudflare's own
 * copy keeps the time it was given. An `immutable` answer stays in the browser: it never changes.
 */
export function forBrowser(res: Response): Response {
  if (!res.ok || res.headers.get("cache-control")?.includes("immutable")) return res;
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "no-cache");
  return out;
}

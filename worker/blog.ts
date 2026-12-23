/**
 * The blog, for anyone to read. Posts are in D1 (blog_posts) and their pictures in R2, under blog/.
 * There is nothing here that writes: `pnpm blog publish` (scripts/blog-cli.ts) does, with the owner's
 * own Cloudflare sign-in.
 *
 *   GET /blog/                                  the newest posts
 *   GET /blog/page/<n>                          older ones
 *   GET /blog/<slug>                            a post
 *   GET /blog/<slug>/<version>/[images/]<x>.png its pictures; another version has other addresses
 *   GET /blog/sitemap.xml                       every page above, for search engines
 */
import type { DB } from "./circuits";
import type { Bucket } from "./shares";
import { listPage, listUrl, missingPage, pageCount, PER_PAGE, postPage, type PostLink, type PostPage, type PostSummary } from "./blogPages.ts";

/** Seconds each Cloudflare location keeps a page: a post published or taken down shows everywhere within this time. */
export const BLOG_MAX_AGE = 300;

const page = (html: string, status = 200) =>
  new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": status === 200 ? `public, max-age=${BLOG_MAX_AGE}` : "no-store" } });
const moved = (origin: string, to: string) => new Response(null, { status: 308, headers: { location: origin + to } });

/**
 * A page as it goes to the browser, which must ask for it again on every visit. Cloudflare raises a short
 * max-age on the copies it keeps to hours, and a reader would miss new posts for that long. Pictures stay
 * in the browser: a changed one has another address.
 */
export function forBrowser(res: Response): Response {
  if (!res.ok || res.headers.get("content-type") === "image/png") return res;
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "no-cache");
  return out;
}

const SUMMARY = `slug, title, description, level, date, minutes, version`;

export async function handleBlog(path: string, origin: string, db: DB, images?: Bucket): Promise<Response> {
  const picture = /^\/(blog\/[a-z0-9-]+\/[0-9a-f]{16}\/(?:images\/)?[\w-]+\.png)$/.exec(path)?.[1];
  if (picture) {
    const o = await images?.get(picture);
    if (!o?.body) return new Response("Not found.", { status: 404, headers: { "cache-control": "no-store" } });
    return new Response(o.body, { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
  }
  if (path === "/blog") return moved(origin, "/blog/");
  if (path === "/blog/sitemap.xml") {
    const { results } = await db.prepare(`select slug from blog_posts order by date desc, slug`).all<{ slug: string }>();
    const urls = [...Array.from({ length: pageCount(results.length) }, (_, i) => listUrl(i + 1)), ...results.map((r) => `/blog/${r.slug}`)];
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${origin}${u}</loc></url>\n`).join("")}</urlset>\n`,
      { headers: { "content-type": "application/xml", "cache-control": `public, max-age=${BLOG_MAX_AGE}` } },
    );
  }
  if (path !== "/blog/" && path.endsWith("/")) return moved(origin, path.replace(/\/+$/, ""));

  const nth = path === "/blog/" ? "1" : /^\/blog\/page\/([1-9]\d{0,4})$/.exec(path)?.[1];
  if (nth) {
    const n = Number(nth);
    if (n === 1 && path !== "/blog/") return moved(origin, "/blog/");
    const pages = pageCount((await db.prepare(`select count(*) as n from blog_posts`).first<{ n: number }>())?.n ?? 0);
    if (n > pages) return page(missingPage(origin), 404);
    const { results } = await db.prepare(`select ${SUMMARY} from blog_posts order by date desc, slug limit ? offset ?`).bind(PER_PAGE, (n - 1) * PER_PAGE).all<PostSummary>();
    return page(listPage(results, n, pages, origin));
  }

  const slug = /^\/blog\/([a-z0-9-]+)$/.exec(path)?.[1];
  const post = slug && (await db.prepare(`select ${SUMMARY}, cover_alt as "coverAlt", html from blog_posts where slug = ?`).bind(slug).first<PostPage>());
  if (!post) return page(missingPage(origin), 404);
  // the neighbours in the list's order: newest first, then by address
  const [newer, older] = await Promise.all([
    db.prepare(`select slug, title from blog_posts where date > ?1 or (date = ?1 and slug < ?2) order by date, slug desc limit 1`).bind(post.date, post.slug).first<PostLink>(),
    db.prepare(`select slug, title from blog_posts where date < ?1 or (date = ?1 and slug > ?2) order by date desc, slug limit 1`).bind(post.date, post.slug).first<PostLink>(),
  ]);
  return page(postPage(post, newer, older, origin));
}

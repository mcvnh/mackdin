/**
 * The blog, for anyone to read. Posts are in D1 (blog_posts) and their pictures in R2, under blog/.
 * There is nothing here that writes: `pnpm blog publish` (scripts/blog-cli.ts) does, with the owner's
 * own Cloudflare sign-in. The dashboard can hide and delete posts (worker/admin.ts).
 *
 *   GET /blog/                                  the newest posts
 *   GET /blog/page/<n>                          older ones
 *       ?q=<words>&level=<level>                on either: only the posts with these words, of this level
 *   GET /blog/<slug>                            a post
 *   GET /blog/<slug>/<version>/[images/]<x>.png its pictures; another version has other addresses
 *   GET /blog/sitemap.xml                       every page above, for search engines
 */
import type { DB } from "./circuits";
import type { Bucket } from "./shares";
import { listPage, listUrl, missingPage, NO_FILTER, pageCount, PER_PAGE, postPage, readFilter, searchWords, type Filter, type PostLink, type PostPage, type PostSummary } from "./blogPages.ts";

/** Seconds each Cloudflare location keeps a page: a post published or taken down shows everywhere within this time. */
export const BLOG_MAX_AGE = 300;

const page = (html: string, status = 200) =>
  new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": status === 200 ? `public, max-age=${BLOG_MAX_AGE}` : "no-store" } });
const moved = (origin: string, to: string) => new Response(null, { status: 308, headers: { location: origin + to } });

const SUMMARY = `slug, title, description, level, date, minutes, version`;

const LIST = /^\/blog\/(?:page\/([1-9]\d{0,4}))?$/;

/** What Cloudflare keeps an answer under: the address without anything that doesn't change the answer. */
export function blogKey(url: URL): string {
  const list = LIST.exec(url.pathname);
  // page 1 has another address, which this one only leads to
  return list && list[1] !== "1" ? listUrl(Number(list[1] ?? 1), readFilter(url.searchParams)) : url.pathname;
}

/**
 * The condition for a filter. A reader's words are only ever bound values. instr() and not LIKE: it has no
 * wildcards to escape, and D1 refuses LIKE patterns over 50 bytes. The text is the post's own markdown.
 */
function where(f: Filter): { sql: string; args: string[] } {
  const words = searchWords(f);
  const text = `lower(title || ' ' || description || ' ' || coalesce((select content from blog_files f where f.slug = blog_posts.slug and f.name = 'post.md'), ''))`;
  return {
    sql: ["hidden = 0", ...(f.level ? ["level = ?"] : []), ...words.map(() => `instr(${text}, ?) > 0`)].join(" and "),
    args: [...(f.level ? [f.level] : []), ...words],
  };
}

export async function handleBlog(path: string, origin: string, db: DB, images?: Bucket, filter: Filter = NO_FILTER): Promise<Response> {
  const picture = /^\/(blog\/[a-z0-9-]+\/[0-9a-f]{16}\/(?:images\/)?[\w-]+\.png)$/.exec(path)?.[1];
  if (picture) {
    const o = await images?.get(picture);
    if (!o?.body) return new Response("Not found.", { status: 404, headers: { "cache-control": "no-store" } });
    return new Response(o.body, { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
  }
  if (path === "/blog") return moved(origin, listUrl(1, filter));
  if (path === "/blog/sitemap.xml") {
    const { results } = await db.prepare(`select slug from blog_posts where hidden = 0 order by date desc, slug`).all<{ slug: string }>();
    const urls = [...Array.from({ length: pageCount(results.length) }, (_, i) => listUrl(i + 1)), ...results.map((r) => `/blog/${r.slug}`)];
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${origin}${u}</loc></url>\n`).join("")}</urlset>\n`,
      { headers: { "content-type": "application/xml", "cache-control": `public, max-age=${BLOG_MAX_AGE}` } },
    );
  }
  if (path !== "/blog/" && path.endsWith("/")) return moved(origin, path.replace(/\/+$/, ""));

  const list = LIST.exec(path);
  if (list) {
    const n = Number(list[1] ?? 1);
    if (n === 1 && path !== "/blog/") return moved(origin, listUrl(1, filter));
    const { sql, args } = where(filter);
    const total = (await db.prepare(`select count(*) as n from blog_posts where ${sql}`).bind(...args).first<{ n: number }>())?.n ?? 0;
    if (n > pageCount(total)) return page(missingPage(origin), 404);
    const { results } = await db.prepare(`select ${SUMMARY} from blog_posts where ${sql} order by date desc, slug limit ? offset ?`).bind(...args, PER_PAGE, (n - 1) * PER_PAGE).all<PostSummary>();
    return page(listPage(results, n, total, origin, filter));
  }

  const slug = /^\/blog\/([a-z0-9-]+)$/.exec(path)?.[1];
  const post = slug && (await db.prepare(`select ${SUMMARY}, cover_alt as "coverAlt", html from blog_posts where slug = ? and hidden = 0`).bind(slug).first<PostPage>());
  if (!post) return page(missingPage(origin), 404);
  // the neighbours in the list's order: newest first, then by address
  const [newer, older] = await Promise.all([
    db.prepare(`select slug, title from blog_posts where hidden = 0 and (date > ?1 or (date = ?1 and slug < ?2)) order by date, slug desc limit 1`).bind(post.date, post.slug).first<PostLink>(),
    db.prepare(`select slug, title from blog_posts where hidden = 0 and (date < ?1 or (date = ?1 and slug > ?2)) order by date desc, slug limit 1`).bind(post.date, post.slug).first<PostLink>(),
  ]);
  return page(postPage(post, newer, older, origin));
}

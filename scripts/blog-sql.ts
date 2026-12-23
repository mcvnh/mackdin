/** The SQL that publishes a post (tables: migrations/0009_blog.sql). `wrangler d1 execute` takes no parameters, only text. */
import type { PostPage } from "../worker/blogPages.ts";

export const quote = (v: string | number | null) => {
  if (v === null) return "null";
  if (typeof v === "number") return String(v);
  // SQLite would end the text there
  if (v.includes("\0")) throw new Error("a file has a NUL character");
  return `'${v.replace(/'/g, "''")}'`;
};

/** D1 refuses a statement over 100 KB. */
const MAX_STATEMENT = 100_000;

/** `files` are the post's own, by name; null for a picture, which is in R2. */
export function publishSql(p: PostPage, files: Record<string, string | null>): string {
  const post = { slug: p.slug, title: p.title, description: p.description, level: p.level, date: p.date, minutes: p.minutes, cover_alt: p.coverAlt, version: p.version, html: p.html };
  const out = [
    `delete from blog_files where slug = ${quote(p.slug)};`,
    ...Object.entries(files).map(([name, content]) => `insert into blog_files (slug, name, version, content) values (${[p.slug, name, p.version, content].map(quote).join(", ")});`),
    // last: this is what readers see
    `insert or replace into blog_posts (${Object.keys(post).join(", ")}) values (${Object.values(post).map(quote).join(", ")});`,
  ];
  for (const s of out) if (Buffer.byteLength(s) > MAX_STATEMENT) throw new Error(`too large for the database (100 KB at a time): ${s.slice(0, 90)}…`);
  return `${out.join("\n")}\n`;
}

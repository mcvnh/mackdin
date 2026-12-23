/** The blog: what a post's folder must have to be published (scripts/blog-site.ts), and what readers get from the database (worker/blog.ts). */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { filesIn, gate, previewFiles, readPost, RULES } from "../scripts/blog-site";
import { publishSql } from "../scripts/blog-sql";
import { EXAMPLES } from "../src/io/examples";
import { fromShareHash, shareUrl } from "../src/io/persist";
import type { Circuit } from "../src/model/types";
import { handleBlog } from "../worker/blog";
import { assetsPath, LEVELS, PER_PAGE, type Level } from "../worker/blogPages";
import type { DB, Stmt } from "../worker/circuits";
import type { Bucket } from "../worker/shares";

const SITE = "https://example.com";
const linkOf = (c: Circuit) => new URL(shareUrl(c, SITE)).hash;
let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "blog-"))));

/** Enough of a PNG for its size to be read. */
function png(width: number, height: number) {
  const b = Buffer.alloc(24);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

/** A post that follows the rules of its level, changed by `edit`. */
function write(slug: string, o: { level?: Level; date?: string; approve?: boolean; edit?: (md: string) => string } = {}) {
  const { level = "beginner", date = "2026-01-01", approve = true, edit = (s) => s } = o;
  const need = RULES[level];
  const dir = join(root, slug);
  mkdirSync(join(dir, "images"), { recursive: true });
  mkdirSync(join(dir, "circuits"), { recursive: true });
  const n = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
  writeFileSync(join(dir, "cover.png"), png(1200, 630));
  for (const i of n(need.images)) writeFileSync(join(dir, "images", `p${i}.png`), png(700, 400));
  for (const i of n(need.circuits)) {
    writeFileSync(join(dir, "images", `c${i}-schematic.png`), png(700, 400));
    writeFileSync(join(dir, "circuits", `c${i}.json`), JSON.stringify({ format: "mackdin/1", link: linkOf(EXAMPLES[0].build()), circuit: EXAMPLES[0].build() }));
  }
  const md = `---
title: Title of ${slug}
description: What it teaches.
level: ${level}
date: ${date}
cover_alt: A circuit
---
Opening.

## Steps
${n(need.steps).map((i) => `### Step ${i}: Do ${i}\n\nText.\n`).join("\n")}
${n(need.images).map((i) => `![A plot of the output voltage](images/p${i}.png)\n`).join("\n")}
## Try it

${n(need.circuits).map((i) => `[Circuit ${i}](circuits/c${i}.json)\n`).join("\n")}`;
  writeFileSync(join(dir, "post.md"), edit(md));
  if (approve) writeFileSync(join(dir, "review.md"), `---\nverdict: approved\nhash: ${readPost(slug, dir).version}\n---\n`);
  return dir;
}

/** The Worker's blog on a real database with the real tables, and a bucket in memory. */
function site() {
  const raw = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) raw.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []): Stmt => ({
    bind: (...v) => stmt(sql, v),
    first: async <T,>() => (raw.prepare(sql).get(...(args as never[])) as T) ?? null,
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...(args as never[])).changes) } }),
  });
  const db: DB = { prepare: (sql) => stmt(sql) };
  const stored = new Map<string, Buffer>();
  const bucket: Bucket = {
    put: async () => {},
    get: async (k) => (stored.has(k) ? { body: new Response(new Uint8Array(stored.get(k)!)).body } : null),
    delete: async () => {},
  };
  return {
    raw,
    /** what `pnpm blog publish` stores */
    publish(slug: string) {
      const p = readPost(slug, join(root, slug));
      const files = filesIn(p.dir);
      for (const f of files) if (f.endsWith(".png")) stored.set(`${assetsPath(p)}/${f}`, readFileSync(join(p.dir, f)));
      raw.exec(publishSql(p, Object.fromEntries(files.map((f) => [f, f.endsWith(".png") ? null : readFileSync(join(p.dir, f), "utf8")]))));
      return p;
    },
    async get(path: string) {
      const res = await handleBlog(path, SITE, db, bucket);
      return { status: res.status, headers: res.headers, text: await res.text() };
    },
  };
}
const listed = (html: string) => [...html.matchAll(/<h2><a href="\/blog\/([\w-]+)"/g)].map((m) => m[1]);

describe("the published blog", () => {
  it("lists the newest first, a page at a time, and links the pages", async () => {
    const s = site();
    for (let i = 1; i <= PER_PAGE + 1; i++) {
      write(`post-${i}`, { date: `2026-01-0${i}` });
      s.publish(`post-${i}`);
    }
    const first = await s.get("/blog/");
    const second = await s.get("/blog/page/2");
    expect(listed(first.text)).toEqual(Array.from({ length: PER_PAGE }, (_, i) => `post-${PER_PAGE + 1 - i}`));
    expect(listed(second.text)).toEqual(["post-1"]);
    expect(first.text).toContain('<a rel="next" href="/blog/page/2">');
    expect(second.text).toContain('<a rel="prev" href="/blog/">');
    expect((await s.get("/blog/page/3")).status).toBe(404);
    const map = (await s.get("/blog/sitemap.xml")).text;
    for (const u of ["/blog/", "/blog/page/2", "/blog/post-1"]) expect(map).toContain(`<loc>${SITE}${u}</loc>`);
  });

  it("each post links the ones published just before and after it, on the same day too", async () => {
    const s = site();
    for (const [slug, date] of [["a", "2026-01-02"], ["b", "2026-01-02"], ["c", "2026-01-01"]]) {
      write(slug, { date });
      s.publish(slug);
    }
    expect(listed((await s.get("/blog/")).text)).toEqual(["a", "b", "c"]);
    const near = async (slug: string) => [...(await s.get(`/blog/${slug}`)).text.matchAll(/<a rel="(prev|next)" href="\/blog\/(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(await near("a")).toEqual(["next b"]);
    expect(await near("b")).toEqual(["prev a", "next c"]);
    expect(await near("c")).toEqual(["prev b"]);
  });

  it("has a page to show before the first post, without page numbers", async () => {
    const { status, text } = await site().get("/blog/");
    expect(status).toBe(200);
    expect(text).toContain("No articles yet");
    expect(text).not.toContain('class="pager"');
  });

  it("a post shows its level, featured image and steps, and a circuit that opens in the editor and on the page", async () => {
    const s = site();
    write("a-post", { level: "intermediate" });
    s.publish("a-post");
    const { text: html } = await s.get("/blog/a-post");
    expect(html).toContain('<span class="level intermediate">Intermediate</span>');
    expect(html).toContain('<span class="step-n">Step 4</span>');
    const hash = /href="\/app(#c=[^"]+)"/.exec(html)![1];
    expect(html).toContain(`data-embed="/e/link${hash}"`);
    expect(fromShareHash(hash)!.parts.map((p) => p.name)).toEqual(EXAMPLES[0].build().parts.map((p) => p.name));
    // every picture it uses is in the bucket, the featured image among them
    const pictures = [...html.matchAll(/src="(\/blog\/[^"]+\.png)"/g)].map((m) => m[1]);
    expect(pictures.some((x) => x.endsWith("/cover.png"))).toBe(true);
    for (const src of pictures) {
      const r = await s.get(src);
      expect([r.status, r.headers.get("content-type")], src).toEqual([200, "image/png"]);
    }
  });

  it("publishing again replaces the post, and its pictures get new addresses", async () => {
    const s = site();
    write("a-post");
    const before = s.publish("a-post");
    write("a-post", { edit: (md) => md.replace("Opening.", "It's a 'new' opening; -- really.") });
    const after = s.publish("a-post");
    expect(after.version).not.toBe(before.version);
    const { text } = await s.get("/blog/a-post");
    expect(text).toContain("It&#39;s a &#39;new&#39; opening; -- really.");
    expect(text).not.toContain(before.version);
    // what `pnpm blog pull` brings back
    const kept = s.raw.prepare(`select name, content from blog_files where slug = 'a-post' order by name`).all() as { name: string; content: string | null }[];
    expect(kept.map((f) => f.name)).toEqual(filesIn(join(root, "a-post")));
    expect(kept.find((f) => f.name === "post.md")!.content).toBe(readFileSync(join(root, "a-post/post.md"), "utf8"));
    expect(kept.find((f) => f.name === "cover.png")!.content).toBeNull();
  });

  it("a hidden post is nowhere to be found until it is shown or published again", async () => {
    const s = site();
    for (const [slug, date] of [["a", "2026-01-03"], ["b", "2026-01-02"], ["c", "2026-01-01"]]) {
      write(slug, { date });
      s.publish(slug);
    }
    s.raw.exec(`update blog_posts set hidden = 1 where slug = 'b'`);
    expect(listed((await s.get("/blog/")).text)).toEqual(["a", "c"]);
    expect((await s.get("/blog/b")).status).toBe(404);
    expect((await s.get("/blog/sitemap.xml")).text).not.toContain("/blog/b<");
    expect((await s.get("/blog/a")).text).toContain('<a rel="next" href="/blog/c">');
    expect((await s.get("/blog/c")).text).toContain('<a rel="prev" href="/blog/a">');
    s.publish("b");
    expect((await s.get("/blog/b")).status).toBe(200);
  });

  it("answers other addresses with one form of each page, or not found", async () => {
    const s = site();
    write("a-post");
    const p = s.publish("a-post");
    for (const [from, to] of [["/blog", "/blog/"], ["/blog/a-post/", "/blog/a-post"], ["/blog/page/1", "/blog/"]]) {
      const r = await s.get(from);
      expect([r.status, r.headers.get("location")], from).toEqual([308, SITE + to]);
    }
    for (const path of ["/blog/nothing", "/blog/page/0", "/blog/page/x", "/blog/A'--", `/blog/a-post/${p.version}/none.png`, `/blog/a-post/${p.version}/../../shares/x.png`, "/blog/a-post/post.md"])
      expect((await s.get(path)).status, path).toBe(404);
  });
});

it("Cloudflare keeps a page for 5 minutes, and a picture may be kept for good", async () => {
  const s = site();
  write("a-post");
  const p = s.publish("a-post");
  expect((await s.get("/blog/")).headers.get("cache-control")).toBe("public, max-age=300");
  expect((await s.get(`/${assetsPath(p)}/cover.png`)).headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
});

describe("the text", () => {
  it("keeps a value and its unit on one line, except in code", () => {
    expect(readPost("a-post", write("a-post", { edit: (s) => s.replace("Opening.", "Use 200 Ω, 4.7 µF and 2 Volumes, or `5 V`.") })).html).toContain("Use 200&nbsp;Ω, 4.7&nbsp;µF and 2 Volumes, or <code>5 V</code>.");
  });

  const html = (text: string) => readPost("a-post", write("a-post", { edit: (s) => s.replace("Opening.", () => text) }));

  it("renders LaTeX in a sentence and on its own, and leaves dollars and code alone", () => {
    const { html: out, problems } = html("With $R = \\frac{V}{I}$ you pay $5 to $10, or \\$3, `$x$`.\n\n$$\nP = I^2 R = 5\\,\\mathrm{W}\n$$\n\nAfter.");
    expect(problems).toEqual([]);
    expect(out.match(/<annotation encoding="application\/x-tex">/g)).toHaveLength(2);
    expect(out).toMatch(/<p>With <span class="katex">[\s\S]*<\/span> you pay \$5 to \$10, or \$3, <code>\$x\$<\/code>\.<\/p>/);
    expect(out).toMatch(/<div class="formula" tabindex="0"><span class="katex-display">/);
    expect(out).toContain("<p>After.</p>");
    expect(out).not.toMatch(/[\uE000\uE001]/);
  });

  it("reports a formula with a mistake, and one in a heading", () => {
    expect(html("$\\frac{1}{$").problems.join()).toMatch(/formula/);
    expect(html("## About $x$\n").problems.join()).toMatch(/no formulas in headings/);
  });

  it("a post full of formulas is stored whole, and only it loads the styles for them", async () => {
    const s = site();
    write("plain");
    s.publish("plain");
    write("full", { edit: (md) => md.replace("Opening.", () => Array.from({ length: 60 }, (_, i) => `$$R_{${i}} = \\frac{V_s - V_f}{I} = 200\\,\\Omega$$`).join("\n\n")) });
    const p = s.publish("full");
    expect(p.html.length).toBeGreaterThan(100_000);
    const page = (await s.get("/blog/full")).text;
    expect(page).toContain(p.html);
    expect(page).toContain("/katex/katex.css");
    expect((await s.get("/blog/plain")).text).not.toContain("/katex/katex.css");
  });

  it("shows HTML in a post as text", () => {
    expect(readPost("a-post", write("a-post", { edit: (s) => s.replace("Opening.", "<script>alert(1)</script>") })).html).not.toContain("<script>alert");
  });
});

describe("what may be published", () => {
  it.each(LEVELS)("a %s post must have its level's pictures, steps and circuits", (level) => {
    const dir = write("full", { level });
    expect(readPost("full", dir).problems).toEqual([]);
    const without = (cut: RegExp) => readPost("full", write(`cut-${LEVELS.indexOf(level)}-${cut.source.length}`, { level, edit: (s) => s.replace(cut, "") })).problems.join("\n");
    expect(without(/!\[.*\n/)).toMatch(/pictures in the text/);
    expect(without(/### Step \d: .*\n/)).toMatch(/steps/);
    expect(without(/\[Circuit 1\].*\n/)).toMatch(/circuits to run/);
  });

  it.each([
    ["a featured image without a description", (s: string) => s.replace("cover_alt: A circuit\n", ""), /cover_alt/],
    ["an unknown level", (s: string) => s.replace("level: beginner", "level: expert"), /level must be/],
    ["steps out of order", (s: string) => s.replace("Step 2", "Step 5"), /count up from 1/],
    ["a picture that isn't there", (s: string) => s.replace("p1.png", "p9.png"), /no such picture/],
    ["a link that goes nowhere", (s: string) => s.replace("Opening.", "[x](/help/nothing)"), /no such page/],
    ["text after the circuits' section", (s: string) => `${s}\n## More\n`, /last section/],
  ])("reports %s", (_, edit, message) => {
    expect(readPost("bad", write("bad", { edit, approve: false })).problems.join("\n")).toMatch(message);
  });

  it("needs an approving review of exactly this version", () => {
    const dir = write("a-post", { approve: false });
    const why = () => gate(readPost("a-post", dir)).join("\n");
    const review = (verdict: string) => writeFileSync(join(dir, "review.md"), `---\nverdict: ${verdict}\nhash: ${readPost("a-post", dir).version}\n---\n`);
    expect(why()).toMatch(/not reviewed yet/);
    review("changes-requested");
    expect(why()).toMatch(/changes-requested/);
    review("approved");
    expect(why()).toBe("");
    writeFileSync(join(dir, "images/p1.png"), png(701, 400));
    expect(why()).toMatch(/changed since it was approved/);
  });

  it("setting the date needs no new review", () => {
    const dir = write("a-post");
    const md = join(dir, "post.md");
    writeFileSync(md, readFileSync(md, "utf8").replace("2026-01-01", "2026-02-02"));
    expect(gate(readPost("a-post", dir))).toEqual([]);
  });

  it("knows the posts it links to, which must be published first", () => {
    expect(readPost("a-post", write("a-post", { edit: (s) => s.replace("Opening.", "[x](/blog/another)") })).linksTo).toEqual(["another"]);
  });

  it("the local preview shows what a post lacks, with its pictures", () => {
    write("a-post", { approve: false });
    const files = previewFiles(SITE, root);
    const html = files["blog/a-post.html"] as string;
    expect(html).toContain("not reviewed yet");
    for (const [, src] of html.matchAll(/src="\/(blog\/[^"]+\.png)"/g)) expect(files, src).toHaveProperty([src]);
  });
});

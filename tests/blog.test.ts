/** The blog (scripts/blog-site.ts): what gets published, what is held back and why, and that every post's circuits run. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { blogFiles, blogUrls, BLOG_DIR, gate, LEVELS, PER_PAGE, readPost, readPosts, RULES, type Level } from "../scripts/blog-site";
import { EXAMPLES } from "../src/io/examples";
import { fromShareHash, parseCircuit, shareUrl } from "../src/io/persist";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { runNetlist } from "../src/sim/engine";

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
function write(slug: string, o: { level?: Level; status?: string; date?: string; approve?: boolean; edit?: (md: string) => string } = {}) {
  const { level = "beginner", status = "published", date = "2026-01-01", approve = true, edit = (s) => s } = o;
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
status: ${status}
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
  if (approve) writeFileSync(join(dir, "review.md"), `---\nverdict: approved\nhash: ${readPost(slug, dir).hash}\n---\n`);
  return dir;
}

describe("pages", () => {
  it("lists the newest first, a page at a time, and links the pages", () => {
    for (let i = 1; i <= PER_PAGE + 1; i++) write(`post-${i}`, { date: `2026-01-0${i}` });
    const files = blogFiles(SITE, { root });
    const listed = (f: string) => [...(files[f] as string).matchAll(/<h2><a href="\/blog\/([\w-]+)"/g)].map((m) => m[1]);
    expect(listed("blog/index.html")).toEqual(Array.from({ length: PER_PAGE }, (_, i) => `post-${PER_PAGE + 1 - i}`));
    expect(listed("blog/page/2.html")).toEqual(["post-1"]);
    expect(files["blog/index.html"]).toContain('<a rel="next" href="/blog/page/2">');
    expect(files["blog/page/2.html"]).toContain('<a rel="prev" href="/blog/">');
    expect(files["blog/page/3.html"]).toBeUndefined();
    expect(blogUrls(root)).toEqual(expect.arrayContaining(["/blog/", "/blog/page/2", "/blog/post-1"]));
  });

  it("has a page to show before the first post, without page numbers", () => {
    const files = blogFiles(SITE, { root });
    expect(Object.keys(files)).toEqual(["blog/index.html"]);
    expect(files["blog/index.html"]).toContain("No articles yet");
    expect(files["blog/index.html"]).not.toContain('class="pager"');
  });

  it("a post shows its level, featured image and steps, and a circuit that opens in the editor and on the page", () => {
    write("a-post", { level: "intermediate" });
    const files = blogFiles(SITE, { root });
    const html = files["blog/a-post.html"] as string;
    expect(html).toContain('<span class="level intermediate">Intermediate</span>');
    expect(html).toContain('<img class="cover" src="/blog/a-post/cover.png"');
    expect(html).toContain('<span class="step-n">Step 4</span>');
    const hash = /href="\/app(#c=[^"]+)"/.exec(html)![1];
    expect(html).toContain(`data-embed="/e/link${hash}"`);
    expect(fromShareHash(hash)!.parts.map((p) => p.name)).toEqual(EXAMPLES[0].build().parts.map((p) => p.name));
    // every file of the site it uses is there
    for (const [, src] of html.matchAll(/src="\/(blog\/[^"]+)"/g)) expect(files, src).toHaveProperty([src]);
  });

  it("keeps a value and its unit on one line, except in code", () => {
    write("a-post", { edit: (s) => s.replace("Opening.", "Use 200 Ω, 4.7 µF and 2 Volumes, or `5 V`.") });
    expect(blogFiles(SITE, { root })["blog/a-post.html"]).toContain("Use 200&nbsp;Ω, 4.7&nbsp;µF and 2 Volumes, or <code>5 V</code>.");
  });

  it("shows HTML in a post as text", () => {
    write("a-post", { edit: (s) => s.replace("Opening.", "<script>alert(1)</script>") });
    expect(blogFiles(SITE, { root })["blog/a-post.html"]).not.toContain("<script>alert");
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

  it("drafts are left out of the build, and show on the development server", () => {
    write("a-draft", { status: "draft" });
    expect(blogFiles(SITE, { root })["blog/a-draft.html"]).toBeUndefined();
    expect(blogUrls(root)).toEqual(["/blog/"]);
    expect(blogFiles(SITE, { root, drafts: true })["blog/a-draft.html"]).toContain("Draft.");
  });

  it("stops the build for a post without a review, or changed since it", () => {
    const dir = write("a-post", { approve: false });
    expect(() => blogFiles(SITE, { root })).toThrow(/not reviewed yet/);
    const review = (verdict: string, hash: string) => writeFileSync(join(dir, "review.md"), `---\nverdict: ${verdict}\nhash: ${hash}\n---\n`);
    review("changes-requested", readPost("a-post", dir).hash);
    expect(() => blogFiles(SITE, { root })).toThrow(/changes-requested/);
    review("approved", readPost("a-post", dir).hash);
    expect(blogFiles(SITE, { root })).toHaveProperty(["blog/a-post.html"]);
    writeFileSync(join(dir, "images/p1.png"), png(701, 400));
    expect(() => blogFiles(SITE, { root })).toThrow(/changed since it was approved/);
  });

  it("publishing an approved draft (status and date) needs no new review", () => {
    const dir = write("a-post", { status: "draft" });
    const md = join(dir, "post.md");
    writeFileSync(md, readFileSync(md, "utf8").replace("status: draft", "status: published").replace("2026-01-01", "2026-02-02"));
    expect(gate(readPost("a-post", dir))).toEqual([]);
  });

  it("a published post can't link to a draft", () => {
    write("a-draft", { status: "draft" });
    write("a-post", { edit: (s) => s.replace("Opening.", "[x](/blog/a-draft)") });
    expect(() => blogFiles(SITE, { root })).toThrow(/isn't published/);
  });
});

describe("the posts in blog/", () => {
  it("the published ones follow the rules and are approved as they are", () => {
    expect(() => blogFiles(SITE)).not.toThrow();
  });

  it("every circuit simulates, drafts' too, and its link is of the same circuit", async () => {
    for (const p of readPosts())
      for (const name of p.circuits) {
        const file = JSON.parse(readFileSync(join(BLOG_DIR, p.slug, "circuits", `${name}.json`), "utf8"));
        const circuit = parseCircuit(file);
        expect(circuit.parts.length).toBe(file.circuit.parts.length); // unknown parts are dropped
        expect(file.link).toBe(linkOf(circuit));
        const nl = generateNetlist(circuit);
        const r = await runNetlist(nl.text);
        expect([...nl.errors, ...r.errors, ...(r.ok && r.stoppedAt === undefined ? [] : ["did not finish"])], `${p.slug}: ${name}`).toEqual([]);
      }
  });
});

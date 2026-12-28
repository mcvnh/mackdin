/**
 * Blog posts while they are being written: folders in blog/ on the writer's computer, which git ignores.
 * `pnpm blog publish` (scripts/blog-cli.ts) puts a post in D1 and its pictures in R2, where the Worker
 * reads them (worker/blog.ts). This file reads a post's folder, checks it and turns it into HTML.
 *
 *   blog/<slug>/post.md              front matter (title, description, level, cover_alt, date) and text
 *   blog/<slug>/cover.png            the featured image, 1200×630, also the link preview
 *   blog/<slug>/circuits.ts          the post's circuits, built with CircuitBuilder
 *   blog/<slug>/circuits/<name>.json made from circuits.ts by `pnpm blog circuits <slug>`, with its `link` (#c=…)
 *   blog/<slug>/images/<name>.png    pictures, most of them made by `pnpm blog images <slug>`
 *   blog/<slug>/review.md            the reviewer's verdict, with the hash of the version it is about
 *
 * What a post must have depends on its level (RULES). It can only be published if it follows them and has
 * an approving review of exactly this version. The dev server shows the folders at /blog, with what each lacks.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import katex from "katex";
import { Marked, type Token, type Tokens } from "marked";
import { assetsPath, COVER, LEVELS, listPage, listUrl, matches, NO_FILTER, pageCount, PER_PAGE, postPage, type Filter, type Level, type PostPage } from "../worker/blogPages.ts";
import { esc } from "../worker/pageParts.ts";
import { helpUrls, plain, pngSize, slug as anchorOf } from "./help-site.ts";

export const BLOG_DIR = resolve(import.meta.dirname, "../blog");

/** The least a post needs, by level, besides a featured image. */
export const RULES: Record<Level, { images: number; steps: number; circuits: number }> = {
  beginner: { images: 1, steps: 3, circuits: 1 },
  intermediate: { images: 2, steps: 4, circuits: 1 },
  advanced: { images: 3, steps: 5, circuits: 2 },
};

export interface Post extends PostPage {
  dir: string;
  /** the circuits the post shows, by name */
  circuits: string[];
  /** other posts it links to: they must be published before it is */
  linksTo: string[];
  /** what breaks the rules */
  problems: string[];
  /** pictures the post uses, relative to its folder */
  pictures: string[];
}

/** The `key: value` lines between the `---` lines at the top of a file, and the text after them. */
export function frontMatter(source: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  const meta: Record<string, string> = {};
  for (const line of m?.[1].split(/\r?\n/) ?? []) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^"(.*)"$/, "$1");
  }
  return { meta, body: m ? source.slice(m[0].length) : source };
}

/** A folder's files, sorted, without hidden ones. */
export const filesIn = (dir: string, under = ""): string[] =>
  readdirSync(join(dir, under), { withFileTypes: true })
    .filter((e) => !e.name.startsWith("."))
    .flatMap((e) => (e.isDirectory() ? filesIn(dir, `${under}${e.name}/`) : `${under}${e.name}`))
    .sort();

/** Changes with anything a reader sees; its date and the review itself don't count. */
function hashOf(dir: string): string {
  const h = createHash("sha256");
  for (const f of filesIn(dir)) {
    if (f === "review.md") continue;
    let data: string | Buffer = readFileSync(join(dir, f));
    if (f === "post.md") {
      const { meta, body } = frontMatter(data.toString("utf8"));
      data = JSON.stringify([Object.entries(meta).filter(([k]) => k !== "date"), body]);
    }
    h.update(`${f}\0${data.length}\0`).update(data);
  }
  return h.digest("hex").slice(0, 16);
}

const validDate = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
const PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';

/** The link in a paragraph that is only a link to a circuit file: where the reader can run it. */
function circuitLink(tokens: Token[] | undefined): Tokens.Link | undefined {
  const link = tokens?.length === 1 && tokens[0].type === "link" ? (tokens[0] as Tokens.Link) : undefined;
  return link && /^circuits\/[\w-]+\.json$/.test(link.href) ? link : undefined;
}

/**
 * LaTeX in a post: `$…$` in a sentence, and `$$…$$` in a paragraph of its own. As in Pandoc, a `$` next to
 * a space, or closing before a digit, is only a dollar sign, so "$5 to $10" stays as it is; `\$` always is.
 */
const INLINE_MATH = /^\$(?!\s)((?:\\[\s\S]|[^\\$`\n])+?)(?<!\s)\$(?!\d)/;
const BLOCK_MATH = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/;

export function readPost(slug: string, dir = join(BLOG_DIR, slug)): Post {
  const { meta, body } = frontMatter(readFileSync(join(dir, "post.md"), "utf8"));
  const problems: string[] = [];
  const version = hashOf(dir);
  const url = `/${assetsPath({ slug, version })}`;
  const images = new Set<string>();
  const linksTo = new Set<string>();
  const circuits: string[] = [];
  const pictures = new Set<string>();
  const seen = new Map<string, number>();
  const steps: number[] = [];
  /** formulas as HTML, put in at the end so that nothing done to the text touches them */
  const formulas: string[] = [];
  const HOLE = /\uE000(\d+)\uE001/g;
  const formula = (tex: string, displayMode: boolean): string => {
    try {
      // HTML to look at and MathML for screen readers
      const html = katex.renderToString(tex.trim(), { displayMode, strict: false });
      formulas.push(displayMode ? `<div class="formula" tabindex="0">${html}</div>\n` : html);
    } catch (e) {
      problems.push(`formula ${tex.trim()}: ${(e as Error).message.replace(/^KaTeX parse error: /, "")}`);
      formulas.push(`<code>${esc(tex)}</code>`);
    }
    return `\uE000${formulas.length - 1}\uE001`;
  };
  let lastSection = "";
  let circuitsAt: string[] = [];

  /** A picture's file, address and size; reported when it is missing. */
  const picture = (name: string) => {
    const file = join(dir, name);
    if (!/^(images\/)?[\w-]+\.png$/.test(name) || !existsSync(file)) {
      problems.push(`${name}: no such picture (PNG files in images/)`);
      return { src: "", size: "" };
    }
    pictures.add(name);
    const { width, height } = pngSize(file);
    return { src: `${url}/${name}`, size: ` width="${width}" height="${height}"` };
  };

  const tryIt = (link: Tokens.Link): string => {
    const name = link.href.slice("circuits/".length, -".json".length);
    circuits.push(name);
    circuitsAt.push(lastSection);
    let hash = "";
    try {
      hash = String((JSON.parse(readFileSync(join(dir, link.href), "utf8")) as { link?: string }).link ?? "");
      if (!/^#c=[\w+$-]+$/.test(hash)) problems.push(`${link.href}: has no link. Make it with pnpm blog circuits ${slug}`);
    } catch (e) {
      problems.push(`${link.href}: ${(e as Error).message}`);
    }
    const { src, size } = picture(`images/${name}-schematic.png`);
    return `<figure class="try-circuit">
  <div class="try-frame" data-embed="/e/link${hash}" data-title="${esc(link.text)}"><img src="${src}" alt="Schematic: ${esc(link.text)}"${size} loading="lazy" /><button type="button" data-run hidden>${PLAY}Run it here</button></div>
  <figcaption><strong>${esc(link.text)}</strong><a href="/app${hash}">Open in the editor</a></figcaption>
</figure>\n`;
  };

  const checkLink = (to: string) => {
    if (/^(https:|mailto:)/.test(to) || to.startsWith("#")) return;
    const path = to.split(/[?#]/)[0];
    const post = /^\/blog\/([a-z0-9-]+)$/.exec(path)?.[1];
    if (post) return void linksTo.add(post);
    const pages = ["/", "/app", "/blog/", "/privacy", "/terms", ...helpUrls()];
    if (!pages.includes(path)) problems.push(`link to ${to}: no such page. Use an https:// address or one of this site's, such as /help/results`);
  };

  const marked = new Marked({
    extensions: [
      {
        name: "blockMath",
        level: "block",
        start: (src) => /(?:^|\n) {0,3}\$\$/.exec(src)?.index,
        tokenizer(src) {
          const m = BLOCK_MATH.exec(src);
          return m ? { type: "blockMath", raw: m[0], tex: m[1] } : undefined;
        },
        renderer: (token) => formula(token.tex, true),
      },
      {
        name: "inlineMath",
        level: "inline",
        start: (src) => src.indexOf("$"),
        tokenizer(src) {
          const m = INLINE_MATH.exec(src);
          return m ? { type: "inlineMath", raw: m[0], tex: m[1] } : undefined;
        },
        renderer: (token) => formula(token.tex, false),
      },
    ],
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const text = plain(this.parser.parseInline(tokens, this.parser.textRenderer));
        if (html.includes("\uE000")) problems.push(`"${text.replace(HOLE, "…")}": no formulas in headings, which also make the list of sections`);
        if (depth === 1) problems.push(`"# ${text}": the title comes from the front matter, so start at ##`);
        if (depth === 2) lastSection = text;
        const base = anchorOf(text);
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        const id = n ? `${base}-${n}` : base;
        const anchor = `<a class="anchor" href="#${id}" aria-label="Link to this section">#</a>`;
        const step = depth === 3 && /^Step (\d+): /.exec(text);
        if (step) steps.push(Number(step[1]));
        return step
          ? `<h3 class="step" id="${id}"><span class="step-n">Step ${step[1]}</span> ${html.replace(/^Step \d+: /, "")}${anchor}</h3>\n`
          : `<h${depth} id="${id}">${html}${anchor}</h${depth}>\n`;
      },
      paragraph({ tokens }) {
        const link = circuitLink(tokens);
        if (link) return tryIt(link);
        const only = tokens.length === 1 && tokens[0].type === "image";
        return only ? this.parser.parseInline(tokens) : `<p>${this.parser.parseInline(tokens)}</p>\n`;
      },
      link({ href, tokens }) {
        checkLink(href);
        return `<a href="${esc(href)}">${this.parser.parseInline(tokens)}</a>`;
      },
      image({ href, text, title }) {
        images.add(href);
        if (text.trim().length < 10) problems.push(`${href}: describe what the picture shows, for people who can't see it`);
        const { src, size } = picture(href);
        return `<figure><a class="shot" href="${src}"><img src="${src}" alt="${esc(text)}"${size} loading="lazy" /></a>${title ? `<figcaption>${esc(title)}</figcaption>` : ""}</figure>\n`;
      },
      // posts are markdown only: a tag shows as text
      html: ({ text }) => esc(text),
    },
  });
  const html = (marked.parse(body, { async: false }) as string)
    .replace(/<table>/g, '<div class="table" tabindex="0"><table>')
    .replace(/<\/table>/g, "</table></div>")
    // "200 Ω" stays on one line; code is left as it is, to be copied
    .replace(/<code>[\s\S]*?<\/code>|(\d) (?=(?:[pnµmkMG]?(?:V|A|W|Ω|F|H|Hz|s)|dB|°C)(?!\w))/g, (all, digit?: string) => (digit ? `${digit}&nbsp;` : all))
    .replace(HOLE, (_, n: string) => formulas[Number(n)]);

  const level = LEVELS.find((l) => l === meta.level);
  for (const k of ["title", "description", "cover_alt"]) if (!meta[k]) problems.push(`front matter: ${k} is missing`);
  if ((meta.description ?? "").length > 170) problems.push("front matter: description is over 170 characters, which search results cut");
  if (!level) problems.push(`front matter: level must be ${LEVELS.join(", ")}`);
  if (meta.date && !validDate(meta.date)) problems.push("front matter: date must be a real date, YYYY-MM-DD");
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug === "page") problems.push("folder name: use lower-case words and hyphens, and not \"page\"");

  const cover = picture("cover.png");
  if (cover.src) {
    const { width, height } = pngSize(join(dir, "cover.png"));
    if (width !== COVER.width || height !== COVER.height) problems.push(`cover.png: is ${width}×${height}, must be ${COVER.width}×${COVER.height}`);
  }
  if (level) {
    const need = RULES[level];
    const few = (have: number, least: number, what: string) => have < least && problems.push(`${what}: has ${have}, ${level} posts need at least ${least}`);
    few(images.size, need.images, "pictures in the text");
    few(steps.length, need.steps, 'steps ("### Step 1: …")');
    few(circuits.length, need.circuits, "circuits to run (a link to circuits/<name>.json in a paragraph of its own)");
  }
  if (steps.some((n, i) => n !== i + 1)) problems.push(`steps are numbered ${steps.join(", ")}: count up from 1`);
  // the post ends with the circuits, so a reader who followed the steps can try the result
  if (circuits.length && circuitsAt.some((s) => s !== lastSection)) problems.push(`the circuits to run must be in the last section ("${lastSection}")`);

  const text = plain(body.replace(/!\[[^\]]*\]\([^)]*\)/g, ""));
  return {
    slug,
    dir,
    title: meta.title ?? slug,
    description: meta.description ?? "",
    level: level ?? "beginner",
    date: meta.date ?? "",
    coverAlt: meta.cover_alt ?? "",
    minutes: Math.max(1, Math.round(text.split(/\s+/).length / 200)),
    html,
    circuits,
    linksTo: [...linksTo],
    version,
    problems,
    pictures: [...pictures],
  };
}

/** What is missing before this version may be published: an approving review of it. */
export function gate(post: Post): string[] {
  const file = join(post.dir, "review.md");
  const review = existsSync(file) ? frontMatter(readFileSync(file, "utf8")).meta : null;
  if (!review) return ["not reviewed yet (review.md)"];
  if (review.verdict !== "approved") return [`the review's verdict is "${review.verdict ?? ""}"`];
  if (review.hash !== post.version) return [`changed since it was approved: the review is of ${review.hash ?? "no version"}, this is ${post.version}`];
  return [];
}

/** Every post's folder: those never published first, then the newest. */
export function readPosts(root = BLOG_DIR): Post[] {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((d) => statSync(join(root, d)).isDirectory() && existsSync(join(root, d, "post.md")))
    .map((s) => readPost(s, join(root, s)))
    .sort((a, b) => (b.date || "9999").localeCompare(a.date || "9999") || a.slug.localeCompare(b.slug));
}

const notice = (p: Post) => {
  const lacks = [...p.problems, ...gate(p)];
  return `<div class="draft"><strong>Local preview.</strong> ${lacks.length ? `Before it can be published:<ul>${lacks.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "Reviewed and ready to publish."}</div>`;
};

/** The posts in blog/ as pages, for the dev server: address without the first slash → contents. The list shows what `filter` finds. */
export function previewFiles(site: string, root?: string, filter: Filter = NO_FILTER): Record<string, string | Uint8Array> {
  const posts = readPosts(root);
  const files: Record<string, string | Uint8Array> = {};
  const found = posts.filter((p) => matches(filter, p.level, `${p.title} ${p.description} ${readFileSync(join(p.dir, "post.md"), "utf8")}`));
  const pages = pageCount(found.length);
  for (let n = 1; n <= pages; n++) files[n === 1 ? "blog/index.html" : `${listUrl(n).slice(1)}.html`] = listPage(found.slice((n - 1) * PER_PAGE, n * PER_PAGE), n, found.length, site, filter);
  posts.forEach((p, i) => {
    files[`blog/${p.slug}.html`] = postPage(p, posts[i - 1] ?? null, posts[i + 1] ?? null, site, notice(p));
    for (const name of p.pictures) files[`${assetsPath(p)}/${name}`] = readFileSync(join(p.dir, name));
  });
  return files;
}

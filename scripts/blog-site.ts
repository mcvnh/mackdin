/**
 * The blog at /blog: static pages made from blog/<slug>/, in the look of the help center.
 *
 *   blog/<slug>/post.md              front matter (title, description, level, status, date, cover_alt) and text
 *   blog/<slug>/cover.png            the featured image, 1200×630, also the link preview
 *   blog/<slug>/circuits.ts          the post's circuits, built with CircuitBuilder
 *   blog/<slug>/circuits/<name>.json made from circuits.ts by `pnpm blog circuits <slug>`, each with its
 *                                    `link` (#c=…), so that building the site needs none of the app's code
 *   blog/<slug>/images/<name>.png    pictures, most of them made by `pnpm blog images <slug>`
 *   blog/<slug>/review.md            the reviewer's verdict, with the hash of the version it is about
 *
 * What a post must have depends on its level (RULES). A post is only built when its status is
 * `published`, and then it must follow the rules and have an approving review of exactly this version:
 * otherwise the build stops. The dev server shows drafts too, with what they still lack.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { Marked, type Token, type Tokens } from "marked";
import { BRAND, esc, helpUrls, plain, pngSize, slug as anchorOf, THEME_BUTTON, THEME_SCRIPT, VIEWER } from "./help-site.ts";

export const BLOG_DIR = resolve(import.meta.dirname, "../blog");
export const PER_PAGE = 6;

export const LEVELS = ["beginner", "intermediate", "advanced"] as const;
export type Level = (typeof LEVELS)[number];
/** The least a post needs, by level, besides a featured image. */
export const RULES: Record<Level, { images: number; steps: number; circuits: number }> = {
  beginner: { images: 1, steps: 3, circuits: 1 },
  intermediate: { images: 2, steps: 4, circuits: 1 },
  advanced: { images: 3, steps: 5, circuits: 2 },
};
const LEVEL_NOTE: Record<Level, string> = {
  beginner: "No background needed",
  intermediate: "For readers who know Ohm's law and basic parts",
  advanced: "For readers who design circuits",
};
const COVER = { width: 1200, height: 630 };

type Entry = { file: string; url: string };
export interface Post {
  slug: string;
  dir: string;
  title: string;
  description: string;
  level: Level;
  date: string;
  coverAlt: string;
  published: boolean;
  minutes: number;
  html: string;
  /** pictures and circuits the post shows, by the name used in post.md */
  images: string[];
  circuits: string[];
  /** identifies this version of the post: what a review is about */
  hash: string;
  /** what stands between this post and being published, besides its status */
  problems: string[];
  assets: Entry[];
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

const filesIn = (dir: string, under = ""): string[] =>
  readdirSync(join(dir, under), { withFileTypes: true })
    .filter((e) => !e.name.startsWith("."))
    .flatMap((e) => (e.isDirectory() ? filesIn(dir, `${under}${e.name}/`) : `${under}${e.name}`))
    .sort();

/** Changes with anything a reader sees; publishing (status, date) and the review itself don't count. */
function hashOf(dir: string): string {
  const h = createHash("sha256");
  for (const f of filesIn(dir)) {
    if (f === "review.md") continue;
    let data: string | Buffer = readFileSync(join(dir, f));
    if (f === "post.md") {
      const { meta, body } = frontMatter(data.toString("utf8"));
      data = JSON.stringify([Object.entries(meta).filter(([k]) => k !== "status" && k !== "date"), body]);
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

export function readPost(slug: string, dir = join(BLOG_DIR, slug), known: string[] = []): Post {
  const { meta, body } = frontMatter(readFileSync(join(dir, "post.md"), "utf8"));
  const problems: string[] = [];
  const url = `/blog/${slug}`;
  const images = new Set<string>();
  const circuits: string[] = [];
  const assets = new Map<string, Entry>();
  const seen = new Map<string, number>();
  const steps: number[] = [];
  let lastSection = "";
  let circuitsAt: string[] = [];

  /** A picture's file, address and size; reported when it is missing. */
  const picture = (name: string) => {
    const file = join(dir, name);
    if (!/^(images\/)?[\w-]+\.png$/.test(name) || !existsSync(file)) {
      problems.push(`${name}: no such picture (PNG files in images/)`);
      return { src: "", size: "" };
    }
    assets.set(name, { file, url: `${url}/${name}` });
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
    const pages = ["/", "/app", "/blog/", "/privacy", "/terms", ...helpUrls(), ...known.map((s) => `/blog/${s}`)];
    if (!pages.includes(path)) problems.push(`link to ${to}: no such page. Use an https:// address or one of this site's, such as /help/results`);
  };

  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const text = plain(this.parser.parseInline(tokens, this.parser.textRenderer));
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
  const html = (marked.parse(body, { async: false }) as string).replace(/<table>/g, '<div class="table" tabindex="0"><table>').replace(/<\/table>/g, "</table></div>")
    // "200 Ω" stays on one line; code is left as it is, to be copied
    .replace(/<code>[\s\S]*?<\/code>|(\d) (?=(?:[pnµmkMG]?(?:V|A|W|Ω|F|H|Hz|s)|dB|°C)(?!\w))/g, (all, digit?: string) => (digit ? `${digit}&nbsp;` : all));

  const level = LEVELS.find((l) => l === meta.level);
  for (const k of ["title", "description", "cover_alt"]) if (!meta[k]) problems.push(`front matter: ${k} is missing`);
  if ((meta.description ?? "").length > 170) problems.push("front matter: description is over 170 characters, which search results cut");
  if (!level) problems.push(`front matter: level must be ${LEVELS.join(", ")}`);
  if (meta.status !== "draft" && meta.status !== "published") problems.push("front matter: status must be draft or published");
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
    published: meta.status === "published",
    minutes: Math.max(1, Math.round(text.split(/\s+/).length / 200)),
    html,
    images: [...images],
    circuits,
    hash: hashOf(dir),
    problems,
    assets: [...assets.values()],
  };
}

/** What is missing before this version may be published: an approving review of it, and a date. */
export function gate(post: Post): string[] {
  const file = join(post.dir, "review.md");
  const review = existsSync(file) ? frontMatter(readFileSync(file, "utf8")).meta : null;
  const out: string[] = [];
  if (!review) out.push("not reviewed yet (review.md)");
  else if (review.verdict !== "approved") out.push(`the review's verdict is "${review.verdict ?? ""}"`);
  else if (review.hash !== post.hash) out.push(`changed since it was approved: the review is of ${review.hash ?? "no version"}, this is ${post.hash}`);
  if (post.published && !post.date) out.push("a published post needs a date");
  return out;
}

/** Every post, newest first; drafts without a date come before all others. */
export function readPosts(root = BLOG_DIR): Post[] {
  if (!existsSync(root)) return [];
  const slugs = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory() && existsSync(join(root, d, "post.md")));
  return slugs.map((s) => readPost(s, join(root, s), slugs)).sort((a, b) => (b.date || "9999").localeCompare(a.date || "9999") || a.slug.localeCompare(b.slug));
}

/** The published posts. Throws if one breaks the rules, so that it can't go live. */
function publishable(root?: string): Post[] {
  const posts = readPosts(root).filter((p) => p.published);
  const bad = posts.flatMap((p) => {
    const why = [...p.problems, ...gate(p)];
    // a link to a draft would lead nowhere on the live site
    for (const [, to] of p.html.matchAll(/href="\/blog\/([\w-]+)["#?]/g)) if (!posts.some((x) => x.slug === to)) why.push(`links to /blog/${to}, which isn't published`);
    return why.map((w) => `  blog/${p.slug}: ${w}`);
  });
  if (bad.length) throw new Error(`Blog posts marked as published can't be published:\n${bad.join("\n")}`);
  return posts;
}

const pageUrl = (n: number) => (n === 1 ? "/blog/" : `/blog/page/${n}`);
const pageCount = (posts: Post[]) => Math.max(1, Math.ceil(posts.length / PER_PAGE));
const badge = (l: Level) => `<span class="level ${l}">${l[0].toUpperCase()}${l.slice(1)}</span>`;
const day = (d: string) =>
  d ? `<time datetime="${d}">${new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</time>` : "<span>Not published</span>";
const facts = (p: Post) => `<p class="facts">${badge(p.level)}${day(p.date)}<span>${p.minutes} min read</span></p>`;

/** Every page's address, for the sitemap. */
export function blogUrls(root?: string): string[] {
  const posts = publishable(root);
  return [...Array.from({ length: pageCount(posts) }, (_, i) => pageUrl(i + 1)), ...posts.map((p) => `/blog/${p.slug}`)];
}

function shell(o: { site: string; url: string; title: string; description: string; head: string; body: string; home?: boolean }): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(o.title)} · MackDin blog</title>
    <meta name="description" content="${esc(o.description)}" />
    <link rel="canonical" href="${o.site}${o.url}" />
    <meta property="og:site_name" content="MackDin" />
    <meta property="og:title" content="${esc(o.title)}" />
    <meta property="og:description" content="${esc(o.description)}" />
    <meta property="og:url" content="${o.site}${o.url}" />
    <meta name="twitter:card" content="summary_large_image" />
    ${o.head}
    <link rel="icon" href="/favicon.svg" />
    <link rel="stylesheet" href="/legal.css" />
    <link rel="stylesheet" href="/help.css" />
    <link rel="stylesheet" href="/blog.css" />
    <script src="/site.js" defer></script>
    <script src="/blog.js" defer></script>
    ${THEME_SCRIPT}
  </head>
  <body class="help blog">
    <a class="skip" href="#content">Skip to the content</a>
    <header class="top">
      <nav aria-label="Site">
        ${BRAND}
        <a class="help-home" href="/blog/"${o.home ? ' aria-current="page"' : ""}>Blog</a>
        <a class="to-help" href="/help/">Help</a>
        ${THEME_BUTTON}
        <a class="open" href="/app" aria-label="Open the editor"><span>Open the </span>editor</a>
      </nav>
    </header>
    ${o.body}
    <footer><a href="/">MackDin</a> · <a href="/help/">Help</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></footer>
    ${VIEWER}
  </body>
</html>
`;
}

function listPage(posts: Post[], n: number, site: string): string {
  const pages = pageCount(posts);
  const shown = posts.slice((n - 1) * PER_PAGE, n * PER_PAGE);
  const step = (to: number, rel: string, label: string) => (to >= 1 && to <= pages ? `<a rel="${rel}" href="${pageUrl(to)}">${label}</a>` : `<span aria-hidden="true">${label}</span>`);
  const pager =
    pages > 1
      ? `<nav class="pager" aria-label="Pages">${step(n - 1, "prev", "Newer")}<ol>${Array.from({ length: pages }, (_, i) => i + 1)
          .map((i) => `<li><a href="${pageUrl(i)}" aria-label="Page ${i}"${i === n ? ' aria-current="page"' : ""}>${i}</a></li>`)
          .join("")}</ol>${step(n + 1, "next", "Older")}</nav>`
      : "";
  const cards = shown
    .map(
      (p, i) => `<li><article class="card">
          <a class="card-cover" href="/blog/${p.slug}" tabindex="-1" aria-hidden="true"><img src="/blog/${p.slug}/cover.png" alt="" width="${COVER.width}" height="${COVER.height}"${i > 1 ? ' loading="lazy"' : ""} /></a>
          ${facts(p)}
          <h2><a href="/blog/${p.slug}">${esc(p.title)}</a></h2>
          <p>${esc(p.description)}</p>
          ${p.published ? "" : '<p class="draft">Draft: only the development server shows it</p>'}
        </article></li>`,
    )
    .join("\n        ");
  return shell({
    site,
    url: pageUrl(n),
    title: n === 1 ? "Circuits, step by step" : `Circuits, step by step: page ${n}`,
    description: "Step-by-step articles about electronics, for beginners to circuit designers, each with a circuit you can run in the page.",
    head: `<meta property="og:type" content="website" />
    <meta property="og:image" content="${site}/og-image.png" />`,
    home: n === 1,
    body: `<main id="content" class="posts">
      <header>
        <h1>Circuits, step by step</h1>
        <p>Each article ends with its circuit, ready to run in the page.</p>
      </header>
      ${shown.length ? `<ul>\n        ${cards}\n      </ul>` : '<p class="none">No articles yet. Until the first one is out, the <a href="/help/getting-started">tutorial</a> is a good place to start.</p>'}
      ${pager}
    </main>`,
  });
}

function postPage(p: Post, posts: Post[], site: string): string {
  const url = `/blog/${p.slug}`;
  const at = posts.indexOf(p);
  const step = (x: Post | undefined, rel: string, label: string) => (x ? `<a rel="${rel}" href="/blog/${x.slug}"><small>${label}</small>${esc(x.title)}</a>` : "<span></span>");
  const lacks = p.published ? [] : [...p.problems, ...gate(p)];
  const ld = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: p.title,
    description: p.description,
    image: `${site}${url}/cover.png`,
    datePublished: p.date,
    proficiencyLevel: p.level,
    mainEntityOfPage: `${site}${url}`,
    author: { "@type": "Organization", name: "MackDin", url: `${site}/` },
  };
  return shell({
    site,
    url,
    title: p.title,
    description: p.description,
    head: `<meta property="og:type" content="article" />
    <meta property="og:image" content="${site}${url}/cover.png" />
    <meta property="og:image:width" content="${COVER.width}" />
    <meta property="og:image:height" content="${COVER.height}" />
    <meta property="og:image:alt" content="${esc(p.coverAlt)}" />
    <meta property="article:published_time" content="${p.date}" />
    <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`,
    body: `<main id="content" class="post">
      ${p.published ? "" : `<div class="draft"><strong>Draft.</strong> ${lacks.length ? `Before it can be published:<ul>${lacks.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "Reviewed and ready to publish."}</div>`}
      <p class="crumbs"><a href="/blog/">Blog</a></p>
      <article>
        <h1>${esc(p.title)}</h1>
        ${facts(p)}
        <p class="for">${LEVEL_NOTE[p.level]}.</p>
        <img class="cover" src="${url}/cover.png" alt="${esc(p.coverAlt)}" width="${COVER.width}" height="${COVER.height}" />
${p.html}
      </article>
      <p class="credit">Written with Claude and checked in the simulator. Thank you, Claude! Found a mistake? <a href="/help/feedback#report-a-problem">Tell us</a>.</p>
      <nav class="steps" aria-label="Newer and older articles">${step(posts[at - 1], "prev", "Newer")}${step(posts[at + 1], "next", "Older")}</nav>
    </main>`,
  });
}

/** Everything the build adds: file name in dist/ → contents. `drafts` is for the development server. */
export function blogFiles(site: string, { drafts = false, root }: { drafts?: boolean; root?: string } = {}): Record<string, string | Uint8Array> {
  const posts = drafts ? readPosts(root) : publishable(root);
  const files: Record<string, string | Uint8Array> = {};
  for (let n = 1; n <= pageCount(posts); n++) files[n === 1 ? "blog/index.html" : `blog/page/${n}.html`] = listPage(posts, n, site);
  for (const p of posts) {
    files[`blog/${p.slug}.html`] = postPage(p, posts, site);
    for (const a of p.assets) files[a.url.slice(1)] = readFileSync(a.file);
  }
  return files;
}

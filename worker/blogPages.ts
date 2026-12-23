/**
 * The blog's pages as HTML, from what is stored about each post. The Worker (worker/blog.ts) and the
 * local preview of drafts (scripts/blog-site.ts) both use these, so a draft looks as it will when published.
 */
import { BRAND, esc, FOOTER, THEME_BUTTON, THEME_SCRIPT, VIEWER } from "./pageParts.ts";

export const PER_PAGE = 6;
export const COVER = { width: 1200, height: 630 };

export const LEVELS = ["beginner", "intermediate", "advanced"] as const;
export type Level = (typeof LEVELS)[number];
const LEVEL_NOTE: Record<Level, string> = {
  beginner: "No background needed",
  intermediate: "For readers who know Ohm's law and basic parts",
  advanced: "For readers who design circuits",
};

/** What the list shows of a post. */
export interface PostSummary {
  slug: string;
  title: string;
  description: string;
  level: Level;
  /** YYYY-MM-DD, or empty for a draft */
  date: string;
  minutes: number;
  /** identifies this version of the post; part of its pictures' addresses, so those never change */
  version: string;
}
export interface PostPage extends PostSummary {
  coverAlt: string;
  /** the text, made from the post's markdown by scripts/blog-site.ts */
  html: string;
}
export type PostLink = Pick<PostSummary, "slug" | "title">;

/** Where a post's pictures are, on the site and in the bucket: `<this>/images/x.png`, `<this>/cover.png`. */
export const assetsPath = (p: Pick<PostSummary, "slug" | "version">) => `blog/${p.slug}/${p.version}`;
export const listUrl = (n: number) => (n === 1 ? "/blog/" : `/blog/page/${n}`);
export const pageCount = (posts: number) => Math.max(1, Math.ceil(posts / PER_PAGE));

const cover = (p: PostSummary) => `/${assetsPath(p)}/cover.png`;
const badge = (l: Level) => `<span class="level ${l}">${l[0].toUpperCase()}${l.slice(1)}</span>`;
const day = (d: string) =>
  d ? `<time datetime="${d}">${new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</time>` : "<span>Not published</span>";
const facts = (p: PostSummary) => `<p class="facts">${badge(p.level)}${day(p.date)}<span>${p.minutes} min read</span></p>`;

function shell(o: { origin: string; url: string; title: string; description: string; head: string; body: string; home?: boolean; math?: boolean }): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(o.title)} · MackDin blog</title>
    <meta name="description" content="${esc(o.description)}" />
    <link rel="canonical" href="${o.origin}${o.url}" />
    <meta property="og:site_name" content="MackDin" />
    <meta property="og:title" content="${esc(o.title)}" />
    <meta property="og:description" content="${esc(o.description)}" />
    <meta property="og:url" content="${o.origin}${o.url}" />
    <meta name="twitter:card" content="summary_large_image" />
    ${o.head}
    <link rel="icon" href="/favicon.svg" />
    <link rel="stylesheet" href="/legal.css" />
    <link rel="stylesheet" href="/help.css" />
    ${o.math ? `<link rel="stylesheet" href="/katex/katex.css" />\n    ` : ""}<link rel="stylesheet" href="/blog.css" />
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
    ${FOOTER}
    ${VIEWER}
  </body>
</html>
`;
}

/** Page `n` of the list. `posts` are that page's only, newest first. */
export function listPage(posts: PostSummary[], n: number, pages: number, origin: string): string {
  const step = (to: number, rel: string, label: string) => (to >= 1 && to <= pages ? `<a rel="${rel}" href="${listUrl(to)}">${label}</a>` : `<span aria-hidden="true">${label}</span>`);
  const pager =
    pages > 1
      ? `<nav class="pager" aria-label="Pages">${step(n - 1, "prev", "Newer")}<ol>${Array.from({ length: pages }, (_, i) => i + 1)
          .map((i) => `<li><a href="${listUrl(i)}" aria-label="Page ${i}"${i === n ? ' aria-current="page"' : ""}>${i}</a></li>`)
          .join("")}</ol>${step(n + 1, "next", "Older")}</nav>`
      : "";
  const cards = posts
    .map(
      (p, i) => `<li><article class="card">
          <a class="card-cover" href="/blog/${p.slug}" tabindex="-1" aria-hidden="true"><img src="${cover(p)}" alt="" width="${COVER.width}" height="${COVER.height}"${i > 1 ? ' loading="lazy"' : ""} /></a>
          ${facts(p)}
          <h2><a href="/blog/${p.slug}">${esc(p.title)}</a></h2>
          <p>${esc(p.description)}</p>
        </article></li>`,
    )
    .join("\n        ");
  return shell({
    origin,
    url: listUrl(n),
    title: n === 1 ? "Circuits, step by step" : `Circuits, step by step: page ${n}`,
    description: "Step-by-step articles about electronics, for beginners to circuit designers, each with a circuit you can run in the page.",
    head: `<meta property="og:type" content="website" />
    <meta property="og:image" content="${origin}/og-image.png" />`,
    home: n === 1,
    body: `<main id="content" class="posts">
      <header>
        <h1>Circuits, step by step</h1>
        <p>Each article ends with its circuit, ready to run in the page.</p>
      </header>
      ${posts.length ? `<ul>\n        ${cards}\n      </ul>` : '<p class="none">No articles yet. Until the first one is out, the <a href="/help/getting-started">tutorial</a> is a good place to start.</p>'}
      ${pager}
    </main>`,
  });
}

/** `notice` is HTML shown above the post: what a draft still lacks. */
export function postPage(p: PostPage, newer: PostLink | null, older: PostLink | null, origin: string, notice = ""): string {
  const url = `/blog/${p.slug}`;
  const step = (x: PostLink | null, rel: string, label: string) => (x ? `<a rel="${rel}" href="/blog/${x.slug}"><small>${label}</small>${esc(x.title)}</a>` : "<span></span>");
  const sections = [...p.html.matchAll(/<h2 id="([^"]+)">(.*?)<a class="anchor"/g)];
  const ld = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: p.title,
    description: p.description,
    image: `${origin}${cover(p)}`,
    datePublished: p.date,
    proficiencyLevel: p.level,
    mainEntityOfPage: `${origin}${url}`,
    author: { "@type": "Organization", name: "MackDin", url: `${origin}/` },
  };
  return shell({
    origin,
    url,
    title: p.title,
    description: p.description,
    // formulas are HTML already; they only need KaTeX's styles and fonts
    math: p.html.includes('class="katex"'),
    head: `<meta property="og:type" content="article" />
    <meta property="og:image" content="${origin}${cover(p)}" />
    <meta property="og:image:width" content="${COVER.width}" />
    <meta property="og:image:height" content="${COVER.height}" />
    <meta property="og:image:alt" content="${esc(p.coverAlt)}" />
    <meta property="article:published_time" content="${p.date}" />
    <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`,
    body: `<div class="columns">
    <main id="content" class="post">
      ${notice}
      <p class="crumbs"><a href="/blog/">Blog</a></p>
      <article>
        <h1>${esc(p.title)}</h1>
        ${facts(p)}
        <p class="for">${LEVEL_NOTE[p.level]}.</p>
        <img class="cover" src="${cover(p)}" alt="${esc(p.coverAlt)}" width="${COVER.width}" height="${COVER.height}" />
${p.html}
      </article>
      <nav class="steps" aria-label="Newer and older articles">${step(newer, "prev", "Newer")}${step(older, "next", "Older")}</nav>
    </main>
    <nav class="toc" aria-label="On this page">
      <h2>On this page</h2>
      <ul>${sections.map(([, id, text]) => `<li><a href="#${id}">${text}</a></li>`).join("")}</ul>
    </nav>
    </div>`,
  });
}

export const missingPage = (origin: string) =>
  shell({
    origin,
    url: "/blog/",
    title: "Article not found",
    description: "There is no article at this address.",
    head: '<meta name="robots" content="noindex" />',
    body: `<main id="content" class="posts">
      <header>
        <h1>There is no article here</h1>
        <p>It may have been taken down. <a href="/blog/">See all articles</a>.</p>
      </header>
    </main>`,
  });

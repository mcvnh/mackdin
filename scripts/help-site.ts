/**
 * The help center at /help: static pages made from docs/guide and the reference pages it lists.
 *
 * docs/guide/README.md is the home page and the only table of contents: its headings and links
 * become the menu. To publish a new article, link to it from there.
 *
 * public/help.css styles the pages. public/help.js adds search and the "On this page" highlight, and
 * public/site.js the theme button and larger pictures. Without scripts the pages still read and navigate.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { Marked } from "marked";

const ROOT = resolve(import.meta.dirname, "..");
const GUIDE = join(ROOT, "docs/guide");
const HOME = join(GUIDE, "README.md");
const IMAGES = join(GUIDE, "images");
const REPO = "https://github.com/mcvnh/mackdin/blob/main/";

type Page = { file: string; url: string; title: string; about: string };
type Section = { title: string; pages: Page[] };
/** A heading in an article; `subs` are the ones a level below it. */
type Part = { id: string; title: string; subs: { id: string; title: string }[] };
/** One stretch of an article that search can lead to: its address, article, heading and text. */
export type SearchEntry = { u: string; p: string; t: string; x: string };

/** A heading's anchor, as GitHub makes it, so links work the same in both places. */
export const slug = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const plain = (md: string) =>
  md
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .trim();
/** The words of a piece of HTML. */
const words = (html: string) =>
  html
    .replace(/<thead>[\s\S]*?<\/thead>/g, " ")
    .replace(/<\/td>\s*<td>/g, " · ")
    .replace(/<\/?(a|strong|em|code|kbd|span)\b[^>]*>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const icon = (path: string, size = 18) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const SEARCH_ICON = icon('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>');
const MENU_ICON = icon('<path d="M4 7h16M4 12h16M4 17h16"/>', 20);
const CLOSE_ICON = icon('<path d="M6 6l12 12M18 6 6 18"/>', 20);
const THEME_ICONS =
  icon('<path d="M3 5h18v11H3zM8 20h8M12 16v4"/>').replace("<svg", '<svg data-for="system"') +
  icon('<path d="M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/>').replace("<svg", '<svg data-for="light"') +
  icon('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>').replace("<svg", '<svg data-for="dark"');

// Pieces of a page that the blog (scripts/blog-site.ts) uses too. public/site.js makes them work.
export const BRAND = `<a class="brand" href="/" aria-label="MackDin home"><svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><rect width="32" height="32" rx="7" /><path d="M4 16h6l2-6 4 12 4-12 2 6h6" /></svg><span>MackDin</span></a>`;
export const THEME_BUTTON = `<button type="button" class="icon-btn theme" data-theme-button hidden>${THEME_ICONS}</button>`;
export const VIEWER = `<dialog class="viewer" id="viewer" aria-label="Picture"><button type="button" class="icon-btn" data-close aria-label="Close the picture">${CLOSE_ICON}</button><div><img alt="" /></div></dialog>`;
/** Applies the saved theme before the first paint. */
export const THEME_SCRIPT = `<script>
      try {
        var t = localStorage.getItem("mackdin:theme") || localStorage.getItem("opencircuit:theme");
        if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        document.documentElement.dataset.theme = t;
      } catch (e) {}
    </script>`;

/** Searches offered before anything is typed, as examples of what it can answer. */
const COMMON_SEARCHES = ["No ground", "Fuse didn't blow", "Share a circuit", "Import a SPICE model"];

/** Pages people come to for one line: search leads straight to a table row or a bold-led paragraph. */
const LOOKUP = /(troubleshooting|glossary)\.md$/;

const NAMED_KEY = /^(Ctrl|Cmd|Shift|Alt|Esc|Enter|Space|Delete|Backspace)$/;
const kbd = (key: string) => `<kbd>${esc(key)}</kbd>`;
/** `Ctrl Enter` as keys, or nothing if the code isn't a shortcut. */
function keys(text: string, page: Page): string | undefined {
  const all = text.split(" ");
  if (NAMED_KEY.test(all[0]) && all.every((k) => NAMED_KEY.test(k) || k.length === 1)) return all.map(kbd).join(" ");
  // a lone capital is a key in the guide, but in these pages it's a unit or a parameter (M for mega, W for width)
  if (/^[A-Z/?[\]\\]$/.test(text) && page.file.startsWith(GUIDE) && !/(netlist|glossary)\.md$/.test(page.file) && !(text === "M" && page.file.endsWith("troubleshooting.md"))) return kbd(text);
}
/** A cell of the shortcuts reference, such as "Ctrl Z / Ctrl Y": the words stay words. */
const keyCell = (html: string) =>
  words(html)
    .split(" ")
    .map((w, i) => {
      const [, key, comma] = /^(.+?)(,?)$/.exec(w)!;
      return (NAMED_KEY.test(key) || (/^[^a-z]$/.test(key) && (key !== "/" || i === 0)) ? kbd(key) : esc(key)) + comma;
    })
    .join(" ");

/** The menu: each heading of the home page with the articles linked under it. */
export function helpSections(): Section[] {
  const sections: Section[] = [];
  for (const line of readFileSync(HOME, "utf8").split("\n")) {
    const heading = /^## (.+)/.exec(line);
    if (heading) sections.push({ title: heading[1], pages: [] });
    const link = /^(?:\| |- )\[([^\]]+)\]\(([^)#]+\.md)\)(?: \| (.+) \|)?/.exec(line);
    if (link && sections.length) {
      const file = resolve(GUIDE, link[2]);
      sections.at(-1)!.pages.push({ file, title: link[1], about: plain(link[3] ?? ""), url: `/help/${file.split("/").at(-1)!.replace(/\.md$/, "")}` });
    }
  }
  return sections;
}

/** Every page's address, for the sitemap. */
export const helpUrls = () => ["/help/", ...helpSections().flatMap((s) => s.pages.map((p) => p.url))];

/** Width and height from a PNG's header, so pages don't jump while pictures load. */
export function pngSize(file: string) {
  const b = readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

type Article = { title: string; description: string; body: string; parts: Part[] };

/** One markdown file as HTML. */
function article(page: Page, sections: Section[]): Article {
  const all = sections.flatMap((s) => s.pages);
  const source = readFileSync(page.file, "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const parts: Part[] = [];
  const seen = new Map<string, number>();

  const href = (to: string) => {
    if (/^[a-z]+:/i.test(to) || to.startsWith("#")) return to;
    const [path, hash] = to.split("#");
    const file = resolve(dirname(page.file), path);
    const url = file === HOME ? "/help/" : all.find((p) => p.file === file)?.url;
    // pages for developers aren't published here
    return (url ?? REPO + relative(ROOT, file)) + (hash ? `#${hash}` : "");
  };

  const uniqueId = (text: string) => {
    const base = slug(text);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  const anchor = (id: string) => `<a class="anchor" href="#${id}" aria-label="Link to this section">#</a>`;

  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const text = this.parser.parseInline(tokens, this.parser.textRenderer).replace(/&[#\w]+;/g, "");
        const id = uniqueId(text);
        const title = html.replace(/<\/?(a|code|kbd)\b[^>]*>/g, "");
        if (depth === 2) parts.push({ id, title, subs: [] });
        if (depth === 3) parts.at(-1)?.subs.push({ id, title });
        return `<h${depth} id="${id}">${html}${depth === 1 ? "" : anchor(id)}</h${depth}>\n`;
      },
      // the FAQ writes a question as a bold line above its answer: give each one a heading to link to
      paragraph({ tokens, raw }) {
        const question = /^\*\*([^*\n]+\?)\*\*(?:\n|$)/.exec(raw);
        if (!question) {
          const lead = LOOKUP.test(page.file) && /^\*\*([^\n]+?)\*\* /.exec(raw);
          return `<p${lead ? ` id="${uniqueId(plain(lead[1]))}"` : ""}>${this.parser.parseInline(tokens)}</p>\n`;
        }
        const id = uniqueId(question[1]);
        const answer = this.parser.parseInline(tokens.slice(1)).trim();
        return `<h3 class="question" id="${id}">${esc(question[1])}${anchor(id)}</h3>\n${answer && `<p>${answer}</p>\n`}`;
      },
      codespan({ text }) {
        return keys(text, page) ?? `<code>${esc(text)}</code>`;
      },
      link({ href: to, tokens }) {
        return `<a href="${esc(href(to))}">${this.parser.parseInline(tokens)}</a>`;
      },
      image({ href: src, text }) {
        const { width, height } = pngSize(resolve(dirname(page.file), src));
        const url = `/help/images/${src.split("/").at(-1)}`;
        return `<a class="shot" href="${url}"><img src="${url}" alt="${esc(text)}" width="${width}" height="${height}" loading="lazy" /></a>`;
      },
    },
  });
  const body = (marked.parse(source, { async: false }) as string)
    // a table that explains a numbered picture gets the picture's markers
    .replace(/<table>\s*<thead>\s*<tr>\s*<th><\/th>[\s\S]*?<\/table>/g, (t) => t.replace(/<td>(\d+)<\/td>/g, '<td><span class="marker">$1</span></td>'))
    .replace(/<table>\s*<thead>\s*<tr>\s*<th>Keys<\/th>[\s\S]*?<\/table>/g, (t) => t.replace(/<tr>\s*<td>([\s\S]*?)<\/td>/g, (_, c: string) => `<tr><td>${keyCell(c)}</td>`))
    .replace(/<tr>(?=\s*<td>([\s\S]*?)<\/td>)/g, (tr, first: string) => (LOOKUP.test(page.file) ? `<tr id="${uniqueId(words(first))}">` : tr))
    .replace(/<table>/g, '<div class="table" tabindex="0"><table>')
    .replace(/<\/table>/g, "</table></div>");

  const title = plain(/^# (.+)/m.exec(source)?.[1] ?? page.title);
  const description = plain(source.split(/\n\s*\n/).find((p) => /^[\p{L}*[]/u.test(p.trim())) ?? title).replace(/\s+/g, " ");
  return { title, description, body, parts: parts.filter((h) => h.id !== "related" && h.id !== "next") };
}

/** What search looks through: every article, cut at its headings. */
function searchEntries(page: Page, { body, title }: Article): SearchEntry[] {
  return body
    .replace(/<a class="anchor".*?<\/a>/g, "")
    .split(/(?=<h[123] )/)
    .flatMap((chunk) => {
      const h = /^<h([123])[^>]* id="([^"]+)">([\s\S]*?)<\/h\1>/.exec(chunk);
      if (!h || h[2] === "related" || h[2] === "next") return [];
      const section = words(h[3]);
      const lines = LOOKUP.test(page.file)
        ? [
            ...[...chunk.matchAll(/<tr id="([^"]+)">\s*<td>([\s\S]*?)<\/td>([\s\S]*?)<\/tr>/g)],
            ...[...chunk.matchAll(/<p id="([^"]+)"><strong>([\s\S]*?)<\/strong>([\s\S]*?)<\/p>/g)],
          ].map((m) => ({ u: `${page.url}#${m[1]}`, p: `${page.title}: ${section}`, t: words(m[2]).replace(/\.$/, ""), x: words(m[3]) }))
        : [];
      if (lines.length) return lines;
      return [{ u: h[1] === "1" ? page.url : `${page.url}#${h[2]}`, p: page.title, t: h[1] === "1" ? title : section, x: words(chunk.slice(h[0].length)) }];
    });
}

/** The home page: what the README says before its first section, then its sections as an index. */
function homeContent({ body }: Article, sections: Section[]): string {
  const intro = body.slice(0, body.indexOf("<h2")).replace(/<p><strong>[\s\S]*/, "");
  const start = sections.flatMap((s) => s.pages).find((p) => p.url === "/help/getting-started");
  const { width, height } = pngSize(join(IMAGES, "tutorial-transient.png"));
  return `
      <div class="hero">
        <div>
          ${intro}
          <button type="button" class="search-open big" data-search hidden>${SEARCH_ICON}<span>Search help<span class="wide">, or paste an error message</span></span><kbd>/</kbd></button>
          <p class="try" data-try hidden><span>For example</span> ${COMMON_SEARCHES.map((q) => `<button type="button" data-search="${esc(q)}">${esc(q)}</button>`).join(" ")}</p>
        </div>${
          start
            ? `
        <a class="first" href="${start.url}">
          <img src="/help/images/tutorial-transient.png" alt="" width="${width}" height="${height}" />
          <span><strong>New here? ${esc(start.title)}</strong>${esc(start.about)}.</span>
        </a>`
            : ""
        }
      </div>
${sections
  .map(
    (s) => `      <section class="group" aria-labelledby="${slug(s.title)}">
        <h2 id="${slug(s.title)}">${esc(s.title)}</h2>
        <ul>${s.pages.map((p) => `<li><a href="${p.url}"><strong>${esc(p.title)}</strong>${p.about ? `<span>${esc(p.about)}</span>` : ""}</a></li>`).join("")}</ul>
      </section>`,
  )
  .join("\n")}`;
}

function articleContent(page: Page, { body, parts }: Article, sections: Section[]): string {
  const all = sections.flatMap((s) => s.pages);
  const section = sections.find((s) => s.pages.includes(page))!;
  const at = all.indexOf(page);
  const step = (p: Page | undefined, rel: string, label: string) => (p ? `<a rel="${rel}" href="${p.url}"><small>${label}</small>${esc(p.title)}</a>` : "<span></span>");
  const item = (h: { id: string; title: string }, inner = "") => `<li><a href="#${h.id}">${h.title}</a>${inner}</li>`;
  const menu = sections
    .map(
      (s) =>
        `<h2>${esc(s.title)}</h2><ul>${s.pages.map((p) => `<li><a href="${p.url}"${p === page ? ' aria-current="page"' : ""}>${esc(p.title)}</a></li>`).join("")}</ul>`,
    )
    .join("\n");
  const toc = parts.length > 1;
  // the headings go inside the article on a narrow screen, and beside it on a wide one
  const inline = toc ? `<details class="toc-inline"><summary>On this page</summary><ul>${parts.map((h) => item(h)).join("")}</ul></details>` : "";
  const headEnd = body.indexOf("</h1>") + 5;

  return `
      <nav class="menu" id="articles" aria-label="Help articles" popover>
        <button type="button" class="icon-btn menu-close" popovertarget="articles" popovertargetaction="hide" aria-label="Close the list of articles">${CLOSE_ICON}</button>
${menu}
      </nav>
      <main id="content">
        <p class="crumbs"><a href="/help/">Help</a> <span aria-hidden="true">/</span> <a href="/help/#${slug(section.title)}">${esc(section.title)}</a></p>
        <article>
${body.slice(0, headEnd)}
${inline}
${body.slice(headEnd)}
        </article>
        ${/(troubleshooting|feedback)\.md$/.test(page.file) ? "" : `<p class="stuck"><strong>Still stuck?</strong> Look through <a href="/help/troubleshooting">Troubleshooting</a>, or <a href="/help/feedback#report-a-problem">report a problem</a>.</p>`}
        <nav class="steps" aria-label="Previous and next article">${step(at > 0 ? all[at - 1] : undefined, "prev", "Previous")}${step(all[at + 1], "next", "Next")}</nav>
      </main>
${
  toc
    ? `      <nav class="toc" aria-label="On this page">
        <h2>On this page</h2>
        <ul>${parts.map((h) => item(h, h.subs.length ? `<ul>${h.subs.map((x) => item(x)).join("")}</ul>` : "")).join("")}</ul>
      </nav>`
    : ""
}`;
}

function render(page: Page, art: Article, sections: Section[], site: string): string {
  const { title, description } = art;
  const home = page.file === HOME;
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(title.includes("MackDin") ? title : `${title} · MackDin help`)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${site}${page.url}" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="MackDin" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="${site}${page.url}" />
    <meta property="og:image" content="${site}/og-image.png" />
    <link rel="icon" href="/favicon.svg" />
    <link rel="stylesheet" href="/legal.css" />
    <link rel="stylesheet" href="/help.css" />
    <script src="/site.js" defer></script>
    <script src="/help.js" defer></script>
    ${THEME_SCRIPT}
  </head>
  <body class="help">
    <a class="skip" href="#content">Skip to the ${home ? "content" : "article"}</a>
    <header class="top">
      <nav aria-label="Site">
        ${home ? "" : `<button type="button" class="icon-btn menu-open" popovertarget="articles" aria-label="All articles">${MENU_ICON}</button>`}
        ${BRAND}
        <a class="help-home" href="/help/"${home ? ' aria-current="page"' : ""}>Help</a>
        <button type="button" class="search-open" data-search hidden aria-label="Search help">${SEARCH_ICON}<span>Search help</span><kbd>/</kbd></button>
        ${THEME_BUTTON}
        <a class="open" href="/app" aria-label="Open the editor"><span>Open the </span>editor</a>
      </nav>
    </header>
    ${home ? '<main id="content" class="home">' : '<div class="columns">'}${home ? homeContent(art, sections) : articleContent(page, art, sections)}
    ${home ? "</main>" : "</div>"}
    <footer><a href="/">MackDin</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></footer>
    <dialog class="search" id="search" aria-label="Search help">
      <div class="search-field">${SEARCH_ICON}<input type="text" role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list" aria-label="Search help" placeholder="Search help, or paste an error message" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" /><button type="button" class="icon-btn" data-close aria-label="Close search">${CLOSE_ICON}</button></div>
      <p class="search-note" role="status"></p>
      <div id="search-results" role="listbox" aria-label="Results"></div>
      <div class="search-try">${COMMON_SEARCHES.map((q) => `<button type="button" data-search="${esc(q)}">${esc(q)}</button>`).join("")}</div>
    </dialog>
    ${VIEWER}
  </body>
</html>
`;
}

/** Everything the build adds: file name in dist/ → contents. */
export function helpFiles(site: string): Record<string, string | Uint8Array> {
  const sections = helpSections();
  const files: Record<string, string | Uint8Array> = {};
  const home: Page = { file: HOME, url: "/help/", title: "Help center", about: "" };
  files["help/index.html"] = render(home, article(home, sections), sections, site);
  const index: SearchEntry[] = [];
  for (const p of sections.flatMap((s) => s.pages)) {
    const art = article(p, sections);
    files[`${p.url.slice(1)}.html`] = render(p, art, sections, site);
    index.push(...searchEntries(p, art));
  }
  files["help/search.json"] = JSON.stringify(index);
  if (existsSync(IMAGES)) for (const f of readdirSync(IMAGES)) if (f.endsWith(".png")) files[`help/images/${f}`] = readFileSync(join(IMAGES, f));
  return files;
}

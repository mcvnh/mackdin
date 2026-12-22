/**
 * The help center at /help: static pages made from docs/guide and the reference pages it lists.
 *
 * docs/guide/README.md is the home page and the only table of contents: its headings and links
 * become the menu. To publish a new article, link to it from there.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { Marked } from "marked";

const ROOT = resolve(import.meta.dirname, "..");
const GUIDE = join(ROOT, "docs/guide");
const HOME = join(GUIDE, "README.md");
const IMAGES = join(GUIDE, "images");
const REPO = "https://github.com/mcvnh/mackdin/blob/main/";

type Page = { file: string; url: string; title: string };
type Section = { title: string; pages: Page[] };

/** A heading's anchor, as GitHub makes it, so links work the same in both places. */
const slug = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = (md: string) =>
  md
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .trim();

/** The menu: each heading of the home page with the articles linked under it. */
export function helpSections(): Section[] {
  const sections: Section[] = [];
  for (const line of readFileSync(HOME, "utf8").split("\n")) {
    const heading = /^## (.+)/.exec(line);
    if (heading) sections.push({ title: heading[1], pages: [] });
    const link = /^(?:\| |- )\[([^\]]+)\]\(([^)#]+\.md)\)/.exec(line);
    if (link && sections.length) {
      const file = resolve(GUIDE, link[2]);
      sections.at(-1)!.pages.push({ file, title: link[1], url: `/help/${file.split("/").at(-1)!.replace(/\.md$/, "")}` });
    }
  }
  return sections;
}

/** Every page's address, for the sitemap. */
export const helpUrls = () => ["/help/", ...helpSections().flatMap((s) => s.pages.map((p) => p.url))];

/** Width and height from a PNG's header, so pages don't jump while pictures load. */
function pngSize(file: string) {
  const b = readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function render(page: Page, sections: Section[], site: string): string {
  const all = sections.flatMap((s) => s.pages);
  const source = readFileSync(page.file, "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const parts: { id: string; title: string }[] = [];
  const seen = new Map<string, number>();

  const href = (to: string) => {
    if (/^[a-z]+:/i.test(to) || to.startsWith("#")) return to;
    const [path, hash] = to.split("#");
    const file = resolve(dirname(page.file), path);
    const url = file === HOME ? "/help/" : all.find((p) => p.file === file)?.url;
    // pages for developers aren't published here
    return (url ?? REPO + relative(ROOT, file)) + (hash ? `#${hash}` : "");
  };

  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const text = this.parser.parseInline(tokens, this.parser.textRenderer).replace(/&[#\w]+;/g, "");
        const base = slug(text);
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        const id = n ? `${base}-${n}` : base;
        if (depth === 2) parts.push({ id, title: html });
        return `<h${depth} id="${id}">${html}</h${depth}>\n`;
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
    .replace(/<table>/g, '<div class="table"><table>')
    .replace(/<\/table>/g, "</table></div>");

  const title = plain(/^# (.+)/m.exec(source)?.[1] ?? page.title);
  const description = plain(source.split(/\n\s*\n/).find((p) => /^[\p{L}*[]/u.test(p.trim())) ?? title).replace(/\s+/g, " ");
  const menu = sections
    .map((s) => {
      const links = s.pages.map((p) => {
        if (p !== page) return `<li><a href="${p.url}">${esc(p.title)}</a></li>`;
        const inner = parts.filter((h) => h.id !== "related" && h.id !== "next").map((h) => `<li><a href="#${h.id}">${h.title.replace(/<\/?(a|code)\b[^>]*>/g, "")}</a></li>`);
        return `<li><a href="${p.url}" aria-current="page">${esc(p.title)}</a>${inner.length > 1 ? `<ul>${inner.join("")}</ul>` : ""}</li>`;
      });
      return `<h2>${esc(s.title)}</h2><ul>${links.join("")}</ul>`;
    })
    .join("\n");
  const at = all.indexOf(page);
  const step = (p: Page | undefined, rel: string, label: string) => (p ? `<a rel="${rel}" href="${p.url}"><small>${label}</small>${esc(p.title)}</a>` : "<span></span>");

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
    <script>
      try {
        var t = localStorage.getItem("mackdin:theme") || localStorage.getItem("opencircuit:theme");
        if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        document.documentElement.dataset.theme = t;
      } catch (e) {}
    </script>
  </head>
  <body class="help">
    <a class="skip" href="#content">Skip to the article</a>
    <header class="top">
      <nav aria-label="Site">
        <a class="brand" href="/">MackDin</a>
        <a href="/help/"${page.file === HOME ? ' aria-current="page"' : ""}>Help</a>
        <a class="menu-link" href="#articles">All articles</a>
        <a class="open" href="/app">Open the editor</a>
      </nav>
    </header>
    <div class="columns">
      <main id="content">
${body}
        <nav class="steps" aria-label="Previous and next article">${step(at > 0 ? all[at - 1] : undefined, "prev", "Previous")}${step(all[at + 1], "next", "Next")}</nav>
      </main>
      <nav class="menu" id="articles" aria-label="Help articles">
${menu}
      </nav>
    </div>
    <footer><a href="/">MackDin</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></footer>
  </body>
</html>
`;
}

/** Everything the build adds: file name in dist/ → contents. */
export function helpFiles(site: string): Record<string, string | Uint8Array> {
  const sections = helpSections();
  const files: Record<string, string | Uint8Array> = {};
  const home: Page = { file: HOME, url: "/help/", title: "Help center" };
  files["help/index.html"] = render(home, sections, site);
  for (const p of sections.flatMap((s) => s.pages)) files[`${p.url.slice(1)}.html`] = render(p, sections, site);
  if (existsSync(IMAGES)) for (const f of readdirSync(IMAGES)) if (f.endsWith(".png")) files[`help/images/${f}`] = readFileSync(join(IMAGES, f));
  return files;
}

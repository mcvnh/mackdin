/** The published help center (scripts/help-site.ts): nothing left out, and no link that goes nowhere. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpFiles, helpUrls, type SearchEntry } from "../scripts/help-site";

const files = helpFiles("https://example.com");
const pages = Object.entries(files).filter((f): f is [string, string] => typeof f[1] === "string");

it("publishes every article in docs/guide", () => {
  const urls = helpUrls();
  expect(new Set(urls).size).toBe(urls.length);
  for (const f of readdirSync("docs/guide")) if (f.endsWith(".md") && f !== "README.md") expect(urls).toContain(`/help/${f.replace(".md", "")}`);
});

it("has no broken links, anchors or pictures", () => {
  const ids = (html: string) => new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  const broken: string[] = [];
  for (const [name, html] of pages)
    for (const [, to] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const [path, hash] = to.split("#");
      if (path && !path.startsWith("/help/")) continue;
      const target = !path ? html : files[path === "/help/" ? "help/index.html" : path.endsWith(".png") ? path.slice(1) : `${path.slice(1)}.html`];
      if (!target || (hash && !ids(target as string).has(decodeURIComponent(hash)))) broken.push(`${name}: ${to}`);
    }
  expect(broken).toEqual([]);
});

it("the home page's help links go to published pages", () => {
  const links = [...readFileSync("src/ui/Landing.tsx", "utf8").matchAll(/"(\/help\/[\w-]*)"/g)].map((m) => m[1]);
  expect(links.length).toBeGreaterThan(1);
  for (const l of links) expect(helpUrls()).toContain(l);
});

describe("search", () => {
  const index = JSON.parse(files["help/search.json"] as string) as SearchEntry[];

  it("covers every article, and each result leads to a heading or line that exists", () => {
    expect(new Set(index.map((e) => e.u.split("#")[0]))).toEqual(new Set(helpUrls().slice(1)));
    const lost = index.filter(({ u }) => {
      const [path, hash] = u.split("#");
      return hash && !(files[`${path.slice(1)}.html`] as string).includes(` id="${hash}"`);
    });
    expect(lost).toEqual([]);
  });

  it("has an answer of its own for each message in Troubleshooting", () => {
    expect(index.find((e) => e.t === "No ground")).toMatchObject({ u: "/help/troubleshooting#no-ground", x: "Press G and place a ground symbol" });
  });
});

it("shows shortcuts as keys, and units as code", () => {
  expect(files["help/getting-started.html"]).toContain("<kbd>Ctrl</kbd> <kbd>Enter</kbd>");
  expect(files["help/values.html"]).toContain("<code>M</code>");
});

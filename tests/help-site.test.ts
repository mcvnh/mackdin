/** The published help center (scripts/help-site.ts): nothing left out, and no link that goes nowhere. */
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { helpFiles, helpUrls } from "../scripts/help-site";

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

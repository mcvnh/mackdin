import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";

// With OC_API set (`pnpm dev:accounts`), /api goes to the Worker running under `pnpm dev:api`, so
// sign-in and account saving work in development. Plain `pnpm dev` runs the app without accounts.
const api = process.env.OC_API;

// Cloudflare serves public/privacy.html at /privacy (its default html_handling); do the same here.
const legalPage = (req: { url?: string }, _res: unknown, next: () => void) => {
  const path = req.url?.split("?")[0].replace(/\/$/, "");
  if (path === "/privacy" || path === "/terms") req.url = `${path}.html`;
  next();
};
const cleanUrls: Plugin = {
  name: "legal-clean-urls",
  configureServer: (server) => void server.middlewares.use(legalPage),
  configurePreviewServer: (server) => void server.middlewares.use(legalPage),
};

// The site's public address, for the home page's canonical link, link-preview tags, robots.txt and
// sitemap.xml. Set SITE_URL when building for another address.
const site = (process.env.SITE_URL ?? "https://circuits.macanh.com").replace(/\/+$/, "");
const SITE_PAGES = ["/", "/privacy", "/terms"];
const siteFiles: Record<string, { type: string; body: string }> = {
  "robots.txt": {
    type: "text/plain",
    // embeds (/e/) say noindex themselves, so they stay crawlable for that to be seen
    body: `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${site}/sitemap.xml\n`,
  },
  "sitemap.xml": {
    type: "application/xml",
    body:
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      SITE_PAGES.map((p) => `  <url><loc>${site}${p}</loc></url>\n`).join("") +
      `</urlset>\n`,
  },
};
const seo: Plugin = {
  name: "site-seo",
  transformIndexHtml: { order: "pre", handler: (html) => html.replaceAll("%SITE_URL%", site) },
  configureServer: (server) =>
    void server.middlewares.use((req, res, next) => {
      const f = siteFiles[req.url?.split("?")[0].slice(1) ?? ""];
      if (!f) return next();
      res.setHeader("content-type", f.type);
      res.end(f.body);
    }),
  generateBundle() {
    for (const [fileName, f] of Object.entries(siteFiles)) this.emitFile({ type: "asset", fileName, source: f.body });
  },
};

// A plain object (no casts), so tools that read this file, such as Cloudflare's Wrangler, can parse it.
export default defineConfig({
  plugins: [react(), cleanUrls, seo],
  server: api ? { proxy: { "/api": { target: api } } } : {},
  optimizeDeps: { exclude: ["eecircuit-engine"] },
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 30000 },
  test: { environment: "node", testTimeout: 30000, include: ["tests/**/*.test.ts"] },
});

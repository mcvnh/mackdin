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

// A plain object (no casts), so tools that read this file, such as Cloudflare's Wrangler, can parse it.
export default defineConfig({
  plugins: [react(), cleanUrls],
  server: api ? { proxy: { "/api": { target: api } } } : {},
  optimizeDeps: { exclude: ["eecircuit-engine"] },
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 30000 },
  test: { environment: "node", testTimeout: 30000, include: ["tests/**/*.test.ts"] },
});

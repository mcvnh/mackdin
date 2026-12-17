import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// With OC_API set (`pnpm dev:accounts`), /api goes to the Worker running under `pnpm dev:api`, so
// sign-in and account saving work in development. Plain `pnpm dev` runs the app without accounts.
const api = process.env.OC_API;

// A plain object (no casts), so tools that read this file, such as Cloudflare's Wrangler, can parse it.
export default defineConfig({
  plugins: [react()],
  server: api ? { proxy: { "/api": { target: api } } } : {},
  optimizeDeps: { exclude: ["eecircuit-engine"] },
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 30000 },
  test: { environment: "node", testTimeout: 30000, include: ["tests/**/*.test.ts"] },
});

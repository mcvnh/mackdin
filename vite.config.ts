import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// A plain object (no casts), so tools that read this file, such as Cloudflare's Wrangler, can parse it.
export default defineConfig({
  plugins: [react()],
  optimizeDeps: { exclude: ["eecircuit-engine"] },
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 30000 },
  test: { environment: "node", testTimeout: 30000, include: ["tests/**/*.test.ts"] },
});

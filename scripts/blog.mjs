/**
 * `pnpm blog`: runs scripts/blog-cli.ts, which lists the commands. A Vite server without a port loads it,
 * as it does the app's own code, and stays open while the command runs, since it loads more on the way.
 */
import { createServer } from "vite";

const vite = await createServer({ configFile: false, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
let ok = false;
try {
  ok = await (await vite.ssrLoadModule("/scripts/blog-cli.ts")).main(process.argv.slice(2));
} catch (e) {
  console.error(e.message);
}
await vite.close();
process.exit(ok ? 0 : 1);

/**
 * The home page as HTML, put into index.html by the build (vite.config.ts), so that search engines, link
 * readers and slow connections get its text before any JavaScript runs. It is the page's own component, with
 * nothing saved and no engine; the app draws its own over it when it starts.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const nothing = () => {};
const store = { getItem: () => null, setItem: nothing, removeItem: nothing, clear: nothing, key: () => null, length: 0 };
/** What the app reads from the browser while it loads: an empty one, in the light theme. */
const BROWSER: Record<string, unknown> = {
  localStorage: store,
  sessionStorage: store,
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  location: { pathname: "/", hash: "", search: "", origin: "", href: "/" },
  window: globalThis,
};

/** The plot library asks for a document as it loads, and the page shows no plot at first. */
const noPlots: Plugin = {
  name: "no-plots",
  enforce: "pre",
  resolveId: (id) => (id === "uplot" ? "\0uplot" : undefined),
  load: (id) => (id === "\0uplot" ? "export default class {}" : undefined),
};

export async function homeHtml(): Promise<string> {
  const before = Object.keys(BROWSER).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  const server = await createServer({ configFile: false, logLevel: "error", appType: "custom", plugins: [noPlots, react()], server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, ssr: { noExternal: ["uplot"] } });
  try {
    for (const [k, value] of Object.entries(BROWSER)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
    // Node loads React itself, for the app's modules too, so it is the same one
    const { Landing } = await server.ssrLoadModule("/src/ui/Landing.tsx");
    // the demo's first circuit, not the empty board's "Start a circuit"
    const { useStore } = await server.ssrLoadModule("/src/store/store.ts");
    const { EXAMPLES } = await server.ssrLoadModule("/src/io/examples.ts");
    useStore.getState().loadCircuit(EXAMPLES.find((e: { id: string }) => e.id === "led-switch").build(), { viewing: "landing" });
    // React's server renders a store as it was at first, so that one is changed too
    Object.assign(useStore.getInitialState(), useStore.getState());
    return renderToStaticMarkup(createElement(Landing));
  } finally {
    for (const [k, was] of before) {
      if (was) Object.defineProperty(globalThis, k, was);
      else delete (globalThis as Record<string, unknown>)[k];
    }
    await server.close();
  }
}

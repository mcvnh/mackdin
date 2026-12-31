import { readdirSync, readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { previewFiles } from "./scripts/blog-site.ts";
import { readFilter } from "./worker/blogPages.ts";
import { homeHtml } from "./scripts/home-html.ts";
import { helpFiles, helpUrls } from "./scripts/help-site.ts";

// With OC_API set (`pnpm dev:accounts`), /api goes to the Worker running under `pnpm dev:api`, so
// sign-in and account saving work in development. Plain `pnpm dev` runs the app without accounts.
const api = process.env.OC_API;

// Cloudflare serves public/privacy.html at /privacy (its default html_handling); do the same here.
const legalPage = (req: { url?: string }, _res: unknown, next: () => void) => {
  const path = req.url?.split("?")[0].replace(/\/$/, "");
  if (path === "/privacy" || path === "/terms" || path === "/python-frame") req.url = `${path}.html`;
  next();
};
const cleanUrls: Plugin = {
  name: "legal-clean-urls",
  configureServer: (server) => void server.middlewares.use(legalPage),
  configurePreviewServer: (server) => void server.middlewares.use(legalPage),
};

// The site's public address, for the home page's canonical link, link-preview tags, robots.txt,
// sitemap.xml and llms.txt. Set SITE_URL when building for another address.
const site = (process.env.SITE_URL ?? "https://mackdin.com").replace(/\/+$/, "");
const SITE_PAGES = ["/", ...helpUrls(), "/blog/", "/privacy", "/terms"];
// llms.txt (https://llmstxt.org): a plain summary of the site for AI assistants and the tools
// that read sites on their behalf.
const llmsTxt = `# MackDin

> MackDin is a free, open-source circuit simulator that runs entirely in the browser. It has a schematic editor with auto-routed wires, a real SPICE engine (ngspice compiled to WebAssembly) and an interactive waveform viewer. There's nothing to install and no account needed: simulations run on the user's own machine.

Use MackDin to draw a circuit, watch it work live and analyse it: DC operating point, DC sweep, AC (Bode) and transient runs, or any analysis ngspice supports from the netlist editor. It is aimed at students, hobbyists and engineers who want to try a circuit before building it.

## Pages

- [Home](${site}/): what MackDin does, with a live demo circuit
- [App](${site}/app): the simulator itself (schematic editor, simulation, results)
- [Help center](${site}/help/): tutorial, a guide to each feature, workflows, troubleshooting, FAQ and glossary
- [Blog](${site}/blog/): step-by-step articles for beginner, intermediate and advanced readers, each with a circuit to run
- [Privacy](${site}/privacy): what is stored and where
- [Terms](${site}/terms): terms of use
- [Source code](https://github.com/mcvnh/mackdin): the code and full README

## What it can do

- Draw: drag parts in and drag from pin to pin to wire them. Wires route themselves around parts. Values take SPICE suffixes (4k7, 10u, 1Meg).
- Live simulation: node voltages on the wires, current dots, glowing LEDs and lamps, spinning motors, fuses that blow, and warnings for parts driven past their rating (resistor power, LED current, transistor and regulator dissipation against their package).
- Analyses: DC operating point, DC sweep, AC magnitude and phase, transient, and "sweep a value" (a list, a log or linear range, a tolerance, or a Monte-Carlo run) with the curves overlaid.
- Results: plots with cursors, automatic measurements (−3 dB corner, peak and Q, roll-off slope; peak-to-peak, average, RMS, frequency, duty cycle, rise time, overshoot), a spectrum view, CSV export, and playback of a transient run on the schematic.
- Parts (103): resistors, capacitors, inductors, potentiometers, transformers, switches, relays, breakers and RCDs, DC/sine/pulse/piecewise-linear sources, batteries, a ±V split supply, sensors (LDR, NTC), diodes, LEDs, BJTs and MOSFETs with vendor models, op-amps (LM358, LM741, TL072, NE5532, OPA2134, LMV358, OPA333, AD8605, OPA356 and more), comparators, the 555 timer, 78xx, LM317 and AMS1117 regulators, logic gates, flip-flops and counters, controlled sources, an ESP32 board, meters and probes.
- Programmable board: an ESP32 (DevKitC) that runs MicroPython in the browser while the circuit is simulated: digital pins, analog inputs, PWM, I2C (an OLED display, a 16x2 LCD and a temperature sensor), SPI, analog outputs, interrupts, timers, asyncio, NeoPixel strips, servos, DHT22 and HC-SR04 sensors, time and print(). Buttons on the schematic reach the code, and its pins drive the circuit ([guide](${site}/help/code)). No Wi-Fi, Bluetooth or Arduino C++.
- Own parts: import SPICE models (.model / .subckt) and turn a circuit into a reusable component with its own symbol.
- Saving and sharing: circuits are kept in the browser (export all to a file), or in an account when signed in. Share a circuit as a link or embed it in a web page.
- Breadboard layout: turn a schematic into a layout on a 400 or 830 point solderless breadboard, with parts placed and jumper wires worked out automatically ([guide](${site}/help/breadboard)).
- Perfboard layout: place and route a circuit on pad-per-hole board (protoboard) with solder traces and jumpers, and print both sides at 1:1 ([guide](${site}/help/perfboard)).
- For both boards: a check against the schematic, coloured wires, a wire cutting list, a build checklist, and warnings for parts and wires that would get too hot.
- PCB: export a KiCad netlist (through-hole or SMD footprints, chosen per part) and a bill of materials as CSV.
- AI assistant: describe a circuit and it builds, simulates and checks it on the board, also on a breadboard or perfboard, using the user's own API key (Anthropic, OpenAI, OpenRouter, Gemini, Ollama or any OpenAI-compatible API). The key and the chat never reach the MackDin server.

## Optional

- 27 example circuits are under Examples in the app: filters, rectifiers, relays and motors, house wiring with an RCD, engine management, sensors, a 555 blinker, regulators, op-amp slew rate, stability and amplifiers, logic, a common-emitter amplifier, a CMOS inverter, and five programs for an ESP32 (blink, button, night light, thermometer with a display, fan speed).
- Limits: a transient run the simulator gives up on part-way is shown up to where it stopped. Without an account, saved circuits live in one browser.
`;

const siteFiles: Record<string, { type: string; body: string }> = {
  "llms.txt": { type: "text/plain; charset=utf-8", body: llmsTxt },
  "robots.txt": {
    type: "text/plain",
    // embeds (/e/) say noindex themselves, so they stay crawlable for that to be seen
    body: `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${site}/sitemap.xml\nSitemap: ${site}/blog/sitemap.xml\n`,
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

// The help center: pages at /help made from docs/guide (scripts/help-site.ts). Cloudflare serves
// help/x.html at /help/x; the development and preview servers do the same here.
const TYPES: Record<string, string> = { png: "image/png", css: "text/css", woff2: "font/woff2", json: "application/json", html: "text/html; charset=utf-8" };
/** Answers addresses under /name from files made for each request. */
const serve = (name: string, files: (query: URLSearchParams) => Record<string, string | Uint8Array>) => (req: { url?: string }, res: ServerResponse, next: () => void) => {
  const path = (req.url?.split("?")[0] ?? "").replace(/^\/|\/$/g, "");
  if (path !== name && !path.startsWith(`${name}/`)) return next();
  const file = path === name ? `${name}/index.html` : /\.(png|json|css|woff2)$/.test(path) ? path : `${path}.html`;
  const body = files(new URLSearchParams(req.url?.split("?")[1]))[file];
  if (!body) return next();
  res.setHeader("content-type", TYPES[file.split(".").at(-1)!]);
  res.end(body);
};
const help: Plugin = {
  name: "help-center",
  configureServer: (server) => void server.middlewares.use(serve("help", () => helpFiles(site))),
  configurePreviewServer: (server) =>
    void server.middlewares.use((req, _res, next) => {
      const path = req.url?.split("?")[0].replace(/\/$/, "") ?? "";
      if (path === "/help") req.url = "/help/index.html";
      else if (/^\/help\/[\w-]+$/.test(path)) req.url = `${path}.html`;
      next();
    }),
  generateBundle() {
    for (const [fileName, source] of Object.entries(helpFiles(site))) this.emitFile({ type: "asset", fileName, source });
  },
};
// The blog is the Worker's (worker/blog.ts), so it isn't in the build. These servers show the posts being
// written on this computer (scripts/blog-site.ts).
const blog: Plugin = {
  name: "blog-preview",
  configureServer: (server) => void server.middlewares.use(serve("blog", (query) => previewFiles(site, undefined, readFilter(query)))),
  configurePreviewServer: (server) => void server.middlewares.use(serve("blog", (query) => previewFiles(site, undefined, readFilter(query)))),
};

// Styles and fonts for the formulas in blog posts (KaTeX; scripts/blog-site.ts makes their HTML). Every
// browser the app runs in reads woff2, so the older font files are left out.
const KATEX = "node_modules/katex/dist";
const katexFiles = (): Record<string, string | Uint8Array> => ({
  "katex/katex.css": readFileSync(`${KATEX}/katex.min.css`, "utf8").replace(/,url\([^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, ""),
  ...Object.fromEntries(readdirSync(`${KATEX}/fonts`).filter((f) => f.endsWith(".woff2")).map((f) => [`katex/fonts/${f}`, readFileSync(`${KATEX}/fonts/${f}`)])),
});
const katexAssets: Plugin = {
  name: "katex-assets",
  configureServer: (server) => void server.middlewares.use(serve("katex", katexFiles)),
  generateBundle() {
    for (const [fileName, source] of Object.entries(katexFiles())) this.emitFile({ type: "asset", fileName, source });
  },
};

// The home page's text in index.html itself (scripts/home-html.ts), in the build only
const HOME = "<!-- home --><!-- /home -->";
const home: Plugin = {
  name: "home-html",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: async (html) => {
      if (!html.includes(HOME)) throw new Error("index.html has no place for the home page");
      const page = await homeHtml();
      return html.replace(HOME, () => `<!-- home --><div id="home-html">${page}</div><script>if (document.documentElement.classList.contains("not-home")) document.getElementById("home-html").remove();</script><!-- /home -->`);
    },
  },
};

// A plain object (no casts), so tools that read this file, such as Cloudflare's Wrangler, can parse it.
export default defineConfig({
  plugins: [react(), cleanUrls, seo, home, help, blog, katexAssets],
  // other checkouts live in .claude/worktrees: a change there must not reload this one
  server: { watch: { ignored: ["**/.claude/worktrees/**"] }, ...(api ? { proxy: { "/api": { target: api } } } : {}) },
  optimizeDeps: { exclude: ["eecircuit-engine"] },
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 30000 },
  test: { environment: "node", testTimeout: 30000, include: ["tests/**/*.test.ts"] },
});

/**
 * Records a 15-second demo video (1920×1080, 30 fps) of the board layouts: the 555 blinker runs on the
 * schematic, its parts go onto a perfboard, "Route the rest" wires them, then the same on a breadboard,
 * and at the end the cutting list and the checklist.
 *
 * The layouts and wires are the app's own; only their order of appearing is set here. Every frame is set
 * up and then screenshotted on its own, so the timing is exact however slow the machine is. Needs the dev
 * server (it reaches the app's store through Vite's module URLs) and ffmpeg.
 *
 *   node scripts/demo-boards.mjs [url] [out.mp4]
 *     (defaults: http://localhost:5179/app, public/videos/boards.mp4; start `pnpm dev --port 5179` first)
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] ?? "http://localhost:5179/app";
const out = process.argv[3] ?? new URL("../public/videos/boards.mp4", import.meta.url).pathname;
const FPS = 30;
const SECONDS = 15;
const FRAMES = FPS * SECONDS;

const dir = mkdtempSync(join(tmpdir(), "mackdin-demo-"));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, colorScheme: "light" });
page.on("pageerror", (e) => console.error("page error:", e.message));
await page.goto(url);
await page.evaluate(() => {
  localStorage.setItem("mackdin:flow", "conventional");
  localStorage.setItem("mackdin:theme", "light");
});
await page.reload();
await page.getByTestId("canvas").waitFor();

await page.evaluate(async () => {
  // the app's modules carry Vite's HMR timestamp: import the very same instances
  const mod = (path) => {
    const hit = performance.getEntriesByType("resource").find((e) => new URL(e.name).pathname === path);
    return import(hit ? hit.name : path);
  };
  const { useStore } = await mod("/src/store/store.ts");
  const { useBoard, showBoard } = await mod("/src/perfboard/state.ts");
  const { EXAMPLES } = await mod("/src/io/examples.ts");
  const { fitView } = await mod("/src/ui/shortcuts.ts");
  const { runMain } = await mod("/src/sim/runner.ts");
  const { boardNetlist } = await mod("/src/perfboard/parts.ts");
  const { boardOf } = await mod("/src/perfboard/place.ts");
  const { routeRest } = await mod("/src/perfboard/route.ts");
  const { breadRoute } = await mod("/src/perfboard/bread.ts");
  while (!useStore.getState().engineReady) await new Promise((r) => setTimeout(r, 100));

  const st = useStore.getState();
  st.loadCircuit(EXAMPLES.find((e) => e.id === "555-blinker").build());
  const full = useStore.getState().circuit;
  const nl = boardNetlist(full);
  const layout = (kind, route) => {
    const b = boardOf(full, kind);
    return { ...b, links: route(nl, b).links };
  };
  const done = { perf: layout("perf", routeRest), bread: layout("bread", breadRoute) };
  await runMain();
  st.set({ bottomOpen: false });
  await new Promise((r) => setTimeout(r, 500));
  fitView();

  /** the first `parts` parts and `links` wires of a layout */
  const some = (b, parts, links) => ({ ...b, places: Object.fromEntries(Object.entries(b.places).slice(0, parts)), links: b.links.slice(0, links) });
  window.demo = {
    counts: Object.fromEntries(Object.entries(done).map(([k, b]) => [k, [Object.keys(b.places).length, b.links.length]])),
    open: (kind) => showBoard(true, kind),
    /** room for the caption under the board */
    up: (px) => useBoard.setState((s) => ({ view: { ...s.view, y: s.view.y - px } })),
    side: (side) => useBoard.setState({ side }),
    play: (t) => useStore.setState({ playT: t, playing: false }),
    show(kind, parts, links) {
      const perfboard = some(done.perf, ...(kind === "perf" ? [parts, links] : [99, 999]));
      useStore.setState({ circuit: { ...full, perfboard, ...(kind === "bread" ? { breadboard: some(done.bread, parts, links) } : {}) }, toast: null });
    },
    /** open the lists at the end of the panel and bring them into view; u from 0 to 1 */
    lists(u) {
      const side = document.querySelector(".side");
      for (const d of side.querySelectorAll("details.board-list")) d.open = true;
      const first = side.querySelector("details.board-list");
      const scroller = [side, ...side.querySelectorAll("*")].find((el) => el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY));
      if (!scroller) return;
      this.top ??= scroller.scrollTop + first.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTop = this.top * (1 - (1 - u) ** 3);
    },
  };

  const pill = document.createElement("div");
  Object.assign(pill.style, { position: "fixed", left: "calc((100% - 290px) / 2)", bottom: "64px", transform: "translateX(-50%)", padding: "10px 22px", borderRadius: "999px", background: "rgba(15, 23, 42, 0.9)", color: "#fff", font: "600 18px/1.3 system-ui, -apple-system, sans-serif", boxShadow: "0 6px 24px rgba(0,0,0,0.25)", zIndex: 9999, whiteSpace: "nowrap" });
  const cursor = document.createElement("div");
  cursor.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" style="position:absolute;left:-3px;top:-2px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))"><path d="M3 2l7.5 18 2.6-7.2L20.5 10z" fill="#fff" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const ring = document.createElement("div");
  Object.assign(cursor.style, { position: "fixed", zIndex: 10001, left: 0, top: 0 });
  Object.assign(ring.style, { position: "fixed", zIndex: 10000, borderRadius: "50%", border: "3px solid #0f766e", transform: "translate(-50%, -50%)" });
  document.body.append(pill, ring, cursor);
  window.demo.overlay = (text, { x, y }, press) => {
    pill.textContent = text;
    cursor.style.transform = `translate(${x}px, ${y}px)`;
    Object.assign(ring.style, { left: `${x}px`, top: `${y}px`, width: `${12 + press * 40}px`, height: `${12 + press * 40}px`, opacity: press > 0 ? 1 - press : 0 });
  };
});
await page.mouse.move(0, 0);

// ---- timeline (frame numbers at 30 fps) ----
const button = (name, exact = true) => page.getByRole("button", { name, exact });
const kind = (name) => page.getByRole("radio", { name, exact: true });
/** where the pointer goes, and the frame it presses at */
const CLICKS = [
  { at: 54, on: button("Perfboard") },
  { at: 128, on: button("Route the rest") },
  { at: 212, on: kind("Solder side") },
  { at: 252, on: kind("Breadboard") },
  { at: 312, on: button("Route the rest") },
];
const PARTS = { perf: [58, 104], bread: [256, 290] };
const LINKS = { perf: [131, 190], bread: [315, 362] };
const LISTS = [380, 408];
const CAPTIONS = [
  [0, "A 555 blinker, simulated on the schematic"],
  [54, "Open the perfboard: the parts arrange themselves"],
  [128, "Route the rest: traces and jumpers, checked against the schematic"],
  [212, "See the solder side too"],
  [252, "Prefer no soldering? Same circuit, on a breadboard"],
  [312, "Route the rest again: only jumpers this time"],
  [378, "Wires to cut, steps to tick off, a 1:1 print. Build it!"],
];

const share = (f, [a, b]) => Math.min(1, Math.max(0, (f - a) / (b - a)));
const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);
const { counts } = await page.evaluate(() => ({ counts: demo.counts }));
const TRAVEL = 20;
let from = { x: 470, y: 420 };
let to = from;

for (let f = 0; f < FRAMES; f++) {
  if (f <= 54) await page.evaluate((t) => demo.play(t), (f / 54) * 1.9);
  if (f === 55) await page.evaluate(() => (demo.play(null), demo.show("perf", 0, 0), demo.open("perf")));
  if (f === 55) await page.locator(".board-panel").waitFor();
  if (f === 213) await page.evaluate(() => demo.side("solder"));
  if (f === 253) await page.evaluate(() => (demo.show("bread", 0, 0), demo.open("bread")));
  if (f === 254) await page.evaluate(() => demo.up(34));
  for (const k of ["perf", "bread"]) {
    const [first, last] = [PARTS[k][0] - 3, LINKS[k][1]];
    if (f < first || f > last) continue;
    const n = [Math.round(share(f, PARTS[k]) * counts[k][0]), Math.round(share(f, LINKS[k]) * counts[k][1])];
    await page.evaluate(([k, n]) => demo.show(k, ...n), [k, n]);
  }
  if (f >= LISTS[0]) await page.evaluate((u) => demo.lists(u), share(f, LISTS));

  const next = CLICKS.find((c) => f <= c.at);
  if (next && f === next.at - TRAVEL) {
    const b = await next.on.boundingBox();
    if (!b) throw new Error(`nothing to press at frame ${next.at}`);
    [from, to] = [to, { x: b.x + b.width * 0.55, y: b.y + b.height * 0.6 }];
  }
  const u = next ? ease(share(f, [next.at - TRAVEL, next.at - 3])) : 1;
  const moving = next && f >= next.at - TRAVEL;
  const pos = moving ? { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u } : to;
  const pressed = CLICKS.find((c) => f >= c.at && f < c.at + 12);
  const text = CAPTIONS.findLast(([at]) => f >= at)[1];
  await page.evaluate(([t, p, r]) => demo.overlay(t, p, r), [text, pos, pressed ? (f - pressed.at + 1) / 12 : 0]);
  await page.screenshot({ path: join(dir, `f${String(f).padStart(4, "0")}.png`) });
  if (f % 60 === 0) process.stdout.write(`frame ${f}/${FRAMES}\n`);
}
await browser.close();

execFileSync(
  "ffmpeg",
  ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "f%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-preset", "slow", "-movflags", "+faststart", "-t", String(SECONDS), out],
  { stdio: "inherit" },
);
// the picture shown before it plays: the finished perfboard
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", join(dir, "f0205.png"), "-vf", "scale=1280:-1", "-q:v", "5", out.replace(/\.mp4$/, ".jpg")], { stdio: "inherit" });
rmSync(dir, { recursive: true });
console.log(`wrote ${out}`);

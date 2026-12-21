/**
 * Records a 10-second demo video (1920×1080, 30 fps): the house-wiring circuit is built room by
 * room, a note is typed onto each room, then live simulation lights the lamps and the kitchen's
 * 16 A breaker trips when the kettle, microwave and toaster are all switched on.
 *
 * Every frame is set up and then screenshotted on its own, so the timing is exact however slow the
 * machine is. Needs the dev server (it reaches the app's store through Vite's module URLs).
 *
 *   node scripts/demo-house.mjs [url] [out.mp4]
 *     (defaults: http://localhost:5179/app, public/videos/house-wiring.mp4; start `pnpm dev --port 5179` first)
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] ?? "http://localhost:5179/app";
const out = process.argv[3] ?? new URL("../public/videos/house-wiring.mp4", import.meta.url).pathname;
const FPS = 30;
const SECONDS = 10;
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

// set up the scene inside the page: the app's own store, the finished circuit with a note per room,
// and the order in which its parts and wires appear
await page.evaluate(async () => {
  // the app's modules carry Vite's HMR timestamp: import the very same instances
  const mod = (path) => {
    const hit = performance.getEntriesByType("resource").find((e) => new URL(e.name).pathname === path);
    return import(hit ? hit.name : path);
  };
  const { useStore } = await mod("/src/store/store.ts");
  const { EXAMPLES } = await mod("/src/io/examples.ts");
  const { fitView } = await mod("/src/ui/shortcuts.ts");
  const { getDef } = await mod("/src/parts/library.ts");
  const { toWorld } = await mod("/src/model/types.ts");
  // wait for the simulator to load before anything is drawn
  while (!useStore.getState().engineReady) await new Promise((r) => setTimeout(r, 100));

  const full = EXAMPLES.find((e) => e.id === "house-wiring").build();
  full.title = "My house wiring (220 V)";
  const notes = [
    { x: 40, y: 330, text: "SUPPLY\n220 V mains, main switch,\n30 mA RCD and power meter" },
    { x: 960, y: 170, text: "LIVING ROOM · 10 A breaker\nCeiling light, floor lamp, TV, fan" },
    { x: 960, y: 400, text: "BEDROOM · 10 A breaker\nBedside lamp, heater and a\ntwo-way ceiling light" },
    { x: 960, y: 630, text: "KITCHEN · 16 A breaker\nLight, fridge, kettle,\nmicrowave and toaster" },
  ].map((n, i) => ({ id: `note${i}`, type: "note", name: "", x: n.x, y: n.y, rot: 0, mirror: false, params: { text: n.text } }));

  // each wire appears once the parts at both of its ends are on the board
  const order = new Map(full.parts.map((p, i) => [p.id, i]));
  const pinsAt = full.parts.flatMap((p) => getDef(p.type).pins.map((pin) => ({ id: p.id, at: toWorld(pin, p) })));
  const near = (pt) => {
    let best = null;
    for (const q of pinsAt) {
      const d = Math.hypot(q.at.x - pt.x, q.at.y - pt.y);
      if (!best || d < best.d) best = { d, id: q.id };
    }
    return best && best.d < 1 ? order.get(best.id) : -1;
  };
  const wireAfter = full.wires.map((w) => Math.max(near(w.points[0]), near(w.points[w.points.length - 1])));

  const st = useStore.getState();
  st.set({ live: false, hideSide: true, bottomOpen: false });
  st.loadCircuit({ ...full, parts: [...full.parts, ...notes] });
  // let the layout settle (side panel hidden) before fitting the finished board to the canvas
  await new Promise((r) => setTimeout(r, 500));
  fitView();
  const view = useStore.getState().view;

  window.demo = {
    useStore,
    /** the board with the first `n` parts, the wires they allow, and notes typed up to `chars` each */
    show(n, chars = []) {
      const parts = full.parts.slice(0, n);
      const wires = full.wires.filter((_, i) => wireAfter[i] < n);
      const typed = notes
        .map((nt, i) => ({ nt, c: chars[i] ?? 0 }))
        .filter(({ c }) => c > 0)
        .map(({ nt, c }) => ({ ...nt, params: { text: nt.params.text.slice(0, c) } }));
      useStore.setState({ circuit: { ...full, parts: [...parts, ...typed], wires }, view, selParts: [], selWires: [] });
    },
    partCount: full.parts.length,
    noteLens: notes.map((n) => n.params.text.length),
    /** switch parts by name, then wait for the live run (and any trip it causes) to settle */
    async set(changes) {
      const prev = useStore.getState().liveOp;
      useStore.getState().commit((d) => {
        for (const [name, key, value] of changes) d.parts.find((p) => p.name === name).params[key] = value;
      });
      await demo.settle(prev);
    },
    async live() {
      const prev = useStore.getState().liveOp;
      useStore.setState({ live: true });
      await demo.settle(prev);
    },
    async settle(prev) {
      const t0 = performance.now();
      while (useStore.getState().liveOp === prev && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 30));
      // a trip commits a change and re-runs: give that run time to land too
      await new Promise((r) => setTimeout(r, 250));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
  };
  window.demo.show(0);

  // caption: a pill over the top of the canvas (the app's own toasts show at the bottom)
  const cap = document.createElement("div");
  cap.id = "demo-caption";
  Object.assign(cap.style, {
    position: "fixed",
    left: "50%",
    top: "64px",
    transform: "translateX(-50%)",
    padding: "10px 22px",
    borderRadius: "999px",
    background: "rgba(15, 23, 42, 0.88)",
    color: "#fff",
    font: "600 18px/1.3 system-ui, -apple-system, sans-serif",
    letterSpacing: "0.01em",
    boxShadow: "0 6px 24px rgba(0,0,0,0.25)",
    zIndex: 9999,
    whiteSpace: "nowrap",
    transition: "none",
  });
  document.body.appendChild(cap);
  window.demo.caption = (t) => {
    cap.textContent = t;
    cap.style.display = t ? "block" : "none";
  };
});
await page.mouse.move(0, 0);

// ---- timeline (frame numbers at 30 fps) ----
const BUILD = [15, 135]; // parts appear
const NOTES = [140, 200]; // notes are typed, one after another
const LIVE = 205; // live simulation on: lamps glow
const LOADS = [
  [235, "PLUG4", "Kettle on"],
  [250, "PLUG5", "Microwave on"],
  [265, "PLUG6", "Toaster on"],
];
const { partCount, noteLens } = await page.evaluate(() => ({ partCount: demo.partCount, noteLens: demo.noteLens }));

const caption = (f) =>
  f < BUILD[0] + 5
    ? "Draw a home's wiring in MackDin"
    : f < NOTES[0]
      ? "Supply, then one breaker per room"
      : f < LIVE
        ? "Add a note to each room"
        : f < LOADS[0][0]
          ? "Go live: real SPICE, the lights glow"
          : f < LOADS[2][0]
            ? "Plug in the kitchen appliances…"
            : "…and the 16 A kitchen breaker trips";

for (let f = 0; f < FRAMES; f++) {
  if (f <= NOTES[1]) {
    const n = Math.round(Math.min(1, Math.max(0, (f - BUILD[0]) / (BUILD[1] - BUILD[0]))) * partCount);
    const per = (NOTES[1] - NOTES[0]) / noteLens.length;
    const chars = noteLens.map((len, i) => Math.round(Math.min(1, Math.max(0, (f - NOTES[0] - i * per) / per)) * len));
    await page.evaluate(([n, chars]) => demo.show(n, chars), [n, chars]);
  }
  if (f === LIVE) await page.evaluate(() => demo.live());
  for (const [at, plug] of LOADS) if (f === at) await page.evaluate((plug) => demo.set([[plug, "state", "closed"]]), plug);
  await page.evaluate((t) => demo.caption(t), caption(f));
  await page.screenshot({ path: join(dir, `f${String(f).padStart(4, "0")}.png`) });
  if (f % 30 === 0) process.stdout.write(`frame ${f}/${FRAMES}\n`);
}
await browser.close();

execFileSync(
  "ffmpeg",
  ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "f%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "slow", "-movflags", "+faststart", "-t", String(SECONDS), out],
  { stdio: "inherit" },
);
rmSync(dir, { recursive: true });
console.log(`wrote ${out}`);

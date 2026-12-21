/**
 * Records a 10-second demo video (1920×1080, 30 fps) of the windscreen-wiper example: the circuit
 * is built block by block, a note is typed onto each block, the 8 s transient (wash pressed for
 * 1 s) is run, then the view zooms onto the motor and plays the run back: the pump sprays, the
 * blades sweep and then park.
 *
 * Every frame is set up and then screenshotted on its own, so the timing is exact however slow the
 * machine is. Needs the dev server (it reaches the app's store through Vite's module URLs).
 *
 *   node scripts/demo-wipers.mjs [url] [out.mp4]
 *     (defaults: http://localhost:5179/app, public/videos/wipers.mp4; start `pnpm dev --port 5179` first)
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] ?? "http://localhost:5179/app";
const out = process.argv[3] ?? new URL("../public/videos/wipers.mp4", import.meta.url).pathname;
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

await page.evaluate(async () => {
  // the app's modules carry Vite's HMR timestamp: import the very same instances
  const mod = (path) => {
    const hit = performance.getEntriesByType("resource").find((e) => new URL(e.name).pathname === path);
    return import(hit ? hit.name : path);
  };
  const { useStore } = await mod("/src/store/store.ts");
  const { EXAMPLES } = await mod("/src/io/examples.ts");
  const { fitView } = await mod("/src/ui/shortcuts.ts");
  const { runMain } = await mod("/src/sim/runner.ts");
  const { getDef } = await mod("/src/parts/library.ts");
  const { toWorld } = await mod("/src/model/types.ts");
  while (!useStore.getState().engineReady) await new Promise((r) => setTimeout(r, 100));

  const full = EXAMPLES.find((e) => e.id === "wipers").build();
  full.title = "Car windscreen wipers";
  const notes = [
    { x: 40, y: 30, text: "SUPPLY\n12 V battery, 15 A fuse\nand the ignition switch" },
    { x: 330, y: 30, text: "STALK + RELAY\nOFF · INT · LO · HI; Q1 drives\nthe wiper relay K1" },
    { x: 700, y: 30, text: "WIPER MOTOR\nTwo speeds and a park switch:\nthe blades always stop at rest" },
    { x: 100, y: 730, text: "INTERVAL TIMER\nA 555; the DELAY pot sets\nthe pause between wipes" },
    { x: 560, y: 730, text: "WASHER\nThe pump sprays and CW holds\nthe relay for a few more wipes" },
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
  // a wire whose end sits mid-wire (a T-junction) waits for the last part of the circuit so far
  const wireAfter = full.wires.map((w) => {
    const a = near(w.points[0]);
    const b = near(w.points[w.points.length - 1]);
    return Math.max(a, b);
  });

  const st = useStore.getState();
  st.set({ live: false, hideSide: true, bottomOpen: false });
  const finished = { ...full, parts: [...full.parts, ...notes] };
  st.loadCircuit(finished);
  // let the layout settle (side panel hidden) before fitting the finished board to the canvas
  await new Promise((r) => setTimeout(r, 500));
  fitView();
  const wide = useStore.getState().view;
  // close-up on the relay, motor and washer: where the run is easiest to watch
  const el = document.querySelector("svg.canvas");
  const box = { x1: 520, y1: 130, x2: 1000, y2: 610 };
  const k = Math.min((el.clientWidth - 120) / (box.x2 - box.x1), (el.clientHeight - 120) / (box.y2 - box.y1));
  const close = { k, x: el.clientWidth / 2 - ((box.x1 + box.x2) / 2) * k, y: el.clientHeight / 2 - ((box.y1 + box.y2) / 2) * k };

  window.demo = {
    show(n, chars = []) {
      const parts = full.parts.slice(0, n);
      const wires = full.wires.filter((_, i) => wireAfter[i] < n && n > 0);
      const typed = notes
        .map((nt, i) => ({ nt, c: chars[i] ?? 0 }))
        .filter(({ c }) => c > 0)
        .map(({ nt, c }) => ({ ...nt, params: { text: nt.params.text.slice(0, c) } }));
      useStore.setState({ circuit: { ...full, parts: [...parts, ...typed], wires }, view: wide, selParts: [], selWires: [] });
    },
    /** the finished board (the run must see this very object, or its result is dropped) */
    async run() {
      useStore.setState({ circuit: finished, view: wide });
      await runMain();
      // the run opens the results panel: keep the whole canvas for the close-up
      useStore.setState({ bottomOpen: false });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
    /** u from 0 (whole board) to 1 (close-up), eased */
    zoom(u) {
      const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
      const mix = (a, b) => a + (b - a) * e;
      useStore.setState({ view: { k: mix(wide.k, close.k), x: mix(wide.x, close.x), y: mix(wide.y, close.y) } });
    },
    play(t) {
      useStore.setState({ playT: t, playing: false });
    },
    status: () => useStore.getState().status,
    partCount: full.parts.length,
    noteLens: notes.map((n) => n.params.text.length),
  };
  window.demo.show(0);

  // caption: a pill near the bottom of the canvas (the playback time shows at its top left)
  const cap = document.createElement("div");
  Object.assign(cap.style, {
    position: "fixed",
    left: "50%",
    bottom: "64px",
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
  });
  document.body.appendChild(cap);
  window.demo.caption = (t) => {
    cap.textContent = t;
    cap.style.display = t ? "block" : "none";
  };
});
await page.mouse.move(0, 0);

// ---- timeline (frame numbers at 30 fps) ----
const BUILD = [12, 115]; // parts appear
const NOTES = [118, 172]; // notes are typed, one after another
const RUN = 176; // the 8 s transient runs
const ZOOM = [186, 204]; // camera moves onto the motor
const PLAY = [190, 300]; // playback from t = 0 to the end of the run
const RUN_END = 8; // seconds of simulated time
const PARK_AT = 5.5; // by now the washer's extra wipes are done and the blades head for park
const { partCount, noteLens } = await page.evaluate(() => ({ partCount: demo.partCount, noteLens: demo.noteLens }));
const simT = (f) => Math.min(RUN_END, Math.max(0, ((f - PLAY[0]) / (PLAY[1] - 1 - PLAY[0])) * RUN_END));

const caption = (f) =>
  f < BUILD[0] + 5
    ? "Draw a car's windscreen wipers in MackDin"
    : f < NOTES[0]
      ? "Battery, stalk, relay, motor, 555 timer, washer"
      : f < RUN
        ? "Add a note to each block"
        : f < PLAY[0]
          ? "Run 8 s of real SPICE: wash pressed for 1 s"
          : simT(f) < PARK_AT
            ? "Play it back: the pump sprays, the blades sweep…"
            : "…then the blades park by themselves";

for (let f = 0; f < FRAMES; f++) {
  if (f < RUN) {
    const n = Math.round(Math.min(1, Math.max(0, (f - BUILD[0]) / (BUILD[1] - BUILD[0]))) * partCount);
    const per = (NOTES[1] - NOTES[0]) / noteLens.length;
    const chars = noteLens.map((len, i) => Math.round(Math.min(1, Math.max(0, (f - NOTES[0] - i * per) / per)) * len));
    await page.evaluate(([n, chars]) => demo.show(n, chars), [n, chars]);
  }
  if (f === RUN) {
    await page.evaluate(() => demo.run());
    const status = await page.evaluate(() => demo.status());
    if (status !== "done") throw new Error(`the transient run ended as "${status}"`);
  }
  if (f >= ZOOM[0] && f <= ZOOM[1]) await page.evaluate((u) => demo.zoom(u), (f - ZOOM[0]) / (ZOOM[1] - ZOOM[0]));
  if (f >= PLAY[0]) await page.evaluate((t) => demo.play(t), simT(f));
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

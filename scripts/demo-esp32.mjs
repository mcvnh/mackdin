/**
 * Records a 15-second demo video (1920×1080, 30 fps) of the ESP32 board: a button that a program reads, a
 * thermometer with a display, a fan driven by PWM, and the board on a breadboard.
 *
 * The programs really run: the simulation goes at a tenth of real time, and a frame is taken each time it has
 * moved on by 33 ms. Needs the dev server (it reaches the app's store through Vite's module URLs) and ffmpeg.
 *
 *   node scripts/demo-esp32.mjs [url] [out.mp4]
 *     (defaults: http://localhost:5179/app, public/videos/esp32.mp4; start `pnpm dev --port 5179` first, or give the address of the dev server that runs)
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] ?? "http://localhost:5179/app";
const out = process.argv[3] ?? new URL("../public/videos/esp32.mp4", import.meta.url).pathname;
const FPS = 30;
const SLOW = 0.1;

const dir = mkdtempSync(join(tmpdir(), "mackdin-demo-"));
const browser = await chromium.launch();

/** What a scene's page can do, and the caption and pointer drawn over it. */
async function open(id, { look, code = true, setup } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, colorScheme: "light" });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  await page.addInitScript(() => {
    // the program's sandboxed frame has no storage
    if (window !== top) return;
    localStorage.setItem("mackdin:flow", "conventional");
    localStorage.setItem("mackdin:theme", "light");
    // the circuit and its code, in the right panel, get the room
    localStorage.setItem("mackdin:hiddenPanels", "parts");
    localStorage.setItem("mackdin:codeW", "480");
  });
  await page.goto(url);
  await page.getByTestId("canvas").waitFor();
  await page.evaluate(
    async ([id, slow, look, code]) => {
      // the app's modules carry Vite's HMR timestamp: import the very same instances
      const mod = (path) => {
        const hit = performance.getEntriesByType("resource").find((e) => new URL(e.name).pathname === path);
        return import(hit ? hit.name : path);
      };
      const { useStore } = await mod("/src/store/store.ts");
      const { showBoard } = await mod("/src/perfboard/state.ts");
      const { EXAMPLES } = await mod("/src/io/examples.ts");
      const { fitView } = await mod("/src/ui/shortcuts.ts");
      const { useRunning, runCode, setSpeed } = await mod("/src/sim/running.ts");
      const { autoRate } = await mod("/src/sim/liveDeck.ts");
      while (!useStore.getState().engineReady) await new Promise((r) => setTimeout(r, 100));
      const st = useStore.getState();
      st.loadCircuit(EXAMPLES.find((e) => e.id === id).build());
      st.set({ bottomOpen: false, sideTab: code ? "code" : "props" });
      await new Promise((r) => setTimeout(r, 700));
      fitView();
      if (look) {
        // that point of the schematic in the middle of the canvas
        const c = document.querySelector('[data-testid="canvas"]').getBoundingClientRect();
        useStore.setState({ view: { x: c.width / 2 - look.x * look.k, y: c.height / 2 - look.y * look.k, k: look.k } });
      }
      const patch = (type, params) => {
        const { circuit } = useStore.getState();
        useStore.setState({ circuit: { ...circuit, parts: circuit.parts.map((p) => (p.type === type ? { ...p, params: { ...p.params, ...params } } : p)) } });
      };
      window.demo = {
        patch,
        t: () => useRunning.getState().t,
        phase: () => useRunning.getState().phase,
        run() {
          runCode();
          setSpeed(slow / autoRate(useStore.getState().circuit));
        },
        bread: () => showBoard(true, "bread"),
      };
      const style = document.createElement("style");
      // the speed it is recorded at is of no interest
      style.textContent = '[data-testid="run-clock"] ~ *, .run-slow, .toast { visibility: hidden !important }';
      document.head.append(style);
      // under the schematic: the output of the program is beside it
      const pill = document.createElement("div");
      Object.assign(pill.style, { position: "fixed", left: code ? "400px" : "495px", bottom: "20px", transform: "translateX(-50%)", padding: "12px 28px", borderRadius: "999px", background: "rgba(15, 23, 42, 0.92)", color: "#fff", font: "600 25px/1.3 system-ui, -apple-system, sans-serif", boxShadow: "0 6px 24px rgba(0,0,0,0.25)", zIndex: 9999, whiteSpace: "nowrap" });
      const cursor = document.createElement("div");
      cursor.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" style="position:absolute;left:-3px;top:-2px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))"><path d="M3 2l7.5 18 2.6-7.2L20.5 10z" fill="#fff" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      const ring = document.createElement("div");
      Object.assign(cursor.style, { position: "fixed", zIndex: 10001, left: 0, top: 0 });
      Object.assign(ring.style, { position: "fixed", zIndex: 10000, borderRadius: "50%", border: "3px solid #0f766e", transform: "translate(-50%, -50%)" });
      document.body.append(pill, ring, cursor);
      window.demo.overlay = (text, at, press) => {
        pill.textContent = text;
        cursor.style.display = at ? "" : "none";
        if (at) cursor.style.transform = `translate(${at.x}px, ${at.y}px)`;
        Object.assign(ring.style, { left: `${at?.x}px`, top: `${at?.y}px`, width: `${12 + press * 40}px`, height: `${12 + press * 40}px`, opacity: at && press > 0 ? 1 - press : 0 });
      };
    },
    [id, SLOW, look, code],
  );
  await setup?.(page);
  return page;
}

const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);
const share = (f, a, b) => Math.min(1, Math.max(0, (f - a) / (b - a)));

/** One scene: frames, the caption at each, where the pointer is, and what happens when. */
async function shoot(page, first, frames, { caption, pointer = () => null, presses = [], at = () => {}, live = true }) {
  let t0 = null;
  for (let f = 0; f < frames; f++) {
    await at(f);
    if (live) {
      const now = () => page.evaluate(() => (demo.phase() === "running" ? demo.t() : null));
      const t = await now();
      if (t !== null) {
        t0 ??= t - f / FPS;
        while ((await now()) < t0 + f / FPS) await page.waitForTimeout(4);
      }
    }
    const press = presses.find((p) => f >= p && f < p + 12);
    await page.evaluate(([a, b, c]) => demo.overlay(a, b, c), [caption(f), pointer(f), press === undefined ? 0 : (f - press + 1) / 12]);
    await page.screenshot({ path: join(dir, `f${String(first + f).padStart(4, "0")}.png`) });
  }
  console.log(`frames ${first} to ${first + frames - 1}`);
}
const middle = async (l) => {
  const b = await l.boundingBox();
  if (!b) throw new Error("nothing to point at");
  return { x: b.x + b.width / 2, y: b.y + b.height * 0.6 };
};
const between = (a, b, u) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
const started = async (page) => {
  await page.evaluate(() => demo.run());
  await page.waitForFunction(() => demo.phase() === "running");
  await page.waitForFunction((t) => demo.t() > t, 0.02);
};

/** The four scenes don't depend on each other. */
const scenes = [
  // 0 to 5 s: press Run code, then a button on the schematic
  async () => {
    const page = await open("esp32-button", { look: { x: 345, y: 272, k: 1.55 } });
    const go = await middle(page.getByRole("button", { name: "Run code" }));
    const sw = await middle(page.locator('g.part[data-part="button_no"]'));
    const HOLD = [[84, 94], [114, 124]];
    await shoot(page, 0, 150, {
      caption: (f) => (f < 44 ? "Put an ESP32 in your circuit and write MicroPython" : f < 78 ? "Press Run code: it runs right in your browser" : "Press a button here, and your code sees it"),
      pointer: (f) => (f < 44 ? between({ x: 560, y: 330 }, go, ease(share(f, 18, 40))) : between(go, sw, ease(share(f, 56, 78)))),
      presses: [42, ...HOLD.map(([a]) => a)],
      at: async (f) => {
        if (f === 44) await started(page);
        for (const [a, b] of HOLD) if (f === a || f === b) await page.evaluate((v) => demo.patch("button_no", { pressed: v }), f === a ? "yes" : "no");
      },
    });
    await page.close();
  },
  // 5 to 9 s: a sensor and a display
  async () => {
    const page = await open("esp32-thermometer", { look: { x: 385, y: 138, k: 1.3 }, setup: started });
    await page.waitForFunction(() => document.querySelector('[data-testid="oled"]')?.getAttribute("d"), null, { timeout: 60_000 });
    await shoot(page, 150, 120, {
      caption: () => "Read a sensor and draw on a display, over I2C",
      at: (f) => page.evaluate((v) => demo.patch("lm75", { temp: v }), (23.5 + 20 * ease(share(f, 15, 100))).toFixed(1)),
    });
    await page.close();
  },
  // 9 to 12.5 s: PWM and a motor
  async () => {
    const page = await open("esp32-fan", { look: { x: 484, y: 225, k: 0.93 }, setup: started });
    await shoot(page, 270, 105, {
      caption: () => "Drive a motor with PWM, simulated by a real SPICE engine",
      at: (f) => page.evaluate((v) => demo.patch("potentiometer", { pos: v }), String(Math.round(25 + 70 * ease(share(f, 8, 80))))),
    });
    await page.close();
  },
  // 12.5 to 15 s: build it
  async () => {
    const page = await open("esp32-button", { code: false });
    await page.evaluate(() => demo.bread());
    await page.locator(".board-panel").waitFor();
    const route = page.getByRole("button", { name: "Route the rest", exact: true });
    const go = await middle(route);
    await shoot(page, 375, 75, {
      live: false,
      pointer: (f) => (f < 28 ? between({ x: 760, y: 420 }, go, ease(share(f, 0, 14))) : null),
      presses: [16],
      caption: (f) => (f < 40 ? "Then build the real one, wire by wire" : "Free, in your browser. No board needed to start"),
      at: async (f) => {
        if (f === 18) await route.click();
      },
    });
    await page.close();
  },
];
// two at a time: more would slow each other down
await Promise.all([scenes[0]().then(scenes[3]), scenes[1]().then(scenes[2])]);
await browser.close();

execFileSync(
  "ffmpeg",
  ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "f%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-preset", "slow", "-movflags", "+faststart", "-t", "15", out],
  { stdio: "inherit" },
);
// the picture shown before it plays: the thermometer
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", join(dir, "f0255.png"), "-vf", "scale=1280:-1", "-q:v", "5", out.replace(/\.mp4$/, ".jpg")], { stdio: "inherit" });
rmSync(dir, { recursive: true });
console.log(`wrote ${out}`);

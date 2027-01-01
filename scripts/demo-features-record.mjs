/**
 * Films the scenes of the 60-second feature video: the real app, one picture per frame, plus where the pointer
 * is. demo-features.mjs runs this first and then puts the pictures together.
 *
 * The page's clock is stopped and moved on by a thirtieth of a second for each frame, so the current dots and
 * motors move evenly however slow the machine is. The ESP32 scenes instead run at a tenth of real time, as in
 * demo-esp32.mjs, because their programs run in a worker with a clock of its own.
 */
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FPS = 30;
const SLOW = 0.1;
const ease = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
const share = (f, a, b) => Math.min(1, Math.max(0, (f - a) / (b - a)));
const middle = async (l) => {
  const b = await l.first().boundingBox();
  if (!b) throw new Error("nothing to point at");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** A page with the app open, `window.demo` in it, and an example loaded (or a circuit made from one). */
async function open(browser, url, { theme = "light", storage = {}, clock = true } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, colorScheme: theme });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  if (clock) await page.clock.install();
  await page.addInitScript(
    (items) => {
      if (window !== top) return;
      for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
    },
    { "mackdin:flow": "conventional", "mackdin:theme": theme, ...storage },
  );
  await page.goto(url);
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
    const { useBoard, showBoard } = await mod("/src/perfboard/state.ts");
    const { boardNetlist } = await mod("/src/perfboard/parts.ts");
    const { boardOf } = await mod("/src/perfboard/place.ts");
    const { routeRest } = await mod("/src/perfboard/route.ts");
    const { breadRoute } = await mod("/src/perfboard/bread.ts");
    const { useRunning, runCode, setSpeed } = await mod("/src/sim/running.ts");
    const { autoRate } = await mod("/src/sim/liveDeck.ts");
    const { getDef } = await mod("/src/parts/library.ts");
    const { toWorld } = await mod("/src/model/types.ts");
    while (!useStore.getState().engineReady) await new Promise((r) => setTimeout(r, 100));
    const style = document.createElement("style");
    style.textContent = '[data-testid="run-clock"] ~ *, .run-slow, .toast { visibility: hidden !important }';
    document.head.append(style);
    const canvas = () => document.querySelector('[data-testid="canvas"]').getBoundingClientRect();
    window.demo = {
      useStore, fitView, runMain, showBoard, useBoard, useRunning, runCode,
      example: (id) => EXAMPLES.find((e) => e.id === id).build(),
      load(c) {
        useStore.getState().loadCircuit(typeof c === "string" ? this.example(c) : c);
      },
      /** that point of the schematic in the middle of the canvas */
      look(x, y, k) {
        const c = canvas();
        useStore.setState({ view: { x: c.width / 2 - x * k, y: c.height / 2 - y * k, k } });
      },
      /** a point of the schematic, on the screen */
      screen(x, y) {
        const { view } = useStore.getState();
        const c = canvas();
        return { x: c.x + view.x + x * view.k, y: c.y + view.y + y * view.k };
      },
      pin(name, i) {
        const p = useStore.getState().circuit.parts.find((p) => p.name === name);
        const w = toWorld(getDef(p.type).pins[i], p);
        return this.screen(w.x, w.y);
      },
      part(type, n = 0) {
        const p = useStore.getState().circuit.parts.filter((p) => p.type === type)[n];
        return this.screen(p.x, p.y);
      },
      patch(type, params) {
        const { circuit } = useStore.getState();
        useStore.setState({ circuit: { ...circuit, parts: circuit.parts.map((p) => (p.type === type ? { ...p, params: { ...p.params, ...params } } : p)) } });
      },
      play: (t) => useStore.setState({ playT: t, playing: false }),
      t: () => useRunning.getState().t,
      phase: () => useRunning.getState().phase,
      run(slow) {
        runCode();
        setSpeed(slow / autoRate(useStore.getState().circuit));
      },
      /** the app's own layouts, kept so that their parts and wires can appear one by one */
      layouts() {
        const full = useStore.getState().circuit;
        const nl = boardNetlist(full);
        const layout = (kind, route) => {
          const b = boardOf(full, kind);
          return { ...b, links: route(nl, b).links };
        };
        const done = { perf: layout("perf", routeRest), bread: layout("bread", breadRoute) };
        const some = (b, parts, links) => ({ ...b, places: Object.fromEntries(Object.entries(b.places).slice(0, parts)), links: b.links.slice(0, links) });
        this.board = (kind, u, v) => {
          const b = done[kind];
          const cut = some(b, Math.round(u * Object.keys(b.places).length), Math.round(v * b.links.length));
          useStore.setState({ circuit: { ...full, [kind === "perf" ? "perfboard" : "breadboard"]: cut }, toast: null });
        };
      },
    };
  });
  return page;
}

const settle = (page, ms = 900) => page.waitForTimeout(ms);

/** Takes `frames` pictures. `path` is a list of [frame, point] the pointer eases between; it presses at `presses`. */
async function shoot(page, dir, frames, { path = [], presses = [], at = () => {}, mouse = false, clock = true } = {}) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (clock) await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 200));
  const track = [];
  let t0 = null;
  for (let f = 0; f < frames; f++) {
    let pos = null;
    if (path.length && f >= path[0][0]) {
      const i = path.findLastIndex(([a]) => a <= f);
      const [a, p] = path[i];
      const [b, q] = path[i + 1] ?? [a + 1, p];
      const u = ease(share(f, a, b));
      pos = { x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u };
      if (mouse) await page.mouse.move(pos.x, pos.y);
    }
    await at(f, pos);
    if (clock) {
      await page.clock.runFor(f % 3 ? 33 : 34);
      await page.waitForTimeout(12); // the simulator answers from its worker
    } else {
      const now = () => page.evaluate(() => (demo.phase() === "running" ? demo.t() : null));
      const t = await now();
      if (t !== null) {
        t0 ??= t - f / FPS;
        const late = Date.now() + 20_000;
        while ((await now()) < t0 + f / FPS) {
          if (Date.now() > late) throw new Error(`${dir}: the simulation stands still at frame ${f}`);
          await page.waitForTimeout(4);
        }
      }
    }
    const press = presses.findLast((p) => f >= p && f < p + 14);
    track.push(pos && { ...pos, press: press === undefined ? 0 : (f - press + 1) / 14 });
    await page.screenshot({ path: join(dir, `${String(f).padStart(4, "0")}.jpg`), type: "jpeg", quality: 95 });
  }
  writeFileSync(join(dir, "track.json"), JSON.stringify(track));
}

/** An ESP32 example that runs its program, seen close up, with a hand on its controls. */
async function device(browser, url, dir, frames, { id, look, params, at }) {
  const page = await open(browser, url, { clock: false, storage: NO_PANELS });
  await page.evaluate((id) => (demo.load(id), demo.useStore.getState().set({ bottomOpen: false, hideSide: true })), id);
  if (params) await set(page, ...params);
  await settle(page);
  await page.evaluate(([look, s]) => (demo.look(...look), demo.run(s)), [look, SLOW]);
  await page.addStyleTag({ content: ".actions-panel, [class*=actions] { visibility: hidden !important }" });
  // the program has started and done its first round
  while (!(await page.evaluate(() => demo.phase() === "running" && demo.t() > 0.5))) await page.waitForTimeout(50);
  await shoot(page, dir, frames, { clock: false, at: (f) => at(page, f) });
  await page.close();
}
const set = (page, type, params) => page.evaluate(([t, p]) => demo.patch(t, p), [type, params]);

const NO_PANELS = { "mackdin:hiddenPanels": "parts" };

export const SCENES = {
  /** a resistor dragged in and wired up; the LED lights, and the switch turns it off and on */
  async draw(browser, url, dir, frames) {
    const page = await open(browser, url);
    await page.evaluate(() => {
      const c = demo.example("led-switch");
      const r = c.parts.find((p) => p.type === "resistor");
      c.parts = c.parts.filter((p) => p !== r);
      // the two wires that went to the resistor
      c.wires = c.wires.filter((w) => !w.points.some((p) => p.y === 140 && p.x > 200 && p.x < 330));
      c.title = "My first circuit";
      demo.load(c);
      demo.useStore.getState().set({ bottomOpen: false });
    });
    await settle(page);
    await page.evaluate(() => demo.look(220, 195, 2));
    await settle(page);
    const item = await middle(page.locator(`.part-tile[title^="Resistor: click"], [title^="Resistor: click"], [aria-label^="Resistor: click"]`));
    const drop = await page.evaluate(() => demo.screen(260, 140));
    const pin = (n, i) => page.evaluate(([n, i]) => demo.pin(n, i), [n, i]);
    const [s, sw, led] = await page.evaluate(() => {
      const c = demo.useStore.getState().circuit.parts;
      return [c.find((p) => p.type === "switch").name, demo.part("switch"), c.find((p) => p.type === "led").name];
    });
    const k = 2;
    const from = await pin(s, 1);
    const r0 = { x: drop.x - 30 * k, y: drop.y };
    const r1 = { x: drop.x + 30 * k, y: drop.y };
    const to = await pin(led, 0);
    const path = [[0, { x: 520, y: 500 }], [18, item], [24, item], [56, drop], [66, drop], [80, from], [84, from], [100, r0], [106, r0], [118, r1], [122, r1], [142, to], [150, to], [172, sw], [270, sw]];
    await shoot(page, dir, frames, {
      mouse: true,
      path,
      presses: [22, 82, 120, 180, 206],
      at: async (f, pos) => {
        if ([22, 82, 120].includes(f)) await page.mouse.down();
        if ([58, 102, 144].includes(f)) await page.mouse.up();
        if (f === 180 || f === 206) await page.mouse.dblclick(pos.x, pos.y);
      },
    });
    await page.close();
  },

  /** a third lamp is one too many for the fuse */
  async fuse(browser, url, dir, frames) {
    const page = await open(browser, url, { storage: NO_PANELS });
    await page.evaluate(() => (demo.load("lamps-fuse"), demo.useStore.getState().set({ bottomOpen: false })));
    await settle(page);
    await page.evaluate(() => demo.look(300, 205, 1.75));
    await settle(page);
    const sw = await page.evaluate(() => demo.part("switch"));
    await shoot(page, dir, frames, {
      mouse: true,
      path: [[0, { x: sw.x - 60, y: sw.y + 260 }], [36, sw]],
      presses: [44],
      at: async (f, pos) => {
        if (f === 44) await page.mouse.dblclick(pos.x, pos.y);
      },
    });
    await page.close();
  },

  /** a Bode plot, then one for each of five resistors */
  async bode(browser, url, dir, frames) {
    const page = await open(browser, url, { storage: { ...NO_PANELS, "mackdin:bottomH": "400" } });
    await page.evaluate(async () => {
      // nothing runs until Run is pressed
      demo.useStore.getState().set({ live: false, bottomOpen: true });
      demo.load("rlc-bandpass");
      await new Promise((r) => setTimeout(r, 600));
      demo.look(225, 205, 0.95);
      await demo.runMain();
      const { circuit } = demo.useStore.getState();
      const r = circuit.parts.find((p) => p.type === "resistor");
      demo.useStore.setState({ circuit: { ...circuit, analysis: { ...circuit.analysis, sweep: { on: true, part: r.id, param: "R", values: "10 22 47 100 220" } } } });
    });
    // the plots get the room of the numbers under them
    await page.getByRole("button", { name: "Measure", exact: true }).click();
    await settle(page);
    const run = await middle(page.locator("header").getByRole("button", { name: "Run", exact: true }));
    const plot = { x: 300, y: 520 };
    await shoot(page, dir, frames, {
      mouse: true,
      path: [[0, { x: 760, y: 300 }], [24, run], [40, run], [68, plot], [84, plot], [140, { x: 560, y: 520 }]],
      presses: [32],
      at: async (f, pos) => {
        if (f === 32) await page.mouse.click(pos.x, pos.y);
      },
    });
    await page.close();
  },

  /** the wipers, played back on the schematic */
  async wipers(browser, url, dir, frames) {
    const page = await open(browser, url, { storage: NO_PANELS });
    await page.evaluate(async () => {
      demo.useStore.getState().set({ live: false, hideSide: true });
      demo.load("wipers");
      await new Promise((r) => setTimeout(r, 500));
      demo.look(690, 400, 0.95);
      await demo.runMain();
      demo.useStore.setState({ bottomOpen: false });
    });
    await settle(page);
    await page.evaluate(() => (demo.look(700, 385, 1), demo.play(0)));
    await settle(page, 300);
    await shoot(page, dir, frames, { at: (f) => page.evaluate((t) => demo.play(t), (f / (frames - 1)) * 6.4) });
    await page.close();
  },

  /** Run code, then a button that the program reads */
  async button(browser, url, dir, frames) {
    const page = await open(browser, url, { clock: false, storage: { ...NO_PANELS, "mackdin:codeW": "480" } });
    await page.evaluate(() => (demo.load("esp32-button"), demo.useStore.getState().set({ bottomOpen: false, sideTab: "code" })));
    await settle(page);
    await page.evaluate(() => demo.look(345, 272, 1.55));
    await settle(page);
    const go = await middle(page.getByRole("button", { name: "Run code" }));
    const sw = await middle(page.locator('g.part[data-part="button_no"]'));
    const HOLD = [[78, 92], [108, 122]];
    await shoot(page, dir, frames, {
      clock: false,
      path: [[0, { x: 640, y: 420 }], [26, go], [44, go], [70, sw]],
      presses: [32, 78, 108],
      at: async (f) => {
        if (f === 34) {
          await page.evaluate((s) => demo.run(s), SLOW);
          await page.waitForFunction(() => demo.phase() === "running" && demo.t() > 0.02);
        }
        for (const [a, b] of HOLD) if (f === a || f === b) await page.evaluate((v) => demo.patch("button_no", { pressed: v }), f === a ? "yes" : "no");
      },
    });
    await page.close();
  },

  // its knob stays where it is: changes while it runs this slowly can bring the run to a stop
  neopixel: (browser, url, dir, frames) => device(browser, url, dir, frames, { id: "esp32-neopixel", look: [590, 195, 2.1], params: ["potentiometer", { pos: "90" }], at: () => {} }),
  servo: (browser, url, dir, frames) =>
    device(browser, url, dir, frames, { id: "esp32-servo", look: [520, 290, 2.1], at: (page, f) => set(page, "potentiometer", { pos: String(Math.round(50 + 48 * Math.sin(f / 13))) }) }),
  /** 1234 and #: the lock opens and the LED lights */
  keypad: (browser, url, dir, frames) =>
    device(browser, url, dir, frames, { id: "esp32-keypad", look: [485, 285, 1.75], at: (page, f) => set(page, "keypad", { key: f % 11 < 7 && f < 55 ? "1234#"[Math.floor(f / 11)] : "" }) }),
  level: (browser, url, dir, frames) =>
    device(browser, url, dir, frames, { id: "esp32-level", look: [490, 90, 2.3], at: (page, f) => set(page, "mpu6050", { roll: String(Math.round(22 * Math.cos(f / 14))), pitch: String(Math.round(-14 * Math.sin(f / 11))) }) }),

  /** a KiCad schematic dropped on the empty editor */
  async drop(browser, url, dir, frames) {
    const page = await open(browser, url, { storage: NO_PANELS });
    await page.evaluate(() => {
      demo.load({ ...demo.example("led-switch"), title: "Untitled", parts: [], wires: [] });
      demo.useStore.getState().set({ bottomOpen: false });
    });
    await settle(page);
    const text = readFileSync(new URL("../tests/fixtures/inverting-amplifier.kicad_sch", import.meta.url), "utf8");
    await shoot(page, dir, frames, {
      path: [[0, { x: 1330, y: 640 }], [38, { x: 500, y: 350 }], [60, { x: 500, y: 350 }], [90, { x: 700, y: 560 }]],
      presses: [42],
      at: async (f) => {
        if (f !== 42) return;
        await page.evaluate((text) => {
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(new File([text], "inverting-amplifier.kicad_sch"));
          window.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
        }, text);
        while (!(await page.evaluate(() => demo.useStore.getState().circuit.parts.length))) await page.waitForTimeout(20);
      },
    });
    await page.close();
  },

  /** a picture of every example, whatever the app has today */
  async wall(browser, url, dir, count) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const page = await open(browser, url, { clock: false, theme: "dark" });
    await page.evaluate(() => demo.useStore.getState().set({ modal: { kind: "examples" } }));
    const items = page.locator(".ex-item");
    await items.first().waitFor();
    if ((await items.count()) !== count) throw new Error(`the dialog lists ${await items.count()} examples, not ${count}`);
    const ids = [];
    for (let i = 0; i < count; i++) {
      await items.nth(i).click();
      ids.push((await items.nth(i).getAttribute("id")).slice(3));
      await page.locator(".ex-preview").screenshot({ path: join(dir, `${i}.jpg`), type: "jpeg", quality: 92 });
    }
    writeFileSync(join(dir, "track.json"), JSON.stringify(ids));
    await page.close();
  },

  /** the 555 blinker's parts and wires go onto a board */
  async board(browser, url, dir, frames, kind = "perf") {
    const page = await open(browser, url, { storage: NO_PANELS });
    await page.evaluate(() => (demo.load("555-blinker"), demo.useStore.getState().set({ bottomOpen: false })));
    await settle(page);
    // the button is there once the parts are on the board
    await page.evaluate((k) => (demo.layouts(), demo.board(k, 1, 0), demo.showBoard(true, k)), kind);
    await page.locator(".board-panel").waitFor();
    await settle(page);
    const route = await middle(page.getByRole("button", { name: "Route the rest", exact: true }));
    await page.evaluate((k) => demo.board(k, 0, 0), kind);
    await settle(page);
    const last = 92;
    await shoot(page, dir, frames, {
      path: [[8, { x: 560, y: 560 }], [34, route], [50, route], [74, { x: route.x - 60, y: route.y + 330 }]],
      presses: [40],
      at: async (f) => {
        if (f <= last) await page.evaluate(([k, u, v]) => demo.board(k, u, v), [kind, share(f, 4, 32), share(f, 42, last)]);
      },
    });
    await page.close();
  },
  bread: (browser, url, dir, frames) => SCENES.board(browser, url, dir, frames, "bread"),

  /** a house on the mains, in the dark theme */
  async house(browser, url, dir, frames) {
    const page = await open(browser, url, { theme: "dark", storage: NO_PANELS });
    await page.evaluate(() => (demo.load("house-wiring"), demo.useStore.getState().set({ bottomOpen: false, hideSide: true })));
    await settle(page);
    await page.evaluate(() => demo.fitView());
    await settle(page);
    await shoot(page, dir, frames, {});
    await page.close();
  },
};

export async function record(url, root, wanted) {
  const browser = await chromium.launch();
  const jobs = Object.entries(wanted);
  // a few at a time: more would slow each other down
  await Promise.all(
    [0, 1, 2, 3].map(async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, frames] = job;
        await SCENES[name](browser, url, join(root, name), frames);
        console.log(`filmed ${name}: ${frames} frames`);
      }
    }),
  );
  await browser.close();
}

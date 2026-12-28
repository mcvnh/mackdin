/**
 * Takes the pictures in the user guide (docs/guide/images/), each in its own browser window, all at
 * the same time.
 *
 *   node scripts/docs-screenshots.mjs [url] [name…]     (default http://localhost:5173; start `pnpm dev` first)
 *
 * Names pick single pictures: `node scripts/docs-screenshots.mjs http://localhost:5173 toolbar`.
 * The numbers on annotated pictures match the tables in docs/guide/interface.md and results.md.
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [address = "http://localhost:5173", ...only] = process.argv.slice(2);
const url = new URL("/app", address).href;
const OUT = new URL("../docs/guide/images/", import.meta.url).pathname;

/** Numbered markers drawn over the page: [label, x, y] in page pixels, or [label, locator, dx, dy] from its centre. */
async function annotate(page, marks) {
  const at = [];
  for (const [label, where, dx = 0, dy = 0] of marks) {
    const b = await where.boundingBox();
    if (!b) throw new Error(`nothing to number ${label}`);
    at.push([label, b.x + b.width / 2 + dx, b.y + b.height / 2 + dy]);
  }
  await page.evaluate((list) => {
    for (const [label, x, y] of list) {
      const d = document.createElement("div");
      d.textContent = label;
      d.style.cssText = `position:fixed;left:${x - 11}px;top:${y - 11}px;width:22px;height:22px;border-radius:50%;background:#b91c1c;color:#fff;font:700 12px/22px system-ui;text-align:center;z-index:9999;box-shadow:0 0 0 2px #fff`;
      document.body.append(d);
    }
  }, at);
}

const shots = {
  workspace: async (u) => {
    await u.open("lamps-fuse");
    const p = u.page;
    await p.keyboard.press("f");
    await u.settle();
    await annotate(p, [
      ["1", p.getByRole("navigation", { name: "Editor tools" }), 60, 0],
      ["2", p.getByRole("heading", { name: "My components" }), 80, 0],
      ["3", p.getByTestId("canvas"), 0, -200],
      ["4", p.locator(".inspector"), 115, -100],
      ["5", p.locator(".analysis .panel-title"), 50, 0],
      ["6", p.locator(".status-bar"), 0, 0],
      ["7", p.locator(".bottom .tabs"), -300, 0],
    ]);
    await u.save("workspace");
  },

  toolbar: async (u) => {
    await u.open("lamps-fuse");
    const p = u.page;
    const names = ["New", "Open", "Save", "Examples", "PCB", "Perfboard", "Undo", "Redo", "Select", "Wire", "Rotate", "Mirror", "Fit"];
    const right = ["Parts list", "Properties and simulation panel", "Bottom panel", "AI", "Request a feature on GitHub (opens in a new tab)", "Share"];
    const bar = p.getByRole("navigation", { name: "Editor tools" });
    const marks = names.map((n) => [n, bar.getByRole("button", { name: n, exact: true })]);
    for (const n of right) marks.push([n, bar.getByLabel(n, { exact: true }).or(bar.getByRole("button", { name: n, exact: true })).first()]);
    marks.push(["theme", bar.getByRole("button", { name: /theme\. Switch/ })], ["help", bar.getByRole("button", { name: "Keyboard shortcuts" })], ["run", bar.getByRole("button", { name: "Run", exact: true })]);
    await annotate(p, marks.map(([, loc], i) => [String(i + 1), loc, 0, 36]));
    await u.save("toolbar", { x: 0, y: 0, width: 1440, height: 76 });
  },

  tutorial: async (u) => {
    const p = u.page;
    await u.open();
    await p.getByRole("button", { name: "New", exact: true }).click();
    await p.getByRole("button", { name: "Don't save" }).click();
    const c = await p.getByTestId("canvas").boundingBox();
    const put = async (keys, x, y) => {
      for (const k of keys) await p.keyboard.press(k);
      await p.mouse.move(c.x + x - 5, c.y + y);
      await p.mouse.click(c.x + x, c.y + y);
      await p.keyboard.press("Escape");
    };
    await p.keyboard.press("/");
    await p.keyboard.type("sine");
    await put(["Enter"], 250, 300);
    await put(["Shift+R"], 430, 160);
    await put(["Shift+C", "r"], 640, 300);
    await put(["g"], 250, 460);
    const pins = async (type) =>
      p.locator(`g.part[data-part="${type}"] circle.pin-open`).evaluateAll((l) =>
        l.map((e) => {
          const r = e.getBoundingClientRect();
          return [r.x + r.width / 2, r.y + r.height / 2];
        }),
      );
    const [src, res, cap] = [await pins("vsin"), await pins("resistor"), await pins("capacitor")];
    const g = await p.locator('g.part[data-part="ground"]').boundingBox();
    const gnd = [g.x + g.width / 2, g.y + 2];
    const wire = async (a, b) => {
      await p.mouse.move(...a);
      await p.mouse.down();
      await p.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 });
      await p.mouse.move(...b, { steps: 4 });
      await p.mouse.up();
    };
    await wire(src[0], res[0]);
    await wire(res[1], cap[0]);
    await wire(cap[1], gnd);
    await wire(src[1], gnd);
    // the probe's tip goes straight on the wire
    await put(["p"], res[1][0] - c.x + 30, res[1][1] - c.y);
    await p.getByText("5 parts · 4 wires").waitFor();
    await p.keyboard.press("ControlOrMeta+Enter");
    await p.getByRole("button", { name: "Measure once settled" }).waitFor();
    await p.keyboard.press("f");
    await u.settle();
    await u.save("tutorial-transient");
    await p.getByRole("tab", { name: "AC", exact: true }).click();
    await p.keyboard.press("ControlOrMeta+Enter");
    await p.getByText("−3 dB corner").first().waitFor();
    await u.settle();
    await u.save("tutorial-ac");
  },

  "live-fuse": async (u) => {
    await u.open("lamps-fuse");
    await u.page.getByTitle("Collapse panel").click();
    await u.page.keyboard.press("f");
    await u.settle();
    await u.dbl("switch");
    await u.page.locator(".toast").waitFor();
    await u.settle();
    await u.save("live-fuse", { x: 232, y: 200, width: 916, height: 700 });
  },

  "part-properties": async (u) => {
    const p = u.page;
    await u.open("led-switch");
    await u.click("resistor");
    await p.getByLabel("Resistance", { exact: true }).fill("220");
    await p.keyboard.press("Enter");
    await u.click("led");
    await p.locator(".overload-msg").waitFor();
    await u.settle();
    await u.save("part-properties");
  },

  "results-panel": async (u) => {
    const p = u.page;
    await p.addInitScript(() => localStorage.setItem("mackdin:bottomH", "440"));
    await u.open("rectifier");
    await p.getByRole("button", { name: "Measure once settled" }).click();
    await u.settle();
    await annotate(p, [
      ["1", p.locator(".trace-list input[placeholder='Filter signals']"), 80, 0],
      ["2", p.locator(".expr-box"), 80, 0],
      ["3", p.locator(".trace-list ul li").first(), 60, 0],
      ["4", p.getByRole("group", { name: "Plot layout" }), 0, -14],
      ["5", p.getByRole("button", { name: "Measure", exact: true }), 0, -14],
      ["6", p.getByRole("button", { name: "Export CSV" }), 0, -14],
      ["7", p.getByLabel("Playback time"), 0, 0],
      ["8", p.locator(".measure-strip"), 300, 0],
      ["9", p.locator(".bottom .pill"), 0, -14],
    ]);
    await u.save("results-panel", { x: 0, y: 460, width: 1440, height: 440 });
  },

  playback: async (u) => {
    const p = u.page;
    await u.open("dc-motor");
    await p.keyboard.press("f");
    await p.getByLabel("Playback time").evaluate((el) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "300");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await p.getByText("Back to live").waitFor();
    await u.settle();
    await u.save("playback");
  },

  sweep: async (u) => {
    const p = u.page;
    await u.open("rectifier");
    await p.locator("details.sweep summary").click();
    await p.getByLabel("Part to sweep").selectOption({ label: "C1" });
    await p.getByLabel("Run once per value").check();
    await p.locator(".corner-table").waitFor();
    // the curves and the worst-case table; the measurements would crowd them out
    await p.getByRole("button", { name: "Measure", exact: true }).click();
    await p.keyboard.press("Escape");
    await p.getByText("+ Add a variable").evaluate((el) => el.scrollIntoView({ block: "end" }));
    await u.settle();
    await u.save("sweep");
  },

  "netlist-noise": async (u) => {
    const p = u.page;
    await u.open("rc-lowpass");
    await p.getByRole("tab", { name: "Netlist" }).click();
    await p.getByRole("button", { name: "Custom netlist" }).click();
    await p.locator(".cm-content").click();
    await p.keyboard.press("ControlOrMeta+a");
    await p.keyboard.insertText("* RC filter noise\nV1 in 0 DC 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n.noise v(out) V1 dec 10 1 1Meg\n.end");
    await p.keyboard.press("ControlOrMeta+Enter");
    await p.getByText("Noise Spectral Density").waitFor();
    await u.settle();
    await p.keyboard.press("Escape"); // close the suggestions
    await p.waitForTimeout(200);
    await u.save("netlist-custom", { x: 0, y: 560, width: 1440, height: 340 });
  },

  examples: async (u) => {
    await u.open("lamps-fuse");
    await u.page.getByRole("button", { name: "Examples" }).click();
    await u.dialog("examples");
  },

  component: async (u) => {
    const p = u.page;
    await u.open("rc-lowpass");
    // the filter alone, with a pin at each end: the source, its ground and the probes go
    for (const [type, n] of [["vsin", 0], ["vprobe", 1], ["vprobe", 0]]) {
      await u.click(type, n);
      await p.keyboard.press("Delete");
    }
    await p.locator("details.extra summary").filter({ hasText: "Extra SPICE" }).click();
    const extra = p.locator("details.extra textarea");
    await extra.fill(".param R=1k");
    await extra.blur();
    await u.click("resistor");
    await p.getByLabel("Resistance", { exact: true }).fill("{R}");
    await p.keyboard.press("Enter");
    for (const [name, x] of [["in", 444], ["out", 924]]) {
      await p.getByRole("complementary", { name: "Parts" }).getByRole("button", { name: "Component pin", exact: true }).click();
      await p.mouse.click(x, 311);
      await p.keyboard.press("Escape");
      await p.mouse.click(x, 311);
      await p.getByLabel("Pin name").fill(name);
      await p.keyboard.press("Enter");
      await p.keyboard.press("Escape");
    }
    await p.keyboard.press("Escape");
    await p.getByRole("button", { name: "Make component…" }).click();
    await p.getByLabel("Name", { exact: true }).fill("RC filter");
    await u.dialog("make-component");
  },

  "pcb-export": async (u) => {
    await u.open("regulators");
    await u.page.getByRole("button", { name: "PCB", exact: true }).click();
    await u.dialog("pcb-export");
  },

  perfboard: async (u) => {
    await u.open("555-blinker");
    const p = u.page;
    // the first run opens the results: close them, so the board gets the room
    await p.locator(".bottom .pill").filter({ hasText: "Done" }).waitFor();
    await p.getByTitle("Collapse panel").click();
    await p.getByRole("button", { name: "Perfboard", exact: true }).click();
    await p.getByRole("button", { name: "Route the rest" }).click();
    await p.getByText("Everything is connected as in the schematic.").waitFor();
    await p.locator(".toast").waitFor({ state: "hidden" });
    await u.settle();
    await u.save("perfboard");
  },

  breadboard: async (u) => {
    await u.open("555-blinker");
    const p = u.page;
    // the first run opens the results: close them, so the board gets the room
    await p.locator(".bottom .pill").filter({ hasText: "Done" }).waitFor();
    await p.getByTitle("Collapse panel").click();
    await p.getByRole("button", { name: "Perfboard", exact: true }).click();
    await p.getByRole("radio", { name: "Breadboard" }).click();
    await p.getByRole("button", { name: "Route the rest" }).click();
    await p.getByText("Everything is connected as in the schematic.").waitFor();
    await p.locator(".toast").waitFor({ state: "hidden" });
    await u.settle();
    await u.save("breadboard");
  },

  "my-circuits": async (u) => {
    const p = u.page;
    for (const ex of ["night-light", "rc-lowpass"]) {
      await u.open(ex);
      await p.keyboard.press("ControlOrMeta+s");
      await p.locator(".toast").waitFor();
    }
    await p.keyboard.press("ControlOrMeta+o");
    await p.locator(".toast").waitFor({ state: "hidden" });
    await u.dialog("my-circuits");
  },

  "ai-settings": async (u) => {
    await u.open("lamps-fuse");
    await u.page.getByRole("button", { name: "AI", exact: true }).click();
    await u.settle();
    const b = await u.page.locator(".chat").boundingBox();
    await u.save("ai-settings", b);
  },

  phone: async (u) => {
    await u.open("lamps-fuse");
    await u.page.getByTitle("Collapse panel").click();
    await u.page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", bubbles: true })));
    await u.settle();
    await u.save("phone");
  },
};

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
const wanted = Object.entries(shots).filter(([n]) => !only.length || only.includes(n));
let failed = 0;

async function take([name, shoot]) {
  const phone = name === "phone";
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 700 } : { width: 1440, height: 900 },
    ...(phone ? { hasTouch: true, isMobile: true } : {}),
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const box = async (type, n) => {
    const b = await page.locator(`g.part[data-part="${type}"]`).nth(n).boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const u = {
    page,
    /** The editor with an example (or its first board), once its results are in. */
    open: async (example) => {
      await page.goto(example ? `${url}?example=${example}` : url);
      if (example) await page.getByRole("button", { name: "Duplicate to edit" }).first().click();
      await page.locator(".bottom .pill").filter({ hasText: "Done" }).waitFor();
      await u.settle();
    },
    /** Let the last redraw finish. */
    settle: () => page.waitForTimeout(600),
    click: async (type, n = 0) => page.mouse.click(...(await box(type, n))),
    dbl: async (type, n = 0) => page.mouse.dblclick(...(await box(type, n))),
    save: async (file, clip) => {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `${OUT}${file}.png`, clip, animations: "disabled" });
    },
    dialog: async (file) => {
      await u.settle();
      await page.locator(".modal").screenshot({ path: `${OUT}${file}.png`, animations: "disabled" });
    },
  };
  try {
    await shoot(u);
    console.log(`ok      ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAILED  ${name}: ${e.message.split("\n").slice(0, 3).join(" ")}`);
  } finally {
    await context.close();
  }
}

// a few at a time: each window loads its own simulation engine
const queue = [...wanted];
await Promise.all(Array.from({ length: 5 }, async () => {
  while (queue.length) await take(queue.shift());
}));
await browser.close();
process.exitCode = failed ? 1 : 0;

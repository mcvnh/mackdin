import { readFile } from "node:fs/promises";
import lz from "lz-string";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { EXAMPLE_COUNT } from "./counts";

/** Centre of an element in page coordinates. */
async function centre(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error("element has no box");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Click a part in the library, then click the canvas at (x, y) relative to the canvas. */
async function place(page: Page, partTitle: string, x: number, y: number) {
  await page.getByRole("complementary", { name: "Parts" }).getByRole("button", { name: partTitle, exact: true }).click();
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.click(box.x + x, box.y + y);
  await page.keyboard.press("Escape");
}

/** Open an example by its link, and make it an editable board. */
async function openExample(page: Page, id: string) {
  await page.goto(`/app?example=${id}`);
  await page.getByRole("button", { name: "Duplicate to edit" }).first().click();
}

/** In the open Examples dialog, pick an example by its exact title and open it. */
async function chooseExample(page: Page, title: string) {
  const dlg = page.getByRole("dialog", { name: "Example circuits" });
  await dlg.getByRole("option").filter({ has: page.locator("b").getByText(title, { exact: true }) }).click();
  await expect(dlg.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await dlg.getByRole("button", { name: "Open example" }).click();
  await expect(dlg).toHaveCount(0);
}

/** Answer yes to the app's own confirm dialogs ("Start new", "Open", "Delete") whenever one shows. */
const confirming = new WeakSet<Page>();
async function acceptConfirms(page: Page) {
  if (confirming.has(page)) return;
  confirming.add(page);
  const box = page.getByRole("alertdialog");
  await page.addLocatorHandler(box, async () => {
    await box.getByRole("button").last().click();
  });
}

/** Page coordinates of each unconnected pin of the parts of a type, in placement order. */
async function openPins(page: Page, type: string) {
  const parts = page.locator(`g.part[data-part="${type}"]`);
  const out: { x: number; y: number }[][] = [];
  for (let i = 0; i < (await parts.count()); i++) {
    const pins = parts.nth(i).locator("circle.pin-open");
    const list = [];
    for (let j = 0; j < (await pins.count()); j++) list.push(await centre(pins.nth(j)));
    out.push(list);
  }
  return out;
}

/** A ground symbol's only pin sits at the top centre of its drawing. */
async function groundPin(loc: Locator) {
  const b = (await loc.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + 2 };
}

/** Double-click the centre of an SVG part (SVG groups fail Playwright's actionability checks). */
async function dblclickPart(page: Page, loc: Locator) {
  const c = await centre(loc);
  await page.mouse.dblclick(c.x, c.y);
}

/** Drag from one pin to another, which draws an auto-routed wire. */
async function wire(page: Page, a: { x: number; y: number }, b: { x: number; y: number }) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

const status = (page: Page) => page.locator(".bottom .pill");
const summary = (page: Page) => page.locator(".inspector").getByText(/\d+ parts · \d+ wires/);

/** Columns of a downloaded CSV file, keyed by header. */
async function readCsv(page: Page, trigger: () => Promise<void>) {
  const [dl] = await Promise.all([page.waitForEvent("download"), trigger()]);
  const text = await readFile((await dl.path())!, "utf8");
  const [head, ...rows] = text.trim().split("\n");
  const heads = head.split(",");
  const cols: Record<string, number[]> = {};
  heads.forEach((h, i) => (cols[h] = rows.map((r) => Number(r.split(",")[i]))));
  return { name: dl.suggestedFilename(), heads, cols, rows: rows.length };
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => {
    // not an error: WebKit's way of saying that a resize is handled in the next frame
    if (/^ResizeObserver loop/.test(e.message)) return;
    throw e;
  });
  await page.goto("/app");
  await expect(page.getByTestId("canvas")).toBeVisible();
});

test("build an RC low-pass from scratch, simulate it and export CSV", async ({ page }) => {
  await acceptConfirms(page);
  await page.getByRole("button", { name: "New" }).click();
  await expect(summary(page)).toHaveText(/^0 parts · 0 wires/);

  await place(page, "Sine voltage source", 160, 260);
  await place(page, "Resistor", 320, 160);
  await place(page, "Capacitor", 480, 260);
  await place(page, "Ground", 160, 400);
  await place(page, "Ground", 560, 400);
  await expect(summary(page)).toHaveText(/^5 parts · 0 wires/);

  const [[srcPlus, srcMinus]] = await openPins(page, "vsin");
  const [[r1, r2]] = await openPins(page, "resistor");
  const [[c1, c2]] = await openPins(page, "capacitor");
  // ground is net 0, so it never shows open-pin markers; its pin is the top centre of the symbol
  const grounds = page.locator('g.part[data-part="ground"]');
  const g1 = await groundPin(grounds.nth(0));
  const g2 = await groundPin(grounds.nth(1));

  await wire(page, srcPlus, r1);
  await wire(page, r2, c1);
  await wire(page, srcMinus, g1);
  await wire(page, c2, g2);
  await expect(summary(page)).toHaveText(/^5 parts · 4 wires/);
  // every pin is connected now
  await expect(page.locator("circle.pin-open")).toHaveCount(0);

  // transient analysis (live mode is on, so it runs by itself; Run also works)
  await page.getByRole("tablist", { name: "Analysis type" }).getByRole("tab", { name: "Transient" }).click();
  await page.getByRole("button", { name: "Run simulation ▶" }).click();
  await expect(status(page)).toHaveText("Done");
  await expect(page.locator(".bottom")).toContainText("Transient Analysis");
  await expect(page.locator(".bottom .uplot canvas").first()).toBeVisible();

  // the plot's signals include the input and the filtered output; unnamed nets are called after a pin on them
  const signals = page.getByRole("complementary", { name: "Signals" });
  await expect(signals.getByText(/^V\(R1\.\d\)$/)).toHaveCount(2);

  const csv = await readCsv(page, () => page.getByRole("button", { name: "Export CSV" }).click());
  expect(csv.name).toBe("tran-results.csv");
  expect(csv.heads[0]).toBe("Time (s)");
  expect(csv.rows).toBeGreaterThan(100);
  const peaks = csv.heads
    .filter((h) => /^V\(R1\.\d\)/.test(h))
    .map((h) => Math.max(...csv.cols[h]))
    .sort((a, b) => b - a);
  expect(peaks).toHaveLength(2);
  // 1 V, 1 kHz into a 1 kΩ / 1 µF low-pass (fc ≈ 159 Hz): input peaks at 1 V, output is attenuated
  expect(peaks[0]).toBeCloseTo(1, 2);
  expect(peaks[1]).toBeGreaterThan(0.05);
  expect(peaks[1]).toBeLessThan(0.35);

  // undo removes the last wire, redo brings it back
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(summary(page)).toHaveText(/^5 parts · 3 wires/);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(summary(page)).toHaveText(/^5 parts · 4 wires/);
});

test("AC example shows a Bode plot and cursors read values", async ({ page }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "Series RLC resonance");
  await expect(page.getByRole("tablist", { name: "Analysis type" }).getByRole("tab", { name: "AC" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(status(page)).toHaveText("Done");
  await expect(page.locator(".bottom")).toContainText("AC Analysis");

  // magnitude and phase side by side
  const plots = page.locator(".bottom .uplot");
  await expect(plots).toHaveCount(2);
  // (axes are drawn on canvas, so check the plot titles)
  await expect(plots.nth(0)).toContainText(/^Magnitude/);
  await expect(plots.nth(1)).toContainText(/^Phase/);

  // clicking the plot places cursor A, which adds a readout table
  const over = plots.nth(0).locator(".u-over");
  const b = (await over.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.locator(".cursor-wrap")).toContainText("A");
  await expect(page.locator(".cursor-wrap")).toContainText(/Hz/);
});

test("live mode: lamps glow, and closing the switch blows the fuse until it is replaced", async ({ page }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "Lamps and a fuse");
  await expect(status(page)).toHaveText("Done");
  const lamps = page.locator('g.part[data-part="lamp"] .led-glow');
  await expect(lamps).toHaveCount(2);

  const sw = page.locator('g.part[data-part="switch"]');
  await dblclickPart(page, sw);
  await expect(page.locator(".toast")).toContainText("F1 blew");
  await expect(page.locator('g.part[data-part="fuse"]')).toContainText("blown");
  await expect(lamps).toHaveCount(0);

  // open the switch again and replace the fuse
  await dblclickPart(page, sw);
  await expect(status(page)).toHaveText("Done");
  await dblclickPart(page, page.locator('g.part[data-part="fuse"]'));
  await expect(page.locator('g.part[data-part="fuse"]')).not.toContainText("blown");
  await expect(lamps).toHaveCount(2);
});

test("share link restores the circuit in a new tab", async ({ page, context }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "Common-emitter amplifier");
  await expect(page.locator(".title-box .title-text")).toHaveText("Common-emitter amplifier");
  const parts = await summary(page).textContent();

  // no accounts on this server: the Share dialog offers the link with the whole circuit in it
  await page.getByRole("button", { name: "Share" }).click();
  const link = page.getByRole("dialog", { name: "Share" }).getByRole("textbox");
  await expect(link).toHaveValue(/#c=/);
  const url = await link.inputValue();

  const other = await context.newPage();
  await other.addInitScript(() => localStorage.clear());
  await other.goto(url);
  await expect(other.locator(".title-box .title-text")).toHaveText("Common-emitter amplifier");
  await expect(summary(other)).toHaveText(parts!);
});

test("opening a circuit link leaves your own board alone until you duplicate it", async ({ page }) => {
  const title = page.locator(".title-box .title-text");
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "Common-emitter amplifier");
  await expect(title).toHaveText("Common-emitter amplifier");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("mackdin:autosave"))).toContain("Common-emitter");
  const link = (t: string, a: unknown) => `/app#c=${lz.compressToEncodedURIComponent(JSON.stringify({ t, p: [], w: [], a }))}`;

  await page.goto("about:blank");
  await page.goto(link("From a link", { kind: "op" }));
  await expect(title).toHaveText("From a link");
  await page.goto("about:blank");
  await page.goto("/app");
  await expect(title).toHaveText("Common-emitter amplifier");

  // the same for an example's link; its address stays, so a reload shows it again
  await page.goto("/app?example=rectifier");
  for (let i = 0; i < 2; i++) {
    await expect(title).toHaveText("Half-wave rectifier");
    await expect(page.locator(".readonly-badge")).toBeVisible();
    await expect(page).toHaveURL(/\/app\?example=rectifier$/);
    await page.reload();
  }
  await page.goto("about:blank");
  await page.goto("/app");
  await expect(title).toHaveText("Common-emitter amplifier");
  // duplicated, it's an ordinary board that a reload brings back
  await openExample(page, "rectifier");
  await expect(page).toHaveURL(/\/c\/[\w-]+$/);
  await page.reload();
  await expect(title).toHaveText("Half-wave rectifier");
  await expect(page.locator(".readonly-badge")).toHaveCount(0);

  // a link with broken settings opens too, and doesn't stop the editor afterwards
  await page.goto("about:blank");
  await page.goto(link("Broken", { kind: "tran", tran: null }));
  await expect(title).toHaveText("Broken");
  await page.getByRole("button", { name: /Duplicate/ }).first().click();
  await expect(title).toHaveText("Broken (copy)");
  expect(page.url()).not.toContain("#c=");
  await page.reload();
  await expect(title).toHaveText("Broken (copy)");
});

test("theme button cycles system, light and dark and remembers the choice", async ({ page }) => {
  const html = page.locator("html");
  const btn = page.getByRole("button", { name: /theme\. Switch to/ });
  await expect(btn).toHaveAccessibleName(/^System theme/);
  await btn.click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await btn.click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(btn).toHaveAccessibleName(/^Dark theme/);
});

test("current-flow dots animate on wires and reverse between conventional and electron", async ({ page }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "Lamps and a fuse");
  const picker = page.getByRole("radiogroup", { name: "Current flow animation" });
  // conventional current unless chosen otherwise
  await expect(picker.getByRole("radio", { name: "Conventional" })).toHaveAttribute("aria-checked", "true");
  const flow = page.locator("canvas.flow-canvas");
  await expect(flow).not.toHaveAttribute("data-flow", "");
  const segs = async () => ((await flow.getAttribute("data-flow")) ?? "").split(";").filter(Boolean).sort();
  const conventional = await segs();
  // current values are written on the wires
  await expect(page.locator(".flow-label").first()).toHaveText(/mA$/);

  // the canvas really draws something
  const painted = () =>
    flow.evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let k = 3; k < d.length; k += 4) if (d[k] > 0) n++;
      return n;
    });
  await expect.poll(painted).toBeGreaterThan(100);

  await picker.getByRole("radio", { name: "Electrons" }).click();
  await expect.poll(segs).not.toEqual(conventional);
  const flipped = conventional.map((s) => s.split(">").reverse().join(">")).sort();
  expect(await segs()).toEqual(flipped);

  await picker.getByRole("radio", { name: "Off" }).click();
  await expect(flow).toHaveAttribute("data-flow", "");
  await expect(page.locator(".flow-label")).toHaveCount(0);
  await expect.poll(painted).toBe(0);
});

test("New clears current-flow dots and voltage labels from the previous circuit", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("mackdin:flow", "electron"));
  await page.reload();
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "Lamps and a fuse");
  const flow = page.locator("canvas.flow-canvas");
  await expect(flow).toHaveAttribute("data-flow", /\d/);
  await expect(page.locator(".v-badge")).not.toHaveCount(0);
  // wire labels read like "12V", with no space
  await expect(page.locator(".v-badge text").first()).toHaveText(/^-?[\d.]+[a-zµ]?V$/);

  await acceptConfirms(page);
  await page.getByRole("button", { name: "New" }).click();
  await expect(summary(page)).toHaveText(/^0 parts · 0 wires/);
  await page.waitForTimeout(1500); // let any in-flight simulation land
  await expect(flow).not.toHaveAttribute("data-flow", /\d/);
  await expect(page.locator(".v-badge")).toHaveCount(0);
});

test("search with / and Enter, then place the part (battery)", async ({ page }) => {
  await acceptConfirms(page);
  await page.getByRole("button", { name: "New" }).click();
  const canvas = page.getByTestId("canvas");
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + 50, box.y + 50);
  await page.keyboard.press("/");
  await page.keyboard.type("battery");
  await page.keyboard.press("Enter");
  // the preview follows the cursor, then a click places the battery
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.mouse.move(box.x + 280, box.y + 240);
  await page.mouse.move(box.x + 300, box.y + 250, { steps: 3 });
  await expect(page.locator('g.part[data-part="battery"]')).toHaveCount(1);
  await page.mouse.click(box.x + 300, box.y + 250);
  await page.keyboard.press("Escape");
  await expect(canvas).toBeVisible();
  await expect(summary(page)).toHaveText(/^1 parts · 0 wires/);
  await expect(page.locator('g.part[data-part="battery"]')).toContainText("9V");
});

test("every library part can be previewed and placed without crashing", async ({ page }) => {
  await acceptConfirms(page);
  await page.getByRole("button", { name: "New" }).click();
  const canvas = page.getByTestId("canvas");
  const box = (await canvas.boundingBox())!;
  const titles = await page.locator(".parts-panel .part-item > span").allTextContents();
  expect(Math.ceil(titles.length / 12) * 60 + 50).toBeLessThan(box.height);
  expect(titles.length).toBeGreaterThan(30);
  for (const [i, title] of titles.entries()) {
    await page.getByRole("complementary", { name: "Parts" }).getByRole("button", { name: title, exact: true }).click();
    // a 12-wide grid that stays inside the canvas
    const x = box.x + 60 + (i % 12) * ((box.width - 120) / 11);
    const y = box.y + 50 + Math.floor(i / 12) * 60;
    await page.mouse.move(x, y, { steps: 2 }); // draws the preview
    await page.mouse.click(x, y);
    await page.keyboard.press("Escape");
    await expect(canvas, `after placing ${title}`).toBeVisible();
  }
  await expect(summary(page)).toHaveText(new RegExp(`^${titles.length} parts`));
});

test("turning Live off removes the current-flow dots (relay and motor circuit)", async ({ page }) => {
  await acceptConfirms(page); // "open it? unsaved changes are kept in undo history"
  await page.addInitScript(() => localStorage.setItem("mackdin:flow", "conventional"));
  await page.reload();
  await page.getByRole("button", { name: "Open" }).click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("dialog", { name: "My circuits" }).getByRole("button", { name: "Import…" }).click()]);
  await chooser.setFiles(new URL("./fixtures/relay-motor.json", import.meta.url).pathname);
  await expect(summary(page)).toHaveText(/^6 parts · 13 wires/);
  await expect(status(page)).toHaveText("Done");

  const flow = page.locator("canvas.flow-canvas");
  // S1 open: only nanoamps leak, so nothing moves
  await expect(flow).not.toHaveAttribute("data-flow", /\d/);
  // close S1: the coil pulls in and the motor runs
  const sw = page.locator('g.part[data-part="switch"]');
  const c = await centre(sw);
  await page.mouse.dblclick(c.x, c.y);
  await expect(flow).toHaveAttribute("data-flow", /\d/);

  await page.getByRole("region", { name: "Simulation" }).getByRole("checkbox", { name: "Live" }).uncheck();
  await expect(flow).not.toHaveAttribute("data-flow", /\d/);
  await page.waitForTimeout(300);
  const ink = await flow.evaluate((cv: HTMLCanvasElement) => {
    const d = cv.getContext("2d")!.getImageData(0, 0, cv.width, cv.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
    return n;
  });
  expect(ink, "flow canvas is blank").toBe(0);
});

test("relay-controlled cooling fan: the switch starts the fan through the relay", async ({ page }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "Relay-controlled cooling fan");
  await expect(status(page)).toHaveText("Done");
  const motor = page.locator('g.part[data-part="motor"]');
  await expect(motor.locator(".part-value")).toHaveText("0 rpm");
  await page.getByTestId("canvas").screenshot({ path: "test-results/relay-fan-off.png" });

  const c = await centre(page.locator('g.part[data-part="switch"]'));
  await page.mouse.dblclick(c.x, c.y);
  // about 3,440 rpm drawing about 4.2 A; the 25 A fuse holds
  await expect(motor.locator(".part-value")).toHaveText(/^3,4\d\d rpm$/);
  await expect(page.locator('g.part[data-part="fuse"]')).not.toContainText("blown");
  await expect(page.locator("canvas.flow-canvas")).toHaveAttribute("data-flow", /\d/);
  await page.getByTestId("canvas").screenshot({ path: "test-results/relay-fan-on.png" });
});

test("My circuits: save, list, reopen after reload, rename, export all, delete and import (browser storage only)", async ({ page }) => {
  await acceptConfirms(page);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  const lib = page.getByRole("dialog", { name: "My circuits" });
  const rows = lib.getByRole("list", { name: "Saved circuits" }).getByRole("listitem");
  const dot = page.locator(".title-box").getByRole("img", { name: "unsaved changes" });
  const loadExample = async (title: string) => {
    await page.getByRole("button", { name: "Examples" }).click();
    await chooseExample(page, title);
  };

  // nothing saved yet
  await page.keyboard.press("ControlOrMeta+o");
  await expect(lib).toContainText("No saved circuits yet");
  await lib.getByRole("button", { name: "Close" }).click();

  // save two circuits: the toolbar button and Ctrl+S
  await loadExample("RC low-pass filter");
  await expect(dot).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Saved “RC low-pass filter”");
  await expect(dot).toHaveCount(0);
  await loadExample("Inverting amplifier");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(dot).toHaveCount(0);

  // edit → unsaved; Ctrl+S overwrites the same entry
  await page.locator(".inspector input").first().fill("Inverting amp ×10");
  await page.locator(".inspector input").first().press("Enter");
  await expect(dot).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(dot).toHaveCount(0);

  await page.getByRole("button", { name: "Open" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Inverting amp ×10");
  await expect(rows.nth(0)).toContainText("open");
  await expect(rows.nth(1)).toContainText("RC low-pass filter");

  // open the other one; it survives a reload, still linked to its entry
  await rows.nth(1).locator(".lib-open").click();
  await expect(page.locator(".title-box .title-text")).toHaveText("RC low-pass filter");
  await page.reload();
  await expect(page.locator(".title-box .title-text")).toHaveText("RC low-pass filter");
  await expect(dot).toHaveCount(0);

  // rename and duplicate
  await page.keyboard.press("ControlOrMeta+o");
  await lib.getByRole("button", { name: "Rename RC low-pass filter" }).click();
  await lib.getByRole("textbox", { name: "New name" }).fill("My RC filter");
  await lib.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(rows.filter({ hasText: "My RC filter" })).toHaveCount(1);
  await expect(page.locator(".title-box .title-text")).toHaveText("My RC filter");
  await lib.getByRole("button", { name: "Duplicate My RC filter" }).click();
  await expect(rows).toHaveCount(3);

  // export all
  const [dl] = await Promise.all([page.waitForEvent("download"), lib.getByRole("button", { name: "Export all" }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^mackdin-library-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(await readFile((await dl.path())!, "utf8"));
  expect(exported.format).toBe("mackdin-library/1");
  expect(exported.circuits.map((c: { title: string }) => c.title).sort()).toEqual(["Inverting amp ×10", "My RC filter", "My RC filter (copy)"]);

  // delete everything, then import the export back
  for (const name of ["My RC filter (copy)", "My RC filter", "Inverting amp ×10"]) await lib.getByRole("button", { name: `Delete ${name}`, exact: true }).click();
  await expect(lib).toContainText("No saved circuits yet");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), lib.getByRole("button", { name: "Import…" }).click()]);
  await chooser.setFiles((await dl.path())!);
  await expect(rows).toHaveCount(3);
  await expect(page.locator(".toast")).toContainText("Imported 3 circuits");

  // stored in this browser only: nothing was sent to a server
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("mackdin:library")!).circuits.length);
  expect(stored).toBe(3);
  expect(requests.filter((u) => !u.startsWith(`${new URL(page.url()).origin}/`) && !u.startsWith("blob:") && !u.startsWith("data:"))).toEqual([]);
  expect(requests.filter((u) => /library|save|upload/i.test(u) && u.startsWith("http"))).toEqual([]);
});

test("header links to the source code on GitHub in a new tab", async ({ page }) => {
  const link = page.getByRole("link", { name: /Source code on GitHub/ });
  await expect(link).toHaveAttribute("href", "https://github.com/mcvnh/mackdin");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
});

test("Request feature opens a prefilled GitHub issue in a new tab", async ({ page }) => {
  const link = page.getByRole("link", { name: /Request a feature/ });
  await expect(link).toHaveAttribute("target", "_blank");
  const url = new URL((await link.getAttribute("href"))!);
  expect(url.origin + url.pathname).toBe("https://github.com/mcvnh/mackdin/issues/new");
  expect(url.searchParams.get("labels")).toBe("enhancement");
  expect(url.searchParams.get("title")).toBe("Feature request: ");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

  test("a frequency response is plotted inside the results panel", async ({ page }) => {
    await openExample(page, "rlc-bandpass");
    await expect(status(page)).toHaveText("Done");
    const panel = page.locator(".bottom");
    if (!(await panel.locator(".uplot").count())) await panel.getByRole("tab", { name: "Results" }).click();
    await expect(panel.locator(".uplot")).toHaveCount(2);
    const [outer, inner] = [(await panel.boundingBox())!, (await panel.locator(".plots").boundingBox())!];
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.y).toBeGreaterThanOrEqual(outer.y);
    expect(inner.width).toBeGreaterThan(300);
  });

  test("parts and properties open as drawers, a tap places a part, and the page doesn't scroll sideways", async ({ page }) => {
    await acceptConfirms(page);
    await page.getByRole("button", { name: "New" }).click();
    const canvas = page.getByTestId("canvas");
    const parts = page.getByRole("complementary", { name: "Parts" });
    const side = page.getByRole("complementary", { name: "Properties and simulation" });

    // the canvas has the whole width; both panels are tucked away
    expect((await canvas.boundingBox())!.width).toBeGreaterThan(360);
    await expect(parts).not.toBeInViewport();
    await expect(side).not.toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await expect(page.locator(".header").getByRole("button", { name: "Run", exact: true })).toBeInViewport();

    // choosing a part closes the drawer; a tap on the canvas places it
    await page.getByRole("button", { name: "Parts", exact: true }).click();
    await expect(parts).toBeInViewport();
    await parts.getByRole("button", { name: "Resistor", exact: true }).click();
    await expect(parts).not.toBeInViewport();
    const box = (await canvas.boundingBox())!;
    await page.touchscreen.tap(box.x + 180, box.y + 200);
    await expect(page.locator('g.part[data-part="resistor"]')).toHaveCount(1);
    await page.locator(".status-bar").getByRole("button", { name: "Done" }).click();

    // select it with a tap, then edit it in the properties drawer
    const c = await centre(page.locator('g.part[data-part="resistor"]'));
    await page.touchscreen.tap(c.x, c.y);
    await page.getByRole("button", { name: "Properties and simulation settings" }).click();
    await expect(side).toBeInViewport();
    await expect(side.getByLabel("Resistance")).toHaveValue("1k");
    await side.getByRole("button", { name: "Close panel" }).click();
    await expect(side).not.toBeInViewport();
  });
});

test("New asks in an in-app dialog; Cancel and Escape keep the circuit", async ({ page }) => {
  const before = await summary(page).textContent();
  expect(before).not.toMatch(/^0 parts/);
  const dlg = page.getByRole("alertdialog", { name: "Start a new circuit?" });
  await page.getByRole("button", { name: "New" }).click();
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Start new" })).toBeFocused();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toHaveCount(0);
  await expect(summary(page)).toHaveText(before!);
  await page.getByRole("button", { name: "New" }).click();
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(summary(page)).toHaveText(before!);
  await page.getByRole("button", { name: "New" }).click();
  await page.keyboard.press("Enter");
  await expect(summary(page)).toHaveText(/^0 parts · 0 wires/);
  // an empty board needs no confirmation
  await page.getByRole("button", { name: "New" }).click();
  await expect(dlg).toHaveCount(0);
});

test("copy and paste go through the system clipboard, between tabs", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium lets a test read and write the clipboard");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await acceptConfirms(page);
  await page.getByRole("button", { name: "New" }).click();
  await place(page, "Resistor", 200, 200);
  await place(page, "Capacitor", 320, 200);
  await page.getByTestId("canvas").click({ position: { x: 40, y: 40 } });
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/^mackdin-clipboard:/);
  expect(JSON.parse(text.replace(/^[^:]+:/, "")).parts).toHaveLength(2);

  // paste in a second tab
  const other = await context.newPage();
  await other.goto("/app");
  await acceptConfirms(other);
  await other.getByRole("button", { name: "New" }).click();
  await expect(summary(other)).toHaveText(/^0 parts/);
  await other.getByTestId("canvas").click({ position: { x: 40, y: 40 } });
  await other.keyboard.press("ControlOrMeta+v");
  await expect(other.locator("g.part")).toHaveCount(2);
  await expect(other.locator('g.part[data-part="resistor"]')).toHaveCount(1);

  // plain text on the clipboard pastes nothing
  await other.evaluate(() => navigator.clipboard.writeText("hello"));
  await other.keyboard.press("ControlOrMeta+v");
  await other.waitForTimeout(300);
  await expect(other.locator("g.part")).toHaveCount(2);
});

test("the parts search clears once a found part is placed", async ({ page }) => {
  await acceptConfirms(page);
  await page.getByRole("button", { name: "New" }).click();
  const search = page.getByRole("complementary", { name: "Parts" }).getByRole("searchbox");
  await search.fill("zener");
  await place(page, "Zener diode", 200, 200);
  await expect(search).toHaveValue("");
});

test("examples: search, preview and open with the keyboard", async ({ page }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  const dlg = page.getByRole("dialog", { name: "Example circuits" });
  const options = dlg.getByRole("option");
  await expect(options).toHaveCount(EXAMPLE_COUNT);
  // every example has a preview and a write-up
  await expect(dlg.getByRole("img", { name: /^Schematic of / })).toBeVisible();
  await expect(dlg.getByRole("heading", { name: "Things to try" })).toBeVisible();

  // search reaches part names and descriptions, not only titles
  await dlg.getByRole("searchbox", { name: "Search examples" }).fill("thermistor buzzer");
  await expect(options).toHaveCount(1);
  await expect(dlg.getByRole("heading", { name: "Temperature alarm" })).toBeVisible();
  await dlg.getByRole("searchbox", { name: "Search examples" }).fill("zzz-no-such-circuit");
  await expect(options).toHaveCount(0);
  await expect(dlg.getByText(/No example matches/)).toBeVisible();

  await dlg.getByRole("searchbox", { name: "Search examples" }).fill("relay");
  await expect(options).toHaveCount(4);
  await page.keyboard.press("ArrowDown");
  const picked = (await dlg.locator('[aria-selected="true"] b').textContent())!;
  await expect(dlg.getByRole("heading", { name: picked, exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dlg).toHaveCount(0);
  await expect(page.locator(".title-box")).toContainText(picked);
});

test("a transient run plays back on the schematic", async ({ page }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "Windscreen wipers with intermittent and wipe-after-wash");
  await page.getByRole("button", { name: "Run simulation" }).click();
  const play = page.getByRole("button", { name: "Play back on the schematic" });
  await expect(play).toBeVisible();
  // pick a moment mid-wipe with the slider: the time shows, and the motor reads its speed then
  const slider = page.getByLabel("Playback time");
  await slider.focus();
  await page.keyboard.press("Home");
  for (let k = 0; k < 5; k++) await page.keyboard.press("PageUp");
  await expect(page.locator(".playback-time")).not.toHaveText("—");
  await expect(page.locator('g.part[data-part="wiper_motor"]')).toContainText(/wipes\/min/);
  await expect(page.locator(".wiper-blade")).toHaveCount(1);
  // Play runs on by itself; Stop returns to the live view
  await play.click();
  await expect(page.getByRole("button", { name: "Pause playback" })).toBeVisible();
  await page.getByRole("button", { name: "Stop playback" }).click();
  await expect(page.locator(".playback-time")).toHaveText("—");
});

test("meters read live values, then real power and a spectrum after a transient run", async ({ page }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await chooseExample(page, "House wiring: living room, bedroom and kitchen on 220 V");
  const lcd = page.locator(".meter-lcd");
  await expect(lcd.filter({ hasText: "220 V rms" })).toHaveCount(1);
  // live runs the mains at its RMS value: the power meter can only give volts × amps
  await expect(lcd.filter({ hasText: /VA$/ })).toHaveCount(1);
  await page.getByRole("tablist", { name: "Analysis type" }).getByRole("tab", { name: "Transient" }).click();
  await page.getByLabel("Stop time").fill("100m");
  await page.getByLabel("Stop time").press("Tab");
  await page.getByRole("button", { name: "Run simulation ▶" }).click();
  await expect(lcd.filter({ hasText: /W\s*pf 0\.98 lag/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Spectrum" }).click();
  await expect(page.getByText(/^Amplitude spectrum/)).toBeVisible();
  // the numbers under the plot: each plotted signal's THD and harmonics
  const table = page.getByRole("table", { name: "Harmonics and distortion" });
  await expect(table.getByRole("columnheader", { name: "THD" })).toBeVisible();
  await expect(table.getByRole("row").filter({ hasText: /50(\.0+)? Hz/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Measure" }).click();
  await expect(table).toHaveCount(0);
});

test("a value with an undefined name is reported at once, and fixing it brings the results back", async ({ page }) => {
  await expect(status(page)).toHaveText("Done");
  const c = await centre(page.locator('g.part[data-part="resistor"]'));
  await page.mouse.click(c.x, c.y);
  const field = page.getByLabel("Resistance");
  await field.fill("{R}");
  await field.press("Enter");
  // well under the 30 s the engine would hang for
  await expect(status(page)).toHaveText("Error", { timeout: 5000 });
  await expect(page.locator(".v-badge")).toHaveCount(0);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator(".bottom")).toContainText('R1 uses "R", which isn\'t defined', { timeout: 5000 });
  await field.fill("2k");
  await field.press("Enter");
  // "Ready" on a slow machine: live mode doesn't redo an analysis that takes over 1.5 s
  await expect(status(page)).toHaveText(/^(Done|Ready)$/, { timeout: 5000 });
  await expect(page.locator(".v-badge")).not.toHaveCount(0);
});

test("keys don't change the board behind an open dialog", async ({ page }) => {
  const parts = page.locator("g.part");
  const before = await parts.count();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("?");
  const dlg = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dlg).toBeVisible();
  for (const k of ["Delete", "Shift+R", "ControlOrMeta+d", "ControlOrMeta+x", "r"]) await page.keyboard.press(k);
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(parts).toHaveCount(before);
  await expect(page.locator(".status-bar")).not.toContainText("Placing");
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  // and they work again once it's closed
  await page.keyboard.press("Delete");
  await expect(parts).toHaveCount(0);
});

test("a sweep of two values keeps its plot in view, with the worst-case table under it", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openExample(page, "rc-lowpass");
  const panel = page.getByRole("region", { name: "Simulation" });
  await panel.getByText("Sweep a value").click();
  await panel.getByLabel("Run once per value").check();
  await panel.getByLabel("Values to sweep").first().fill("1k ±10%");
  await panel.getByLabel("Values to sweep").first().press("Enter");
  await panel.getByRole("button", { name: /Add a variable/ }).click();
  // the heading counts every combination, not the first value's alone (EE-28)
  await panel.getByLabel("Values to sweep").nth(1).fill("1n 2n 3n");
  await panel.getByLabel("Values to sweep").nth(1).press("Enter");
  await expect(panel.getByText("Sweep a value · 9 runs")).toBeVisible();
  await panel.getByRole("button", { name: /Run simulation/ }).click();
  const table = page.getByRole("table", { name: "Worst case across the sweep" });
  await expect(table).toBeVisible();
  // a column of the user's choice, with the run it is lowest and highest in
  await table.getByLabel("Add a measurement to the table").selectOption("RMS");
  await expect(table.getByRole("columnheader", { name: /^RMS/ })).toBeVisible();
  await expect(table.locator("tbody tr").first().locator("td").last()).toHaveText(/at .+ to .+ at /);
  await table.getByRole("button", { name: "Remove RMS from the table" }).click();
  await expect(table.getByRole("columnheader", { name: /^RMS/ })).toHaveCount(0);
  // the drawing area itself, inside its scrolling parent
  const shown = async () => {
    const plot = await page.locator(".plots .u-over").first().boundingBox();
    const area = await page.locator(".plots").boundingBox();
    // the plot is drawn anew when a run comes in
    if (!plot || !area) return 0;
    return Math.min(plot.y + plot.height, area.y + area.height) - Math.max(plot.y, area.y);
  };
  await expect.poll(shown).toBeGreaterThan(60);
  // still there with both cursors placed, which adds a third block under it
  await page.getByRole("button", { name: "Measure once settled" }).click();
  await expect(page.locator(".cursor-table")).toBeAttached();
  await expect.poll(shown).toBeGreaterThan(60);
});

test("a guided lesson: predict, change the circuit, and the lesson sees that it's right", async ({ page }) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await page.getByRole("tab", { name: "Lessons" }).click();
  await page.getByRole("button", { name: "Start the lesson Choose an LED's resistor" }).click();
  const lesson = page.getByRole("region", { name: "Lesson: Choose an LED's resistor" });
  await expect(lesson).toContainText("1 of 5");
  await lesson.getByRole("button", { name: "Next" }).click();
  // a wrong guess gets an explanation, and lets you go on
  await expect(lesson.getByRole("button", { name: "Next" })).toBeDisabled();
  await lesson.getByRole("button", { name: "About 19 mA" }).click();
  await expect(lesson.getByRole("status")).toContainText("Not quite: about 15 mA.");
  await lesson.getByRole("button", { name: "Next" }).click();

  await expect(lesson.getByRole("button", { name: "Next" })).toBeDisabled();
  await dblclickPart(page, page.locator('g.part[data-part="switch"]'));
  await expect(lesson.getByRole("status")).toContainText("About 15 mA, as worked out.");
  await lesson.getByRole("button", { name: "Next" }).click();
  await expect(lesson.getByRole("button", { name: "Next" })).toBeDisabled();
  const r1 = await centre(page.locator('g.part[data-part="resistor"]').first());
  await page.mouse.click(r1.x, r1.y);
  const value = page.locator(".inspector").getByLabel("Resistance").first();
  await value.fill("1.5k");
  await value.press("Enter");
  await expect(lesson.getByRole("status")).toContainText("✓ Done.");
  await lesson.getByRole("button", { name: "Next" }).click();
  await lesson.getByRole("button", { name: "It drops by about 2 V ÷ R1" }).click();
  await lesson.getByRole("button", { name: "Finish" }).click();
  await expect(lesson).toContainText("Lesson finished.");
  await lesson.getByRole("button", { name: "End the lesson" }).click();
  await expect(lesson).toHaveCount(0);

  await page.getByRole("button", { name: "Examples" }).click();
  await page.getByRole("tab", { name: "Lessons" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Choose an LED's resistor" })).toContainText("✓ Finished");
});

test("a lesson keeps its results back until you have guessed", async ({ page }) => {
  await page.goto("/app?lesson=flyback");
  const lesson = page.getByRole("region", { name: "Lesson: The missing diode" });
  await expect(status(page)).toHaveText("Done");
  await expect(page.getByText(/No flyback diode across K1's coil/)).toBeHidden();
  await lesson.getByRole("button", { name: "Next" }).click();
  await lesson.getByRole("button", { name: "To hundreds of volts" }).click();
  await expect(lesson.getByRole("status")).toContainText("Right.");
  await lesson.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText(/No flyback diode across K1's coil/).first()).toBeVisible();
  await expect(page.locator(".bottom .uplot").first()).toBeVisible();
});

test("a lesson link asks before it replaces unsaved work", async ({ page }) => {
  const title = page.locator(".title-box .title-text");
  const ask = page.getByRole("alertdialog", { name: /Start the lesson/ });
  const lesson = page.getByRole("region", { name: "Lesson: The missing diode" });
  const visit = async (path: string) => {
    await page.goto("about:blank");
    await page.goto(path);
  };
  // an example nobody changed isn't work: nothing to ask
  await visit("/app");
  await expect(title).toHaveText("RC low-pass filter");
  await visit("/app?lesson=flyback");
  await expect(lesson).toBeVisible();
  await expect(ask).toHaveCount(0);

  // changed, it is
  await openExample(page, "rectifier");
  await page.locator(".inspector").getByLabel("Title").fill("My own work");
  await page.keyboard.press("Enter");
  await expect(title).toHaveText("My own work");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("mackdin:autosave"))).toContain("My own work");
  await visit("/app?lesson=flyback");
  await expect(ask).toContainText("My own work");
  // leaving without answering, or Cancel, keeps the board
  await visit("/app?lesson=flyback");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(title).toHaveText("My own work");
  await expect(lesson).toHaveCount(0);
  expect(page.url()).not.toContain("lesson=");
  await visit("/app");
  await expect(title).toHaveText("My own work");

  // saved first, it's in My circuits
  await visit("/app?lesson=flyback");
  await ask.getByRole("button", { name: "Save & start" }).click();
  await expect(lesson).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("mackdin:library"))).toContain("My own work");
});

test("dialogs keep the keyboard to themselves and give it back", async ({ page }) => {
  const opener = page.getByRole("button", { name: "Examples" });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dlg = page.getByRole("dialog", { name: "Example circuits" });
  await expect(dlg).toBeVisible();
  const inside = () => page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"));
  for (const key of ["Shift+Tab", "Shift+Tab", ...Array(12).fill("Tab")]) {
    await page.keyboard.press(key);
    await expect.poll(inside).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("a loop gain probe reads the phase margin, and the expression hint works as written", async ({ page }) => {
  await openExample(page, "phase-margin");
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(status(page)).toHaveText("Done");
  await expect(page.locator(".bottom")).toContainText(/Phase margin\s*21\.\d° \(barely stable/);
  // the output has no AC on it here, so it isn't drawn as a flat line under the loop gain
  await expect(page.locator(".bottom .uplot").first()).not.toContainText("out");
  await page.getByRole("tab", { name: "Transient" }).click();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(page.locator(".bottom")).toContainText("Transient");
  const box = page.getByPlaceholder(/^Add expression/);
  const hint = (await box.getAttribute("placeholder"))!.replace("Add expression: ", "");
  await box.fill(hint);
  await box.press("Enter");
  await expect(page.locator(".bottom")).not.toContainText(/isn't a signal|Unknown|not found/i);
  await expect(box).toHaveValue("");
});

test("a fuse that blows during a transient run is reported and drawn open in playback", async ({ page }) => {
  await openExample(page, "lamps-fuse");
  await page.getByLabel("Live", { exact: true }).uncheck();
  const f1 = await centre(page.locator('g.part[data-part="fuse"]').first());
  await page.mouse.click(f1.x, f1.y);
  const rating = page.locator(".inspector").getByLabel("Current rating").first();
  await rating.fill("0.3");
  await rating.press("Enter");
  await page.getByRole("tab", { name: "Transient" }).click();
  await page.getByLabel("Stop time").fill("1");
  await page.getByLabel("Stop time").press("Enter");
  await page.getByLabel("Max step").fill("1m");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(page.locator(".bottom")).toContainText(/F1 blew [\d.]+ ms into this run/);
  const slider = page.getByLabel("Playback time");
  await slider.focus();
  await page.keyboard.press("Home");
  const fuse = page.locator('g.part[data-part="fuse"]').first();
  const intact = await fuse.innerHTML();
  await page.keyboard.press("End");
  await expect.poll(() => fuse.innerHTML()).not.toBe(intact);
  await page.getByRole("button", { name: "Stop playback" }).click();
  await expect(fuse).not.toHaveClass(/blown/);
});

test("a note takes a background and a text color, undone in one step each", async ({ page }) => {
  await page.goto("/app");
  await place(page, "Note", 300, 420);
  const canvas = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.click(canvas.x + 310, canvas.y + 428);
  const card = page.locator(".note-card").last();
  const usual = await card.evaluate((e) => getComputedStyle(e).fill);
  await page.getByRole("group", { name: "Background color" }).getByRole("button", { name: "Dark" }).click();
  await expect(card).toHaveCSS("fill", "rgb(31, 41, 55)");
  // text without a color of its own stays readable
  const text = page.locator(".note-text").last();
  await expect(text).toHaveCSS("fill", "rgb(255, 255, 255)");
  await page.getByLabel("Custom text color").fill("#ff8800");
  await expect(text).toHaveCSS("fill", "rgb(255, 136, 0)");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(text).toHaveCSS("fill", "rgb(255, 255, 255)");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card).toHaveCSS("fill", usual);
});

test("the Actions panel operates the parts on the board, by click and by key", async ({ page }) => {
  await openExample(page, "led-switch");
  const panel = page.getByRole("region", { name: "Actions" });
  const s1 = panel.getByRole("button", { name: /^S1/ });
  const first = (await s1.textContent())!;
  await s1.click();
  await expect(s1).not.toHaveText(first);
  await page.keyboard.press("1");
  await expect(s1).toHaveText(first);
  // a digit typed in a field is only that
  await page.getByLabel("Circuit title").fill("1");
  await page.getByLabel("Circuit title").press("1");
  await expect(s1).toHaveText(first);

  // a push button lasts as long as its key, or the mouse, is down
  await place(page, "Push button (NO)", 200, 60);
  const btn = panel.getByRole("button", { name: "Hold to press" });
  // listed after S1
  await expect(btn.locator("kbd")).toHaveText("2");
  await page.keyboard.down("2");
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.up("2");
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  const at = await centre(btn);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  await page.mouse.up();
  await expect(btn).toHaveAttribute("aria-pressed", "false");

  // folded, it stays folded after a reload, and its keys are off
  await panel.getByRole("button", { name: "Fold the actions away" }).click();
  await page.reload();
  const sw = page.locator('g.part[data-part="switch"]');
  const drawn = await sw.textContent();
  await page.keyboard.press("1");
  await expect(sw).toHaveText(drawn!);
  // A opens and folds it
  await page.keyboard.press("a");
  await expect(panel).toBeVisible();
  await page.keyboard.press("a");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await expect(panel).toBeVisible();
});

test("the power table shows what supplies the circuit, what takes it and the efficiency", async ({ page }) => {
  await openExample(page, "rectifier");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("group", { name: "Plot layout" }).getByRole("button", { name: /power/i }).click();
  const table = page.getByRole("table", { name: "Power of each part" });
  await expect(table.getByText(/^supplies .*W$/).first()).toBeVisible();
  const boxes = table.getByRole("checkbox");
  for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).uncheck();
  await expect(page.getByText("tick your load")).toBeVisible();
  await boxes.first().check();
  await expect(page.locator(".power-sum")).toContainText(/Efficiency \d+\.\d %/);
  // the same table is part of the operating point
  await page.getByRole("tab", { name: "DC op" }).click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(table.getByRole("columnheader", { name: "Voltage" })).toBeVisible();
});

test("an expression stays on the plot when the circuit changes, until it is removed", async ({ page }) => {
  await openExample(page, "rc-lowpass");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const box = page.getByPlaceholder(/^Add expression/);
  const hint = (await box.getAttribute("placeholder"))!.replace("Add expression: ", "");
  await box.fill(hint);
  await box.press("Enter");
  const row = page.locator("li.trace").filter({ hasText: `= ${hint}` });
  await expect(row.getByRole("checkbox")).toBeChecked();
  // the same circuit at another temperature is another run
  await page.getByRole("textbox", { name: "Temperature" }).fill("60");
  await page.getByRole("textbox", { name: "Temperature" }).press("Enter");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator(".pill-done")).toBeVisible();
  await expect(row.getByRole("checkbox")).toBeChecked();
  await row.hover();
  await row.getByRole("button", { name: /^Remove the expression/ }).click();
  await expect(row).toHaveCount(0);
});

test("a running total and a slope are plotted in their own units", async ({ page }) => {
  await openExample(page, "rc-lowpass");
  await page.getByRole("tab", { name: "Transient" }).click();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(status(page)).toHaveText("Done");
  const box = page.getByPlaceholder(/^Add expression/);
  for (const src of ["integ(I(R1))", "d(V(out))"]) {
    await box.fill(src);
    await box.press("Enter");
    await expect(box).toHaveValue("");
  }
  await page.getByRole("button", { name: "Stack", exact: true }).click();
  // each plot's axis reads in its own signal's unit
  await expect(page.locator(".bottom")).toContainText(/[µn]C/);
  await expect(page.locator(".bottom")).toContainText(/V\/s/);
  // an AC run has no time to add up along, and says so
  await page.getByRole("tab", { name: "AC", exact: true }).click();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(page.locator(".expr-gone").first()).toContainText("transient run or a DC sweep");
});

test("a noise run names the loudest part, and AC is unchanged after it", async ({ page }) => {
  await openExample(page, "opamp-inverting");
  await page.getByRole("tab", { name: "Noise", exact: true }).click();
  await expect(page.getByLabel("Noise output")).toHaveValue("out");
  await expect(page.getByLabel("Noise input source")).toHaveValue("V1");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  // 1 kΩ and a gain of 10: 10·√(4kTR) = 40.7 nV/√Hz
  const first = page.getByRole("table", { name: "Noise by part" }).locator("tbody tr").first();
  await expect(first).toContainText("Rin");
  await expect(first).toContainText("40.7 nV/√Hz");
  await expect(page.getByText(/^U1: modelled without noise/)).toBeVisible();
  await page.getByRole("tab", { name: "AC", exact: true }).click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator(".u-title").filter({ hasText: "Phase" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Noise by part" })).toHaveCount(0);
});

test("tolerance runs give the yield within limits and the parts that matter", async ({ page }) => {
  await openExample(page, "bjt-amp");
  await page.getByRole("tab", { name: "AC", exact: true }).click();
  await page.getByText("Tolerances", { exact: true }).click();
  // Playwright's Firefox takes about a second for each run (an ordinary one takes a millisecond)
  await page.getByLabel("Runs", { exact: true }).fill("20");
  await page.getByLabel("Runs", { exact: true }).press("Enter");
  await page.getByLabel("Vary all parts at random").check();
  const view = page.getByLabel("Tolerance runs", { exact: true });
  await expect(view.getByText("20 of 20 runs, 8 parts varied")).toBeVisible({ timeout: 60_000 });
  await expect(view.getByLabel("Measurement")).toHaveValue("−3 dB corner");
  // the emitter capacitor sets most of the corner
  await expect(view.locator(".tol-share").first()).toContainText("CE");
  // about the middle of the spread: 10 ± 2.2 of 20 runs are under it, so 4 to 16 (3 σ)
  await view.getByLabel(/^At most/).fill("84");
  await view.getByLabel(/^At most/).press("Enter");
  const within = view.getByRole("row", { name: /^Within limits/ });
  await expect(within).toContainText(/\(([4-9]|1[0-6]) of 20\)/);
  // the runs belong to the session: turned off, the plain result is back
  await page.getByLabel("Vary all parts at random").uncheck();
  await expect(view).toHaveCount(0);
});

test("a held run stays on the plot, and measurements say what they were", async ({ page }) => {
  await openExample(page, "opamp-inverting");
  await page.getByRole("tab", { name: "AC", exact: true }).click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const strip = page.getByLabel("Measurements", { exact: true });
  await expect(strip).toContainText("20.00 dB");
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  // nothing has changed yet, so nothing "was"
  await expect(page.locator(".u-legend").first()).toContainText("out (held)");
  await expect(strip).not.toContainText("was");
  await page.locator(".part-name", { hasText: /^Rf$/ }).waitFor();
  const body = (await page.locator('g.part[data-part="resistor"]', { hasText: "Rf" }).locator("path").first().boundingBox())!;
  await page.mouse.click(body.x + body.width / 2, body.y + body.height / 2);
  await page.getByLabel("Resistance").fill("100k");
  await page.getByLabel("Resistance").press("Enter");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(strip).toContainText(/40\.00 dB[^(]*\(was 20\.00 dB/);
  await page.getByRole("button", { name: "Release", exact: true }).click();
  await expect(strip).not.toContainText("was");
});

test("the value that gives a wanted result is found, and put in", async ({ page }) => {
  await openExample(page, "rlc-bandpass");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const strip = page.getByLabel("Measurements", { exact: true });
  await expect(strip).toContainText("Bandwidth");
  await page.locator("summary", { hasText: "Find a value" }).click();
  await page.getByLabel("Part to change").selectOption({ label: "R1" });
  await page.getByLabel("Measurement to reach the target").selectOption("Bandwidth");
  await page.getByLabel("Target", { exact: true }).fill("500");
  await page.getByRole("button", { name: "Find", exact: true }).click();
  // 2π · 10 mH · 500 Hz = 31.4 Ω
  const found = page.getByRole("table", { name: "Values found" });
  await expect(found).toContainText(/31\.\d+ Ω exact\s*(499|500)/);
  await expect(found).toContainText(/30 Ω standard.*33 Ω standard/s);
  await page.getByRole("button", { name: "Use 33", exact: true }).click();
  await expect(page.locator('g.part[data-part="resistor"]', { hasText: "R1" })).toContainText("33Ω");
  // another change to the board, and the answers no longer hold
  await page.getByRole("textbox", { name: "Temperature" }).fill("50");
  await page.getByRole("textbox", { name: "Temperature" }).press("Enter");
  await expect(found).toHaveCount(0);
  await expect(page.getByText(/^It was .* in the last run\.$/)).toBeVisible();
});

test("a measured file: units, several runs and rows that can't be read", async ({ page }) => {
  await openExample(page, "rc-lowpass");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByLabel("Measurements", { exact: true })).toContainText("Phase from in");
  const run = (gain: number) => Array.from({ length: 200 }, (_, k) => `${(k * 5e-5).toExponential(4)}\t${(gain * Math.sin(k / 3)).toFixed(4)}`).join("\n");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import CSV", exact: true }).click();
  await (await chooser).setFiles({ name: "steps.txt", mimeType: "text/plain", buffer: Buffer.from(`time\tCH1\nStep Information: R=1K  (Run: 1/2)\n${run(1)}\nStep Information: R=2K  (Run: 2/2)\noops\tx\n${run(2)}`) });
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Run in the file").selectOption("R=2K");
  await expect(dialog).toContainText("200 rows");
  await expect(dialog).toContainText("1 row among the data couldn't be read and is left out.");
  await expect(dialog).toContainText("No unit was found for CH1 (read as V)");
  await dialog.getByLabel("CH1 is in").selectOption("mV");
  await expect(dialog).not.toContainText("No unit was found");
  await dialog.getByRole("button", { name: "Compare" }).click();
  await expect(page.getByLabel("Measurements", { exact: true })).toContainText(/measured (4|3\.9\d*) mV/);
});

test("a trace measured on the bench is lined up with the run and compared", async ({ page }) => {
  await openExample(page, "rc-lowpass");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const strip = page.getByLabel("Measurements", { exact: true });
  await expect(strip).toContainText("Phase from in");
  // the output's steady wave, 10 % high, as a scope counts it: from a trigger 2.3 ms into the run, in ms and mV
  const rows = Array.from({ length: 1001 }, (_, k) => {
    const t = -2 + k * 0.004;
    return `${t.toFixed(4)},${(1000 * 1.1 * 0.157 * Math.sin(2 * Math.PI * (t + 2.3) - 1.413)).toFixed(3)}`;
  });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import CSV", exact: true }).click();
  await (await chooser).setFiles({ name: "scope.csv", mimeType: "text/csv", buffer: Buffer.from(`Time,Channel A\n(ms),(mV)\n\n${rows.join("\n")}`) });
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Channel A (mV) was measured on").selectOption("out");
  await dialog.getByRole("button", { name: "Line up" }).click();
  await dialog.getByRole("button", { name: "Compare" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".u-legend").first()).toContainText("out (measured)");
  await expect(strip).toContainText(/RMS difference \d+(\.\d+)? mV/);
  await expect(strip).toContainText(/Peak-to-peak[^(]*\(measured 345\.\d mV\)/);
  await page.getByRole("button", { name: "Release", exact: true }).click();
  await expect(strip).not.toContainText("measured");
});

test("the plot is saved as a picture, and two signals show their phase shift", async ({ page }) => {
  await openExample(page, "bjt-amp");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  // a common-emitter stage inverts
  await expect(page.getByLabel("Measurements", { exact: true })).toContainText(/Phase from in -?1[78]\d\.\d°/);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Picture", exact: true }).click()]);
  expect(file.suggestedFilename()).toBe("common-emitter-amplifier-plot.png");
  const png = await readFile(await file.path());
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  // as wide as the plot, at twice its size
  expect(png.readUInt32BE(16)).toBeGreaterThan(1200);
});

test("an X-Y plot draws one signal against another, and reads a point", async ({ page }) => {
  await openExample(page, "schmitt");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("group", { name: "Plot layout" }).getByRole("button", { name: "X-Y" }).click();
  const plot = page.locator(".xy-plot");
  const x = page.getByLabel("X signal");
  const names = await x.locator("option").allInnerTexts();
  await x.selectOption({ index: 1 });
  await expect(plot.locator(".axis")).toHaveText(names[1]);
  const curve = plot.locator("path").first();
  await expect(curve).toHaveAttribute("d", /^M[\d.]+ [\d.]+L/);
  // the curve's first point
  const [, px, py] = /^M([\d.]+) ([\d.]+)/.exec((await curve.getAttribute("d"))!)!;
  const box = (await plot.locator("svg").boundingBox())!;
  await page.mouse.move(box.x + Number(px), box.y + Number(py));
  await expect(plot).toContainText(`where ${names[1]} = `);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Picture", exact: true }).click()]);
  // the curve is on the picture, in its own colour
  const rgb = await curve.evaluate((el) => getComputedStyle(el).stroke.match(/\d+/g)!.slice(0, 3).map(Number));
  const src = `data:image/png;base64,${(await readFile(await file.path())).toString("base64")}`;
  const [width, same] = await page.evaluate(async ([src, rgb]) => {
    const img = new Image();
    img.src = src as string;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    // not the legend at the foot, which has the colour too
    const d = g.getImageData(0, 0, img.width, img.height - 80).data;
    let n = 0;
    for (let k = 0; k < d.length; k += 4) if ((rgb as number[]).every((v, j) => Math.abs(d[k + j] - v) < 12)) n++;
    return [img.width, n];
  }, [src, rgb] as const);
  expect(width).toBeGreaterThan(1200);
  expect(same).toBeGreaterThan(500);
});

test("noise and tolerance settings are still there after a reload, and can be undone", async ({ page }) => {
  await openExample(page, "opamp-inverting");
  await page.getByRole("tab", { name: "Noise", exact: true }).click();
  const from = page.getByLabel("Noise measured from");
  await expect(from).toHaveValue("");
  const other = (await from.locator("option").nth(1).getAttribute("value"))!;
  await from.selectOption(other);
  await page.getByText("Tolerances", { exact: true }).click();
  await page.getByLabel("Resistors ±").fill("1");
  await page.getByLabel("Resistors ±").press("Enter");
  await page.waitForTimeout(1200);
  await page.goto("/app");
  await expect(page.getByRole("tab", { name: "Noise", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(from).toHaveValue(other);
  await page.getByText("Tolerances", { exact: true }).click();
  await expect(page.getByLabel("Resistors ±")).toHaveValue("1");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByLabel("Noise", { exact: true })).toContainText(`− ${other}`);
  await from.selectOption("");
  await expect(from).toHaveValue("");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(from).toHaveValue(other);
});

test("a link that leaves out its parts' settings opens and runs with the defaults", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // 5 V, 1 kΩ and a red LED, joined by labels on their pins; no part but the labels has a setting
  const p = [["vdc", "V1", 0, 0, 0, 0], ["resistor", "R1", 100, 0, 0, 0, {}], ["led", "D1", 200, 0, 0, 0, {}], ["ground", "GND1", 0, 30, 0, 0], ["label", "N1", 0, -30, 0, 0, { net: "a" }], ["label", "N2", 70, 0, 0, 0, { net: "a" }], ["label", "N3", 130, 0, 0, 0, { net: "b" }], ["label", "N4", 170, 0, 0, 0, { net: "b" }], ["ground", "GND2", 230, 0, 0, 0]];
  await page.goto("about:blank");
  await page.goto(`/app#c=${lz.compressToEncodedURIComponent(JSON.stringify({ t: "Bare LED", p, w: [], a: { kind: "op" } }))}`);
  await expect(page.locator(".title-box .title-text")).toHaveText("Bare LED");
  // the light of the LED is what used to stop the editor, once the circuit was live
  await expect(page.locator(".led-glow").first()).toBeVisible();
  await expect(page.locator(".canvas-host")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a logic circuit's truth table, with the shortest formula, sets the inputs from a row", async ({ page }) => {
  // Q = A·B̅ + A̅·B; every pin has its net's label on it
  const pins: [string, number, number][] = [["a", 30, 0], ["b", 30, 100], ["a", 170, -10], ["b", 170, 10], ["q", 230, 0], ["q", 370, 0], ["q", 370, 100]];
  const p = [["logicin", "A", 0, 0, 0, 0, { state: "1", vdd: "5" }], ["logicin", "B", 0, 100, 0, 0, { state: "0", vdd: "5" }], ["xor", "U1", 200, 0, 0, 0, { vdd: "5" }], ["logicprobe", "Q", 400, 0, 0, 0, { vdd: "5" }], ["resistor", "R1", 400, 100, 0, 0, { R: "10k" }], ["ground", "GND1", 430, 100, 0, 0, {}], ...pins.map(([net, x, y], k) => ["label", `NET${k}`, x, y, 0, 0, { net }])];
  await page.goto("about:blank");
  await page.goto(`/app#c=${lz.compressToEncodedURIComponent(JSON.stringify({ t: "Exclusive or", p, w: [], a: { kind: "op" } }))}`);
  await page.getByRole("button", { name: "Duplicate to edit" }).first().click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const view = page.getByLabel("Truth table", { exact: true });
  await view.getByRole("button", { name: "Make truth table" }).click();
  const rows = view.locator("tbody tr");
  await expect(rows).toHaveText(["000", "011", "101", "110"]);
  await expect(view).toContainText("Q = A·B\u0305 + A\u0305·B");
  await expect(rows.nth(2)).toHaveClass(/on/);
  await rows.nth(3).click();
  await expect(rows.nth(3)).toHaveClass(/on/);
  // the table stays: only its inputs moved
  await expect(rows).toHaveCount(4);
});

test("an op-amp on more than its datasheet's supply gets a warning", async ({ page }) => {
  await openExample(page, "slew-rate");
  // the comparison's LM741 swapped for a 5 V part, on the same supply
  // the canvas finds what is under the pointer itself, so click by position
  const body = (await page.locator('g.part[data-part="opamp_ic"] path').first().boundingBox())!;
  await page.mouse.click(body.x + body.width / 3, body.y + body.height / 2);
  await page.getByLabel("Model").selectOption("OPA333");
  await expect(page.locator(".warn-text").filter({ hasText: /between its supply pins, over 7 V/ })).toBeVisible();
});

test("a custom netlist is kept with the circuit across a reload, and runs only when chosen", async ({ page }) => {
  await openExample(page, "rc-lowpass");
  const showNetlist = async () => {
    const tab = page.getByRole("tab", { name: "Netlist" });
    if (!(await tab.isVisible()) || (await tab.getAttribute("aria-selected")) !== "true" || !(await page.locator(".netlist").isVisible())) await tab.click();
    await expect(page.locator(".netlist")).toBeVisible();
  };
  await showNetlist();
  await page.getByRole("button", { name: "Custom netlist" }).click();
  await expect(page.getByRole("button", { name: "Reset from schematic" })).toBeDisabled();
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("* kept text\nV1 in 0 2\nR1 in out 1k\nR2 out 0 1k\n.op\n.end");
  await expect(page.getByRole("button", { name: "Reset from schematic" })).toBeEnabled();
  await page.waitForTimeout(1500); // autosave
  await page.reload();
  await showNetlist();
  await expect(page.locator(".cm-content")).not.toContainText("kept text");
  await expect(page.getByText("This circuit also has its own netlist")).toBeVisible();
  await page.getByRole("button", { name: "Custom netlist" }).click();
  await expect(page.locator(".cm-content")).toContainText("kept text");
  await page.getByRole("button", { name: "Reset from schematic" }).click();
  await expect(page.locator(".cm-content")).not.toContainText("kept text");
});

test("undo in the netlist editor stays with its own text, and one too long is refused", async ({ page }) => {
  await openExample(page, "rc-lowpass");
  const tab = page.getByRole("tab", { name: "Netlist" });
  if ((await tab.getAttribute("aria-selected")) !== "true" || !(await page.locator(".netlist").isVisible())) await tab.click();
  await page.getByRole("button", { name: "Custom netlist" }).click();
  const text = page.locator(".cm-content");
  await text.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(text).toContainText(".end");
  await expect(page.getByRole("button", { name: "Reset from schematic" })).toBeDisabled();
  await page.keyboard.insertText("* mine");
  await expect(text).toContainText("* mine");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(text).not.toContainText("* mine");
  await expect(text).toContainText(".end");
  await page.keyboard.insertText("* ".repeat(100_001));
  await expect(page.locator(".toast")).toContainText("200,000 characters at most");
  await expect(text).toContainText(".end");
});

test("a link that leads nowhere says so", async ({ page }) => {
  for (const [path, text] of [["/nope", "There's no page at that address"], ["/app#c=garbage", "This link's circuit can't be read"], ["/app#/parts/nope", "There's no part called “nope”"]]) {
    await page.goto("about:blank");
    await page.goto(path);
    await expect(page.getByText(text)).toBeVisible();
    await expect(page.getByTestId("canvas")).toBeVisible();
  }
});

test("part details fit on a phone, and Tab reaches their button", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/app#/parts/resistor");
  const body = page.getByRole("dialog", { name: "Resistor" }).locator(".modal-body");
  await expect(body).toBeVisible();
  expect(await body.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("about:blank");
  await page.goto("/app");
  const info = page.getByRole("button", { name: "About Resistor", exact: true });
  await info.focus();
  await expect(info).toBeFocused();
  await expect(info).toHaveCSS("opacity", "1");
});

test("an LTspice schematic dropped on the board opens, simulates and says what it left out", async ({ page }) => {
  await acceptConfirms(page);
  await page.goto("/app");
  await expect(page.getByTestId("canvas")).toBeVisible();
  const data = (await readFile("tests/fixtures/amplifier.asc")).toString("base64");
  const dropped = await page.evaluateHandle((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "Two-stage amplifier.asc"));
    return dt;
  }, data);
  await page.getByTestId("canvas").dispatchEvent("drop", { dataTransfer: dropped });
  await expect(page.getByLabel("Circuit notes")).toHaveValue(/Left out: \.meas/);
  await expect(page.locator('g.part[data-part="npn"]')).toHaveCount(2);
  await expect(page.locator(".toast")).toContainText("One thing changed or needs a look");
});

test("a mistake that ends the simulator is told at once, and the next run works", async ({ page }) => {
  await acceptConfirms(page);
  await page.goto("/app");
  await expect(page.getByTestId("canvas")).toBeVisible();
  const open = async (formula: string) => {
    const c = {
      title: "Formula", parts: [
        { id: "b", type: "bsource", name: "B1", x: 200, y: 200, rot: 0, mirror: false, params: { expr: formula, out: "v" } },
        { id: "r", type: "resistor", name: "R1", x: 300, y: 200, rot: 1, mirror: false, params: { R: "1k" } },
        { id: "g", type: "ground", name: "GND", x: 200, y: 230, rot: 0, mirror: false, params: {} },
      ],
      wires: [{ id: "w1", points: [{ x: 200, y: 170 }, { x: 300, y: 170 }] }, { id: "w2", points: [{ x: 200, y: 230 }, { x: 300, y: 230 }] }],
      analysis: { kind: "op" },
    };
    const dropped = await page.evaluateHandle((t) => {
      const dt = new DataTransfer();
      dt.items.add(new File([t], "formula.json"));
      return dt;
    }, JSON.stringify(c));
    await page.getByTestId("canvas").dispatchEvent("drop", { dataTransfer: dropped });
    await expect(page.getByTestId("canvas")).toContainText(formula);
    await page.keyboard.press("ControlOrMeta+Enter");
  };
  await open("2*(3+)");
  await page.getByRole("tab", { name: "Log" }).click({ timeout: 15_000 });
  await page.getByRole("button", { name: "B1", exact: true }).last().click({ timeout: 15_000 });
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("B1");
  await expect(page.getByText(/can't read the formula in “B1/).first()).toBeVisible({ timeout: 15_000 });
  await open("2*(3+1)");
  await expect(page.getByText(/can't read the formula/)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole("tab", { name: "Log has errors" })).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("canvas")).toContainText(/8(\.0+)?\s*V/, { timeout: 15_000 });
});

test("a circuit is saved as an LTspice schematic", async ({ page }) => {
  await page.goto("/app");
  await expect(page.getByTestId("canvas")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+o");
  await page.getByRole("button", { name: "Export to LTspice…" }).click();
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .asc" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/\.asc$/);
  expect(await readFile(await file.path(), "utf8")).toMatch(/^Version 4\r\nSHEET 1 [^]*SYMATTR InstName/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a KiCad schematic dropped on the board opens with its wires and supplies", async ({ page }) => {
  await acceptConfirms(page);
  await page.goto("/app");
  await expect(page.getByTestId("canvas")).toBeVisible();
  const text = await readFile("tests/fixtures/inverting-amplifier.kicad_sch", "utf8");
  const dropped = await page.evaluateHandle((t) => {
    const dt = new DataTransfer();
    dt.items.add(new File([t], "amp.kicad_sch"));
    return dt;
  }, text);
  await page.getByTestId("canvas").dispatchEvent("drop", { dataTransfer: dropped });
  await expect(page.getByLabel("Circuit notes")).toHaveValue(/V2: added to supply \+12V/);
  await expect(page.locator('g.part[data-part="opamp_ic"]')).toHaveCount(1);
  await expect(page.locator('g.part[data-part="vdc"]')).toHaveCount(2);
  await expect(page.locator(".toast")).toContainText("2 things changed or need a look");
});

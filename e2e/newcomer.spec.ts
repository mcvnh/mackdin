/** What stopped or misled people who used the app for the first time. */
import { expect, test, type Page } from "@playwright/test";

const parts = (page: Page) => page.locator("svg.canvas g.part");

/** A circuit on the board from the parts' positions and wires, as a file would bring it. */
async function start(page: Page, circuit: object) {
  await page.addInitScript((c) => {
    if (sessionStorage.getItem("put")) return;
    sessionStorage.setItem("put", "1");
    localStorage.setItem("mackdin:autosave", c);
  }, JSON.stringify({ format: "mackdin/1", circuit }));
  await page.goto("/app");
  await expect(parts(page).first()).toBeVisible();
  // the view is fitted to the circuit first
  let was = "";
  await expect(async () => {
    const now = JSON.stringify(await parts(page).first().boundingBox());
    const same = now === was;
    was = now;
    expect(same).toBe(true);
  }).toPass({ intervals: [150] });
}

const part = (id: string, type: string, x: number, y: number, params: Record<string, string> = {}, rot = 0, mirror = false) => ({ id, type, name: id, x, y, rot, mirror, params });
const base = { title: "Mine", analysis: { kind: "op" } };

test("Duplicate to edit offers to save the circuit it replaces", async ({ page }) => {
  await start(page, { ...base, parts: [part("R7", "resistor", 200, 200)], wires: [] });
  await page.goto("/app?example=rc-lowpass");
  const ask = page.getByRole("alertdialog", { name: "Replace your own circuit?" });
  await page.locator(".duplicate-btn").click();
  await expect(ask).toContainText("“Mine”");
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(page.locator(".duplicate-btn")).toBeVisible();
  await page.locator(".duplicate-btn").click();
  await ask.getByRole("button", { name: "Save & duplicate" }).click();
  await expect(page.locator(".duplicate-btn")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+o");
  await expect(page.getByRole("dialog").getByText("Mine", { exact: true }).first()).toBeVisible();
});

test("Duplicate to edit doesn't ask when there is nothing to lose", async ({ page }) => {
  await page.goto("/app?example=rc-lowpass");
  await page.locator(".duplicate-btn").click();
  await expect(page.locator(".duplicate-btn")).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("an example and a lesson offer to save the circuit they replace, too", async ({ page }) => {
  await start(page, { ...base, parts: [part("R7", "resistor", 200, 200)], wires: [] });
  await page.goto("/app");
  await page.getByRole("button", { name: /Examples/ }).first().click();
  await page.getByRole("tab", { name: /Lessons/ }).click();
  await page.getByRole("button", { name: /^Start the lesson/ }).first().click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("“Mine”");
  await ask.getByRole("button", { name: "Save & start" }).click();
  await expect(page.locator(".lesson")).toBeVisible();
  // it goes on after a reload
  await page.reload();
  await expect(page.locator(".lesson")).toBeVisible();
  // and its own board needs no question
  await page.keyboard.press("ControlOrMeta+o");
  await expect(page.getByRole("dialog").getByText("Mine", { exact: true }).first()).toBeVisible();
});

test("with a program that isn't running, the results say where to start it", async ({ page }) => {
  await page.goto("/app?example=esp32-blink");
  await page.locator(".header button").last().click();
  await page.getByRole("button", { name: "Run the code" }).click();
  await expect(page.getByTestId("code-state")).toHaveText("Running", { timeout: 20_000 });
});

test("Run says why nothing happens without a ground", async ({ page }) => {
  await start(page, { ...base, parts: [part("V1", "vdc", 100, 200), part("R1", "resistor", 300, 200)], wires: [] });
  await expect(page.getByText(/No ground: add/)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByText(/No ground: add/).first()).toBeVisible();
});

test("a wire goes on from its loose end", async ({ page }) => {
  await start(page, { ...base, parts: [part("R1", "resistor", 200, 200), part("R2", "resistor", 500, 200)], wires: [{ id: "w1", points: [{ x: 230, y: 200 }, { x: 330, y: 200 }] }] });
  const ends = await page.evaluate(() => {
    const wire = document.querySelector<SVGGraphicsElement>('svg.canvas [data-wire="w1"], svg.canvas .wire')!;
    const b = wire.getBoundingClientRect();
    return { x: b.right, y: b.top + b.height / 2 };
  });
  const r2 = (await page.locator('g.part[data-part="resistor"]').nth(1).boundingBox())!;
  const before = await page.locator("svg.canvas .wire").count();
  await page.mouse.move(ends.x - 1, ends.y);
  await page.mouse.down();
  await page.mouse.move(r2.x - 30, ends.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => page.locator("svg.canvas .wire").count()).toBeGreaterThanOrEqual(before);
  await page.waitForTimeout(600);
  const wires = await page.evaluate(() => JSON.parse(localStorage.getItem("mackdin:autosave")!).circuit.wires.map((w: { points: { x: number }[] }) => w.points.map((p) => p.x)).flat());
  // still on R1's pin, and longer than it was
  expect(Math.min(...wires)).toBe(230);
  expect(Math.max(...wires)).toBeGreaterThan(330);
});

test("a wheel with notches zooms in small steps", async ({ page }) => {
  await start(page, { ...base, parts: [part("R1", "resistor", 200, 200)], wires: [] });
  const width = async () => (await parts(page).first().boundingBox())!.width;
  const w0 = await width();
  await page.locator("svg.canvas").hover();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 120);
  await page.keyboard.up("Control");
  await expect.poll(width).toBeLessThan(w0 * 0.95);
  expect(await width()).toBeGreaterThan(w0 * 0.7);
});

test("parts can be placed and moved with the keyboard", async ({ page }) => {
  await start(page, { ...base, parts: [part("R1", "resistor", 200, 200)], wires: [] });
  await page.keyboard.press("Shift+C");
  await page.keyboard.press("Enter");
  await expect(parts(page)).toHaveCount(2);
  const cap = page.locator('g.part[data-part="capacitor"]');
  const a = (await cap.boundingBox())!;
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(async () => (await cap.boundingBox())!.x).toBeGreaterThan(a.x + 3);
  const b = (await cap.boundingBox())!;
  expect((b.y - a.y) / (b.x - a.x)).toBeCloseTo(5, 0);
});

test("a held arrow key is one undo step, and arrows in the plot leave the parts alone", async ({ page }) => {
  await start(page, { ...base, analysis: { kind: "tran", tran: { step: "10u", stop: "2m" } }, parts: [part("V1", "vsin", 100, 200), part("R1", "resistor", 300, 170), part("GND1", "ground", 100, 260)], wires: [{ id: "a", points: [{ x: 100, y: 230 }, { x: 100, y: 260 }] }] });
  const r = page.locator('g.part[data-part="resistor"]');
  // where it is on the board: its drawn size changes with the selection
  const x = async () => {
    await page.waitForTimeout(600);
    return page.evaluate(() => JSON.parse(localStorage.getItem("mackdin:autosave")!).circuit.parts[1].x as number);
  };
  const pick = async () => {
    const b = (await r.boundingBox())!;
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.locator(".side")).toContainText("R1");
  };
  await pick();
  const x0 = await x();
  await page.keyboard.down("ArrowRight");
  for (let k = 0; k < 8; k++) await page.keyboard.down("ArrowRight");
  await page.keyboard.up("ArrowRight");
  await expect.poll(x).toBe(x0 + 90);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(x).toBe(x0);
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.locator(".trace-list input[type=checkbox]").first().check();
  const plot = page.locator(".plot").first();
  await expect(plot).toBeVisible();
  await page.waitForTimeout(500);
  await pick();
  const x1 = await x();
  await plot.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect(await x()).toBe(x1);
});

test("the program says it is paused, and goes on", async ({ page }) => {
  await page.goto("/app?example=esp32-blink");
  await page.locator('g.part[data-part="esp32"]').dblclick();
  await page.getByRole("button", { name: "Run code" }).first().click();
  const state = page.getByTestId("code-state");
  await expect(state).toHaveText("Running", { timeout: 20_000 });
  await expect(page.getByTestId("sim-time").or(page.getByText(/t = /)).first()).toBeVisible();
  await page.keyboard.press("Shift+P");
  await expect(state).toHaveText("Paused");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(state).toHaveText("Running");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the way to edit an example is in view", async ({ page }) => {
    await page.goto("/app?example=rc-lowpass");
    const link = page.locator(".status-bar").getByRole("button", { name: "Duplicate to edit" });
    await expect(link).toBeVisible();
    const b = (await link.boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(390);
  });

  test("the whole plot can be scrolled to, and the panel follows the finger", async ({ page }) => {
    await page.goto("/app?example=rc-lowpass");
    await page.locator(".header button").last().click();
    const strip = page.locator(".measure-strip");
    await expect(strip).toBeAttached();
    await strip.scrollIntoViewIfNeeded();
    await expect(strip).toBeInViewport();
    const panel = page.locator(".bottom");
    const h = (await panel.boundingBox())!;
    await page.mouse.move(200, h.y);
    await page.mouse.down();
    await page.mouse.move(200, h.y - 60, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await panel.boundingBox())!.height).toBeGreaterThan(h.height + 40);
  });

  test("the plot's playback fits, and its buttons can be scrolled to", async ({ page }) => {
    await page.goto("/app?example=rc-lowpass");
    await page.locator(".header button").last().click();
    const speed = page.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    const b = (await speed.boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Export CSV" }).scrollIntoViewIfNeeded();
    const c = (await page.getByRole("button", { name: "Export CSV" }).boundingBox())!;
    expect(c.x + c.width).toBeLessThanOrEqual(391);
  });
});

test("the plot's buttons stay in their panel, and the header's tooltips lie over the panels", async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 800 });
  await page.goto("/app?example=rc-lowpass");
  await page.locator(".header button").last().click();
  const csv = page.getByRole("button", { name: "Export CSV" });
  await expect(csv).toBeVisible();
  const panel = (await page.locator(".bottom").boundingBox())!;
  const b = (await csv.boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(panel.x + panel.width);
  // tooltips are part of the header, which lies over the panels
  expect(await page.locator(".header").evaluate((e) => Number(getComputedStyle(e).zIndex))).toBeGreaterThan(31);
});

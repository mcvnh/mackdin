import { expect, test, type Page } from "@playwright/test";

/** The middle of a hole on the page, by its column and row from 0. */
async function hole(page: Page, x: number, y: number) {
  return page.locator("svg.board-svg > g").evaluate(
    (g, [x, y]) => {
      const p = new DOMPoint(x, y).matrixTransform((g as SVGGElement).getScreenCTM()!);
      return { x: p.x, y: p.y };
    },
    [x, y] as const,
  );
}
async function dragHoles(page: Page, a: [number, number], b: [number, number]) {
  const [p, q] = [await hole(page, ...a), await hole(page, ...b)];
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 4 });
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
}
const links = (page: Page) => page.locator("svg.board-svg [data-link]");
const status = (page: Page) => page.locator(".board-status");
const panel = (page: Page) => page.locator(".board-panel");

async function openBoard(page: Page) {
  await page.goto("/app?example=555-blinker");
  await page.getByRole("button", { name: "Duplicate to edit" }).first().click();
  await page.getByRole("button", { name: "Perfboard" }).click();
  await expect(status(page)).toContainText("0 of 15 connections made");
  // the first run opens the results, which makes the board smaller
  await expect(page.locator(".bottom .pill")).toContainText("Done");
}

test("lay a circuit out on a perfboard", async ({ page }) => {
  await openBoard(page);
  // looking at the board doesn't change the circuit
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("mackdin:autosave")!).circuit.perfboard)).toBeUndefined();

  await panel(page).getByRole("button", { name: "Route the rest" }).click();
  await expect(status(page)).toContainText("15 of 15 connections made");
  await expect(panel(page)).toContainText("Everything is connected as in the schematic.");
  const routed = await links(page).count();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(links(page)).toHaveCount(0);

  // a trace and a jumper by hand; routing the rest leaves both
  await page.keyboard.press("t");
  await dragHoles(page, [0, 0], [3, 0]);
  await expect(links(page)).toHaveCount(1);
  await page.keyboard.press("j");
  await dragHoles(page, [0, 2], [3, 1]);
  await expect(links(page)).toHaveCount(2);
  await page.keyboard.press("Escape");
  await panel(page).getByRole("button", { name: "Route the rest" }).click();
  await expect(status(page)).toContainText("15 of 15");
  await panel(page).getByRole("button", { name: "Clear automatic" }).click();
  await expect(links(page)).toHaveCount(2);
  const jumper = await hole(page, 1.5, 1.5);
  await page.mouse.click(jumper.x, jumper.y);
  await page.keyboard.press("Delete");
  await expect(links(page)).toHaveCount(1);
  expect(routed).toBeGreaterThan(10);

  // the schematic can't be changed by accident from here
  await page.keyboard.press("Shift+R");
  await page.keyboard.press("w");
  await page.keyboard.press("ControlOrMeta+d");
  await page.keyboard.press("b");
  await expect(page.locator("svg.board-svg")).toHaveCount(0);
  await expect(page.locator(".parts-panel")).toBeVisible();

  // it is still there after a reload
  await page.waitForTimeout(600);
  await page.reload();
  await page.getByRole("button", { name: "Perfboard" }).click();
  await expect(links(page)).toHaveCount(1);
});

test("take a part off the board and put it back", async ({ page }) => {
  await openBoard(page);
  const at = await page.locator("svg.board-svg [data-part]").filter({ hasText: "U1" }).boundingBox();
  await page.mouse.click(at!.x + at!.width / 2, at!.y + at!.height / 2);
  const name = (await panel(page).locator("section").first().locator("h2").innerText()).split(" ")[0];
  await panel(page).getByRole("button", { name: "Take off the board" }).click();
  await expect(panel(page)).toContainText("Not on the board yet");
  await expect(status(page)).toContainText("1 part not on the board");
  await panel(page).getByTitle(`Put ${name} on the board`).click();
  await expect(panel(page)).not.toContainText("Not on the board yet");
  await expect(panel(page).locator(".board-problem")).toHaveCount(0);
});

test("arrow keys move a part the way they point, on both sides", async ({ page }) => {
  await openBoard(page);
  const part = page.locator("svg.board-svg [data-part]").filter({ hasText: "U1" });
  const at = (await part.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  for (const side of ["Component side", "Solder side"]) {
    await page.getByRole("radio", { name: side }).click();
    const before = (await part.boundingBox())!.x;
    await page.keyboard.press("ArrowLeft");
    await expect.poll(async () => (await part.boundingBox())!.x).toBeLessThan(before - 5);
  }
});

test("a layout edit doesn't run the simulation again", async ({ page }) => {
  await openBoard(page);
  const time = () => page.locator(".bottom").innerText();
  // the runs that opening the example starts have to be over first. There can be two, and in Firefox
  // the panel says "Done" for about a second between them
  const quiet = 3000;
  await expect(page.locator(".bottom")).toContainText("Transient Analysis");
  let before = "";
  await expect(async () => {
    before = await time();
    expect(before).toContain("Done");
    await page.waitForTimeout(quiet);
    expect(await time()).toBe(before);
  }).toPass();
  await panel(page).getByRole("button", { name: "Route the rest" }).click();
  await expect(status(page)).toContainText("15 of 15");
  await page.waitForTimeout(quiet);
  // the panel names the points and the time the run took, which no two runs share for long
  expect(await time()).toBe(before);
});

test("an example can be looked at, but not changed", async ({ page }) => {
  await page.goto("/app?example=555-blinker");
  await page.getByRole("button", { name: "Perfboard" }).click();
  await expect(status(page)).toContainText("of 15 connections made");
  await expect(page.getByRole("radio", { name: "Trace" })).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Route the rest" })).toHaveCount(0);
  // every hole stays where it is when the side changes
  await expect(page.locator(".bottom .pill")).toContainText("Done");
  const before = await hole(page, 2, 3);
  await page.getByRole("radio", { name: "Solder side" }).click();
  await expect(page.getByRole("radio", { name: "Solder side" })).toBeChecked();
  expect(await hole(page, 2, 3)).toEqual(before);
});

test("mains voltage stays off the board", async ({ page }) => {
  await page.goto("/app?example=house-wiring");
  await page.getByRole("button", { name: "Perfboard" }).click();
  await expect(status(page)).toContainText(/0 of 0 connections made · \d+ parts not on the board/);
  await expect(panel(page)).toContainText("Mains voltage can kill");
});

test("pages print at real size", async ({ page, browserName }) => {
  await openBoard(page);
  await panel(page).getByRole("button", { name: "Route the rest" }).click();
  await page.evaluate(() => (window.print = () => {}));
  await panel(page).getByRole("button", { name: "Print 1:1" }).click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".app")).toBeHidden();
  const print = page.locator(".board-print");
  await expect(print.locator("section")).toHaveCount(3);
  // ten holes are 25.4 mm: 96 px of CSS
  const ten = await print.locator("section svg > g").first().evaluate((g) => {
    const m = (g as SVGGElement).getScreenCTM()!;
    return Math.hypot(m.a, m.b) * 10;
  });
  expect(ten).toBeCloseTo(96, 1);
  // the solder side is mirrored on paper, to match the board turned over, unless that is turned off
  const across = (i: number) => print.locator("section svg > g").nth(i).evaluate((g) => Math.sign((g as SVGGElement).getScreenCTM()!.a));
  expect(await across(0)).toBe(1);
  expect(await across(1)).toBe(-1);
  await expect(print).toContainText("Mirrored");
  if (process.env.BOARD_SHOTS && browserName === "chromium") await page.pdf({ path: `${process.env.BOARD_SHOTS}/board.pdf`, format: "A4" });
  await page.emulateMedia({ media: "screen" });
  await panel(page).getByLabel("Mirror the solder side in print").uncheck();
  expect(await across(1)).toBe(1);
  await expect(print).toContainText("Seen through the board");
  await page.waitForTimeout(600);
  await page.reload();
  await page.getByRole("button", { name: "Perfboard" }).click();
  await expect(panel(page).getByLabel("Mirror the solder side in print")).not.toBeChecked();
});

test("works on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openBoard(page);
  await expect(page.locator("svg.board-svg")).toBeInViewport();
  await page.getByRole("button", { name: "Properties and simulation settings" }).click();
  await panel(page).getByRole("button", { name: "Route the rest" }).click();
  await expect(status(page)).toContainText("15 of 15");
  if (process.env.BOARD_SHOTS) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/phone-panel.png` });
    await page.getByRole("button", { name: "Close panel" }).click();
    await page.keyboard.press("Shift+T");
    await page.keyboard.press("Shift+T");
    await page.waitForTimeout(2900);
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/phone-dark.png` });
  }
});

test("plug a circuit together on a breadboard", async ({ page }) => {
  await openBoard(page);
  await page.getByRole("radio", { name: "Breadboard" }).click();
  await expect(page.getByLabel("Breadboard editor")).toBeVisible();
  // no solder, so no solder side and no traces
  await expect(page.getByRole("radio", { name: "Solder side" })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Trace", exact: true })).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Route the rest" }).click();
  await expect(status(page)).toContainText("15 of 15 connections made");
  const jumpers = await links(page).count();
  expect(jumpers).toBeGreaterThan(3);
  await panel(page).getByText("Wire to cut").click();
  await expect(panel(page).locator(".board-cuts li").first()).toContainText(/mm, (red|black|blue|green)/);

  // one jumper in another colour
  await links(page).first().click({ force: true });
  await panel(page).getByRole("radio", { name: "yellow" }).click();
  await expect(panel(page).getByRole("radio", { name: "yellow" })).toBeChecked();

  // the perfboard is a layout of its own
  await page.getByRole("radio", { name: "Perfboard" }).click();
  await expect(links(page)).toHaveCount(0);
  await page.getByRole("radio", { name: "Breadboard" }).click();
  await expect(links(page)).toHaveCount(jumpers);
  await page.waitForTimeout(700);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("mackdin:autosave")!).circuit);
  expect(saved.perfboard).toBeUndefined();
  expect(saved.breadboard.links.map((l: { color?: string }) => l.color)).toContain("yellow");
});

test("an embedded circuit shows its layouts, to look at only", async ({ page }) => {
  await openBoard(page);
  await page.getByRole("radio", { name: "Breadboard" }).click();
  await panel(page).getByRole("button", { name: "Route the rest" }).click();
  await expect(status(page)).toContainText("15 of 15");
  await expect(panel(page).getByRole("note", { name: "Disclaimer" })).toContainText("at your own risk");
  await page.waitForTimeout(700);
  const circuit = await page.evaluate(() => JSON.parse(localStorage.getItem("mackdin:autosave")!).circuit);
  await page.route("**/api/shares/ab3dEf9h*", (r) => r.fulfill({ json: { id: "ab3dEf9h", title: circuit.title, circuit } }));

  await page.goto("/e/ab3dEf9h?view=breadboard");
  await expect(page.getByLabel("Breadboard editor")).toBeVisible();
  await expect(status(page)).toContainText("15 of 15 connections made");
  const view = page.getByRole("radiogroup", { name: "View" });
  // only the layouts it has
  await expect(view.getByRole("radio")).toHaveText(["Schematic", "Breadboard"]);
  await expect(page.getByRole("radiogroup", { name: "Board tool" })).toHaveCount(0);
  const count = await links(page).count();
  await links(page).first().click({ force: true });
  await page.keyboard.press("Delete");
  await expect(links(page)).toHaveCount(count);

  // Reset keeps the view; the schematic is one click away
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByLabel("Breadboard editor")).toBeVisible();
  await view.getByRole("radio", { name: "Schematic" }).click();
  await expect(page.locator("svg.canvas")).toBeVisible();
  await expect(page.locator("svg.board-svg")).toHaveCount(0);
});

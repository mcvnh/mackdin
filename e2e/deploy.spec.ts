import { expect, test, type Page } from "@playwright/test";

/** Answers the first `times` requests for such a file as the Worker does for one that isn't there. */
async function missing(page: Page, file: RegExp, times: number) {
  const asked = { n: 0 };
  await page.route(file, (route) => (asked.n++ < times ? route.fulfill({ status: 404, contentType: "text/plain", headers: { "cache-control": "no-store" }, body: "Not found." }) : route.continue()));
  return asked;
}

for (const [what, file] of [["script", /\/assets\/index-[^/]+\.js$/], ["stylesheet", /\/assets\/index-[^/]+\.css$/]] as const)
  test(`a page whose ${what} is missing during a release loads by itself a moment later`, async ({ page }) => {
    // the page's own request, and the one that looks again
    await missing(page, file, 2);
    await page.goto("/app?example=rc-lowpass#kept");
    await expect(page.locator('g.part[data-part="resistor"]')).toBeVisible();
    await expect(page.locator("body")).not.toHaveCSS("font-family", /^("?Times|serif)/);
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("mackdin:reloads")).catch(() => "reloading")).toBeNull();
  });

test("a file that stays missing ends in a message, not in reloading for ever", async ({ page }) => {
  const asked = await missing(page, /\/assets\/index-[^/]+\.js$/, 99);
  let loads = 0;
  page.on("framenavigated", () => loads++);
  await page.goto("/app");
  const box = page.getByRole("alert").filter({ hasText: "didn’t load" });
  await expect(box).toBeVisible();
  expect(loads).toBe(4);
  // four pages, and a second look before each of the three reloads
  expect(asked.n).toBe(7);
});

test("a part of the app that is gone after a release says to reload, and leaves the board alone", async ({ page }) => {
  await missing(page, /\/assets\/openai-[^/]+\.js$/, 9);
  await page.goto("/app");
  await page.waitForLoadState("load");
  await page.evaluate(() => window.dispatchEvent(new Event("vite:preloadError", { cancelable: true })));
  await expect(page.locator(".toast")).toContainText("was updated while this page was open");
});

/** Opens the ESP32's code with a double-click, as people do. */
async function openCode(page: Page) {
  await page.goto("/app?example=esp32-blink");
  const board = page.locator('g.part[data-part="esp32"]');
  await board.waitFor();
  const q = (await board.boundingBox())!;
  await page.mouse.dblclick(q.x + q.width / 2, q.y + q.height / 2);
  return board;
}

test("the code panel opens by itself when its file is missing for a moment", async ({ page }) => {
  const asked = await missing(page, /\/assets\/CodePanel-[^/]+\.js/, 1);
  await openCode(page);
  await expect(page.getByRole("button", { name: "Run code" })).toBeVisible();
  expect(asked.n).toBeGreaterThan(1);
  await expect(page.locator(".toast")).toHaveCount(0);
});

for (const [what, file] of [["code panel", /\/assets\/CodePanel-[^/]+\.js/], ["breadboard", /\/assets\/BoardView-[^/]+\.js/]] as const)
  test(`a ${what} that stays missing says so in its place, and the editor stays`, async ({ page }) => {
    await missing(page, file, 99);
    const board = await openCode(page);
    if (what === "breadboard") await page.getByRole("button", { name: "Perfboard" }).click();
    // the board's side panel needs the same file, and says so too
    const box = page.getByRole("alert").filter({ hasText: "didn't load" }).first();
    await expect(box).toBeVisible();
    await expect(box).toContainText("Your circuit hasn't changed");
    await expect(board).toBeAttached();
    await expect(page.getByRole("button", { name: "Duplicate to edit" }).first()).toBeAttached();
  });

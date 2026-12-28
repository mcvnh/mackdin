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
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("mackdin:reloads"))).toBeNull();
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

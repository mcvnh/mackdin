import { expect, test } from "@playwright/test";

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the home page has its text, styles and links", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Build a circuit.");
    await expect(page.getByRole("link", { name: "Start building" })).toHaveAttribute("href", "/app");
    await expect(page.locator("#examples")).toBeVisible();
    await expect(page.getByText("Start a circuit")).toHaveCount(0);
    expect(await page.locator(".landing").evaluate((e) => getComputedStyle(e).fontFamily)).not.toMatch(/^"?Times/);
  });
});

test("the app takes the home page over, and the editor never shows it", async ({ page }) => {
  // hold the app back, to see what is there before it
  let go = () => {};
  const held = new Promise<void>((r) => (go = r));
  await page.route(/\/assets\/index-.*\.js/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/app", { waitUntil: "commit" });
  await expect(page.locator("#home-html")).toBeHidden();
  await page.goto("/#c=x", { waitUntil: "commit" });
  await page.reload({ waitUntil: "commit" });
  await expect(page.locator("#home-html")).toBeHidden();
  await page.goto("/?", { waitUntil: "commit" });
  await expect(page.locator("#home-html h1")).toBeVisible();
  const before = await page.locator("h1").boundingBox();
  go();
  await expect(page.locator("#home-html")).toHaveCount(0);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator(".lp-engine.ready")).toBeVisible({ timeout: 30_000 });
  const after = await page.locator("h1").boundingBox();
  // nothing jumps
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
});

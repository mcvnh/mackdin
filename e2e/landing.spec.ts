import { expect, test } from "@playwright/test";

test("the home page is the landing page, with a live demo that opens in the editor", async ({ page }) => {
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Build a circuit.");
  const demo = page.locator(".lp-demo-frame");
  await expect(demo.locator("g.part")).not.toHaveCount(0);
  await expect(page.locator(".lp-engine")).toHaveText("Simulator ready");

  // a transient example runs by itself and shows its plot
  await page.getByRole("tab", { name: "555 blinker" }).click();
  await expect(demo.locator(".tabs-right")).toContainText("Transient");

  // any gallery example can be tried in the demo
  await page.getByRole("button", { name: "Try RC low-pass filter in the demo" }).click();
  await expect(page.getByRole("tab", { name: "RC filter" })).toHaveAttribute("aria-selected", "true");

  await demo.getByRole("link", { name: /Open in editor/ }).click();
  await expect(page).toHaveURL(/\/c\/[\w-]+$/);
  await expect(page.getByTestId("canvas")).toBeVisible();
  await expect(page.locator(".title-box")).toContainText("RC low-pass filter");
});

test("old links to the editor at / still open it", async ({ page }) => {
  await page.goto("/#/parts/resistor");
  await expect(page.getByTestId("canvas")).toBeVisible();
});

test("the home page leads to the help center", async ({ page }) => {
  await page.goto("/");
  await page.locator("#help").getByRole("link", { name: "Getting started" }).click();
  await expect(page).toHaveURL(/\/help\/getting-started$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Getting started");
  await page.getByRole("navigation", { name: "Help articles" }).getByRole("link", { name: "Glossary" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Glossary");
  await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Help" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("help center");
});

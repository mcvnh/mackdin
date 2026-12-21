/**
 * Takes the README screenshot (docs/screenshot.png): the windscreen wipers example, its transient
 * run paused mid-wipe in playback, with current flow on.
 *
 *   node scripts/screenshot.mjs [url]     (default http://localhost:5173/app; start `pnpm dev` first)
 */
import { chromium } from "@playwright/test";

const url = process.argv[2] ?? "http://localhost:5173/app";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "light" });
await page.goto(url);
await page.evaluate(() => {
  localStorage.setItem("opencircuit:flow", "conventional");
  localStorage.setItem("opencircuit:bottomH", "300");
});
await page.reload();

await page.getByRole("button", { name: "Examples" }).click();
await page.getByRole("searchbox", { name: "Search examples" }).fill("wiper");
await page.keyboard.press("Enter");
await page.getByRole("button", { name: "Run simulation" }).click();
const play = page.getByRole("button", { name: "Play back on the schematic" });
await play.waitFor();
// let the live re-run that follows opening the example settle first
await page.waitForTimeout(1500);
// 2.2 s into the 8 s run: the wash has stopped and the blades are on their second sweep
// (React listens for input events, so set the slider the way a drag would)
await page.getByLabel("Playback time").evaluate((el) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "275");
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
await page.mouse.move(0, 0);
await page.waitForTimeout(800);
await page.screenshot({ path: new URL("../docs/screenshot.png", import.meta.url).pathname });
await browser.close();
console.log("wrote docs/screenshot.png");

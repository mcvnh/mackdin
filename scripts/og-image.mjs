/**
 * Regenerates public/og-image.png, the 1200×630 picture shown when the site is linked in chats and on
 * social sites. It photographs the landing page's live demo (a real simulation) and sets it in a card.
 * Also public/apple-touch-icon.png, the logo at 180×180 for phones' home screens.
 *
 *   node scripts/og-image.mjs [url]     (default http://localhost:5173/; start `pnpm dev` first)
 */
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const url = process.argv[2] ?? "http://localhost:5173/";
const out = new URL("../public/og-image.png", import.meta.url).pathname;
const logo = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 640, height: 700 }, deviceScaleFactor: 2 });
await page.addInitScript(() => localStorage.setItem("mackdin:theme", "light"));
await page.goto(url);
await page.locator(".lp-engine.ready").waitFor({ state: "attached", timeout: 60_000 });
// the LED lit by a live simulation; the narrow window makes the whole circuit fit the shot
await page.waitForTimeout(800);
await page.getByRole("button", { name: "Fit to view" }).click();
await page.waitForTimeout(200);
const shot = (await page.locator(".lp-demo-frame .stage").screenshot()).toString("base64");

// the card itself at exactly 1200×630 (the demo shot above is 2× so it stays sharp when scaled down)
const card = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await card.setContent(`<!doctype html>
<html><head><style>
  * { box-sizing: border-box; margin: 0; }
  body {
    width: 1200px; height: 630px; overflow: hidden; position: relative;
    font-family: Inter, -apple-system, "Segoe UI", system-ui, sans-serif; color: #16191f;
    background: radial-gradient(900px 500px at 15% -10%, #ccfbf1, transparent 70%), #f7f8fa;
  }
  .text { position: absolute; left: 64px; top: 0; bottom: 0; width: 540px; display: flex; flex-direction: column; justify-content: center; }
  .brand { display: flex; align-items: center; gap: 14px; font-size: 30px; font-weight: 800; letter-spacing: -0.02em; }
  .brand svg { width: 52px; height: 52px; }
  h1 { margin-top: 40px; font-size: 54px; line-height: 1.05; font-weight: 800; letter-spacing: -0.03em; }
  h1 span { color: #0f766e; }
  p { margin-top: 24px; font-size: 24px; line-height: 1.4; color: #4b5563; }
  .pill { margin-top: 32px; align-self: flex-start; padding: 8px 18px; border-radius: 999px; background: #0f766e; color: #fff; font-size: 20px; font-weight: 700; }
  .shot {
    position: absolute; left: 630px; top: 105px; width: 540px; height: 420px;
    border-radius: 18px; border: 1px solid #e3e6eb; background: #fbfcfd; overflow: hidden;
    box-shadow: 0 30px 70px -20px rgb(15 118 110 / 0.45);
  }
  .shot img { width: 100%; height: 100%; object-fit: contain; }
</style></head><body>
  <div class="text">
    <div class="brand">${logo.replace(/<\?xml[^>]*>/, "")}<span>MackDin</span></div>
    <h1>Build a circuit.<br><span>Watch it come alive.</span></h1>
    <p>A free circuit simulator with a real SPICE engine, right in your browser.</p>
    <div class="pill">No install · no account</div>
  </div>
  <div class="shot"><img src="data:image/png;base64,${shot}"></div>
</body></html>`);
await card.screenshot({ path: out });

const iconOut = new URL("../public/apple-touch-icon.png", import.meta.url).pathname;
const icon = await browser.newPage({ viewport: { width: 180, height: 180 }, deviceScaleFactor: 1 });
// full-bleed square: iOS rounds the corners itself
await icon.setContent(`<body style="margin:0">${logo.replace('rx="7"', 'rx="0"').replace("<svg ", '<svg width="180" height="180" ')}</body>`);
await icon.screenshot({ path: iconOut });
await browser.close();
console.log(`wrote ${out} and ${iconOut}`);

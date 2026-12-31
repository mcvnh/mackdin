import { EXAMPLE_COUNT } from "./counts";
import { expect, test } from "@playwright/test";
import lz from "lz-string";

test("the home page is the landing page, with a live demo that opens in the editor", async ({ page }) => {
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Build a circuit.");
  const demo = page.locator(".lp-demo-frame");
  await expect(demo.locator("g.part")).not.toHaveCount(0);
  await expect(page.locator(".lp-engine")).toHaveText("Simulator ready");

  // a live circuit needs no results panel; any gallery example can be tried in the demo, and one with a
  // transient runs by itself and shows its plot
  await expect(demo.locator(".bottom")).toHaveCount(0);
  await page.getByRole("button", { name: "Try RC low-pass filter in the demo" }).click();
  await expect(page.getByRole("tab", { name: "RC low-pass filter" })).toHaveAttribute("aria-selected", "true");
  await expect(demo.locator(".tabs-right")).toContainText("Transient");
  await expect(demo.getByRole("button", { name: "Play back on the schematic" })).toBeVisible();

  // so does one with a frequency response
  await page.getByRole("button", { name: "Try Series RLC resonance in the demo" }).click();
  await expect(demo.locator(".tabs-right")).toContainText("AC");
  await expect(demo.locator(".plots canvas").first()).toBeVisible();
  await page.getByRole("button", { name: "Try RC low-pass filter in the demo" }).click();

  await demo.getByRole("link", { name: /Open in editor/ }).click();
  await expect(page).toHaveURL(/\/app\?example=rc-lowpass$/);
  await expect(page.getByTestId("canvas")).toBeVisible();
  await expect(page.locator(".title-box")).toContainText("RC low-pass filter");
  await page.getByRole("button", { name: "Duplicate to edit" }).first().click();
  await expect(page).toHaveURL(/\/c\/[\w-]+$/);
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

test("the home page shows the ESP32 at work, and leads to its guide and a program to try", async ({ page, request }) => {
  await page.goto("/");
  const program = page.locator("#program");
  await expect(program.getByRole("heading", { level: 2 })).toContainText("ESP32");
  const src = await program.locator("video").getAttribute("src");
  expect((await request.head(src!)).headers()["content-type"]).toContain("video/mp4");
  const data = JSON.parse(await page.locator('script[type="application/ld+json"]').innerText())["@graph"];
  const video = data.find((d: { contentUrl?: string }) => d.contentUrl?.endsWith(src!));
  expect((await request.head(new URL(video.thumbnailUrl).pathname)).headers()["content-type"]).toContain("image/jpeg");
  await expect(program.getByRole("link", { name: "Try it with a button and an LED" })).toHaveAttribute("href", "/app?example=esp32-button");
  await program.getByRole("link", { name: "What works, and how to start" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/help\/code/);
});

test("the home page shows the board layouts, and leads to their guides and a circuit to try", async ({ page, request }) => {
  await page.goto("/");
  const build = page.locator("#build");
  await expect(build.getByRole("heading", { level: 2 })).toContainText("breadboard or perfboard");
  // the recording is there, and described to search engines
  const src = await build.locator("video").getAttribute("src");
  expect((await request.head(src!)).headers()["content-type"]).toContain("video/mp4");
  const data = JSON.parse(await page.locator('script[type="application/ld+json"]').innerText())["@graph"];
  const video = data.find((d: { contentUrl?: string }) => d.contentUrl?.endsWith(src!));
  expect((await request.head(new URL(video.thumbnailUrl).pathname)).headers()["content-type"]).toContain("image/jpeg");

  await expect(build.getByRole("link", { name: "Try it with the 555 blinker" })).toHaveAttribute("href", "/app?example=555-blinker");
  await build.getByRole("link", { name: "How to lay out a breadboard" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/lay out a circuit on a breadboard/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /^Turn a schematic into a breadboard layout/);
});

test("help search leads from an error message to its answer", async ({ page }) => {
  await page.goto("/help/getting-started");
  await page.keyboard.press("/");
  const search = page.getByRole("dialog", { name: "Search help" });
  await search.getByRole("combobox").fill("no ground");
  await expect(search.getByRole("option").first()).toContainText("Press G and place a ground symbol");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/help\/troubleshooting#no-ground$/);
  await expect(page.getByRole("row", { name: /^No ground Press/ })).toBeInViewport();
});

test("on a phone, the help menu opens over the article", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/help/results");
  const menu = page.getByRole("navigation", { name: "Help articles" });
  await expect(menu).toBeHidden();
  await page.getByRole("button", { name: "All articles" }).click();
  await menu.getByRole("link", { name: "Saving circuits" }).click();
  await expect(page).toHaveURL(/\/help\/saving$/);
});

test("the fuse demo blows its fuse, and it can be replaced", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Blow a fuse" }).click();
  const demo = page.locator(".lp-demo-frame");
  const part = (type: string) => demo.locator(`g.part[data-part="${type}"]`);
  const lamps = demo.locator(".led-glow");
  // the mouse goes by position: bring the demo on screen first, without the page's smooth scrolling
  await demo.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const dblclick = async (type: string) => {
    const b = (await part(type).boundingBox())!;
    await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
  };
  await expect(lamps).toHaveCount(2);

  await dblclick("switch");
  await expect(page.locator(".lp-toast")).toContainText("F1 blew");
  await expect(part("fuse")).toContainText("blown");
  await expect(lamps).toHaveCount(0);

  await dblclick("switch");
  await expect(part("switch")).toContainText("open");
  await dblclick("fuse");
  await expect(part("fuse")).not.toContainText("blown");
  await expect(lamps).toHaveCount(2);
});

test("the feature video is on the first screen, silent until asked", async ({ page, request }) => {
  await page.goto("/");
  const video = page.locator(".lp-hero video");
  await expect(video).toBeInViewport({ ratio: 0.95 });
  await expect(video).toHaveJSProperty("muted", true);
  const src = (await video.getAttribute("src"))!;
  expect((await request.head(src)).headers()["content-type"]).toContain("video/mp4");
  const data = JSON.parse(await page.locator('script[type="application/ld+json"]').innerText())["@graph"];
  const described = data.find((d: { contentUrl?: string }) => d.contentUrl?.endsWith(src));
  expect((await request.head(new URL(described.thumbnailUrl).pathname)).headers()["content-type"]).toContain("image/jpeg");
  await page.getByRole("button", { name: "Watch with sound (1 min)" }).click();
  await expect(video).toHaveJSProperty("muted", false);
  await expect(page.getByRole("button", { name: "Play from the start" })).toBeVisible();
});

test("the demo's tabs work from the keyboard", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "LED and switch" }).focus();
  await page.keyboard.press("ArrowRight");
  const fuse = page.getByRole("tab", { name: "Blow a fuse" });
  await expect(fuse).toBeFocused();
  await expect(fuse).toHaveAttribute("aria-selected", "true");
});

test("the gallery starts short, shows the rest on request, and filters", async ({ page }) => {
  await page.goto("/");
  const cards = page.locator(".lp-card");
  await expect(cards).toHaveCount(8);
  await page.getByRole("button", { name: /^Show all \d+ examples$/ }).click();
  await expect(cards).toHaveCount(EXAMPLE_COUNT);
  await expect(page.locator(".lp-card-preview").nth(8)).toBeFocused();
  await page.getByRole("button", { name: "Sensors", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Night light (LDR)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "RC low-pass filter" })).toHaveCount(0);
});

test("a returning visitor is offered their own board by name", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Start building" })).toBeVisible();
  await page.goto("/app?example=led-switch");
  await expect(page.locator(".title-box")).toContainText("LED with a switch");
  await page.getByRole("button", { name: "Duplicate to edit" }).first().click();
  await page.waitForTimeout(600); // autosave is batched
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Continue “LED with a switch”" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start building" })).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("the menu reaches every section, and nothing is wider than the screen", async ({ page }) => {
    await page.goto("/");
    const landing = page.locator(".landing");
    const spill = () => landing.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(await spill()).toBe(0);
    // nor on a narrower phone whose system font is a wide one
    await page.setViewportSize({ width: 360, height: 812 });
    await page.addStyleTag({ content: ":root, body, .landing { font-family: Verdana, 'DejaVu Sans', sans-serif !important }" });
    await expect.poll(spill).toBe(0);
    const menu = page.getByRole("button", { name: "Menu" });
    await menu.tap();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await menu.tap();
    await page.locator("#lp-menu").getByRole("link", { name: "Examples" }).tap();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#examples h2")).toBeInViewport();
  });

  test("swiping up on the circuit scrolls the page, and double-tapping works its switch", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "only Chromium can be sent touch gestures by a test");
    await page.goto("/");
    await expect(page.locator(".lp-hint")).toContainText("Double-tap");
    const landing = page.locator(".landing");
    await landing.evaluate((el) => {
      el.style.scrollBehavior = "auto";
      document.querySelector("#demo")!.scrollIntoView();
    });
    await expect(page.locator(".led-glow")).toHaveCount(1);
    const sw = (await page.locator('.lp-demo-frame g.part[data-part="switch"]').boundingBox())!;
    const [x, y] = [sw.x + sw.width / 2, sw.y + sw.height / 2];
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    await expect(page.locator(".led-glow")).toHaveCount(0);

    const before = await landing.evaluate((el) => el.scrollTop);
    const cdp = await page.context().newCDPSession(page);
    const stage = (await page.locator(".lp-demo-frame .stage").boundingBox())!;
    // a finger's own movements: Chromium's ready-made scroll gesture didn't move the page on GitHub's Linux machines
    const finger = (type: "touchStart" | "touchMove" | "touchEnd", dy = 0) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: stage.x + 40, y: stage.y + stage.height - 40 - dy }] });
    await finger("touchStart");
    for (let dy = 10; dy <= 200; dy += 10) await finger("touchMove", dy);
    await finger("touchEnd");
    // the page may hear of the scroll a few frames after the gesture ends
    await expect.poll(() => landing.evaluate((el) => el.scrollTop)).toBeGreaterThan(before + 100);
  });
});

test("the closing section draws its circuit once it's in view, and opens the editor", async ({ page }) => {
  await page.goto("/");
  const finale = page.locator(".lp-final");
  await expect(finale).not.toHaveClass(/drawn/);
  await finale.scrollIntoViewIfNeeded();
  await expect(finale).toHaveClass(/drawn/);
  await expect(finale.locator(".lp-sk-glow")).toHaveCSS("opacity", "1");
  await finale.getByRole("link", { name: "Open the editor" }).click();
  await expect(page.getByTestId("canvas")).toBeVisible();
});

test("the home page leads to the blog, on a phone too", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/");
  await page.getByRole("button", { name: "Menu" }).click();
  await page.locator("#lp-menu").getByRole("link", { name: "Blog" }).click();
  await expect(page).toHaveURL(/\/blog\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Circuits, step by step");
});

test("a blog post's circuit runs from its address alone, and opens in the editor", async ({ page }) => {
  // the same link for every board: what a post holds in its circuit files
  const circuit = { t: "Divider", p: [["vdc", "V1", 0, 100, 0, 0, { V: "5" }], ["resistor", "R1", 60, 0, 0, 0, { R: "1k" }], ["resistor", "R2", 120, 100, 1, 0, { R: "2k" }], ["ground", "GND1", 0, 180, 0, 0, {}]], w: [[0, 70, 0, 0, 30, 0], [90, 0, 120, 0, 120, 70], [120, 130, 120, 160, 0, 160], [0, 130, 0, 180]], a: { kind: "tran", tran: { step: "10u", stop: "1m", start: "0" } } };
  await page.goto(`/e/link#c=${lz.compressToEncodedURIComponent(JSON.stringify(circuit))}`);
  await expect(page.locator(".embed-title")).toHaveText("Divider");
  await expect(page.locator(".bottom .pill")).toContainText("Done");
  await expect(page.locator(".plots canvas").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^Open in MackDin/ }).last()).toHaveAttribute("href", /\/app#c=/);
  await page.goto("/e/link");
  await expect(page.locator(".embed-msg")).toContainText("incomplete");
});

test("the help center, the blog and the legal pages end with the home page's footer", async ({ page }) => {
  const footer = async (path: string) => {
    await page.goto(path);
    const f = page.getByRole("contentinfo");
    return { text: await f.locator(":scope > *").allInnerTexts(), links: await f.getByRole("link").evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).href)) };
  };
  const home = await footer("/");
  expect(home.links.length).toBeGreaterThan(4);
  for (const path of ["/help/", "/help/results", "/blog/", "/privacy", "/terms"]) {
    const { text, links } = await footer(path);
    expect(links, path).toEqual(home.links);
    expect(text.join(" ").replace(/\s+/g, " "), path).toBe(home.text.join(" ").replace(/\s+/g, " "));
  }
});

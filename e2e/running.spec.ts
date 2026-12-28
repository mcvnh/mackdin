import lz from "lz-string";
import { expect, test, type Locator, type Page } from "@playwright/test";

/** Open an example and let it run in time. */
async function run(page: Page, id: string) {
  await page.goto(`/app?example=${id}`);
  await expect(page.locator('[data-testid="canvas"] .part').first()).toBeVisible();
  // the link on the board, or the simulation panel for a circuit without waves
  await page.getByRole("button", { name: "Run live" }).or(page.getByRole("radio", { name: "Running" })).filter({ visible: true }).first().click();
  await expect(clock(page)).toContainText("t =");
}
const clock = (page: Page) => page.getByTestId("run-clock");
const controls = (page: Page) => page.getByRole("group", { name: "Running simulation" });

/** Double-click a switch on its lever. */
async function flip(page: Page, type: string) {
  const b = (await page.locator(`g.part[data-part="${type}"]`).first().boundingBox())!;
  await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
}

test("a blinker blinks on the board and draws on the scope, and pause holds both", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await run(page, "555-blinker");
  const glow = page.locator('g.part[data-part="led"] .led-glow');
  await expect(glow).toHaveCount(1);
  await expect(glow).toHaveCount(0);
  await expect(glow).toHaveCount(1);

  await page.getByRole("tab", { name: "Scope" }).click();
  await expect(page.getByTestId("scope").locator("canvas")).toBeVisible();
  await expect(page.getByTestId("scope").getByRole("button", { name: "out", exact: true })).toHaveAttribute("aria-pressed", "true");

  await controls(page).getByRole("button", { name: "Pause" }).click();
  const t = await clock(page).textContent();
  await page.waitForTimeout(500);
  await expect(clock(page)).toHaveText(t!);
  await controls(page).getByRole("button", { name: "Go on" }).click();
  await expect(clock(page)).not.toHaveText(t!);

  await controls(page).getByRole("button", { name: "Steady" }).click();
  await expect(controls(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a fuse blows in its own time while running", async ({ page }, info) => {
  // it failed once in Firefox with the lamps still lit, and never again: if it does, keep what the page said
  const seen: string[] = [];
  page.on("console", (m) => seen.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => seen.push(`error: ${e.message}`));
  await run(page, "lamps-fuse");
  const lamps = page.locator('g.part[data-part="lamp"] .led-glow');
  await expect(lamps).toHaveCount(2);
  await flip(page, "switch");
  await expect(lamps).toHaveCount(3);
  await expect(page.locator(".toast")).toContainText("F1 blew");
  await expect(lamps).toHaveCount(0).catch(async (e) => {
    const t = [];
    for (let k = 0; k < 5; k++, await page.waitForTimeout(300)) t.push(await clock(page).textContent());
    await info.attach("what the page said", { body: [`clock: ${t.join(" | ")}`, `controls: ${await controls(page).innerText()}`, `toast: ${await page.locator(".toast").allInnerTexts()}`, ...seen].join("\n"), contentType: "text/plain" });
    throw e;
  });
  await expect(controls(page)).toBeVisible();
});

test("running an analysis pauses, and shows its results", async ({ page }) => {
  await run(page, "rc-lowpass");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(controls(page).getByRole("button", { name: "Go on" })).toBeVisible();
  await expect(page.getByTestId("scope")).toHaveCount(0);
  await expect(page.locator("section.bottom")).toContainText("Done");
});

test.describe("on a phone, with reduced motion", () => {
  test.use({ viewport: { width: 390, height: 800 }, contextOptions: { reducedMotion: "reduce" } });
  test("the controls fit and the clock goes on", async ({ page }) => {
    await run(page, "dc-motor");
    const b = (await controls(page).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    const t = await clock(page).textContent();
    await expect(clock(page)).not.toHaveText(t!);
  });
});

const circuit = { t: "RC", p: [["vsin", "V1", 0, 100, 0, 0, { amp: "5", freq: "1k" }], ["resistor", "R1", 60, 0, 0, 0, { R: "1k" }], ["capacitor", "C1", 120, 100, 1, 0, { C: "100n" }], ["ground", "GND1", 0, 180, 0, 0, {}]], w: [[0, 70, 0, 0, 30, 0], [90, 0, 120, 0, 120, 70], [120, 130, 120, 160, 0, 160], [0, 130, 0, 180]], a: { kind: "tran", tran: { step: "10u", stop: "5m", start: "0" } } };
const EMBED = `/e/link#c=${lz.compressToEncodedURIComponent(JSON.stringify(circuit))}`;

test("an embedded circuit can run too", async ({ page }) => {
  await page.goto(EMBED);
  await page.getByRole("button", { name: "Run live" }).click();
  await expect(clock(page)).toContainText("t =");
  await expect(page.getByTestId("scope").locator("canvas")).toBeVisible();
});

test("scrolling over an embedded circuit scrolls the page it is in, running or not", async ({ page, baseURL }) => {
  await page.goto("/help/");
  await page.setContent(`<body style="margin:0;height:4000px"><iframe src="${baseURL}${EMBED}" style="display:block;margin-top:200px;width:720px;height:480px;border:0"></iframe></body>`);
  const embed = page.frameLocator("iframe");
  const part = embed.locator('g.part[data-part="resistor"]');
  const inFrame = async () => (await part.boundingBox())!.y - (await page.locator("iframe").boundingBox())!.y;
  const top = () => page.evaluate(() => scrollY);
  const scrollOver = async (over: Locator) => {
    await page.evaluate(() => scrollTo(0, 0));
    const [was, b] = [await inFrame(), (await over.boundingBox())!];
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.wheel(0, 150);
    await expect.poll(top).toBeGreaterThan(100);
    expect(Math.abs((await inFrame()) - was)).toBeLessThan(2);
  };
  await expect(embed.locator(".bottom")).toContainText("Done");
  await scrollOver(embed.getByTestId("canvas"));
  await embed.getByRole("button", { name: "Run live" }).click();
  await expect(embed.getByTestId("scope")).toBeVisible();
  await scrollOver(embed.getByTestId("canvas"));
  await scrollOver(embed.getByTestId("scope"));
});

test("an embed has the Actions panel, folded each time it opens", async ({ page, baseURL }) => {
  const c = { t: "S", p: [["vdc", "V1", 0, 100, 0, 0, {}], ["switch", "S1", 60, 0, 0, 0, {}], ["resistor", "R1", 120, 100, 1, 0, {}], ["ground", "GND1", 0, 180, 0, 0, {}]], w: [[0, 70, 0, 0, 30, 0], [90, 0, 120, 0, 120, 70], [120, 130, 120, 160, 0, 160], [0, 130, 0, 180]], a: { kind: "op" } };
  const url = `${baseURL}/e/link#c=${lz.compressToEncodedURIComponent(JSON.stringify(c))}`;
  const load = async () => {
    await page.goto("/help/");
    await page.setContent(`<body style="margin:0"><iframe src="${url}" style="width:720px;height:480px;border:0"></iframe></body>`);
  };
  await load();
  const embed = page.frameLocator("iframe");
  const panel = embed.getByRole("region", { name: "Actions" });
  const open = embed.getByRole("button", { name: "Actions", exact: true });
  await expect(open).toBeVisible();
  await expect(panel).toHaveCount(0);
  await open.click();
  const s1 = panel.getByRole("button", { name: /^S1/ });
  await expect(s1).toContainText("Close");
  await s1.click();
  await expect(s1).toContainText("Open");
  await page.keyboard.press("1");
  await expect(s1).toContainText("Close");
  await load();
  await expect(open).toBeVisible();
  await expect(panel).toHaveCount(0);
});

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";

const state = (page: Page) => page.getByTestId("code-state");
const output = (page: Page) => page.getByRole("log", { name: "Output" });
const clock = (page: Page) => page.getByTestId("run-clock");
/** Simulated seconds, from "t = 1.25 s" or "t = 250 ms". */
const seconds = async (page: Page) => {
  const [, n, u] = /t = ([\d.]+) ([mµ]?)s/.exec((await clock(page).textContent())!) ?? [];
  return Number(n) * (u === "m" ? 1e-3 : u ? 1e-6 : 1);
};

/** Open an example with a board, and its code by a double-click on the board. */
async function open(page: Page, id: string, edit = false) {
  await page.goto(`/app?example=${id}`);
  const board = page.locator('g.part[data-part="esp32"]');
  await expect(board).toBeVisible();
  if (edit) await page.getByRole("button", { name: "Duplicate to edit" }).first().click();
  await expect(async () => {
    const b = (await board.boundingBox())!;
    await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.getByRole("tab", { name: "Code" })).toHaveAttribute("aria-selected", "true", { timeout: 1000 });
  }).toPass();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
}

async function write(page: Page, code: string) {
  await page.getByLabel("Code", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  // as one insertion: typing would indent and complete by itself
  await page.keyboard.insertText(code);
}
const run = (page: Page) => page.getByRole("button", { name: "Run code" }).click();

test("a program blinks an LED in real time, and Stop ends it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, "esp32-blink");
  await run(page);
  await expect(state(page)).toHaveText("Running");
  const glow = page.locator('g.part[data-part="led"] .led-glow');
  await expect(glow).toHaveCount(1);
  await expect(glow).toHaveCount(0);
  await expect(glow).toHaveCount(1);
  const [t0, w0] = [await seconds(page), Date.now()];
  await page.waitForTimeout(2000);
  const speed = ((await seconds(page)) - t0) / ((Date.now() - w0) / 1000);
  expect(speed).toBeGreaterThan(0.8);
  expect(speed).toBeLessThan(1.2);

  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(state(page)).toHaveText("Not running");
  // the circuit goes on without it
  const t = await clock(page).textContent();
  await expect(clock(page)).not.toHaveText(t!);
  expect(errors).toEqual([]);
});

test("a button pressed on the schematic reaches the program", async ({ page }) => {
  await open(page, "esp32-button");
  await run(page);
  await expect(state(page)).toHaveText("Running");
  await expect(clock(page)).toContainText("t =");
  const glow = page.locator('g.part[data-part="led"] .led-glow');
  const press = page.locator(".act-row", { hasText: "SW1" });
  const box = (await press.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 10);
  for (const [lit, says] of [[1, "on"], [0, "off"]] as const) {
    await page.mouse.down();
    await expect(output(page).locator("div").last()).toHaveText(says);
    await expect(glow).toHaveCount(lit);
    await page.mouse.up();
    await page.waitForTimeout(300);
  }
});

test("an endless loop leaves the page alone, and can be stopped and run again", async ({ page }) => {
  await open(page, "esp32-blink", true);
  await write(page, "print('start')\nwhile True: pass\n");
  await run(page);
  await expect(output(page)).toHaveText("start");
  await expect(state(page)).toHaveText("Running without a pause");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(state(page)).toHaveText("Not running");
  // the simulation was never lost: it goes on from where it was
  const t = await clock(page).textContent();
  await expect(clock(page)).not.toHaveText(t!);

  await write(page, "from machine import Pin\nled = Pin(2, Pin.OUT)\nled.on()\nprint('done')\n");
  await run(page);
  await expect(state(page)).toHaveText("Finished");
  await expect(output(page)).toContainText("done");
  await expect(page.locator('g.part[data-part="led"] .led-glow')).toHaveCount(1);
});

test("an error shows its line, and the code is kept with the circuit", async ({ page }) => {
  await open(page, "esp32-blink", true);
  await write(page, "import time\ntime.sleep(0.1)\nprint(1 / 0)\n");
  await run(page);
  await expect(state(page)).toHaveText("Stopped by an error");
  await expect(output(page)).toContainText('File "main.py", line 3');
  await expect(output(page)).toContainText("ZeroDivisionError");
  await expect(page.locator(".cm-error-line")).toHaveText("print(1 / 0)");
  await page.reload();
  await page.getByRole("tab", { name: "Code" }).click();
  await expect(page.locator(".cm-content")).toContainText("print(1 / 0)");
  // it didn't start by itself
  await expect(state(page)).toHaveText("Not running");
});

/** A server that keeps what reaches it: every connection, also one that says nothing. */
async function listener() {
  const got: string[] = [];
  const server = createServer((q, r) => {
    got.push(q.url!);
    r.setHeader("access-control-allow-origin", "*");
    r.end("ok");
  });
  server.on("connection", () => got.push("connection"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { got, at: `127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}
/** The policy the live site sends with its pages; the test server sends none. */
const POLICY = /^ {2}Content-Security-Policy: (.+)$/m.exec(readFileSync("public/_headers", "utf8"))![1];

test("a program can't reach the site, its storage or the network", async ({ page }) => {
  const net = await listener();
  await open(page, "esp32-blink", true);
  // what a page that isn't closed off sends does arrive
  await page.evaluate((at) => fetch(`http://${at}/control`), net.at);
  expect(net.got).toContain("/control");
  net.got.length = 0;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const to = (path: string, scheme = "http") => `'${scheme}://${net.at}/${path}'`;
  const xhr = (url: string) => `x = js.XMLHttpRequest.new(); x.open('GET', ${url}, False); x.send(); print('got', x.status)`;
  // a program each: what the browser refuses with an exception ends it. "got" is what none may say
  const tries = [
    "print('got', js.localStorage.length)",
    "print('got', js.document.cookie)",
    "print('got', js.parent.document)",
    "print('got', js.RTCPeerConnection)",
    "js.indexedDB.open('x'); print('got')",
    xhr(to("xhr")),
    xhr("js.location.origin + '/api/config'"),
    `js.importScripts(${to("import.js")}); print('got')`,
    `js.fetch(${to("fetch")})`,
    `js.WebSocket.new(${to("ws", "ws")})`,
    `js.EventSource.new(${to("events")})`,
    `js.FontFace.new('x', "url(http://${net.at}/font)").load()`,
    `js.Worker.new(js.URL.createObjectURL(js.Blob.new(js.Array.of("fetch(${to("nested")}, { mode: 'no-cors' })"))))`,
    "js.postMessage('open')",
  ];
  for (const [k, code] of tries.entries()) {
    await write(page, `import js, time\nprint("try ${k};")\n${code}\ntime.sleep_ms(300)\n`);
    await run(page);
    await expect(output(page), code).toContainText(`try ${k};`);
    await expect(state(page), code).toHaveText(/Finished|Stopped by an error/);
    expect(await output(page).innerText(), code).not.toContain("got");
  }
  expect(net.got).toEqual([]);
  // a page error would be the program's message upsetting the page around it
  expect(errors.filter((e) => /DataClone|postMessage/.test(e))).toEqual([]);
  net.close();
});

test("the frame a program runs in can't go to another site", async ({ page }) => {
  const net = await listener();
  await page.route("**/app?*", async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy": POLICY } });
  });
  await open(page, "esp32-blink");
  await run(page);
  await expect(state(page)).toHaveText("Running");
  const frame = page.frames().find((f) => f.url().includes("/python-frame"))!;
  // no program gets this far: it runs in a worker, which can't navigate. This is the wall behind that one
  expect(await frame.evaluate(() => typeof RTCPeerConnection)).toBe("undefined");
  await frame.evaluate((at) => void setTimeout(() => (location.href = `http://${at}/gone`)), net.at).catch(() => {});
  await page.waitForTimeout(1500);
  expect(net.got).toEqual([]);
  net.close();
});

test("PWM drives a fan whose speed follows the knob, at real time", async ({ page }) => {
  await open(page, "esp32-fan", true);
  await run(page);
  await expect(output(page)).toContainText("fan: 49 %");
  const slider = page.locator(".act-row", { hasText: "RV1" }).locator("input");
  await slider.fill("90");
  await expect(output(page)).toContainText(/fan: (89|90) %/);
  await expect(page.locator(".run-slow")).toHaveCount(0);
});

test("a program is recorded, plotted and played back", async ({ page }) => {
  await open(page, "esp32-blink");
  await page.getByRole("button", { name: /^Record / }).click();
  await expect(page.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
  await expect(page.locator(".bottom .pill").first()).toHaveText("Done");
  await page.getByRole("button", { name: "Play back on the schematic" }).click();
  const glow = page.locator('g.part[data-part="led"] .led-glow');
  // it goes on and off again as the time shown moves on
  await expect(glow).toHaveCount(1);
  await expect(glow).toHaveCount(0);
  await expect(glow).toHaveCount(1);
});

test("the thermometer draws the sensor's temperature on the display", async ({ page }) => {
  await open(page, "esp32-thermometer", true);
  await run(page);
  await expect(output(page)).toHaveText("found: ['0x3c', '0x48']");
  const picture = page.getByTestId("oled");
  await expect(picture).toHaveAttribute("d", /M/);
  const warm = await picture.getAttribute("d");
  await page.getByRole("slider", { name: "U3 temperature" }).fill("45");
  await expect(picture).not.toHaveAttribute("d", warm!);
});

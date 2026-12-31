import lz from "lz-string";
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

test("a keypad's keys work on the schematic, in the Actions panel and by keyboard", async ({ page }) => {
  await open(page, "esp32-keypad", true);
  await run(page);
  await expect(output(page)).toContainText("Type 1234");
  const last = output(page).locator("div").last();
  const key = (k: string) => page.getByRole("button", { name: `SW1 key ${k}`, exact: true });
  const held = page.locator('g.part[data-part="keypad"] text', { hasText: /^1$/ });
  const at = (await held.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await expect(key("1")).toHaveAttribute("aria-pressed", "true");
  await expect(last).toHaveText("*");
  await page.mouse.up();
  await expect(key("1")).toHaveAttribute("aria-pressed", "false");
  await page.waitForTimeout(300);
  const two = (await key("2").boundingBox())!;
  await page.mouse.move(two.x + 8, two.y + 8);
  await page.mouse.down();
  await expect(last).toHaveText("**");
  await page.mouse.up();
  await expect(key("2")).toHaveAttribute("aria-pressed", "false");
  await page.waitForTimeout(300);
  for (const [k, says] of [["3", "***"], ["4", "****"], ["#", "open"]]) {
    await key(k).focus();
    await page.keyboard.down("Space");
    await expect(last).toHaveText(says);
    await page.keyboard.up("Space");
    await expect(key(k)).toHaveAttribute("aria-pressed", "false");
    await page.waitForTimeout(300);
  }
  await expect(page.locator('g.part[data-part="led"] .led-glow')).toHaveCount(1);
});

test("turning a knob while it is held down keeps the turn, and undo doesn't bring the press back", async ({ page }) => {
  await open(page, "esp32-encoder", true);
  const row = page.locator(".act-row", { hasText: "Position" });
  const knob = (await page.locator('g.part[data-part="encoder"]').boundingBox())!;
  const push = page.locator(".act-row", { hasText: "Hold to press" });
  await page.mouse.move(knob.x + knob.width * 0.65, knob.y + knob.height / 2);
  await page.mouse.down();
  await expect(push).toHaveClass(/ on/);
  await page.keyboard.press("2");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(row).toContainText("2");
  await page.mouse.up();
  await expect(push).not.toHaveClass(/ on/);
  await expect(row.locator("input")).toHaveValue("2");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(row.locator("input")).toHaveValue("1");
  await expect(push).not.toHaveClass(/ on/);
});

test("a library goes below the program, and its errors are marked there", async ({ page }) => {
  await open(page, "esp32-blink", true);
  await write(page, "import helper\nprint(helper.half(8))\nhelper.half('a')\n# file: helper.py\ndef half(n):\n return n / 2\n");
  await run(page);
  await expect(output(page)).toContainText("4.0");
  await expect(page.locator(".cm-error-line")).toContainText("return n / 2");
});

test("input() asks for a line under the output", async ({ page }) => {
  await open(page, "esp32-blink", true);
  await write(page, "name = input('Name? ')\nprint('Hello', name)\nn = int(input('Number? '))\nprint(n * 2)\n");
  await run(page);
  await page.getByLabel("Name?").fill("Ada");
  await page.keyboard.press("Enter");
  await expect(output(page)).toContainText("Name? Ada");
  await expect(output(page)).toContainText("Hello Ada");
  const number = page.getByLabel("Number?");
  await number.fill("21");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(output(page).locator("div").last()).toHaveText("42");
  await expect(number).toHaveCount(0);
});

test("a loop that only prints leaves the page alone, and can be stopped", async ({ page }) => {
  await open(page, "esp32-blink", true);
  await write(page, "n = 0\nwhile True:\n  n += 1\n  print('line', n)\n");
  await run(page);
  await expect(output(page)).toContainText("line 1500", { timeout: 20_000 });
  const t = Date.now();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(output(page)).toContainText("Stopped.");
  expect(Date.now() - t).toBeLessThan(3000);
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

test("the power meter shows what its sensor reads", async ({ page }) => {
  await open(page, "esp32-power-meter", true);
  await run(page);
  const picture = page.getByTestId("oled");
  await expect(picture).toHaveAttribute("d", /M/);
  await expect(page.locator(".toast.error")).toHaveCount(0);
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

test("the weather example writes on its LCD, and follows the sensor", async ({ page }) => {
  await open(page, "esp32-weather", true);
  await run(page);
  const picture = page.getByTestId("lcd");
  await expect(picture).toHaveAttribute("d", /M/);
  await expect(page.locator(".lcd.on")).toHaveCount(1);
  await page.waitForTimeout(700);
  const dry = await picture.getAttribute("d");
  await page.getByRole("slider", { name: "U3 humidity" }).fill("88");
  await expect(picture).not.toHaveAttribute("d", dry!);
});

test("the code is in the right panel, beside the results, and can be made wider", async ({ page }) => {
  await page.goto("/app?example=esp32-button");
  const side = page.getByRole("complementary", { name: "Properties and simulation" });
  // the properties are longer than the panel: they scroll, and the schematic keeps its height
  await expect(side.getByText("Simulation", { exact: true })).toBeAttached();
  const spare = () => page.evaluate(() => {
    const height = (q: string) => document.querySelector(q)!.getBoundingClientRect().height;
    return [height(".stage") - height('[data-testid="canvas"]') - height(".status-bar"), height(".stage") - height(".side")].map(Math.round);
  });
  await expect.poll(spare).toEqual([0, 0]);
  await open(page, "esp32-button", true);
  await expect(side.getByRole("button", { name: "Run code" })).toBeVisible();
  await run(page);
  await expect(state(page)).toHaveText("Running");
  // both at once, and nothing past the panel's edge
  await expect(page.getByRole("region", { name: "Results" }).getByRole("tab", { name: "Code" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Scope" })).toHaveAttribute("aria-selected", "true");
  const box = async () => (await side.boundingBox())!;
  const clear = (await side.getByRole("button", { name: "Clear" }).boundingBox())!;
  const at = await box();
  expect(clear.x + clear.width).toBeLessThanOrEqual(at.x + at.width);
  await page.mouse.move(at.x + 3, at.y + 200);
  await page.mouse.down();
  await page.mouse.move(at.x - 80, at.y + 200, { steps: 4 });
  await page.mouse.up();
  expect((await box()).width).toBeGreaterThan(at.width + 60);
  // the program goes on behind the properties, and the panel is as narrow as before
  await side.getByRole("tab", { name: "Properties" }).click();
  await expect(side.getByText("Simulation", { exact: true })).toBeVisible();
  expect((await box()).width).toBeLessThan(at.width);
  await side.getByRole("tab", { name: "Code" }).click();
  await expect(state(page)).toHaveText("Running");
  // a hidden panel comes back with the code
  await page.getByRole("button", { name: "Properties and simulation panel" }).click();
  await expect(side).toBeHidden();
  await expect(async () => {
    const b = (await page.locator('g.part[data-part="esp32"]').boundingBox())!;
    await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
    await expect(side).toBeVisible({ timeout: 1000 });
  }).toPass();
});

test("a circuit without a board has no Code tab, and on a phone the code opens in the drawer", async ({ page }) => {
  await page.goto("/app?example=rc-lowpass");
  await expect(page.locator('g.part[data-part="resistor"]')).toBeVisible();
  await expect(page.getByRole("tab", { name: "Code" })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, "esp32-blink");
  const b = (await page.getByRole("complementary", { name: "Properties and simulation" }).boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(page.getByRole("button", { name: "Run code" })).not.toBeInViewport();
});

test("an embedded circuit has no right panel: its code opens below", async ({ page }) => {
  const circuit = { t: "Embedded board", p: [["esp32", "U1", 0, 0, 0, 0, { code: "print('hello from below')" }]], w: [] };
  await page.goto(`/e/link#c=${lz.compressToEncodedURIComponent(JSON.stringify(circuit))}`);
  const board = page.locator('g.part[data-part="esp32"]');
  await expect(board).toBeVisible();
  await expect(async () => {
    const b = (await board.boundingBox())!;
    await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.getByRole("region", { name: "Results" }).getByRole("tab", { name: "Code" })).toHaveAttribute("aria-selected", "true", { timeout: 1000 });
  }).toPass();
  await run(page);
  await expect(output(page)).toContainText("hello from below");
});

test("Run in an embed runs the board's program, without opening its code", async ({ page, baseURL }) => {
  const embed = page.frameLocator("iframe");
  const bar = embed.locator(".embed-bar");
  const tab = embed.getByRole("tab", { name: "Code" });
  const load = async (code: string) => {
    const circuit = { t: "Embedded board", p: [["esp32", "U1", 0, 0, 0, 0, { code }], ["ground", "GND1", 110, -90, 0, 0, {}]], w: [[70, -90, 110, -90]] };
    await page.goto("/help/");
    await page.setContent(`<body style="margin:0"><iframe src="${baseURL}/e/link#c=${lz.compressToEncodedURIComponent(JSON.stringify(circuit))}" style="width:720px;height:480px;border:0"></iframe></body>`);
  };
  const says = async (text: string) => {
    await tab.click();
    await expect(embed.getByRole("log", { name: "Output" })).toContainText(text);
  };
  const forever = "import time\nprint('up and running')\nwhile True:\n    time.sleep(0.1)";
  await load(forever);
  await bar.getByRole("button", { name: "Run" }).click();
  await expect(embed.getByTestId("run-clock")).toContainText("t =");
  await says("up and running");
  await bar.getByRole("button", { name: "Stop" }).click();
  await expect(bar.getByRole("button", { name: "Run" })).toBeVisible();
  await expect(embed.getByTestId("code-state")).toHaveText("Not running");
  // the link on the schematic runs it too
  await load(forever);
  await embed.getByRole("button", { name: "Run live" }).click();
  await expect(bar.getByRole("button", { name: "Stop" })).toBeVisible();
  await says("up and running");
  // a mistake shows by itself
  await load("print(nothing)");
  await bar.getByRole("button", { name: "Run" }).click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(embed.getByRole("log", { name: "Output" })).toContainText("NameError");
});

/** A switch from the board's 3.3 V to GPIO 32, in an embed of its own. */
const switched = (code: string) => {
  const circuit = {
    t: "Switch on a board",
    p: [["esp32", "U1", 0, 0, 0, 0, { code }], ["switch", "S1", -140, -60, 1, 0, {}], ["ground", "GND1", 110, -90, 0, 0, {}]],
    w: [[70, -90, 110, -90], [-70, -90, -140, -90], [-70, -30, -140, -30]],
  };
  return `/e/link#c=${lz.compressToEncodedURIComponent(JSON.stringify(circuit))}`;
};

test("a switch flipped while the program's circuit is starting counts", async ({ page }) => {
  await page.goto(switched("from machine import Pin\nimport time\np = Pin(32, Pin.IN, Pin.PULL_DOWN)\nwhile True:\n    print('high' if p.value() else 'low')\n    time.sleep(0.1)"));
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await expect(page.getByRole("button", { name: /^S1/ })).toContainText("Close");
  // the circuit goes to the simulator the moment Python is ready: flip the switch right after that
  await page.evaluate(() =>
    window.addEventListener("message", (e) => {
      if (e.data?.python === "ready") setTimeout(() => [...document.querySelectorAll<HTMLElement>(".act-row")].find((b) => b.textContent!.startsWith("S1"))!.click());
    }),
  );
  await page.locator(".embed-bar").getByRole("button", { name: "Run" }).click();
  await expect(page.getByRole("button", { name: /^S1/ })).toContainText("Open");
  await page.getByRole("tab", { name: "Code" }).click();
  await expect(output(page)).toContainText("high", { timeout: 10_000 });
});

test.describe("on a touch screen", () => {
  test.use({ viewport: { width: 375, height: 480 }, hasTouch: true });
  test("tapping by a switch's pins draws no wires", async ({ page }) => {
    await page.goto(switched("pass"));
    const sw = page.locator('g.part[data-part="switch"]');
    await expect(sw).toBeVisible();
    await page.getByRole("button", { name: "Fit to view" }).click();
    const wires = page.locator("polyline.wire");
    await expect(wires).toHaveCount(3);
    const b = (await sw.boundingBox())!;
    // within a fingertip of each pin, but not on it
    for (const y of [b.y, b.y + b.height]) for (const dx of [-12, -9, 9]) for (const dy of [-5, 0, 5]) await page.touchscreen.tap(b.x + b.width / 2 + dx, y + dy);
    await page.waitForTimeout(300);
    await expect(wires).toHaveCount(3);
  });
});

test("the whole circuit stays in view beside its code, and the view comes back after", async ({ page }) => {
  // too narrow for the circuit, its code and the parts list at the zoom it opens with
  await page.setViewportSize({ width: 1050, height: 800 });
  await open(page, "esp32-parking", true);
  const inView = async () => {
    const c = (await page.locator("svg.canvas").boundingBox())!;
    const s = (await page.locator('g.part[data-part="sonar"]').boundingBox())!;
    return s.x >= c.x && s.x + s.width <= c.x + c.width;
  };
  await expect.poll(inView).toBe(true);
  const narrow = (await page.locator('g.part[data-part="esp32"]').boundingBox())!.width;
  // back to Properties: the canvas gets its room and its view back
  await page.getByRole("tab", { name: "Properties" }).click();
  await expect.poll(async () => (await page.locator('g.part[data-part="esp32"]').boundingBox())!.width).toBeGreaterThan(narrow);
});

test("a program measures a distance, and a timer blinks the LED meanwhile", async ({ page }) => {
  await open(page, "esp32-parking");
  await run(page);
  await expect(output(page)).toContainText("100 cm");
  const glow = page.locator('g.part[data-part="led"] .led-glow');
  await expect(glow).toHaveCount(1);
  await expect(glow).toHaveCount(0);
  await expect(glow).toHaveCount(1);
});

test("a knob turns a servo through the program", async ({ page }) => {
  await open(page, "esp32-servo", true);
  await run(page);
  await expect(output(page)).toContainText("angle: 89");
  const servo = page.locator('g.part[data-part="servo"]');
  await expect(servo).toContainText("89°");
  await page.keyboard.press("Escape");
  await page.getByRole("slider", { name: "RV1 wiper position" }).fill("100");
  await expect(output(page)).toContainText(/angle: 1(79|80)/);
  await expect(servo).toContainText(/1(79|80)°/);
});

test("a program lights a NeoPixel strip in the colours it sets", async ({ page }) => {
  await open(page, "esp32-neopixel", true);
  await write(page, "from machine import Pin\nfrom neopixel import NeoPixel\ns = NeoPixel(Pin(18), 8)\ns[0] = (255, 0, 0)\ns[7] = (0, 0, 255)\ns.write()\nprint('sent')");
  await run(page);
  await expect(output(page)).toHaveText("sent");
  const leds = page.getByTestId("pixels").locator("rect");
  await expect(leds).toHaveCount(8);
  await expect(leds.nth(0)).toHaveCSS("fill", "rgb(255, 0, 0)");
  await expect(leds.nth(1)).toHaveCSS("fill", "rgb(28, 36, 50)");
  await expect(leds.nth(7)).toHaveCSS("fill", "rgb(0, 0, 255)");
});

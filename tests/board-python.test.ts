/** Programs on the simulated ESP32 board, with the real MicroPython and the real ngspice. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BoardHost, type HostEvent, type Port } from "../src/board/host";
import { errorLine } from "../src/board/program";
import { QuickSession } from "../src/board/quickSession";
import { EXAMPLES } from "../src/io/examples";
import type { Circuit } from "../src/model/types";
import { generateNetlist } from "../src/model/netlist";
import { type NetBuilder, withBoard } from "./build";

const runtime = new Function(`${readFileSync("src/board/pyRuntime.js", "utf8")}\nreturn pythonRuntime`)() as (o: object) => Promise<void>;
const machine = readFileSync("src/board/machine.py", "utf8");
const engine = new QuickSession();

const python = (code: string, port: MessagePort) =>
  runtime({ load: () => import(/* @vite-ignore */ resolve("src/board/micropython.mjs")), wasm: resolve("src/board/micropython.wasm"), machine, code, port });

// GitHub's machine takes many times as long as a laptop for programs that only poll
vi.setConfig({ testTimeout: 120_000 });

/** Runs a program to its end, as fast as it goes. `during` sees every event and may act on the host. */
async function run(c: Circuit, code: string, during?: (e: HostEvent, h: BoardHost) => void, step = 5e-5, until?: number, pace: "free" | "clock" = "free") {
  const out: string[] = [];
  const events: HostEvent[] = [];
  const t: number[] = [];
  const wave = new Map<string, number[]>();
  let names: string[] = [];
  let done!: () => void;
  const over = new Promise<void>((r) => (done = r));
  const host = new BoardHost(
    engine,
    (e) => {
      events.push(e);
      if (e.type === "out") out.push(...e.lines);
      if (e.type === "chunk") {
        names = e.names ?? names;
        t.push(...e.t);
        names.forEach((n, k) => {
          const all = wave.get(n) ?? [];
          if (!all.length) wave.set(n, all);
          for (const v of e.data[k]) all.push(v);
        });
      }
      during?.(e, host);
      if ((until ? ["done", "failed"] : ["over", "cut", "failed"]).includes(e.type)) done();
    },
    pace,
    until,
  );
  const loop = host.start(c, step, 1, 1);
  const { port1, port2 } = new MessageChannel();
  while (!events.some((e) => e.type === "took" || e.type === "failed" || e.type === "notready")) await new Promise((r) => setTimeout(r, 2));
  host.attach(port1 as unknown as Port);
  // Python that can't start says nothing on the channel
  python(code, port2).catch((e) => {
    events.push({ type: "failed", message: String(e) });
    done();
  });
  await over;
  // what the program did last still has to happen
  await new Promise((r) => setTimeout(r, 30));
  host.stop();
  await loop;
  port2.close();
  const last = events.find((e) => e.type === "over" || e.type === "cut" || e.type === "failed") ?? { type: "over", error: null };
  return { out, events, t, v: (net: string) => wave.get(`v(${net})`)!, error: last.type === "over" ? last.error : JSON.stringify(last) };
}

/** Moments a waveform goes up through `at`. */
function rises(t: number[], v: number[], at = 1.65) {
  const out: number[] = [];
  for (let k = 1; k < v.length; k++) if (v[k - 1] < at && v[k] >= at) out.push(t[k - 1] + ((at - v[k - 1]) / (v[k] - v[k - 1])) * (t[k] - t[k - 1]));
  return out;
}
const R = (b: NetBuilder, a: string, z: string, r: string) => void b.part("resistor", [a, z], { R: r });
const load = (b: NetBuilder) => R(b, "x", "0", "1k");

it("the committed MicroPython is what its script made", () => {
  const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
  const made = JSON.parse(readFileSync("src/board/micropython.json", "utf8"));
  const { patch, variant, mjs, wasm } = made;
  const now = { patch: sha("scripts/micropython/collect-while-paused.patch"), variant: sha("scripts/micropython/variant/mpconfigvariant.mk"), mjs: sha("src/board/micropython.mjs"), wasm: sha("src/board/micropython.wasm") };
  expect({ patch, variant, mjs, wasm }, "run scripts/build-micropython.mjs").toEqual(now);
});

describe("pins and time", () => {
  it("blinks at the right moments, through functions and loops", async () => {
    const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);
    const r = await run(c, "from machine import Pin\nimport time\nled = Pin(2, Pin.OUT)\ndef blink(n):\n  for i in range(n):\n    led.on(); time.sleep(0.05)\n    led.off(); time.sleep(0.05)\nblink(4)\nprint('done at', time.ticks_ms())\n");
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["done at 400"]);
    const up = rises(r.t, r.v("x"));
    expect(up).toHaveLength(4);
    for (let k = 1; k < 4; k++) expect(up[k] - up[k - 1]).toBeCloseTo(0.1, 4);
    expect(Math.max(...r.v("x"))).toBeCloseTo((3.3 * 1000) / 1030, 3);
  });

  it("an analog reading controls a pin with the period the maths gives", async () => {
    const { c } = withBoard({ GND: "0", "2": "d", "34": "x" }, {}, (b) => {
      R(b, "d", "x", "10k");
      b.part("capacitor", ["x", "0"], { C: "1u" });
    });
    const code = "from machine import Pin, ADC\nimport time\nout = Pin(2, Pin.OUT)\na = ADC(Pin(34), atten=ADC.ATTN_11DB)\nfor i in range(300):\n  v = a.read() * 3.3 / 4095\n  if v > 2: out.off()\n  elif v < 1: out.on()\n  time.sleep_ms(1)\n";
    const r = await run(c, code);
    expect(r.error).toBeNull();
    const up = rises(r.t, r.v("d"));
    // the same program worked out by hand: 30 Ω + 10 kΩ into 1 µF
    const tau = 10030e-6;
    const exact: number[] = [];
    let [x, d, t] = [0, 0, 0];
    const go = (dt: number) => ((x = d + (x - d) * Math.exp(-dt / tau)), (t += dt));
    for (let i = 0; i < 300; i++) {
      go(10e-6);
      const v = (Math.round((x / 3.3) * 4095) * 3.3) / 4095;
      const was = d;
      if (v > 2) d = 0;
      else if (v < 1) d = 3.3;
      if (d && !was) exact.push(t);
      go((v > 2 || v < 1 ? 1e-6 : 0) + 1e-3);
    }
    const period = (a: number[]) => (a.at(-1)! - a[1]) / (a.length - 2);
    expect(up.length).toBe(exact.length);
    expect(period(up) * 1e3).toBeCloseTo(period(exact) * 1e3, 1);
  });

  it("clocks a counter, and reads back every one of 20 pulses", async () => {
    const { c } = withBoard({ GND: "0", "2": "ck", "32": "q0", "33": "q1", "25": "q2", "26": "q3" }, {}, (b) => void b.part("counter4", ["ck", "", "0", "q0", "q1", "q2", "q3", ""], { vdd: "3.3" }));
    const r = await run(c, "from machine import Pin\nimport time\nck = Pin(2, Pin.OUT)\nq = [Pin(n, Pin.IN) for n in (32,33,25,26)]\ngot=[]\nfor i in range(20):\n  ck.on(); time.sleep_us(500); ck.off(); time.sleep_us(500)\n  got.append(sum(p.value()<<k for k,p in enumerate(q)))\nprint(got)");
    expect(r.error).toBeNull();
    expect(r.out).toEqual([`[${Array.from({ length: 20 }, (_, i) => (i + 1) % 16).join(", ")}]`]);
  }, 60_000);

  it("reads pull-ups, pull-downs, open drains and pins with nothing on them", async () => {
    const { c } = withBoard({ GND: "0", "4": "x", "5": "y" }, {}, (b) => {
      R(b, "x", "0", "1Meg");
      R(b, "y", "z", "1");
      b.part("vdc", ["w", "0"], { V: "3.3" });
      R(b, "w", "z", "10k");
    });
    const r = await run(c, "from machine import Pin\nfrom time import sleep_ms\np = Pin(4, Pin.IN, Pin.PULL_UP); print(p.value())\np = Pin(4, Pin.IN, Pin.PULL_DOWN); print(p.value())\nd = Pin(5, Pin.OPEN_DRAIN, value=1); print(d())\nd(0); print(d.value())\nprint(Pin(18, Pin.IN, Pin.PULL_UP).value(), Pin(19).value())\n");
    expect(r.error).toBeNull();
    expect(r.out.filter((l) => !l.startsWith("Note"))).toEqual(["1", "0", "1", "0", "1 0"]);
    expect(r.events.find((e) => e.type === "note")).toMatchObject({ text: expect.stringMatching(/GPIO 19 isn't connected/) });
  });

  it("every pin mode gives the voltage worked out by hand", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, (b) => R(b, "x", "0", "10k"));
    const code = "from machine import Pin\nfrom time import sleep_ms\nfor m, p, v in ((Pin.OUT,None,1),(Pin.OUT,None,0),(Pin.IN,Pin.PULL_UP,0),(Pin.IN,Pin.PULL_DOWN,0),(Pin.OPEN_DRAIN,Pin.PULL_UP,1),(Pin.OPEN_DRAIN,Pin.PULL_UP,0)):\n  Pin(4, m, p, value=v); sleep_ms(10)\n";
    const r = await run(c, code);
    const at = (s: number) => r.v("x")[r.t.findIndex((t) => t > s)];
    const pulled = (3.3 * 10) / 55;
    const want = [(3.3 * 10e3) / 10030, 0, pulled, 0, pulled, 0];
    want.forEach((v, k) => expect(at(0.005 + 0.01 * k), `mode ${k}`).toBeCloseTo(v, 3));
  });
});

it("a 10 µs pulse after a long sleep is 10 µs long, at the app's own step", async () => {
  const { c } = withBoard({ GND: "0", "4": "x" }, {}, load);
  const r = await run(c, "from machine import Pin\nimport time\np = Pin(4, Pin.OUT)\nfor i in range(4):\n  time.sleep_ms(50)\n  p.on(); time.sleep_us(10); p.off()\ntime.sleep_ms(1)", undefined, 1e-3);
  const [up, down] = [rises(r.t, r.v("x")), rises(r.t, r.v("x").map((v) => -v), -1.65)];
  expect(up).toHaveLength(4);
  // setting the pin takes up to 1 µs more
  for (let k = 0; k < 4; k++) expect(Math.abs((down[k] - up[k]) * 1e6 - 10.5), `pulse ${k}`).toBeLessThan(1);
});

describe("PWM", () => {
  it("has the frequency and duty asked for, and changes without a false pulse", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, load);
    const r = await run(c, "from machine import Pin, PWM\nimport time\np = PWM(Pin(4), freq=1000, duty=256)\ntime.sleep_ms(20)\np.duty_u16(49152)\ntime.sleep_ms(20)\np.freq(500)\ntime.sleep_ms(20)\nprint(p.freq(), p.duty())\np.deinit()\ntime.sleep_ms(5)");
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["500 768"]);
    const v = r.v("x");
    const high = (a: number, b: number) => {
      let s = 0;
      for (let k = 1; k < r.t.length; k++) if (r.t[k] > a && r.t[k] <= b && v[k] + v[k - 1] > 3.3) s += r.t[k] - Math.max(a, r.t[k - 1]);
      return s / (b - a);
    };
    expect(high(0.002, 0.018)).toBeCloseTo(0.25, 2);
    expect(high(0.022, 0.038)).toBeCloseTo(0.75, 2);
    expect(high(0.044, 0.058)).toBeCloseTo(0.75, 2);
    expect(high(0.061, 0.064)).toBe(0);
    expect(rises(r.t, v).filter((t) => t < 0.0199)).toHaveLength(20);
    expect(Math.max(...v)).toBeLessThan(3.3);
  });

  it("a new duty waits for the next period, and the same one again changes nothing", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, load);
    const r = await run(c, "from machine import Pin, PWM\nimport time\np = PWM(Pin(4), freq=100, duty_u16=16384)\nfor i in range(20):\n  p.duty_u16(16384); time.sleep_ms(3)\np.duty_u16(32768); time.sleep_ms(40)\np.duty_u16(0); time.sleep_ms(30)\np.duty_u16(65535); time.sleep_ms(25)\np.duty_u16(32768); time.sleep_ms(22)");
    expect(r.error).toBeNull();
    const v = r.v("x");
    const up = rises(r.t, v);
    const down = rises(r.t, v.map((q) => -q), -1.65);
    // high for: 2.5 ms six or seven times, then 5 ms, then on without a break, then 5 ms again
    const widths = down.map((d, k) => Math.round((d - up[k]) * 1e4) / 10);
    expect(widths.slice(0, 6)).toEqual([2.5, 2.5, 2.5, 2.5, 2.5, 2.5]);
    expect(new Set(widths)).toEqual(new Set([2.5, 5, widths.find((w) => w > 20)]));
    for (let k = 1; k < up.length; k++) expect(((up[k] - up[0]) * 100) % 1 < 0.01 || ((up[k] - up[0]) * 100) % 1 > 0.99, `rise ${k} on the beat`).toBe(true);
  });

  it("keeps its beat when a slow one becomes fast", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, load);
    const r = await run(c, "from machine import Pin, PWM\nimport time\np = PWM(Pin(4), freq=100, duty=512)\ntime.sleep_ms(12)\np.freq(2000)\ntime.sleep_ms(15)");
    const up = rises(r.t, r.v("x")).slice(2);
    expect(up.length).toBeGreaterThanOrEqual(29);
    for (let k = 1; k < up.length; k++) expect(Math.abs((up[k] - up[k - 1]) * 1e6 - 500), `edge ${k}`).toBeLessThan(6); // ngspice puts one in several up to 5 µs late
  });
});

it("short pulses keep their length in real time, wherever the clock cuts the wait before them", async () => {
  const { c } = withBoard({ GND: "0", "4": "x" }, {}, load);
  const r = await run(c, "from machine import Pin\nimport time\np = Pin(4, Pin.OUT)\nfor i in range(100):\n  time.sleep_us(9000 + 37 * i)\n  p.on(); time.sleep_us(10); p.off()\ntime.sleep_ms(1)", undefined, 1e-3, undefined, "clock");
  const [up, down] = [rises(r.t, r.v("x")), rises(r.t, r.v("x").map((v) => -v), -1.65)];
  expect(up).toHaveLength(100);
  expect(down.map((t, k) => (t - up[k]) * 1e6).filter((us) => Math.abs(us - 10.5) > 2)).toEqual([]);
}, 20_000);

describe("interrupts and timers", () => {
  const pulses = (b: NetBuilder) => void b.part("vpulse", ["x", "0"], { v2: "3.3", delay: "10m", width: "3m", period: "20m", rise: "1u", fall: "1u" });

  it("a pin's changes call the handler at once, in the middle of a sleep", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, pulses);
    const r = await run(c, "from machine import Pin\nimport time\nlog = []\ndef edge(p):\n  log.append((p.value(), time.ticks_us()))\np = Pin(4, Pin.IN)\np.irq(handler=edge, trigger=Pin.IRQ_RISING | Pin.IRQ_FALLING)\nt0 = time.ticks_us()\ntime.sleep_ms(65)\nd = time.ticks_us() - t0\nprint(65000 <= d < 65500 or d)\nprint(log)\np.irq(handler=None)", undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out[0]).toBe("True");
    const log = JSON.parse(r.out[1].replace(/\(/g, "[").replace(/\)/g, "]")) as [number, number][];
    expect(log.map(([v]) => v)).toEqual([1, 0, 1, 0, 1, 0]);
    // the program starts a microsecond or so after the circuit; reading the pin takes 10 µs and the clock 2
    [10, 13, 30, 33, 50, 53].forEach((ms, k) => expect(Math.abs(log[k][1] - ms * 1000 - 12), `edge ${k}`).toBeLessThan(25));
  });

  it("calls it for the edges asked for only, and never when interrupts are off", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, pulses);
    const r = await run(c, "from machine import Pin, disable_irq, enable_irq\nimport time\nn = 0\ndef edge(p):\n  global n\n  n += 1\np = Pin(4, Pin.IN)\np.irq(edge, Pin.IRQ_FALLING)\ntime.sleep_ms(55)\nprint(n)\ns = disable_irq()\ntime.sleep_ms(20)\nprint(n)\nenable_irq(s)\nprint(n)\np.irq(None)\ntime.sleep_ms(40)\nprint(n)", undefined, 1e-3);
    expect(r.error).toBeNull();
    // falls at 13, 33, 53, 73, 93 and 113 ms
    expect(r.out).toEqual(["3", "3", "4", "4"]);
  });

  it("timers keep their beat, whatever the program does meanwhile, and after its last line", async () => {
    const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);
    const r = await run(c, "from machine import Pin, Timer\nimport time\nled = Pin(2, Pin.OUT)\nn = 0\ndef tick(t):\n  global n\n  led.toggle()\n  n += 1\n  if n == 20:\n    t.deinit()\n    print('last', time.ticks_ms())\nTimer(0).init(period=10, mode=Timer.PERIODIC, callback=tick)\nTimer(1, period=25, mode=Timer.ONE_SHOT, callback=lambda t: print('once', time.ticks_ms()))\nfor i in range(7):\n  time.sleep_ms(9)\nprint('end')");
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["once 25", "end", "last 200"]);
    const up = rises(r.t, r.v("x"));
    expect(up).toHaveLength(10);
    for (let k = 1; k < up.length; k++) expect(up[k] - up[k - 1]).toBeCloseTo(0.02, 4);
  });

  it("time_pulse_us measures a pulse to a few microseconds, and gives up in time", async () => {
    const { c } = withBoard({ GND: "0", "4": "x", "5": "y" }, {}, (b) => {
      pulses(b);
      R(b, "y", "0", "1k");
    });
    const r = await run(c, "from machine import Pin, time_pulse_us\nx = Pin(4, Pin.IN)\nprint(time_pulse_us(x, 1))\nprint(time_pulse_us(x, 0))\nprint(time_pulse_us(Pin(5, Pin.IN), 1, 5000), time_pulse_us(Pin(5), 0, 5000))", undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(Math.abs(Number(r.out[0]) - 3000)).toBeLessThan(5);
    // it is low already when this starts: what is left of 17 ms. The simulation may be up to a step further
    expect(Number(r.out[1])).toBeLessThan(17000);
    expect(Number(r.out[1])).toBeGreaterThan(16000);
    expect(r.out[2]).toBe("-2 -1");
  });

  it("an edit reaches a handler: a button pressed on the schematic", async () => {
    const { c } = withBoard({ GND: "0", "4": "btn" }, {}, (b) => void b.part("button_no", ["btn", "0"], {}, "SW1"));
    const pressed = { ...c, parts: c.parts.map((p) => (p.name === "SW1" ? { ...p, params: { ...p.params, pressed: "yes" } } : p)) };
    let sent = false;
    const r = await run(c, "from machine import Pin\nimport time\ndone = False\ndef hit(p):\n  global done\n  done = True\nPin(4, Pin.IN, Pin.PULL_UP).irq(hit, Pin.IRQ_FALLING)\nprint('ready')\nwhile not done: time.sleep_ms(1)\nprint('pressed')\nPin(4).irq(None)", (e, h) => {
      if (e.type !== "out" || sent) return;
      sent = true;
      h.edit(pressed, 5e-5, 1, 2);
    });
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["ready", "pressed"]);
  });
});

it("the joystick example drives its motor both ways, and brakes", async () => {
  for (const [params, says, way] of [[{ y: "-100" }, "motor: 100", 1], [{ y: "100" }, "motor: -100", -1], [{ y: "0" }, "motor: 0", 0], [{ y: "-100", pressed: "yes" }, "motor: brake", 0]] as const) {
    const ex = EXAMPLES.find((e) => e.id === "esp32-motor")!.build();
    Object.assign(ex.parts.find((p) => p.type === "joystick")!.params, params);
    const code = ex.parts.find((p) => p.type === "esp32")!.params.code.replace("while True:", "for k in range(3):");
    const r = await run(ex, code, undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toEqual([says]);
    const nets = generateNetlist(ex).nets.pinNets.get(ex.parts.find((p) => p.type === "motor")!.id)!;
    const [a, b] = nets.map((n) => r.v(n.toLowerCase()).at(-1)!);
    if (way) expect((a - b) * way).toBeGreaterThan(6);
    else expect(Math.abs(a - b)).toBeLessThan(0.3);
  }
}, 120_000);

it("the motion alarm sounds, and goes quiet a while after the movement ends", async () => {
  const ex = EXAMPLES.find((e) => e.id === "esp32-motion")!.build();
  const sensor = (c: typeof ex) => c.parts.find((p) => p.type === "pir")!.params;
  Object.assign(sensor(ex), { motion: "yes", hold: "0.3" });
  const still = structuredClone(ex);
  sensor(still).motion = "no";
  const code = ex.parts.find((p) => p.type === "esp32")!.params.code.replace("while True:", "for k in range(6):");
  let sent = false;
  const r = await run(ex, code, (e, h) => {
    if (e.type !== "out" || sent) return;
    sent = true;
    h.edit(still, 1e-3, 1, 2);
  }, 1e-3);
  expect(r.error).toBeNull();
  expect(r.out).toEqual(["Movement, number 1", "All quiet"]);
}, 120_000);

it("a program measures a distance, with the example's own code", async () => {
  const ex = EXAMPLES.find((e) => e.id === "esp32-parking")!.build();
  const board = ex.parts.find((p) => p.type === "esp32")!;
  board.params.code = board.params.code.slice(0, board.params.code.indexOf("def blink")) + "for i in range(3):\n    print(distance())\n    time.sleep_ms(40)\n";
  for (const [d, object] of [["100", "yes"], ["7", "yes"], ["50", "no"]]) {
    Object.assign(ex.parts.find((p) => p.type === "sonar")!.params, { d, object });
    const r = await run(ex, board.params.code, undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toHaveLength(3);
    for (const l of r.out) if (object === "yes") expect(Math.abs(Number(l) - Number(d)), l).toBeLessThan(0.5);
    else expect(l).toBe("None");
  }
}, 120_000);

it("a loop that times the echo itself measures the same distance, live and in a recording", async () => {
  const ex = EXAMPLES.find((e) => e.id === "esp32-parking")!.build();
  Object.assign(ex.parts.find((p) => p.type === "sonar")!.params, { d: "100", object: "yes" });
  const example = ex.parts.find((p) => p.type === "esp32")!.params.code;
  const [trig, echo] = ["trig", "echo"].map((n) => /\d+/.exec(new RegExp(`${n}\\w* = .*`, "i").exec(example)![0])![0]);
  const code = `from machine import Pin\nimport time\nt = Pin(${trig}, Pin.OUT)\ne = Pin(${echo}, Pin.IN)\ntime.sleep_ms(50)\nt.on(); time.sleep_us(10); t.off()\nwhile e.value() == 0: pass\na = time.ticks_us()\nwhile e.value() == 1: pass\nprint((time.ticks_us() - a) / 58.3)`;
  for (const [until, pace] of [[undefined, "clock"], [0.2, "free"]] as const) {
    const r = await run(ex, code, undefined, 1e-3, until, pace);
    expect(r.error).toBeNull();
    expect(Math.abs(Number(r.out[0]) - 100), r.out[0]).toBeLessThan(1);
  }
}, 120_000);

it("a program turns a servo, powered by the board, to the angles it asks for", async () => {
  const { c } = withBoard({ GND: "0", "18": "s", "5V": "v" }, {}, (b) => void b.part("servo", ["0", "v", "s"], { start: "0" }, "M1"));
  const r = await run(c, "from machine import Pin, PWM\nimport time\nm = PWM(Pin(18), freq=50, duty_ns=1500000)\ntime.sleep_ms(400)\nm.duty_ns(2500000)\ntime.sleep_ms(400)\nm.duty_ns(1000000)\ntime.sleep_ms(500)");
  expect(r.error).toBeNull();
  const at = (s: number) => r.v("rm1_th")[r.t.findIndex((t) => t > s)];
  expect(Math.abs(at(0.39) - 90)).toBeLessThan(1.5);
  expect(Math.abs(at(0.79) - 180)).toBeLessThan(1.5);
  expect(Math.abs(at(1.29) - 45)).toBeLessThan(1.5);
}, 120_000);

describe("mistakes in a program", () => {
  const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);
  it.each([
    ["x = 1\ny = [][3]", /line 2.*IndexError/s],
    ["def f(:\n  pass", /line 1.*SyntaxError/s],
    ["from machine import Pin\nPin(6)", /line 2[^]*GPIO 6 is wired to the board's flash memory/],
    ["from machine import Pin\nPin(34, Pin.OUT)", /GPIO 34 can only be an input/],
    ["from machine import Pin\nPin(34, Pin.IN, Pin.PULL_UP)", /no pull-up/],
    ["from machine import Pin\nPin(24)", /no GPIO 24/],
    ["from machine import ADC\nADC(5)", /GPIO 5 has no analog input/],
    ["from machine import PWM, Pin\nPWM(Pin(4), freq=100000)", /over 20 kHz/],
    ["import network", /ImportError[^]*The module network isn't simulated/],
    ["from machine import UART", /machine\.UART isn't simulated/],
    ["import machine\nmachine.UART(1)", /machine\.UART isn't simulated/],
    ["import machine\nmachine.SPI(0)", /use 1 or 2/],
    ["import machine\nmachine.DAC(4)", /GPIO 4 has no analog output: use 25 or 26/],
    ["from machine import Pin\nPin(4).irq(handler=3)", /handler must be a function/],
    ["from machine import Timer\nTimer(0).init(freq=50000)", /over 10 kHz/],
    ["from machine import Timer\nimport time\ndef tick(t):\n  1/0\nTimer(0, period=5, callback=tick)\ntime.sleep(1)", /line 4[^]*ZeroDivisionError/],
    ["def f(n):\n  return f(n + 1)\nf(0)", /recursion depth|calls itself too many times/],
    ["a = []\nwhile True: a.append(bytearray(100000))", /MemoryError|too much memory|stopped/],
    ["import js\njs.noSuchThing.x()", /AttributeError/],
  ])("%j is explained", async (code, why) => {
    const r = await run(c, code);
    expect(r.error).toMatch(why);
    expect(r.error).not.toMatch(/machine_py|<stdin>|_hw/);
  });

  it("an error can be caught, and one after a pause still names its line", async () => {
    const r = await run(c, "import time\ndef g(n):\n  for i in range(n):\n    time.sleep_ms(1); yield i\ntry:\n  try: time.sleep_ms(2); 1/0\n  finally: time.sleep_ms(1); print('fin')\nexcept ZeroDivisionError as e: print(e)\nprint(sum(g(5)), sorted([3,1,2], key=lambda x: (time.sleep_us(50), -x)[1]))\ntime.sleep_ms(1)\nraise ValueError('here')");
    expect(r.out).toEqual(["fin", "divide by zero", "10 [3, 2, 1]"]);
    expect(r.error).toMatch(/line 11[^]*ValueError: here/);
  });
});

describe("while a program runs", () => {
  it("an edit reaches it: a button pressed on the schematic", async () => {
    const { c } = withBoard({ GND: "0", "4": "btn", "2": "x" }, {}, (b) => {
      load(b);
      b.part("button_no", ["btn", "0"], {}, "SW1");
    });
    const pressed = { ...c, parts: c.parts.map((p) => (p.name === "SW1" ? { ...p, params: { ...p.params, pressed: "yes" } } : p)) };
    let sent = false;
    const r = await run(
      c,
      "from machine import Pin\nimport time\nb = Pin(4, Pin.IN, Pin.PULL_UP)\nled = Pin(2, Pin.OUT)\nprint('ready')\nwhile b.value(): time.sleep_ms(1)\nled.on()\nprint('pressed')\ntime.sleep_ms(5)",
      (e, h) => {
        if (e.type !== "out" || sent) return;
        sent = true;
        h.edit(pressed, 5e-5, 1, 2);
      },
    );
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["ready", "pressed"]);
    expect(r.events.filter((e) => e.type === "took").map((e) => e.type === "took" && e.epoch)).toEqual([1, 2]);
    expect(r.v("x").at(-1)).toBeGreaterThan(3);
  });

  it("the pins keep their state through an edit, and a PWM keeps its beat", async () => {
    const { c } = withBoard({ GND: "0", "4": "x", "2": "y" }, {}, (b) => {
      load(b);
      R(b, "y", "0", "10k");
    });
    const other = { ...c, parts: c.parts.map((p) => (p.params.R === "10k" ? { ...p, params: { ...p.params, R: "5k" } } : p)) };
    let sent = false;
    const r = await run(c, "from machine import Pin, PWM\nimport time\nPin(2, Pin.OUT, value=1)\nPWM(Pin(4), freq=1000, duty=512)\ntime.sleep_ms(10)\nprint('now')\ntime.sleep_ms(1)\ntime.sleep_ms(10)", (e, h) => {
      if (e.type !== "out" || sent) return;
      sent = true;
      h.edit(other, 5e-5, 1, 2);
    });
    expect(r.error).toBeNull();
    const up = rises(r.t, r.v("x"));
    for (let k = 1; k < up.length; k++) expect(up[k] - up[k - 1]).toBeCloseTo(0.001, 5);
    expect(Math.min(...r.v("y").slice(r.t.findIndex((t) => t > 0.001)))).toBeGreaterThan(3.2);
  });

  it("goes on when the simulator has to take a stretch up again", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, (b) => {
      load(b);
      b.part("inductor", ["x", "y"], { L: "10m" });
      R(b, "y", "0", "100");
    });
    const advance = engine.advance.bind(engine);
    let n = 0;
    engine.advance = async (to) => {
      if (++n === 20) throw new Error("made up");
      return advance(to);
    };
    const r = await run(c, "from machine import Pin, PWM\nimport time\nPWM(Pin(4), freq=1000)\nfor i in range(40): time.sleep_ms(1)\nprint('end')");
    engine.advance = advance;
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["end"]);
    expect(rises(r.t, r.v("x")).length).toBeGreaterThanOrEqual(39);
  });

  it("is stopped when it sends what it never could", async () => {
    const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);
    const events: HostEvent[] = [];
    const host = new BoardHost(engine, (e) => void events.push(e), "free");
    const loop = host.start(c, 5e-5, 1, 1);
    while (!events.length) await new Promise((r) => setTimeout(r, 2));
    const { port1, port2 } = new MessageChannel();
    host.attach(port1 as unknown as Port);
    port2.postMessage({ ops: [[0, "pin", "2\nquit", 1, 0]], wait: 1, read: null, analog: false, bus: null, pixels: null, dht: null, wire: null, input: null, watch: [], out: [], mem: 0 });
    while (!events.some((e) => e.type === "cut")) await new Promise((r) => setTimeout(r, 2));
    host.stop();
    await loop;
    port2.close();
  });
});

describe("memory", () => {
  const board = () => withBoard({ GND: "0", "2": "x" }, {}, load).c;
  const HEAD = "import time, gc\nfrom machine import Pin\np = Pin(2, Pin.OUT)\n";

  it("comes back while a program runs", async () => {
    const mem: number[] = [];
    // 40 MB of garbage, in a loop that never ends by itself
    const { out, error } = await run(board(), `${HEAD}for i in range(2000):\n    junk = [bytes(200) for _ in range(100)]\n    p.value(i & 1)\n    if i % 500 == 499: print(gc.mem_alloc())`);
    mem.push(...out.map(Number));
    expect(error).toBeNull();
    expect(mem).toHaveLength(4);
    expect(Math.max(...mem)).toBeLessThan(200_000);
  });

  it("never takes what the program still holds, wherever it holds it", async () => {
    const code = `${HEAD}
def churn():
    junk = [str(i) * 20 for i in range(60)]
    p.toggle()
    return len(junk)

class Node:
    def __init__(self, n, next): self.n, self.next = n, next

def gen(tag):
    own = [tag + str(i) for i in range(20)]
    for i in range(200):
        churn()
        yield own[i % 20]

def deep(n, text):
    here = {n: text + str(n)}
    churn()
    below = deep(n - 1, text + "x") if n else 0
    churn()
    assert here[n] == text + str(n)
    return below + 1

def closure():
    kept = [bytearray(b"kept") for _ in range(30)]
    def f():
        churn()
        return all(k == b"kept" for k in kept)
    return f

chain = None
for i in range(300): chain = Node(i, chain)
fs = [closure() for _ in range(5)]
gs = [gen(t) for t in "abc"]
for i in range(200):
    a, b, c = (next(g) for g in gs)
    assert (a, b, c) == ("a" + str(i % 20), "b" + str(i % 20), "c" + str(i % 20)), (a, b, c)
    assert fs[i % 5]()
    assert sorted([str(x) + str(churn()) for x in range(5)])[4] == "460"
    try:
        churn(); raise ValueError("no " + str(i))
    except ValueError as e:
        churn(); assert e.args[0] == "no " + str(i)
    finally:
        churn()
assert deep(20, "t") == 21
n, k = chain, 299
while n:
    assert n.n == k
    n, k = n.next, k - 1
print("intact", k)`;
    const { out, error } = await run(board(), code);
    expect(error).toBeNull();
    expect(out.at(-1)).toBe("intact -1");
  }, 60_000);

  it("a __del__ that tries to wait does no harm", async () => {
    const { out, error } = await run(board(), `${HEAD}class A:\n    def __del__(self): time.sleep_ms(1)\nfor i in range(400):\n    a = [A() for _ in range(20)]\n    p.toggle()\nprint("fine")`);
    expect(error).toBeNull();
    expect(out.at(-1)).toBe("fine");
  });
});

describe("a recording", () => {
  const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);
  const HEAD = "import time\nfrom machine import Pin\np = Pin(2, Pin.OUT)\n";

  it("ends at its moment, though the program goes on for ever", async () => {
    const { t, v, events } = await run(c, `${HEAD}while True:\n    p.toggle(); time.sleep_ms(10)`, undefined, 5e-4, 0.105);
    expect(t.at(-1)).toBeCloseTo(0.105, 6);
    const x = v("x");
    expect(x.filter((q, k) => k && q > 1.65 !== x[k - 1] > 1.65)).toHaveLength(11);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("goes on to its moment when the program is over, and ends a loop that only polls", async () => {
    const short = await run(c, `${HEAD}p.on()`, undefined, 5e-4, 0.05);
    expect(short.t.at(-1)).toBeCloseTo(0.05, 6);
    expect(short.v("x").at(-1)).toBeGreaterThan(3);
    const polls = await run(c, `${HEAD}while p.value() < 2: pass`, undefined, 5e-4, 0.3);
    expect(polls.t.at(-1)).toBeCloseTo(0.3, 6);
  });
});

describe("I2C", () => {
  const bus = (more: (b: NetBuilder) => void = () => {}, oledParams = {}) =>
    withBoard({ GND: "0", "3V3": "v", "22": "scl", "21": "sda" }, {}, (b) => {
      b.part("oled", ["0", "v", "scl", "sda"], oledParams);
      b.part("lm75", ["0", "v", "scl", "sda"], { temp: "-12.5" });
      more(b);
    }).c;
  const HEAD = "from machine import I2C, Pin\ni2c = I2C(0, scl=Pin(22), sda=Pin(21))\n";
  const screens = (events: HostEvent[]) => events.flatMap((e) => (e.type === "screen" ? [e.screen] : []));

  it("finds both modules, reads the temperature, and takes the time the bits take", async () => {
    const { out, error } = await run(bus(), `${HEAD}import time\nprint([hex(a) for a in i2c.scan()])\nt = time.ticks_us()\nh, l = i2c.readfrom_mem(0x48, 0, 2)\nd = time.ticks_diff(time.ticks_us(), t)\nr = (h << 8 | l) >> 5\nprint((r - 2048 if r > 1023 else r) * 0.125)\nprint(d)`);
    expect(error).toBeNull();
    expect(out.slice(0, 2)).toEqual(["['0x3c', '0x48']", "-12.5"]);
    // 5 bytes of 9 bits at 400 kHz are 112.5 µs
    expect(Number(out[2])).toBeGreaterThan(112);
    expect(Number(out[2])).toBeLessThan(140);
  });

  it("draws on the display, upright", async () => {
    const { events, error } = await run(bus(), `${HEAD}from ssd1306 import SSD1306_I2C\no = SSD1306_I2C(128, 64, i2c)\no.pixel(0, 0, 1); o.fill_rect(120, 62, 8, 2, 1)\no.show()`);
    expect(error).toBeNull();
    const s = screens(events).at(-1)!;
    expect(s.on).toBe(true);
    const lit = [...s.bits].flatMap((v, k) => Array.from({ length: 8 }, (_, i) => ((v << i) & 0x80 ? [(k % 16) * 8 + i, k >> 4] : null)).filter((q) => q !== null));
    expect(lit).toHaveLength(17);
    expect(lit[0]).toEqual([0, 0]);
    expect(lit.at(-1)).toEqual([127, 63]);
  });

  it("reads tilt and turning from a motion sensor, once it is awake", async () => {
    const c = withBoard({ GND: "0", "3V3": "v", "22": "scl", "21": "sda" }, {}, (b) => void b.part("mpu6050", ["v", "0", "scl", "sda"], { roll: "30", pitch: "-20", spin: "90" }, "U7")).c;
    const { out, error } = await run(c, `${HEAD}import struct, math
A = 0x68
def get(r, n): return struct.unpack(">" + "h" * n, i2c.readfrom_mem(A, r, 2 * n))
print(hex(i2c.readfrom_mem(A, 0x75, 1)[0]), get(0x3B, 3))
i2c.writeto_mem(A, 0x6B, b"\\x00")
x, y, z = get(0x3B, 3)
print(round(math.degrees(math.atan2(y, z)), 1), round(math.degrees(math.atan2(-x, math.sqrt(y*y + z*z))), 1), round(math.sqrt(x*x + y*y + z*z) / 16384, 3))
print(round(get(0x41, 1)[0] / 340 + 36.53, 1), round(get(0x47, 1)[0] / 131, 1), get(0x43, 2))
i2c.writeto_mem(A, 0x1B, b"\\x18\\x08")
print("%.1f %.2f" % (get(0x47, 1)[0] / 16.4, get(0x3F, 1)[0] / 8192))
i2c.writeto_mem(A, 0x6B, b"\\x80")
print(get(0x3F, 1), i2c.readfrom_mem(A, 0x6B, 1))`);
    expect(error).toBeNull();
    expect(out).toEqual(["0x68 (0, 0, 0)", "30.0 -20.0 1.0", "25.0 90.0 (0, 0)", "89.9 0.81", "(0,) b'@'"]);
  });

  it("writes text, a degree sign and its own characters on the LCD", async () => {
    const lcd = (params = {}, vcc = "3V3") => withBoard({ GND: "0", [vcc]: "v", "22": "scl", "21": "sda" }, {}, (b) => void b.part("lcd1602", ["0", "v", "sda", "scl"], params, "U7")).c;
    const code = (rest: string) => `${HEAD}from i2c_lcd import I2cLcd\nlcd = I2cLcd(i2c, 0x27, 2, 16)\n${rest}`;
    /** the characters as rows of dots */
    const cell = (s: { bits: Uint8Array }, col: number, row: number) =>
      Array.from({ length: 8 }, (_, y) => Array.from({ length: 5 }, (_, x) => ((s.bits[(row * 9 + y) * 16 + ((col * 6 + x) >> 3)] << ((col * 6 + x) & 7)) & 0x80 ? "#" : ".")).join(""));
    const r = await run(lcd(), code(`lcd.custom_char(0, bytearray([0, 10, 31, 31, 14, 4, 0, 0]))\nlcd.putstr("Hi there, world!2nd" + chr(223) + chr(0))\nprint(lcd.cursor_x, lcd.cursor_y)`), undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["5 1"]);
    const s = screens(r.events).at(-1)!;
    expect(s.on).toBe(true);
    expect(cell(s, 0, 0)).toEqual(["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#", "....."]);
    expect(cell(s, 0, 1)).toEqual([".###.", "#...#", "....#", ".###.", "#....", "#....", "#####", "....."]);
    expect(cell(s, 3, 1).slice(0, 4)).toEqual([".###.", ".#.#.", ".###.", "....."]);
    expect(cell(s, 4, 1)).toEqual([".....", ".#.#.", "#####", "#####", ".###.", "..#..", ".....", "....."]);
    expect(cell(s, 5, 1).join("")).not.toContain("#");

    const off = await run(lcd(), code(`lcd.putstr("a\\nb")\nlcd.backlight_off()`), undefined, 1e-3);
    expect(screens(off.events).at(-1)!.on).toBe(false);
    expect(cell(screens(off.events).at(-1)!, 0, 1).join("")).toContain("#");
    // one made for 5 V answers at 3.3 V, and shows nothing
    const faint = await run(lcd({ supply: "5" }), code(`lcd.putstr("a")`), undefined, 1e-3);
    expect(faint.error).toBeNull();
    expect(screens(faint.events).at(-1)!.bits.some((v) => v)).toBe(false);
    expect(JSON.stringify(faint.events)).toMatch(/U7 answers, but it is made for 5 V/);
  }, 20_000);

  it("an LCD tells that it isn't busy and where it is, and its text comes back with its supply", async () => {
    const { c } = withBoard({ GND: "0", "3V3": "v", "22": "scl", "21": "sda" }, {}, (b) => void b.part("lcd1602", ["0", "v", "sda", "scl"], { supply: "5" }, "U7"));
    const right = structuredClone(c);
    right.parts.find((p) => p.type === "lcd1602")!.params.supply = "3.3";
    let sent = false;
    const r = await run(c, `${HEAD}from i2c_lcd import I2cLcd
import time
lcd = I2cLcd(i2c, 0x27, 2, 16)
lcd.move_to(5, 1)
def half():
  i2c.writeto(0x27, b"\\xfe"); v = i2c.readfrom(0x27, 1)[0] >> 4; i2c.writeto(0x27, b"\\xfa"); return v
print(hex(half() << 4 | half()))
lcd.putstr("Hello")
print("go")
time.sleep_ms(60)`, (e, h) => {
      if (e.type !== "out" || sent || !e.lines.includes("go")) return;
      sent = true;
      h.edit(right, 1e-3, 1, 2);
    }, 1e-3);
    expect(r.error).toBeNull();
    // not busy, at 5 on the second line (0x40)
    expect(r.out[0]).toBe("0x45");
    const seen = screens(r.events).map((s) => s.bits.some((v) => v));
    expect(seen[0]).toBe(false);
    expect(seen.at(-1)).toBe(true);
  });

  it("nothing answers without power, with swapped wires or at another address, and it says why", async () => {
    const ask = `${HEAD}i2c.writeto(0x3C, b"\\x00\\xaf")`;
    const dead = withBoard({ GND: "0", "22": "scl", "21": "sda" }, {}, (b) => {
      b.part("oled", ["0", "v", "scl", "sda"]);
      R(b, "v", "0", "1k");
      R(b, "scl", "p", "4.7k");
      R(b, "sda", "p", "4.7k");
      b.part("vdc", ["p", "0"], { V: "3.3" });
    }).c;
    const off = await run(dead, ask);
    expect(off.error).toMatch(/OSError/);
    expect(JSON.stringify(off.events)).toMatch(/needs 3\.3 V on VCC/);
    const swapped = await run(bus(), ask.replace("scl=Pin(22), sda=Pin(21)", "scl=Pin(21), sda=Pin(22)"));
    expect(swapped.error).toMatch(/ENODEV/);
    expect(JSON.stringify(swapped.events)).toMatch(/SCL and SDA are swapped/);
    expect((await run(bus(undefined, { addr: "0x3D" }), ask)).error).toMatch(/nothing answers at I2C address 0x3c/);
    const stuck = await run(bus((b) => R(b, "sda", "0", "100")), ask);
    expect(stuck.error).toMatch(/ETIMEDOUT/);
  });
});

it("the shift register example shows its digits, in order", async () => {
  const c = EXAMPLES.find((e) => e.id === "esp32-shift-register")!.build();
  const code = c.parts.find((p) => p.type === "esp32")!.params.code.replace("while True:", "for k in range(10):").replace("sleep(0.5)", "sleep_ms(4)");
  const r = await run(c, code, undefined, 1e-3);
  expect(r.error).toBeNull();
  expect(r.out).toEqual([..."0123456789"]);
  // each digit lights a different number of segments, together with the ones that differ
  const seen = r.events.flatMap((e) => (e.type === "chunk" ? e.names ?? [] : []));
  const latched = Array.from({ length: 7 }, (_, k) => r.v(seen.find((n) => n.endsWith(`_o${k}d)`))!.slice(2, -1)));
  const shown = latched[0].map((_, i) => latched.reduce((s, v, k) => s | (v[i] > 0.5 ? 1 << k : 0), 0)).filter((v, i, a) => v !== a[i - 1]);
  expect(shown.filter((v) => v !== 0)).toEqual([0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f]);
}, 120_000);

it("goes on when a part is taken off its pins while it runs", async () => {
  for (const [id, type] of [["esp32-blink", "resistor"], ["esp32-stepper", "stepper"], ["esp32-servo", "servo"], ["esp32-stepper", "label"]] as const) {
    const c = EXAMPLES.find((e) => e.id === id)!.build();
    const gone = structuredClone(c);
    gone.parts = gone.parts.filter((p) => p.type !== type);
    let sent = false;
    const r = await run(c, `from machine import Pin
import time
ps = [Pin(n, Pin.OUT) for n in (19, 18, 2)]
for i in range(20):
  for p in ps: p.toggle()
  time.sleep_ms(3)
  if i == 5: print("go")
print("end")`, (e, h) => {
      if (e.type !== "out" || sent) return;
      sent = true;
      h.edit(gone, 1e-3, 1, 2);
    }, 1e-3);
    expect(r.error, `${id} ${type}`).toBeNull();
    expect(r.out).toEqual(["go", "end"]);
    expect(r.events.filter((e) => e.type === "took").length, `${id} ${type}`).toBeGreaterThan(1);
  }
}, 120_000);

it("a stepper's GND can come loose while it runs", async () => {
  const c = EXAMPLES.find((e) => e.id === "esp32-stepper")!.build();
  const loose = structuredClone(c);
  const m = loose.parts.find((p) => p.type === "stepper")!;
  const g = loose.parts.filter((p) => p.type === "ground").sort((a, b) => Math.hypot(a.x - m.x + 60, a.y - m.y - 45) - Math.hypot(b.x - m.x + 60, b.y - m.y - 45))[0];
  loose.parts = loose.parts.filter((p) => p !== g);
  let sent = false;
  const r = await run(c, `${m && c.parts.find((p) => p.type === "esp32")!.params.code.replace("while True:", "print('go')\nfor z in range(1):")}`, (e, h) => {
    if (e.type !== "out" || sent) return;
    sent = true;
    h.edit(loose, 1e-3, 1, 2);
  }, 1e-3);
  expect(r.error).toBeNull();
}, 120_000);

describe("DS18B20 on 1-Wire", () => {
  const HEAD = "import onewire, ds18x20, time\nfrom machine import Pin\now = onewire.OneWire(Pin(4))\nds = ds18x20.DS18X20(ow)\n";
  const wired = (temps: string[], more: (b: NetBuilder) => void = (b) => R(b, "v", "d", "4.7k"), vdd = "v") =>
    withBoard({ GND: "0", "3V3": "v", "4": "d" }, {}, (b) => {
      temps.forEach((temp, k) => b.part("ds18b20", ["0", "d", vdd], { temp }, `U${k + 5}`));
      more(b);
    }).c;

  it("reads each of several sensors, below zero too, and gives 85 before the first measurement", async () => {
    const r = await run(wired(["21.5", "-10.125", "125"]), `${HEAD}roms = sorted(ds.scan(), key=bytes)
print(len(roms), [r[0] == 0x28 and ow.crc8(r) == 0 for r in roms])
print([ds.read_temp(r) for r in roms])
ds.convert_temp()
time.sleep_ms(700)
print(ow.readbit(), [ds.read_temp(r) for r in roms])
time.sleep_ms(60)
print(sorted([ds.read_temp(r) for r in roms]))`, undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["3 [True, True, True]", "[85.0, 85.0, 85.0]", "0 [85.0, 85.0, 85.0]", "[-10.125, 21.5, 125.0]"]);
    expect(Math.min(...r.v("d"))).toBeLessThan(0.2);
    expect(JSON.stringify(r.events.filter((e) => e.type === "note"))).toBe("[]");
  });

  it("is quicker and coarser with fewer bits, and two that answer at once spoil the sum", async () => {
    const r = await run(wired(["21.9375", "30"]), `${HEAD}a = [r for r in ds.scan()]
for r in a: ds.write_scratch(r, b"\\x00\\x00\\x1f")
ds.convert_temp()
time.sleep_ms(95)
print(sorted([ds.read_temp(r) for r in a]))
ow.reset(); ow.writebyte(ow.SKIP_ROM); ow.writebyte(0xBE)
b = bytearray(9); ow.readinto(b)
print(ow.crc8(b) != 0)`, undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["[21.5, 30.0]", "True"]);
  });

  it("forgets everything without power, and keeps its number when it is renamed", async () => {
    const c = withBoard({ GND: "0", "3V3": "v", "4": "d", "5": "p" }, {}, (b) => (b.part("ds18b20", ["0", "d", "p"], { temp: "20" }, "U5"), R(b, "p", "d", "4.7k"))).c;
    const named = structuredClone(c);
    named.parts.find((p) => p.type === "ds18b20")!.name = "Room";
    let sent = false;
    const r = await run(c, `${HEAD}p = Pin(5, Pin.OUT, value=1); time.sleep_ms(100)
rom = ds.scan()[0]
ds.write_scratch(rom, b"\\x00\\x00\\x1f"); ds.convert_temp(); time.sleep_ms(100)
print(ds.read_temp(rom))
time.sleep_ms(300)
print(ds.read_temp(rom))
p.off(); time.sleep_ms(500); p.on(); time.sleep_ms(200)
print(ds.read_temp(rom), ds.read_scratch(rom)[4])`, (e, h) => {
      if (e.type !== "out" || sent) return;
      sent = true;
      h.edit(named, 1e-3, 1, 2);
    }, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["20.0", "20.0", "85.0 127"]);
  });

  it("doesn't answer without power or a pull-up, and warns about a weak one", async () => {
    const notes = (r: Awaited<ReturnType<typeof run>>) => JSON.stringify(r.events.filter((e) => e.type === "note"));
    const off = await run(wired(["20"], (b) => (R(b, "v", "d", "4.7k"), R(b, "p", "0", "1k")), "p"), `${HEAD}print(ds.scan())\nds.convert_temp()`, undefined, 1e-3);
    expect(off.out).toEqual(["[]"]);
    expect(off.error).toMatch(/OneWireError: no 1-Wire sensor answers on GPIO 4/);
    expect(notes(off)).toMatch(/U5 can't answer: it needs 3\.3 V/);
    const low = await run(wired(["20"], (b) => R(b, "d", "0", "10k")), `${HEAD}print(ds.scan())`, undefined, 1e-3);
    expect(low.out).toEqual(["[]"]);
    expect(notes(low)).toMatch(/Nothing pulls the wire of U5 up/);
    const weak = await run(wired(["20"], () => {}), `${HEAD}print(len(ds.scan()))`, undefined, 1e-3);
    expect(weak.out).toEqual(["1"]);
    expect(notes(weak)).toMatch(/a real sensor needs 4\.7 kΩ/);
  });
});

it("has a clock that starts in 2000 and can be set", async () => {
  const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);
  const days = [[1970, 1, 1], [1980, 12, 31], [1998, 12, 31], [1999, 1, 1], [2000, 1, 1], [2000, 2, 29], [2000, 12, 31], [2024, 2, 29], [2024, 3, 1], [2026, 12, 30], [2099, 12, 31], [2100, 3, 1]];
  const r = await run(c, `import time, machine
print(time.localtime())
r = machine.RTC()
r.datetime((2026, 12, 31, 3, 23, 59, 59, 0))
time.sleep(2)
print(r.datetime()[:7], time.localtime(time.time()))
for d in ${JSON.stringify(days)}:
  s = time.mktime((d[0], d[1], d[2], 12, 34, 56, 0, 0))
  print(s, list(time.gmtime(s)))
r.datetime((1970, 1, 1, 0, 0, 0, 0, 500000))
print(r.datetime()[:7], r.datetime()[7] // 100000)
try:
  time.mktime((2026, 1, 1, 0, 0, 0))
except TypeError:
  print("no")
print(len(machine.unique_id()))`, undefined, 1e-3);
  expect(r.error).toBeNull();
  expect(r.out.slice(0, 2)).toEqual(["(2000, 1, 1, 0, 0, 0, 5, 1)", "(2027, 1, 1, 4, 0, 0, 1) (2027, 1, 1, 0, 0, 1, 4, 1)"]);
  days.forEach(([y, m, d], k) => {
    const at = Date.UTC(y, m - 1, d, 12, 34, 56);
    const year = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400e3) + 1;
    expect(r.out[k + 2]).toBe(`${(at - Date.UTC(2000, 0, 1)) / 1000} [${[y, m, d, 12, 34, 56, (new Date(at).getUTCDay() + 6) % 7, year].join(", ")}]`);
  });
  expect(r.out.slice(-3)).toEqual(["(1970, 1, 1, 3, 0, 0, 0) 5", "no", "6"]);
});

describe("programs from elsewhere", () => {
  const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);

  it("keeps libraries in files of their own, with the editor's line numbers", async () => {
    const code = `import helper
from sub_2 import N
print(helper.half(N), __name__)
helper.half("a")
# file: helper.py
import time
def half(n):
  print("half of", n, time.ticks_ms() >= 0)
  return n / 2
# file: sub_2.py
import helper
N = 8`;
    const r = await run(c, code);
    expect(r.out).toEqual(["half of 8 True", "4.0 __main__", "half of a True"]);
    expect(r.error).toMatch(/"main\.py", line 4[^]*"helper\.py", line 9/);
    expect(errorLine(r.error!)).toBe(9);
  });

  it("says how to add a library that isn't there", async () => {
    const r = await run(c, "from hcsr04 import HCSR04");
    expect(r.error).toMatch(/no module named 'hcsr04'[^]*under a line that says: # file: hcsr04\.py$/);
  });

  it("runs what only makes a real board faster or quieter", async () => {
    const r = await run(c, `import micropython, sys, esp, machine
esp.osdebug(None)
@micropython.native
def f(): return 1
class A:
  @micropython.viper
  def g(self) -> int: return 2
machine.lightsleep(5)
print(f(), A().g(), sys.platform, sys.version_info[0], machine.reset_cause())
print("err", file=sys.stdout)
1 / 0`);
    expect(r.out).toEqual(["1 2 esp32 3 1", "err"]);
    expect(errorLine(r.error!)).toBe(11);
  });

  it("a driver the program brings takes the place of the built-in one, and texts stay as they are", async () => {
    const r = await run(c, "import ssd1306\nprint(ssd1306.MINE, len('''a\n   \n@micropython.native\nb'''))\n# file: ssd1306.py\nMINE = 7");
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["7 27"]);
  });

  it("says that an indent is a tab among spaces", async () => {
    const r = await run(c, "while True:\n  a = 1\n\tb = 2");
    expect(r.error).toMatch(/Line 3 starts with a tab and line 2 with spaces/);
    expect((await run(c, "if 1:\n  a = 1\n    b = 2")).error).not.toMatch(/tab/);
  });

  it("the watchdog bites when it isn't fed", async () => {
    const r = await run(c, "from machine import WDT\nimport time\nw = WDT(timeout=50)\nfor i in range(4):\n  time.sleep_ms(30); w.feed()\nprint('fed')\ntime.sleep_ms(80)\nprint('no')");
    expect(r.out).toEqual(["fed"]);
    expect(r.error).toMatch(/watchdog \(WDT\) wasn't fed for 50 ms/);
  });

  it("reads a line from sys.stdin", async () => {
    const r = await run(c, "import sys\nprint([sys.stdin.readline()])", (e, h) => {
      if (e.type === "asks" && e.prompt !== null) setTimeout(() => h.type("hey"), 10);
    });
    expect(r.out.at(-1)).toBe("['hey\\n']");
  });
});

describe("input()", () => {
  it("waits for a line while the circuit goes on, and interrupts still work", async () => {
    const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);
    const answers = ["Ada", "", " 4\n2 "];
    const r = await run(c, `from machine import Pin, Timer
led = Pin(2, Pin.OUT)
Timer(0).init(period=5, callback=lambda t: led.toggle())
name = input("Name? ")
print("Hello", name)
print([input()])
print([input("n: ")])
Timer(0).deinit()`, (e, h) => {
      if (e.type === "asks" && e.prompt !== null) setTimeout(() => h.type(answers.shift()!), 20);
    }, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["Name? Ada", "Hello Ada", "", "['']", "n:  4 2 ", "[' 4 2 ']"]);
    expect(r.events.flatMap((e) => (e.type === "asks" ? [e.prompt] : []))).toEqual(["Name? ", null, "", null, "n: ", null]);
    // the timer went on blinking meanwhile
    expect(rises(r.t, r.v("x")).length).toBeGreaterThan(1);
  }, 20_000);

  it("takes nothing that was typed when nobody asked", async () => {
    const { c } = withBoard({ GND: "0", "2": "x" }, {}, load);
    let n = 0;
    const r = await run(c, "import time\nprint('a')\ntime.sleep_ms(50)\nprint(input())", (e, h) => {
      if (e.type === "out" && !n++) h.type("early");
      if (e.type === "asks" && e.prompt !== null) setTimeout(() => h.type("late"), 20);
    }, 1e-3);
    expect(r.out).toEqual(["a", "late", "late"]);
  });
});

describe("keypad and encoder", () => {
  const code = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
  const setting = (c: Circuit, type: string, params: Record<string, string>) => {
    const d = structuredClone(c);
    Object.assign(d.parts.find((p) => p.type === type)!.params, params);
    return d;
  };

  it("finds every key of a keypad by its row and column", async () => {
    const c = code("esp32-keypad");
    const scan = c.parts.find((p) => p.type === "esp32")!.params.code.split("typed =")[0];
    for (const key of ["", ..."123A456B789C*0#D"]) {
      const r = await run(setting(c, "keypad", { key }), `${scan}print(scan())`, undefined, 1e-3);
      expect(r.error).toBeNull();
      expect(r.out, key).toEqual([key || "None"]);
    }
  }, 60_000);

  it("opens the lock with the right code only", async () => {
    const c = code("esp32-keypad");
    const keys = ["1", "", "#", "", "1", "", "2", "", "3", "", "4", "", "#"];
    const program = c.parts.find((p) => p.type === "esp32")!.params.code.replace("while True:", "while not led.value():");
    let k = 0;
    let since = 0;
    const r = await run(c, program, (e, h) => {
      if (e.type === "took") since = Infinity;
      if (e.type !== "chunk") return;
      const t = e.t.at(-1)!;
      since = Math.min(since, t);
      // the next key once the program has had time to see the last change
      if (k < keys.length && t - since > 0.06) {
        since = Infinity;
        h.edit(setting(c, "keypad", { key: keys[k++] }), 1e-3, 1, k + 1);
      }
    }, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["Type 1234, then #", "*", "wrong code", "*", "**", "***", "****", "open"]);
  }, 120_000);

  it("counts every click of a knob, both ways, and reads its button", async () => {
    const c = code("esp32-encoder");
    // each change is made when the program says it waits for it
    const changes: Record<string, Record<string, string>> = { right: { pos: "12" }, left: { pos: "-3" }, push: { pos: "-3", pressed: "yes" } };
    let k = 1;
    const r = await run(c, `from machine import Pin
import time
clk = Pin(19, Pin.IN); dt = Pin(18, Pin.IN); sw = Pin(5, Pin.IN, Pin.PULL_UP)
up = 0; down = 0
def turned(p):
  global up, down
  if dt.value(): up += 1
  else: down += 1
clk.irq(turned, Pin.IRQ_FALLING)
for say, there in (("right", lambda: up >= 12), ("left", lambda: down >= 15), ("push", lambda: not sw.value())):
  print(say)
  for i in range(500):
    if there(): break
    time.sleep_ms(20)
  time.sleep_ms(200)
  print(up, down, sw.value())
clk.irq(None)`, (e, h) => {
      for (const line of e.type === "out" ? e.lines : []) if (changes[line]) h.edit(setting(c, "encoder", changes[line]), 1e-3, 1, ++k);
    }, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out).toEqual(["right", "12 0 1", "left", "12 15 1", "push", "12 15 0"]);
  }, 120_000);
});

describe("SPI", () => {
  it("takes what has bytes, and nothing else", async () => {
    const { c } = withBoard({ GND: "0", "18": "x" }, {}, load);
    const r = await run(c, "from machine import SPI\ns = SPI(2)\ns.write('ab'); s.write(b'a'); s.write(bytearray(2))\ntry:\n  s.write(5)\nexcept TypeError:\n  print('no')", undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out.at(-1)).toBe("no");
  });


  it("drives a real 74HC595 by the default pins of SPI(2)", async () => {
    const c = EXAMPLES.find((e) => e.id === "esp32-shift-register")!.build();
    const r = await run(c, `from machine import Pin, SPI
import time
spi = SPI(2, baudrate=100000)
latch = Pin(5, Pin.OUT, value=0)
for b in (0xA5, 0x3C, 0x01):
  spi.write(bytes([b]))
  latch.on(); latch.off()
  time.sleep_ms(4)
  print(b)`, undefined, 1e-3);
    expect(r.error).toBeNull();
    const seen = r.events.flatMap((e) => (e.type === "chunk" ? e.names ?? [] : []));
    const latched = Array.from({ length: 8 }, (_, k) => r.v(seen.find((n) => n.endsWith(`_o${k}d)`))!.slice(2, -1)));
    const shown = latched[0].map((_, i) => latched.reduce((s, v, k) => s | (v[i] > 0.5 ? 1 << k : 0), 0)).filter((v, i, a) => v !== a[i - 1]);
    expect(shown.filter((v) => v !== 0)).toEqual([0xa5, 0x3c, 0x01]);
  });

  it("samples at the right edge in all four modes, both bit orders, and reads what comes back", async () => {
    const { c } = withBoard({ GND: "0", "14": "clk", "13": "d", "12": "q" }, {}, (b) => {
      R(b, "d", "q", "100");
      R(b, "clk", "0", "10k");
    });
    const r = await run(c, `from machine import SPI, SoftSPI, Pin
for mode in range(4):
  s = SPI(1, 50000, polarity=mode >> 1, phase=mode & 1, firstbit=SPI.LSB if mode == 2 else SPI.MSB)
  back = bytearray(2)
  s.write_readinto(b"\\xc1\\x5e", back)
  print(back)
s = SoftSPI(baudrate=50000, sck=Pin(14), mosi=Pin(13), miso=Pin(12))
print(s.read(1, 0x81), SPI(1, baudrate=10000000).read(1))`);
    expect(r.error).toBeNull();
    expect(r.out.slice(0, 4)).toEqual(Array(4).fill("bytearray(b'\\xc1^')"));
    expect(r.out.join("\n")).toContain("b'\\x81' b'\\x00'");
    expect(r.out.join("\n")).toContain("250 kHz at most");
    // the clock of the first byte in mode 0: 8 pulses, each bit 20 µs long
    const up = rises(r.t, r.v("clk")).slice(0, 8);
    for (let k = 1; k < 8; k++) expect((up[k] - up[k - 1]) * 1e6).toBeGreaterThan(19);
  });

  it("an analog output gives its share of 3.3 V, and stops when the pin is used otherwise", async () => {
    const { c } = withBoard({ GND: "0", "25": "a", "32": "a" }, {}, (b) => R(b, "a", "0", "10k"));
    const r = await run(c, `from machine import Pin, DAC, ADC
import time
d = DAC(Pin(25))
for v in (0, 64, 128, 255):
  d.write(v)
  time.sleep_ms(1)
  print(round(ADC(32).read_uv() / 1000))
Pin(25, Pin.OUT, value=0)
time.sleep_ms(1)
print(round(ADC(32).read_uv() / 1000))`);
    expect(r.error).toBeNull();
    [0, 828, 1656, 3300, 0].forEach((mv, k) => expect(Math.abs(Number(r.out[k]) - mv), r.out[k]).toBeLessThan(15));
  });
});

describe("DHT sensors", () => {
  const wired = (params: Record<string, string>, more: (b: NetBuilder) => void = () => {}, vcc = "v") =>
    withBoard({ GND: "0", "3V3": "v", "4": "d" }, {}, (b) => {
      b.part("dht", [vcc, "d", "0"], params, "U5");
      more(b);
    }).c;
  const code = (n = 1, type = "DHT22", wait = 2000) => `import dht, time\nfrom machine import Pin\ns = dht.${type}(Pin(4))\nfor i in range(${n}):\n  s.measure()\n  print("%.1f %.1f" % (s.temperature(), s.humidity()))\n  time.sleep_ms(${wait})`;

  it("reads both models, below zero too", async () => {
    for (const [params, type, want] of [[{ temp: "-7.3", hum: "61.5" }, "DHT22", "-7.3 61.5"], [{ temp: "23.6", hum: "100" }, "DHT22", "23.6 100.0"], [{ temp: "23.6", hum: "40", model: "DHT11" }, "DHT11", "24.0 40.0"]] as const) {
      const r = await run(wired(params), code(1, type, 1), undefined, 1e-3);
      expect(r.error).toBeNull();
      expect(r.out).toEqual([want]);
      // the board's start pulse is on the wire
      expect(Math.min(...r.v("d"))).toBeLessThan(0.2);
    }
  });

  it("gives its old values, and says so, when it is read too soon", async () => {
    const c = wired({ temp: "20" });
    const warm = structuredClone(c);
    warm.parts.find((p) => p.type === "dht")!.params.temp = "30";
    let sent = false;
    const r = await run(c, code(4, "DHT22", 800), (e, h) => {
      if (e.type !== "out" || sent) return;
      sent = true;
      h.edit(warm, 1e-3, 1, 2);
    }, 1e-3);
    expect(r.error).toBeNull();
    expect(r.out.map((l) => l.split(" ")[0])).toEqual(["20.0", "20.0", "20.0", "30.0"]);
    expect(JSON.stringify(r.events.filter((e) => e.type === "note"))).toMatch(/read again too soon/);
  });

  it("doesn't answer without power, without a pull-up or on another pin, and says why", async () => {
    const cases: [Circuit, RegExp][] = [
      [wired({}, (b) => R(b, "p", "0", "1k"), "p"), /U5 can't answer: it needs 3\.3 V/],
      [wired({ pull: "no" }, (b) => R(b, "d", "0", "10k")), /nothing pulls DATA up/],
      [withBoard({ GND: "0", "4": "x" }, {}, load).c, /^\[\]$/],
    ];
    for (const [c, why] of cases) {
      const r = await run(c, code(1), undefined, 1e-3);
      expect(r.error).toMatch(/ETIMEDOUT: no DHT sensor answers on GPIO 4/);
      expect(JSON.stringify(r.events.filter((e) => e.type === "note"))).toMatch(why);
    }
  });
});

describe("asyncio", () => {
  const HEAD = "import asyncio, time\nfrom machine import Pin\n";
  const board = () => withBoard({ GND: "0", "2": "x" }, {}, load).c;
  const lines = async (code: string, c = board()) => {
    const r = await run(c, HEAD + code, undefined, 1e-3);
    return { ...r, out: r.error ? [...r.out, r.error] : r.out };
  };

  it("tasks take turns, each at its own beat, and time passes only once", async () => {
    const r = await lines(`async def tick(name, ms, n):
  for i in range(n):
    print(name, time.ticks_ms())
    await asyncio.sleep_ms(ms)
  return name
async def main():
  a = asyncio.create_task(tick("a", 30, 3))
  b = asyncio.create_task(tick("b", 50, 2))
  print(await a, await b, time.ticks_ms())
asyncio.run(main())`);
    // each line of output takes a moment on the serial port
    expect(r.out.map((l) => l.replace(/\d+$/, (n) => String(Math.round(Number(n) / 10) * 10)))).toEqual(["a 0", "b 0", "a 30", "b 50", "a 60", "a b 100"]);
  });

  it("blinks an LED while another task waits, at the right moments", async () => {
    const r = await lines(`led = Pin(2, Pin.OUT)
async def blink():
  while True:
    led.toggle()
    await asyncio.sleep(0.02)
async def main():
  t = asyncio.create_task(blink())
  await asyncio.sleep_ms(205)
  t.cancel()
  try:
    await t
  except asyncio.CancelledError:
    print("stopped", t.done())
asyncio.run(main())`);
    expect(r.out).toEqual(["stopped True"]);
    const up = rises(r.t, r.v("x"));
    expect(up).toHaveLength(6);
    for (let k = 1; k < up.length; k++) expect(up[k] - up[k - 1]).toBeCloseTo(0.04, 4);
  });

  it("wait_for, gather, Event and Lock do what they do on a board", async () => {
    const r = await lines(`log = []
async def slow(ms, v):
  await asyncio.sleep_ms(ms)
  return v
async def bad():
  raise ValueError("no")
async def user(lock, n):
  async with lock:
    log.append(n); await asyncio.sleep_ms(5); log.append(n)
async def main():
  print(await asyncio.gather(slow(20, 1), slow(10, 2)))
  print(await asyncio.wait_for(slow(5, "in time"), 1))
  try:
    await asyncio.wait_for(slow(500, 0), 0.01)
  except asyncio.TimeoutError:
    print("late")
  print(await asyncio.gather(bad(), slow(1, 3), return_exceptions=True))
  lock = asyncio.Lock()
  await asyncio.gather(user(lock, 1), user(lock, 2))
  print(log)
  e = asyncio.Event()
  asyncio.create_task(setter(e))
  await e.wait()
  print("set", e.is_set())
async def setter(e):
  await asyncio.sleep_ms(3)
  e.set()
asyncio.run(main())
print("after")`);
    expect(r.out).toEqual(["[1, 2]", "in time", "late", "[ValueError('no',), 3]", "[1, 1, 2, 2]", "set True", "after"]);
  });

  it("a Lock goes to the one that waits longest, and survives a cancelled one", async () => {
    const r = await lines(`n = {"a": 0, "b": 0}
async def loop(k, lock):
  while True:
    async with lock:
      n[k] += 1
      await asyncio.sleep_ms(5)
async def take(lock, k):
  await lock.acquire()
  print("got", k)
async def main():
  lock = asyncio.Lock()
  ts = [asyncio.create_task(loop(k, lock)) for k in ("a", "b")]
  await asyncio.sleep_ms(200)
  print(abs(n["a"] - n["b"]) <= 1, n["a"] > 15)
  for t in ts: t.cancel()
  lock = asyncio.Lock()
  await lock.acquire()
  b = asyncio.create_task(take(lock, "b")); c = asyncio.create_task(take(lock, "c"))
  await asyncio.sleep_ms(1)
  b.cancel()
  lock.release()
  await asyncio.sleep_ms(1)
  # cancelled after the lock was handed over
  d = asyncio.create_task(take(lock, "d")); e = asyncio.create_task(take(lock, "e"))
  await asyncio.sleep_ms(1)
  lock.release(); d.cancel()
  await asyncio.sleep_ms(1)
  print(lock.locked(), b.done(), c.done(), d.done(), e.done())
asyncio.run(main())`);
    expect(r.out).toEqual(["True True", "got c", "got e", "True True True True True"]);
  });

  it("gather raises the first error at once; cancel and timeouts reach the tasks inside", async () => {
    const r = await lines(`async def bad():
  await asyncio.sleep_ms(10)
  raise ValueError("no")
async def tick(k):
  try:
    while True:
      await asyncio.sleep_ms(30)
  finally:
    await asyncio.sleep_ms(1)
    print("cleanup", k)
async def main():
  t0 = time.ticks_ms()
  slow = asyncio.create_task(tick("slow"))
  try:
    await asyncio.gather(slow, bad())
  except ValueError:
    print(time.ticks_ms() - t0 < 15, slow.done())
  slow.cancel()
  await asyncio.sleep_ms(5)
  try:
    await asyncio.wait_for_ms(tick("late"), 50)
  except asyncio.TimeoutError:
    print("timeout")
  try:
    await asyncio.wait_for_ms(asyncio.gather(tick("x"), tick("y")), 50)
  except asyncio.TimeoutError:
    print("timeout")
  await asyncio.sleep_ms(5)
  t = asyncio.create_task(asyncio.wait_for(tick("in"), 9))
  await asyncio.sleep_ms(5)
  t.cancel()
  await asyncio.sleep_ms(5)
  print(t.done())
asyncio.run(main())`);
    expect(r.out).toEqual(["True False", "cleanup slow", "cleanup late", "timeout", "timeout", "cleanup x", "cleanup y", "cleanup in", "True"]);
  });

  it("set() then clear() lets everyone go, and a cancelled wait leaves nothing behind", async () => {
    const r = await lines(`async def wait(e, k):
  await e.wait()
  print("go", k)
async def stubborn(e):
  try:
    await e.wait()
  except asyncio.CancelledError:
    t = time.ticks_ms()
    await asyncio.sleep_ms(300)
    print(time.ticks_ms() - t >= 299)
async def main():
  e = asyncio.Event()
  for k in (1, 2): asyncio.create_task(wait(e, k))
  s = asyncio.create_task(stubborn(e))
  await asyncio.sleep_ms(1)
  s.cancel()
  await asyncio.sleep_ms(50)
  e.set(); e.clear()
  await s
asyncio.run(main())`);
    expect(r.out).toEqual(["go 1", "go 2", "True"]);
  });

  it("a flag set by a handler doesn't cut time.sleep short", async () => {
    const r = await lines(`from machine import Timer
flag = asyncio.ThreadSafeFlag()
tick = Timer(0)
tick.init(period=20, callback=lambda t: flag.set())
for i in range(2):
  t = time.ticks_ms()
  time.sleep_ms(100)
  print(time.ticks_ms() - t >= 100)
tick.deinit()`);
    expect(r.out).toEqual(["True", "True"]);
  });

  it("an interrupt wakes a task at once, and errors name their line", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, (b) => void b.part("vpulse", ["x", "0"], { v2: "3.3", delay: "10m", width: "3m", period: "20m", rise: "1u", fall: "1u" }));
    const r = await lines(`flag = asyncio.ThreadSafeFlag()
Pin(4, Pin.IN).irq(lambda p: flag.set(), Pin.IRQ_RISING)
async def main():
  for i in range(3):
    await flag.wait()
    print(time.ticks_ms())
  Pin(4).irq(None)
asyncio.run(main())`, c);
    expect(r.out).toEqual(["10", "30", "50"]);
    expect((await lines("async def main():\n  await asyncio.sleep(0)\n  1/0\nasyncio.run(main())")).error).toMatch(/line 5[^]*ZeroDivisionError/);
    expect((await lines("async def oops():\n  1/0\nasync def main():\n  asyncio.create_task(oops())\n  await asyncio.sleep_ms(5)\n  print('on')\nasyncio.run(main())")).out.join("\n")).toMatch(/wasn't retrieved[^]*ZeroDivisionError[^]*on$/);
    expect((await lines("async def main():\n  pass\nasyncio.run(main)")).error).toMatch(/call the async function/);
  });
});

describe("NeoPixel strips", () => {
  const HEAD = "from machine import Pin\nfrom neopixel import NeoPixel\nimport time\n";
  const wired = (more: (b: NetBuilder) => void, pins: Record<string, string> = {}) => withBoard({ GND: "0", "5V": "v", "18": "d", ...pins }, {}, more).c;
  const last = (events: HostEvent[], c: Circuit, name: string) => {
    const id = c.parts.find((p) => p.name === name)!.id;
    return [...(events.flatMap((e) => (e.type === "pixels" && e.pixels.id === id ? [e.pixels.rgb] : [])).at(-1) ?? [])];
  };
  const strip = (b: NetBuilder, din: string, dout = "nc", count = "4", name = "U5", vcc = "v", gnd = "0") => void b.part("neopixel", [gnd, vcc, din, dout], { count }, name);

  it("sets each LED through a resistor, takes their current, and hands the rest to the next strip", async () => {
    const c = wired((b) => {
      R(b, "d", "q", "330");
      strip(b, "q", "next");
      strip(b, "next", "end", "8", "U6");
    });
    const r = await run(c, `${HEAD}s = NeoPixel(Pin(18), 6)\ns[0] = (255, 0, 0)\ns[3] = (1, 2, 3)\ns[-1] = (0, 0, 255)\nt = time.ticks_us()\ns.write()\nprint(time.ticks_diff(time.ticks_us(), t), s[3], len(s))\ntime.sleep_ms(20)\ns.fill((255, 255, 255))\ns.write()\ntime.sleep_ms(20)`);
    expect(r.error).toBeNull();
    expect(last(r.events, c, "U5")).toEqual(Array(12).fill(255));
    expect(last(r.events, c, "U6")).toEqual([...Array(6).fill(255), ...Array(18).fill(0)]);
    const first = r.events.flatMap((e) => (e.type === "pixels" ? [[...e.pixels.rgb]] : []));
    expect(first[0]).toEqual([255, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3]);
    // 144 bits of 1.25 µs are 180 µs
    const [us, ...rest] = r.out[0].split(" ");
    expect(Number(us)).toBeGreaterThan(180);
    expect(Number(us)).toBeLessThan(195);
    expect(rest.join(" ")).toBe("(1, 2, 3) 6");
  });

  it("the current is 20 mA for each full colour, and survives an edit", async () => {
    const c = wired((b) => {
      R(b, "v", "p", "1");
      strip(b, "d", "nc", "4", "U5", "p");
      R(b, "x", "0", "1k");
    });
    const more = structuredClone(c);
    more.parts.find((p) => p.type === "resistor" && p.params.R === "1k")!.params.R = "2k";
    let sent = false;
    const r = await run(c, `${HEAD}s = NeoPixel(Pin(18), 4)\ns.fill((255, 255, 0))\ns.write()\nfor i in range(40): time.sleep_ms(5)\nprint(1)`, (e, h) => {
      if (e.type !== "pixels" || sent) return;
      sent = true;
      h.edit(more, 5e-5, 1, 2);
    });
    expect(r.error).toBeNull();
    expect(r.events.filter((e) => e.type === "took").length).toBeGreaterThan(1);
    // 8 colours of 20 mA, and 1 mA for each chip
    expect(r.v("v").at(-1)! - r.v("p").at(-1)!).toBeCloseTo(0.164, 3);
  });

  it("a strip cut to fewer LEDs takes the current of those", async () => {
    const c = wired((b) => {
      R(b, "v", "p", "1");
      strip(b, "d", "nc", "16", "U5", "p");
    });
    const cut = structuredClone(c);
    cut.parts.find((p) => p.type === "neopixel")!.params.count = "1";
    let sent = false;
    const r = await run(c, `${HEAD}s = NeoPixel(Pin(18), 16)\ns.fill((255, 255, 255))\ns.write()\ntime.sleep_ms(20)\nprint(1)\ntime.sleep_ms(50)`, (e, h) => {
      if (e.type !== "out" || sent) return;
      sent = true;
      h.edit(cut, 1e-3, 1, 2);
    }, 1e-3);
    expect(r.error).toBeNull();
    const amps = r.v("v").map((v, k) => v - r.v("p")[k]);
    expect(Math.max(...amps)).toBeGreaterThan(0.5);
    expect(amps.at(-1)!).toBeLessThan(0.08);
  });

  it("stays dark without power, without a common ground, at DOUT, or on another pin, and says why", async () => {
    const code = `${HEAD}s = NeoPixel(Pin(18), 4)\ns.fill((9, 9, 9))\ns.write()\ntime.sleep_ms(5)`;
    const cases: [Circuit, RegExp][] = [
      [wired((b) => { R(b, "p", "0", "1k"); strip(b, "d", "nc", "4", "U5", "p"); }), /U5 stays dark: it needs 5 V/],
      [wired((b) => { strip(b, "nc", "d"); R(b, "nc", "0", "1k"); }), /gets the data at DOUT/],
      [wired((b) => { strip(b, "other"); R(b, "d", "0", "1k"); R(b, "other", "0", "1k"); }), /No strip hears GPIO 18/],
      [wired((b) => { strip(b, "d2"); R(b, "d", "d2", "10k"); R(b, "d2", "0", "10k"); }), /No strip hears GPIO 18/],
      [wired((b) => load(b)), /There is no NeoPixel strip/],
    ];
    for (const [c, why] of cases) {
      const r = await run(c, code);
      expect(r.error).toBeNull();
      expect(r.events.some((e) => e.type === "pixels")).toBe(false);
      expect(JSON.stringify(r.events.filter((e) => e.type === "note"))).toMatch(why);
    }
  });

  it("the example's program goes round at the speed it asks for", async () => {
    const c = EXAMPLES.find((e) => e.id === "esp32-neopixel")!.build();
    const code = c.parts.find((p) => p.type === "esp32")!.params.code.replace("while True:", "for k in range(20):");
    const r = await run(c, `${code}print(time.ticks_ms())\n`, undefined, 1e-3);
    expect(r.error).toBeNull();
    expect(Number(r.out[0])).toBeGreaterThanOrEqual(800);
    expect(Number(r.out[0])).toBeLessThan(830);
    expect(last(r.events, c, c.parts.find((p) => p.type === "neopixel")!.name).some((v) => v > 0)).toBe(true);
  });
});

describe("the board's supply", () => {
  const HIGH = "from machine import Pin\nimport time\nPin(23, Pin.OUT, value=1)\n";
  const fed = (V: string, usb: string, pin = "3V3") =>
    withBoard({ GND: "0", [pin]: "s", "23": "x" }, { usb }, (b) => {
      b.part("vdc", ["s", "0"], { V });
      R(b, "x", "0", "1k");
    }).c;

  it.each([["no"], ["yes"]])("goes on when the voltage on 3V3 is raised while it runs (USB: %s)", async (usb) => {
    for (const [from, to] of [["3.0", "3.7"], ["3.3", "4.2"], ["3.3", "5"]]) {
      const c = fed(from, usb);
      const more = structuredClone(c);
      more.parts.find((p) => p.type === "vdc")!.params.V = to;
      let sent = false;
      const r = await run(c, `${HIGH}for i in range(100): time.sleep_ms(5)\nprint("on")`, (e, h) => {
        if (e.type !== "chunk" || sent) return;
        sent = true;
        h.edit(more, 5e-5, 1, 2);
      });
      expect([r.error, r.out], `${from} to ${to}`).toEqual([null, ["on"]]);
      expect(sent).toBe(true);
      expect(r.v("s").at(-1)).toBeCloseTo(Number(to), 2);
    }
  });

  it("a high pin gives what the supply does", async () => {
    for (const V of [3.3, 3, 2.7]) {
      const r = await run(fed(String(V), "no"), `${HIGH}time.sleep_ms(5)`);
      expect(r.v("x").at(-1)).toBeCloseTo((V * 1000) / 1030, 1);
    }
  });
});

describe("I2C: current sensor and clock", () => {
  const HEAD = "from machine import I2C, Pin\nimport struct, time\ni2c = I2C(0, scl=Pin(22), sda=Pin(21))\ndef get(a, r, n): return i2c.readfrom_mem(a, r, n)\n";
  const board = (more: (b: NetBuilder) => void) => withBoard({ GND: "0", "3V3": "v", "22": "scl", "21": "sda" }, {}, more).c;
  /** 12 V through the sensor into 24 Ω */
  const meter = (load = "24", params = {}, volts = "12") =>
    board((b) => {
      b.part("vdc", ["in", "0"], { V: volts });
      b.part("ina219", ["v", "0", "scl", "sda", "load", "in"], params);
      b.part("resistor", ["load", "0"], { R: load });
    });

  it("reads voltage, current and power, once it is calibrated", async () => {
    const { out, error } = await run(meter(), `${HEAD}A = 0x40
def reg(r, f=">h"): return struct.unpack(f, get(A, r, 2))[0]
print(hex(reg(0, ">H")), reg(4), reg(3))
i2c.writeto_mem(A, 5, struct.pack(">H", 4097))
print(reg(5), reg(1), (reg(2, ">H") >> 3) * 4, reg(4), reg(3), reg(2) & 3)
i2c.writeto_mem(A, 0, b"\\x80\\x00")
print(reg(5))`);
    expect(error).toBeNull();
    // 12 V / 24.1 Ω, and 37 µA into the sensor, are 497.96 mA: 49.80 mV on the shunt, 11.95 V behind it, 5.95 W in steps of 2 mW
    expect(out).toEqual(["0x399f 0 0", "4096 4980 11952 4980 2976 2", "0"]);
  });

  it("has a sign, ranges and an overflow, and measures once when told so", async () => {
    // a source of 12 V behind the sensor pushes the current back
    const back = board((b) => {
      b.part("vdc", ["in", "0"], { V: "10" });
      b.part("ina219", ["v", "0", "scl", "sda", "load", "in"]);
      b.part("resistor", ["load", "s"], { R: "0.9" });
      b.part("vdc", ["s", "0"], { V: "12" });
    });
    const { out, error } = await run(back, `${HEAD}A = 0x40
def reg(r, f=">h"): return struct.unpack(f, get(A, r, 2))[0]
print(reg(1))
i2c.writeto_mem(A, 0, b"\\x01\\x9f")
print(reg(1), reg(2, ">H") >> 3)
i2c.writeto_mem(A, 5, b"\\xff\\xfe")
print(reg(2) & 1)`);
    expect(error).toBeNull();
    // 2 A back is −200 mV; the smallest range ends at 40 mV
    expect(out).toEqual(["-20000", "-4000 2550", "1"]);
  });

  it("measures the weather, by Bosch's formulas, after the time it needs", async () => {
    const code = EXAMPLES.find((e) => e.id === "esp32-altimeter")!.build().parts.find((p) => p.type === "esp32")!.params.code;
    const driver = code.slice(code.indexOf("# file: bme280.py"));
    for (const [temp, hum, press] of [["22", "45", "1013"], ["-20", "80", "300"], ["60", "5", "1100"], ["0", "100", "700"]]) {
      const c = board((b) => void b.part("bme280", ["v", "0", "scl", "sda"], { temp, hum, press }));
      const { out, error } = await run(c, `${HEAD}from bme280 import BME280
s = BME280(i2c)
print(hex(get(0x76, 0xD0, 1)[0]), get(0x76, 0xF7, 8))
t, h, p = s.read()
print("%.2f %.1f %.1f" % (t, h, p))
i2c.writeto_mem(0x76, 0xF2, b"\\x00"); i2c.writeto_mem(0x76, 0xF4, b"\\x25")
a = get(0x76, 0xFD, 2), get(0x76, 0xF3, 1)[0]
time.sleep_ms(10); print(a[0] != get(0x76, 0xFD, 2), a[1], get(0x76, 0xFD, 2), get(0x76, 0xF4, 1)[0])
${driver}`);
      expect(error).toBeNull();
      expect(out[0]).toBe("0x60 b'\\x80\\x00\\x00\\x80\\x00\\x00\\x80\\x00'");
      const got = out[1].split(" ").map(Number);
      expect(got[0]).toBeCloseTo(Number(temp), 1);
      expect(Math.abs(got[1] - Number(hum))).toBeLessThan(0.15);
      expect(got[2]).toBeCloseTo(Number(press), 0);
      // humidity switched off: its number is fixed; the chip is asleep again
      expect(out[2]).toBe("True 8 b'\\x80\\x00' 36");
    }
  });

  it("tells the time, counts on, and rolls over", async () => {
    const c = board((b) => void b.part("ds3231", ["0", "v", "scl", "sda"], { start: "set", time: "2028-02-28 23:59:58" }));
    const { out, error } = await run(c, `${HEAD}def now(): return " ".join("%02x" % b for b in get(0x68, 0, 7))
print(now()); time.sleep(3); print(now())
i2c.writeto_mem(0x68, 0, bytes((0x59, 0x59, 0x71, 7, 0x31, 0x12, 0x99)))
print(now()); time.sleep_ms(1100); print(now())
print("%02x %02x" % tuple(get(0x68, 0x0E, 2)), get(0x68, 0x11, 1)[0], get(0x68, 0x12, 2))`, undefined, 1e-3);
    expect(error).toBeNull();
    // 28 February 2028 is a Monday, and that year has a 29th
    expect(out.slice(0, 2)).toEqual(["58 59 23 01 28 02 28", "01 00 00 02 29 02 28"]);
    // 11:59:59 PM in twelve-hour mode, at the end of the century: bit 7 of the month turns
    expect(out.slice(2, 4)).toEqual(["59 59 71 07 31 12 99", "00 00 52 01 01 81 00"]);
    // the pointer goes from the last register to the seconds
    expect(out[4]).toMatch(/^1c 08 25 b'\\x00\\x00'$/);
  });

  it("knows that it was never set, and raises its alarm", async () => {
    const c = board((b) => void b.part("ds3231", ["0", "v", "scl", "sda"], { start: "lost" }));
    const { out, error } = await run(c, `${HEAD}print(" ".join("%02x" % b for b in get(0x68, 0, 7)), hex(get(0x68, 0x0F, 1)[0]))
i2c.writeto_mem(0x68, 7, b"\\x02\\x80\\x80\\x80")
i2c.writeto_mem(0x68, 0x0F, b"\\x00")
print(get(0x68, 0x0F, 1)[0]); time.sleep(3); print(get(0x68, 0x0F, 1)[0])
i2c.writeto_mem(0x68, 0x0F, b"\\x00"); print(get(0x68, 0x0F, 1)[0])`, undefined, 1e-3);
    expect(error).toBeNull();
    expect(out).toEqual(["00 00 00 01 01 01 00 0x88", "0", "1", "0"]);
  });
});

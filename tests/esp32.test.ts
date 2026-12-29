import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { physicalNetlist } from "../src/model/kicad";
import { overloads } from "../src/model/power";
import type { Circuit } from "../src/model/types";
import { BOARD_PADS, BOARD_PINS, GPIO_PINS, PIN_3V3, PIN_5V, PIN_EN, GND_PINS } from "../src/parts/esp32";
import { getDef } from "../src/parts/library";
import { breadPlace, breadRoute } from "../src/perfboard/bread";
import { checkBoard } from "../src/perfboard/check";
import { boardNetlist } from "../src/perfboard/parts";
import { shapeOf } from "../src/perfboard/shapes";
import { runNetlist } from "../src/sim/engine";
import { opFromValues } from "../src/sim/snapshot";
import { heldCurrent } from "../src/sim/tranStats";
import { type NetBuilder, withBoard } from "./build";

async function live(c: Circuit) {
  const nl = generateNetlist(c, { analysis: "op", saveCurrents: true, pinCurrents: true });
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  const at = new Map(r.vectors.map((v) => [v.name, v.re[0]]));
  return { nl, op: opFromValues(nl, c, [...at.keys()], (n) => at.get(n)) };
}

describe("ESP32 board: the part", () => {
  it("has the 38 pins of a DevKitC V4, on the pads of Espressif's footprint", () => {
    expect(BOARD_PINS).toHaveLength(38);
    expect(getDef("esp32").pins.map((p) => p.name)).toEqual(BOARD_PINS.map((p) => p.name));
    const pad = (name: string) => BOARD_PADS[BOARD_PINS.findIndex((p) => p.name === name)];
    expect(["3V3", "EN", "36", "GND", "5V", "CLK", "15", "GND2"].map(pad)).toEqual(["1", "2", "3", "14", "19", "20", "23", "38"]);
    expect(new Set(BOARD_PADS).size).toBe(38);
  });

  it("makes SPICE only for connected pins, and never puts the program in the netlist", () => {
    const { c } = withBoard({ GND: "0", "2": "out" }, { code: "secret_program()" }, (b) => b.part("resistor", ["out", "0"], { R: "1k" }));
    const nl = generateNetlist(c, { analysis: "op", pinCurrents: true });
    expect(nl.text).not.toContain("secret_program");
    expect(nl.text.match(/^VU1_d\d+/gm)).toEqual(["VU1_d2"]);
    expect(nl.text.match(/^Vocp/gm)).toHaveLength(4); // GND and pin 2, and the resistor's two
    expect(nl.warnings).toEqual([]);
  });

  it("is an open input on every pin when no program runs", async () => {
    const { c } = withBoard({ GND: "0", "4": "x" }, {}, (b) => {
      b.part("vdc", ["v", "0"], { V: "3.3" });
      b.part("resistor", ["v", "x"], { R: "10k" });
    });
    expect((await live(c)).op.nodeV.x).toBeCloseTo(3.3, 3);
  });

  it("feeds 3V3 and 5V from USB, and takes its own 55 mA from a battery without it", async () => {
    const usb = withBoard({ GND: "0", "3V3": "a", "5V": "b" }, {}, (b) => b.part("resistor", ["a", "0"], { R: "33" }));
    const { op } = await live(usb.c);
    expect(op.nodeV.a).toBeGreaterThan(3.27);
    expect(op.nodeV.a).toBeLessThan(3.31);
    expect(op.nodeV.b).toBeGreaterThan(4.6);
    const bat = withBoard({ GND: "0", "5V": "b" }, { usb: "no" }, (b) => b.part("vdc", ["b", "0"], { V: "5" }, "V1"));
    const r = await live(bat.c);
    expect(-r.op.pinI![bat.c.parts.find((p) => p.name === "V1")!.id][0]).toBeCloseTo(0.055, 3);
  });

  it("doesn't push current back into a supply that is higher", async () => {
    const { c, id } = withBoard({ GND: "0", "5V": "b" }, {}, (b) => b.part("vdc", ["b", "0"], { V: "5.5" }));
    expect((await live(c)).op.pinI![id][PIN_5V]).toBeGreaterThan(0.045);
  });

  it("runs in every analysis", async () => {
    const { c } = withBoard({ GND: "0", "3V3": "a", "4": "x", EN: "e" }, {}, (b) => {
      b.part("resistor", ["a", "x"], { R: "10k" });
      b.part("capacitor", ["x", "0"], { C: "1u" });
      b.part("vsin", ["s", "0"], { ac: "1" });
      b.part("resistor", ["s", "0"], { R: "1k" });
    });
    for (const kind of ["op", "tran", "ac", "dc"] as const) {
      const nl = generateNetlist({ ...c, analysis: { ...c.analysis, kind } });
      expect([kind, nl.errors]).toEqual([kind, []]);
      expect([kind, (await runNetlist(nl.text)).errors]).toEqual([kind, []]);
    }
  });
});

describe("ESP32 board: warnings", () => {
  const warningsOf = (c: Circuit) => generateNetlist(c, { analysis: "op" }).warnings.join("\n");
  const pull = (b: NetBuilder) => void b.part("resistor", ["x", "0"], { R: "1k" });

  it("says what is missing or wired to the wrong pin", () => {
    expect(warningsOf(withBoard({ "4": "x" }, {}, pull).c)).toMatch(/no GND connected/);
    expect(warningsOf(withBoard({ GND: "0", "4": "x" }, { usb: "no" }, pull).c)).toMatch(/no power/);
    expect(warningsOf(withBoard({ GND: "0", CMD: "x" }, {}, pull).c)).toMatch(/CMD is wired to the board's flash memory/);
    expect(warningsOf(withBoard({ GND: "0", "1": "x" }, {}, pull).c)).toMatch(/GPIO 1 is the USB serial port/);
    expect(warningsOf(withBoard({ GND3: "0", "4": "x" }, {}, pull).c)).toBe("");
  });

  it("refuses a second board, and one inside a component", () => {
    const two = withBoard({ GND: "0", "4": "x" }, {}, (b) => b.part("esp32", BOARD_PINS.map((q) => (q.name === "GND" ? "0" : q.name === "4" ? "x" : "")), {}, "U2"));
    expect(generateNetlist(two.c).errors.join()).toMatch(/Only one programmable board/);
    expect(generateNetlist(withBoard({ GND: "0", "4": "x" }, {}, pull).c, { analysis: "none" }).errors.join()).toMatch(/can't be inside a component/);
  });

  it("marks 5 V on a pin, and a pin below ground", async () => {
    const five = withBoard({ GND2: "0", "34": "x" }, {}, (b) => b.part("vdc", ["x", "0"], { V: "5" }));
    expect(overloads(five.c, (await live(five.c)).op).get(five.id)?.message).toMatch(/GPIO 34 has 5 V on it, over the 3.6 V/);
    const neg = withBoard({ GND: "0", "4": "x" }, {}, (b) => b.part("vdc", ["0", "x"], { V: "2" }));
    expect(overloads(neg.c, (await live(neg.c)).op).get(neg.id)?.message).toMatch(/GPIO 4 is 2 V below its GND/);
    const fine = withBoard({ GND: "0", "4": "x" }, {}, (b) => b.part("vdc", ["x", "0"], { V: "3.3" }));
    expect(overloads(fine.c, (await live(fine.c)).op).size).toBe(0);
  });

  it("marks a pin that carries more than 40 mA", () => {
    const { c, id } = withBoard({ GND: "0", "4": "x" }, {}, pull);
    const pinI = BOARD_PINS.map((_, k) => (k === GPIO_PINS.get(4) ? -0.055 : 0));
    expect(overloads(c, { nodeV: {}, partI: {}, pinI: { [id]: pinI } }).get(id)?.message).toMatch(/pin 4 carries 55 mA, over the 40 mA/);
  });
});

describe("ESP32 board: building it", () => {
  const blink = () =>
    withBoard({ GND: "0", "2": "led", "4": "btn" }, {}, (b) => {
      b.part("resistor", ["led", "k"], { R: "220" });
      b.part("led", ["k", "0"]);
      b.part("button_no", ["btn", "0"]);
    }).c;

  it("is one line in the parts list, with a pad for every pin", () => {
    const nl = physicalNetlist(blink());
    const u = nl.parts.find((p) => p.type === "esp32")!;
    expect(u.spec.fp).toBe("PCM_Espressif:ESP32-DevKitC");
    expect(u.pins.map((p) => p.pad)).toEqual(BOARD_PADS);
    expect(nl.table.filter((r) => /ESP32/.test(r.value))).toHaveLength(1);
  });

  it("has two rows of pins ten holes apart", () => {
    const s = shapeOf("PCM_Espressif:ESP32-DevKitC");
    const at = (n: number) => s.pads.find((q) => q.n === String(n))!;
    expect([at(1), at(19), at(20), at(38)].map((q) => [q.x, q.y])).toEqual([[0, 0], [0, 18], [10, 18], [10, 0]]);
  });

  it("goes on a breadboard, with everything connected", () => {
    const nl = boardNetlist(blink());
    const board = breadPlace(nl);
    const { links } = breadRoute(nl, board);
    const check = checkBoard(nl, { ...board, links });
    expect(check.waiting).toEqual([]);
    expect(check.missing).toEqual([]);
    expect(check.problems).toEqual([]);
  });
});

it("the special pins are where the names say", () => {
  expect([PIN_3V3, PIN_EN, PIN_5V].map((k) => BOARD_PINS[k].name)).toEqual(["3V3", "EN", "5V"]);
  expect(GND_PINS.map((k) => BOARD_PINS[k].name)).toEqual(["GND", "GND2", "GND3"]);
});

describe("ESP32 board: its supply and its limits", () => {
  const warningsOf = (c: Circuit) => generateNetlist(c, { analysis: "op" }).warnings.join("\n");
  const fed = (pin: string, V: string, usb: string) => withBoard({ GND: "0", [pin]: "s" }, { usb }, (b) => b.part("vdc", ["s", "0"], { V }, "V1"));

  it("warns about USB and another supply at once", () => {
    for (const pin of ["5V", "3V3"]) {
      expect(warningsOf(fed(pin, pin === "5V" ? "5" : "3.3", "yes").c)).toMatch(new RegExp(`from its USB and from V1 on ${pin}`));
      expect(warningsOf(fed(pin, "5", "no").c)).not.toMatch(/from its USB/);
    }
  });

  it("warns about too much on the 5V pin, and about a supply the wrong way round", async () => {
    const message = async (V: string) => {
      const { c, id } = fed("5V", V, "no");
      return overloads(c, (await live(c)).op).get(id)?.message ?? "";
    };
    expect(await message("5")).toBe("");
    expect(await message("12")).toMatch(/5V pin has 12 V on it/);
    expect(await message("-1")).toMatch(/wrong way round/);
  });

  it("warns about a pull-up on GPIO 12", () => {
    const { c } = withBoard({ GND: "0", "3V3": "v", "12": "x" }, {}, (b) => b.part("resistor", ["v", "x"], { R: "10k" }));
    expect(warningsOf(c)).toMatch(/GPIO 12 has a pull-up/);
  });

  it("counts short pulses over a pin's limit, but not the spike that charges a gate", () => {
    const wave = (on: number) => {
      const t = [0, 1e-3, 1e-3 + 1e-8, 1e-3 + on, 1e-3 + on + 1e-8, 10e-3];
      return heldCurrent(t, [0, 0, 0.08, 0.08, 0, 0], 0, 5);
    };
    expect(wave(1e-3)).toBeCloseTo(0.08, 3);
    expect(wave(1e-6)).toBeLessThan(0.002);
  });

  it("lists the wires that end under the board before the board", async () => {
    const { buildSteps } = await import("../src/perfboard/output");
    const nl = boardNetlist(EXAMPLES.find((e) => e.id === "esp32-fan")!.build());
    const board = breadPlace(nl);
    const done = { ...board, links: breadRoute(nl, board).links };
    const groups = buildSteps(done, checkBoard(nl, done));
    expect(groups[0].title).toMatch(/put these in first/);
    expect(groups[0].steps.every((s) => /under U1/.test(s.how))).toBe(true);
    expect(groups.at(-1)!.steps.some((s) => /U1/.test(s.how))).toBe(false);
  });
});

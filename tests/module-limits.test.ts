/** What the data sheets of modules and chips allow, and what the encoder and the keypad do without a board. */
import { describe, expect, it } from "vitest";
import { hitLooseEnd } from "../src/editor/hit";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { boardOverload, stressOverload, stressesOf } from "../src/model/power";
import { physicalNetlist } from "../src/model/kicad";
import type { PartInstance } from "../src/model/types";
import { stepFor } from "../src/sim/liveDeck";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder, withBoard } from "./build";

const part = (type: string, params: Record<string, string> = {}): PartInstance => ({ id: "a", type, name: "U5", x: 0, y: 0, rot: 0, mirror: false, params });
const at = (p: PartInstance, supply: number) => stressOverload(p, stressesOf(p).map((_, k) => ({ max: k ? -supply : supply, min: k ? -supply : supply })))?.message ?? "";

describe("limits of modules and chips", () => {
  it("warns about too much supply, and a reversed one", () => {
    for (const type of ["ds18b20", "dht", "sonar", "lcd1602", "oled", "lm75", "ina219", "ds3231", "bme280"]) {
      expect(at(part(type), 3.3), type).toBe("");
      expect(at(part(type), 5.1), type).toBe("");
      expect(at(part(type), 12), type).toMatch(/12 V on its supply, over/);
      expect(at(part(type), -5), type).toMatch(/wrong way round/);
    }
  });

  it("warns about a 74HC595's current, for one output and for all", () => {
    const pins = (one: number, n: number) => Array.from({ length: 16 }, (_, k) => (k === 5 ? one * n : k >= 7 && k < 7 + n ? -one : 0));
    expect(boardOverload(part("hc595"), pins(8e-3, 8))).toBeNull();
    expect(boardOverload(part("hc595"), pins(21e-3, 8))?.message).toMatch(/168 mA together, over the 70 mA/);
    expect(boardOverload(part("hc595"), pins(51e-3, 1))?.message).toMatch(/One output of U5 carries 51 mA, over the 35 mA/);
  });

  it("warns about a motor driver's and a TL431's current and supply", () => {
    const out = (i: number) => [0, 0, 0, i, 0, -i, i];
    expect(boardOverload(part("hbridge"), out(1.9))).toBeNull();
    expect(boardOverload(part("hbridge"), out(2.5))?.message).toMatch(/gives its motor 2.5 A, over the 2 A one channel of the L298N can give/);
    expect(boardOverload(part("hbridge", { model: "TB6612" }), out(1.5))?.message).toMatch(/over the 1.2 A/);
    expect(at(part("hbridge"), 24)).toBe("");
    expect(at(part("hbridge", { model: "TB6612" }), 24)).toMatch(/13.5 V/);
    expect(at(part("hbridge"), -5)).toMatch(/wrong way round/);
    expect(boardOverload(part("tl431"), [0.05, -0.05, 0])).toBeNull();
    expect(boardOverload(part("tl431"), [0.12, -0.12, 0])?.message).toMatch(/120 mA through its cathode/);
    expect(at(part("tl431"), 40)).toMatch(/cathode to anode/);
    expect(at(part("tl431"), -0.7)).toMatch(/wrong way round/);
    expect(at(part("tl431"), 2.5)).toBe("");
    expect(at(part("pir"), 3.3)).toBe("");
    expect(at(part("pir"), 24)).toMatch(/on its supply/);
  });

  it("says why an HC-SR04 on 3.3 V is silent", () => {
    const says = (net: string, model: string) => {
      const { c } = withBoard({ GND: "0", "3V3": "v", "5V": "w", "5": "t", "18": "e" }, {}, (b) => void b.part("sonar", [net, "t", "e", "0"], { model }, "U5"));
      return generateNetlist(c).warnings.filter((w) => /needs 5 V to answer/.test(w)).length;
    };
    expect([says("v", "HC-SR04"), says("v", "HC-SR04P"), says("w", "HC-SR04")]).toEqual([1, 0, 0]);
  });

  it("gives the bare DHT22 its four pins on a board", () => {
    const pads = (pull: string) => {
      const b = new NetBuilder();
      b.part("dht", ["v", "d", "0"], { pull }, "U5");
      b.part("vdc", ["v", "0"], { V: "3.3" });
      b.part("resistor", ["v", "d"], { R: "10k" });
      const n = physicalNetlist(b.c, { mount: "tht", handSoldered: true });
      return n.parts.find((p) => p.type === "dht" || /DHT/.test(p.value))!;
    };
    expect(pads("yes").spec.fp).toMatch(/1x03/);
    expect(pads("no").spec.fp).toMatch(/1x04/);
    // GND on the fourth, the third has nothing in it
    expect(pads("no").pins.map((p) => p.pad)).toEqual(["1", "2", "4"]);
  });
});

describe("an LED the wrong way round", () => {
  it("is told apart from one that is only off", () => {
    expect(at(part("led"), -9)).toBe("");
    const led = (v: number) => stressOverload(part("led"), [{ max: v, min: v }])?.message ?? "";
    expect(led(4.9)).toBe("");
    expect(led(5.2)).toMatch(/5.2 V on it the wrong way round.*Swap connections/);
  });
});

describe("a relay's flyback diode", () => {
  const says = (q: string, diode: [string, string]) => {
    const b = new NetBuilder();
    b.part("vdc", ["v", "0"], { V: "12" });
    const low = q === "npn" || q === "nmos";
    b.part("relay_spst", low ? ["v", "c", "x", "y"] : ["c", "0", "x", "y"], {}, "K1");
    // C, B, E or D, G, S
    b.part(q, ["c", "g", low ? "0" : "v"], {}, "Q1");
    b.part("diode", diode, {}, "D1");
    return generateNetlist(b.c).warnings.filter((w) => /K1's coil/.test(w)).join();
  };
  it("is called out when it is backwards, on either side of the switch", () => {
    for (const q of ["npn", "nmos"]) {
      expect(says(q, ["c", "v"]), q).toBe("");
      expect(says(q, ["v", "c"]), q).toMatch(/D1 is the wrong way round across K1's coil/);
    }
    for (const q of ["pnp", "pmos"]) {
      expect(says(q, ["0", "c"]), q).toBe("");
      expect(says(q, ["c", "0"]), q).toMatch(/D1 is the wrong way round/);
    }
  });
});

describe("a wire's loose end", () => {
  it("is one that no pin and no other wire touches", () => {
    const b = new CircuitBuilder("t");
    b.add("resistor", 200, 200);
    b.c.wires.push({ id: "a", points: [{ x: 230, y: 200 }, { x: 330, y: 200 }] });
    expect(hitLooseEnd(b.c, { x: 332, y: 201 }, 7)).toEqual({ x: 330, y: 200 });
    expect(hitLooseEnd(b.c, { x: 230, y: 200 }, 7)).toBeNull();
    b.c.wires.push({ id: "b", points: [{ x: 330, y: 100 }, { x: 330, y: 300 }] });
    expect(hitLooseEnd(b.c, { x: 330, y: 200 }, 7)).toBeNull();
  });
});

describe("input parts without a board", () => {
  it("steps finely enough for every pulse of an encoder", () => {
    const c = EXAMPLES.find((e) => e.id === "esp32-encoder")!.build();
    c.parts = c.parts.filter((p) => p.type !== "esp32");
    for (const rate of [1, 5, 50]) expect(stepFor(c, rate)).toBeLessThanOrEqual(2e-3);
  });

  it("solves a half-wired keypad in every analysis", async () => {
    for (const kind of ["op", "ac", "tran"] as const) {
      const b = new NetBuilder();
      b.part("vsin", ["r", "0"], {});
      b.part("keypad", ["r", "", "", "", "c", "", "", ""], { key: "5" });
      b.part("resistor", ["c", "0"], { R: "1k" });
      b.b.analysis({ kind });
      const r = await runNetlist(generateNetlist(b.c).text);
      expect(r.ok, `${kind} ${r.errors.join("\n")}`).toBe(true);
    }
  });
});

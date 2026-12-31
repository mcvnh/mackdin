/** The motor driver, the TL431, the joystick and the motion detector: each gives what its description says. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { sideLabels } from "../src/editor/router";
import { symbolFor } from "../src/parts/library";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

async function op(b: NetBuilder) {
  b.c.analysis.kind = "op";
  const nl = generateNetlist(b.c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  return (net: string) => r.vectors.find((v) => v.name === `v(${net})`)!.re[0];
}

/** The voltages at the motor's ends (a 12 Ω load) for the levels at IN1, IN2 and EN. */
async function drive(model: string, in1: number, in2: number, en: number | null, load = "12") {
  const b = new NetBuilder();
  b.part("vdc", ["vs", "0"], { V: "12" });
  b.part("vdc", ["a", "0"], { V: String(in1 * 3.3) });
  b.part("vdc", ["b", "0"], { V: String(in2 * 3.3) });
  if (en !== null) b.part("vdc", ["en", "0"], { V: String(en * 3.3) });
  b.part("hbridge", ["a", "b", "en", "vs", "0", "o1", "o2"], { model });
  b.part("resistor", ["o1", "o2"], { R: load });
  const v = await op(b);
  return { o1: v("o1"), o2: v("o2"), motor: v("o1") - v("o2") };
}

describe("motor driver", () => {
  it("turns the motor either way, less what the chip loses", async () => {
    // L298N: 1.35 V above and 1.2 V below at 1 A; at the 0.81 A of this load a little less
    const i = (12 - 1.4) / (12 + 1.15);
    expect((await drive("L298N", 1, 0, 1)).motor).toBeCloseTo(12 * i, 1);
    expect((await drive("L298N", 0, 1, 1)).motor).toBeCloseTo(-12 * i, 1);
    expect((await drive("TB6612", 1, 0, 1)).motor).toBeCloseTo((12 * 12) / 12.5, 1);
    expect((await drive("TB6612", 0, 1, 1)).motor).toBeCloseTo((-12 * 12) / 12.5, 1);
  });

  it("brakes and lets go as each chip's truth table says", async () => {
    // a brake holds both ends at one supply rail; a released bridge leaves them to the 100 kΩ
    const both = async (m: string, a: number, b: number, en: number) => {
      const r = await drive(m, a, b, en);
      expect(Math.abs(r.motor), `${m} ${a}${b}${en}`).toBeLessThan(0.05);
      return r.o1;
    };
    expect(await both("L298N", 1, 1, 1)).toBeGreaterThan(10);
    await both("L298N", 0, 0, 1);
    await both("L298N", 1, 0, 0);
    for (const [a, b, en] of [[1, 1, 1], [1, 0, 0], [0, 0, 1]]) await both("TB6612", a, b, en);
  });

  it("with EN left open is on for the L298N and off for the TB6612", async () => {
    expect((await drive("L298N", 1, 0, null)).motor).toBeGreaterThan(9);
    expect(Math.abs((await drive("TB6612", 1, 0, null)).motor)).toBeLessThan(0.05);
  });
});

describe("TL431", () => {
  const shunt = async (r1: string | null, supply = "12", feed = "470") => {
    const b = new NetBuilder();
    b.part("vdc", ["in", "0"], { V: supply });
    b.part("resistor", ["in", "k"], { R: feed });
    b.part("tl431", ["k", "0", r1 ? "ref" : "k"]);
    if (r1) {
      b.part("resistor", ["k", "ref"], { R: r1 });
      b.part("resistor", ["ref", "0"], { R: "10k" });
    }
    return (await op(b))("k");
  };

  it("holds 2.495 V, or what its divider sets", async () => {
    expect(await shunt(null)).toBeCloseTo(2.495, 1);
    // 2.495 × (1 + 10k/10k) + 2 µA × 10k
    expect(await shunt("10k")).toBeCloseTo(5.01, 1);
  });

  it("conducts like a diode the wrong way round", async () => {
    const b = new NetBuilder();
    b.part("vdc", ["in", "0"], { V: "12" });
    b.part("resistor", ["in", "a"], { R: "1k" });
    b.part("tl431", ["0", "a", "a"]);
    const v = (await op(b))("a");
    expect(v).toBeGreaterThan(0.5);
    expect(v).toBeLessThan(0.9);
  });

  it("draws nothing below that, and pulls down to about 2 V as a comparator", async () => {
    expect(await shunt("10k", "4")).toBeGreaterThan(3.8);
    const b = new NetBuilder();
    b.part("vdc", ["in", "0"], { V: "12" });
    b.part("vdc", ["ref", "0"], { V: "3" });
    b.part("resistor", ["in", "k"], { R: "1k" });
    b.part("tl431", ["k", "0", "ref"]);
    const k = (await op(b))("k");
    expect(k).toBeGreaterThan(1.5);
    expect(k).toBeLessThan(2.3);
  });

  it.each(["1n", "100n", "1u", "100u"])("settles after a load step with %s on it", async (C) => {
    const b = new NetBuilder();
    b.part("vdc", ["in", "0"], { V: "12" });
    b.part("resistor", ["in", "k"], { R: "220" });
    b.part("tl431", ["k", "0", "k"]);
    b.part("capacitor", ["k", "0"], { C });
    b.part("ipulse", ["k", "0"], { i1: "0", i2: "-10m", delay: "1m", width: "10", period: "20" });
    b.c.analysis.kind = "tran";
    b.c.analysis.tran.stop = "5m";
    const nl = generateNetlist(b.c);
    expect(nl.errors).toEqual([]);
    const r = await runNetlist(nl.text);
    const v = r.vectors.find((x) => x.name === "v(k)")!.re;
    const late = Array.from(v).filter((_, k) => r.x!.re[k] > 4e-3);
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(2e-3);
    expect(late.at(-1)).toBeCloseTo(2.495, 1);
  });
});

describe("joystick", () => {
  const read = async (params: Record<string, string>) => {
    const b = new NetBuilder();
    b.part("vdc", ["v", "0"], { V: "3.3" });
    b.part("joystick", ["0", "v", "x", "y", "sw"], params);
    b.part("resistor", ["v", "sw"], { R: "45k" });
    const v = await op(b);
    return [v("x"), v("y"), v("sw")];
  };

  it("gives half the supply in the middle and each end at its ends", async () => {
    const [x, y, sw] = await read({});
    expect(x).toBeCloseTo(1.65, 2);
    expect(y).toBeCloseTo(1.65, 2);
    expect(sw).toBeGreaterThan(3.2);
    const [x2, y2, sw2] = await read({ x: "100", y: "-100", pressed: "yes" });
    expect(x2).toBeCloseTo(3.3, 2);
    expect(y2).toBeCloseTo(0, 2);
    expect(sw2).toBeCloseTo(0, 2);
  });

  it("draws the stick where it is", () => {
    expect(symbolFor("joystick", { x: "100", y: "0" }).circles![1].cx).toBeGreaterThan(symbolFor("joystick", {}).circles![1].cx);
  });
});

describe("motion detector", () => {
  const out = async (motion: string, vcc = "5") => {
    const b = new NetBuilder();
    b.part("vdc", ["v", "0"], { V: vcc });
    b.part("pir", ["v", "o", "0"], { motion });
    b.part("resistor", ["o", "0"], { R: "1Meg" });
    return (await op(b))("o");
  };

  it("goes to 3.3 V on movement, and only with enough supply", async () => {
    expect(await out("yes")).toBeCloseTo(3.3, 1);
    expect(await out("no")).toBeCloseTo(0, 3);
    expect(await out("yes", "3.3")).toBeCloseTo(0, 3);
  });
});

it("a part's name and value keep clear of a lead that leaves its right side", () => {
  const b = new NetBuilder();
  const id = b.part("npn", ["", "", ""]);
  const q = b.c.parts.find((p) => p.id === id)!;
  expect(sideLabels(q).nameY).toBe(-2);
  const { nameY, valueY } = sideLabels({ ...q, mirror: true });
  expect(nameY).toBeLessThan(-4);
  // the value is about 7 high, and stands on this line
  expect(valueY - 7).toBeGreaterThan(4);
});

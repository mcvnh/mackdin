/** Forward voltage of each LED colour: ngspice against the diode equation worked out by hand. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { LED_COLORS } from "../src/parts/models";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

/** kT/q at SPICE's usual 27 °C */
const VT = (1.380649e-23 * 300.15) / 1.602176634e-19;

/** Forward voltage at a current: V = N·VT·ln(I/Is + 1) + I·Rs. */
function handVf(color: string, i: number): number {
  const { is, n, rs } = LED_COLORS[color];
  return Number(n) * VT * Math.log(i / Number(is) + 1) + i * Number(rs);
}

/** The same through a series resistor from a supply, solved by bisection on the current. */
function handVfFrom(color: string, supply: number, r: number): number {
  let lo = 0;
  let hi = supply / r;
  for (let k = 0; k < 60; k++) {
    const i = (lo + hi) / 2;
    if (handVf(color, i) + i * r > supply) hi = i;
    else lo = i;
  }
  return handVf(color, lo);
}

async function nodeVoltage(b: NetBuilder, net: string): Promise<number> {
  b.b.analysis({ kind: "op" });
  const nl = generateNetlist(b.c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  const v = r.vectors.find((x) => x.name === `v(${net})` || x.name === net);
  if (!v) throw new Error(`no ${net} in ${r.vectors.map((x) => x.name).join(", ")}`);
  return v.re[0];
}

/** 5 V through 220 Ω into `load`, which is wired to the net "a". */
function fed(load: (b: NetBuilder) => void): NetBuilder {
  const b = new NetBuilder();
  b.part("vdc", ["vcc", "0"], { V: "5" });
  b.part("resistor", ["vcc", "a"], { R: "220" });
  load(b);
  return b;
}

/** typical datasheet forward voltage at 20 mA, as a range */
const DATASHEET: Record<string, [number, number]> = {
  red: [1.8, 2.0],
  yellow: [2.0, 2.2],
  green: [2.1, 2.3],
  blue: [3.0, 3.4],
  white: [3.0, 3.4],
};

describe("LED forward voltage", () => {
  it("has a datasheet range for every colour", () => {
    expect(Object.keys(DATASHEET).sort()).toEqual(Object.keys(LED_COLORS).sort());
  });

  it.each(Object.keys(LED_COLORS))("%s matches the diode equation and the datasheet", async (color) => {
    const at20mA = new NetBuilder();
    at20mA.part("vdc", ["vcc", "0"], { V: "5" });
    at20mA.part("resistor", ["vcc", "a"], { R: String((5 - handVf(color, 0.02)) / 0.02) });
    at20mA.part("led", ["a", "0"], { color });
    const vf = await nodeVoltage(at20mA, "a");
    expect(vf).toBeCloseTo(handVf(color, 0.02), 3);
    expect(vf).toBeGreaterThanOrEqual(DATASHEET[color][0]);
    expect(vf).toBeLessThanOrEqual(DATASHEET[color][1]);

    const from5V = fed((b) => b.part("led", ["a", "0"], { color }));
    expect(await nodeVoltage(from5V, "a")).toBeCloseTo(handVfFrom(color, 5, 220), 3);
  });

  it("keeps the red LED's published numbers: 1.83 V at 14.4 mA from 5 V through 220 Ω", async () => {
    const v = await nodeVoltage(fed((b) => b.part("led", ["a", "0"], { color: "red" })), "a");
    expect(v).toBeCloseTo(1.83, 2);
    expect(((5 - v) / 220) * 1000).toBeCloseTo(14.4, 1);
  });

  it("is the same in the RGB LED and the 7-segment display", async () => {
    const want = handVfFrom("blue", 5, 220);
    expect(await nodeVoltage(fed((b) => b.part("rgbled", ["", "", "a", "0"])), "a")).toBeCloseTo(want, 3);
    expect(await nodeVoltage(fed((b) => b.part("seg7", ["a", "", "", "", "", "", "", "0"], { color: "blue" })), "a")).toBeCloseTo(want, 3);
  });
});

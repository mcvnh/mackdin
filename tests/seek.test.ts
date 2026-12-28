import { describe, expect, it } from "vitest";
import { rangeFor, seek, standardValues } from "../src/sim/seek";
import { mainOptions } from "../src/sim/mainOptions";
import { withValue } from "../src/sim/sweep";
import { generateNetlist } from "../src/model/netlist";
import { numbersOf } from "../src/results/numbers";
import type { Circuit } from "../src/model/types";
import { NetBuilder } from "./build";
import { runNetlist } from "../src/sim/engine";

const go = async (f: (v: number) => number, want: number, now: number, limits = {}) => {
  let runs = 0;
  const s = await seek(async (v) => (runs++, f(v)), want, rangeFor(now, limits)!);
  return { ...s, runs };
};

describe("finding a value", () => {
  it("closes in on it from either side, over decades, in few runs", async () => {
    for (const [now, want] of [[1e3, 1e3], [1e3, 47], [1e3, 3.3e5], [10, 9.99], [1e3, 1.5]]) {
      const s = await go((v) => 1 / v, 1 / want, now);
      expect(s.found).toBe(true);
      expect(s.value / want).toBeCloseTo(1, 4);
      expect(s.runs).toBeLessThan(45);
    }
  });
  it("takes the nearest of two answers", async () => {
    // a load's power: the same on both sides of a match at 50 Ω
    const f = (v: number) => (100 * v) / (v + 50) ** 2;
    expect((await go(f, 0.4, 200)).value).toBeGreaterThan(50);
    expect((await go(f, 0.4, 10)).value).toBeLessThan(50);
  });
  it("says when it can't: out of reach, a jump, no effect, nothing to measure", async () => {
    expect(await go((v) => (100 * v) / (v + 50) ** 2, 0.6, 50)).toMatchObject({ found: false, why: "never", got: 0.5, value: 50 });
    const jump = await go((v) => (v < 777 ? 0 : 5), 2, 1000);
    expect(jump).toMatchObject({ found: false, why: "jumps" });
    expect(jump.value / 777).toBeCloseTo(1, 3);
    expect(await go(() => 3, 2, 1000)).toMatchObject({ found: false, why: "same" });
    expect(await go(() => NaN, 2, 1000)).toMatchObject({ found: false, why: "none" });
  });
  it("a steep curve is no jump, and is followed to the target itself", async () => {
    // a diode's current against its voltage: microamperes to amperes within half a volt
    const s = await go((v) => 1e-12 * (Math.exp(v / 0.02585) - 1), 1e-5, 0.6);
    expect(s.found).toBe(true);
    expect((s as { got: number }).got / 1e-5).toBeCloseTo(1, 4);
  });
  it("a step near nothing isn't an answer for a small target", async () => {
    expect(await go((v) => (v < 777 ? 0 : 5), 0.05, 1000)).toMatchObject({ found: false, why: "jumps" });
  });
  it("a gap without a measurement doesn't hide an answer beyond it", async () => {
    const s = await go((v) => (v > 1500 && v < 4000 ? NaN : v), 8000, 1000);
    expect(s.value / 8000).toBeCloseTo(1, 4);
  });
  it("keeps to a slider's travel, a supply's sign, and refuses a formula", async () => {
    expect((await go((v) => v * v, 900, 50, { kind: "range", min: 0, max: 100 })).value).toBeCloseTo(30, 2);
    expect((await go((v) => v, -7, -12)).value).toBeCloseTo(-7, 3);
    expect(rangeFor(NaN, {})).toBeNull();
    expect(rangeFor(0, {})).toBeNull();
  });
  it("offers what can be bought", () => {
    expect(standardValues(1592, "Ω")).toEqual([1500, 1600]);
    expect(standardValues(9.5e3, "Ω")).toEqual([9100, 10000]);
    expect(standardValues(1000, "Ω")).toEqual([1000]);
    expect(standardValues(1.05e-7, "F")).toEqual([1e-7, 1.2e-7]);
    expect(standardValues(9e-8, "F")).toEqual([8.2e-8, 1e-7]);
    expect(standardValues(5, "V")).toEqual([]);
  });
});

const find = (c: Circuit, part: string, key: string, vector: (nl: ReturnType<typeof generateNetlist>) => string, label: string, want: number, now: number) =>
  seek(
    async (v) => {
      const cv = withValue(c, c.parts.find((p) => p.name === part)!.id, key, String(v));
      const nl = generateNetlist(cv, mainOptions(cv));
      const r = await runNetlist(nl.text);
      return numbersOf(r.kind, r.vectors.find((q) => q.name === vector(nl))!, r.x?.re).find((n) => n.label === label)?.value ?? NaN;
    },
    want,
    rangeFor(now, {})!,
  );

it("simulated: R for a 1 kHz corner, and the feedback of an LM317-style divider", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], { ac: "1" }, "V1");
  b.part("resistor", ["in", "out"], { R: "100" }, "R1");
  b.part("capacitor", ["out", "0"], { C: "100n" }, "C1");
  b.c.analysis = { ...b.c.analysis, kind: "ac", ac: { sweep: "dec", points: "50", fstart: "1", fstop: "10Meg" } };
  const s = await find(b.c, "R1", "R", () => "v(out)", "−3 dB corner", 1000, 100);
  expect(s.found).toBe(true);
  // 1/(2π·100 nF·1 kHz) = 1591.5 Ω; "3 dB" is 0.2 % off 1/√2
  expect(s.value / 1591.55).toBeCloseTo(1, 2);

  const d = new NetBuilder();
  d.part("vdc", ["vcc", "0"], { V: "12" }, "V1");
  d.part("resistor", ["vcc", "out"], { R: "10k" }, "R1");
  d.part("resistor", ["out", "0"], { R: "10k" }, "R2");
  d.c.analysis = { ...d.c.analysis, kind: "op" };
  const t = await find(d.c, "R2", "R", () => "v(out)", "Value", 3.3, 1e4);
  expect(t.value / ((3.3 / 8.7) * 1e4)).toBeCloseTo(1, 4);
});

it("temperatures near 0 °C reach the simulator as plain numbers", async () => {
  for (const [temp, line] of [["-500m", ".temp -0.5"], ["-0.5", ".temp -0.5"], ["0.25", ".temp 0.25"], ["85", ".temp 85"]]) {
    const b = new NetBuilder();
    b.c.analysis.temp = temp;
    expect(generateNetlist(b.c, mainOptions(b.c)).text.split("\n")).toContain(line);
  }
});

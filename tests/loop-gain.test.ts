/** Loop gain, phase margin and gain margin from a loop probe, against loops worked out by hand. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { phaseDeg, magDb } from "../src/results/data";
import { loopMeasures } from "../src/results/measurements";
import { runNetlist } from "../src/sim/engine";
import { loopDeck, withLoopGains } from "../src/sim/loopGain";
import { NetBuilder } from "./build";

const ac = { kind: "ac" as const, ac: { sweep: "dec" as const, points: "50", fstart: "1", fstop: "10Meg" } };

async function loop(b: NetBuilder) {
  b.b.analysis(ac);
  const nl = generateNetlist(b.c);
  expect(nl.errors).toEqual([]);
  const r = await withLoopGains(await runNetlist(nl.text), nl, runNetlist);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  const v = r.vectors.find((x) => x.name.startsWith("loop("))!;
  expect(v, r.warnings.join("\n")).toBeDefined();
  const f = r.x!.re;
  const at = (hz: number) => f.findIndex((x) => x >= hz * 0.9999);
  return { r, v, f, at, m: Object.fromEntries(loopMeasures(f, magDb(v), phaseDeg(v))) };
}

/** An inverting stage of gain −A made of a VCVS, through three equal RC sections with buffers between them, back to its input. */
function threePoles(A: string, flip = false) {
  const b = new NetBuilder();
  b.part("vcvs", ["x1", "0", "0", "in"], { gain: A });
  for (const k of [1, 2, 3]) {
    b.part("resistor", [`x${k}`, `y${k}`], { R: "1k" });
    b.part("capacitor", [`y${k}`, "0"], { C: "159.155n" }); // 1 kHz
    b.part("vcvs", [`x${k + 1}`, "0", `y${k}`, "0"], { gain: "1" });
  }
  b.part("loop_probe", flip ? ["in", "x4"] : ["x4", "in"]);
  b.part("resistor", ["in", "0"], { R: "1Meg" });
  return b;
}

describe("loop probe", () => {
  it("three equal poles at 1 kHz oscillate at a gain of 8: T(jω) = A / (1 + jf/1k)³", async () => {
    for (const flip of [false, true]) {
      const { v, at, m } = await loop(threePoles("4", flip));
      for (const hz of [1, 100, 1000, 10000]) {
        const k = at(hz);
        const f = hz / 1000;
        expect(Math.hypot(v.re[k], v.im![k])).toBeCloseTo(4 / (1 + f * f) ** 1.5, 3);
        expect(phaseDeg(v)[k]).toBeCloseTo((-3 * Math.atan(f) * 180) / Math.PI, 0);
      }
      // half the critical gain: 6.02 dB of gain margin at √3 kHz, and crossover where (1+f²)^1.5 = 4
      expect(m["Gain margin"]).toMatch(/^6\.0 dB @ 1\.73\d kHz/);
      const fc = Math.sqrt(4 ** (2 / 3) - 1);
      expect(parseFloat(m["Phase margin"])).toBeCloseTo(180 - (3 * Math.atan(fc) * 180) / Math.PI, 0);
      expect(m.Crossover).toMatch(/^1\.23\d kHz/);
    }
    expect((await loop(threePoles("16"))).m["Phase margin"]).toMatch(/^-.*unstable/);
  });

  it("counts loading both ways: a divider of finite impedance on each side of the probe", async () => {
    // −100 amplifier with 1 kΩ output resistance, probe, then 1 kΩ to the input and 1 kΩ to ground: T = 100 · 1k/3k
    const b = new NetBuilder();
    b.part("vcvs", ["e", "0", "0", "in"], { gain: "100" });
    b.part("resistor", ["e", "o"], { R: "1k" });
    b.part("loop_probe", ["o", "p"]);
    b.part("resistor", ["p", "in"], { R: "1k" });
    b.part("resistor", ["in", "0"], { R: "1k" });
    const { v } = await loop(b);
    expect(v.re[0]).toBeCloseTo(100 / 3, 3);
  });

  it("changes nothing in the other vectors, and ignores the other sources' AC magnitudes", async () => {
    const b = threePoles("4");
    b.part("vsin", ["s", "0"], { ac: "1" });
    b.part("resistor", ["s", "in"], { R: "1Meg" });
    const { r, v } = await loop(b);
    // the added 1 MΩ to the source is a load on an ideal output: no change
    expect(v.re[0]).toBeCloseTo(4, 3);
    const plain = await runNetlist(generateNetlist(b.c).text);
    expect(r.vectors.find((x) => x.name === "v(in)")!.re).toEqual(plain.vectors.find((x) => x.name === "v(in)")!.re);
  });

  it("drives only the probe", () => {
    const deck = loopDeck("* t\nV1 a 0 DC 0 AC 1 SIN(0 1 1k)\nI2 a 0 AC {m} 90\nVLP1 a b DC 0\nIVLP1_i 0 a DC 0\n.end", "VLP1", "i");
    expect(deck).toBe("* t\nV1 a 0 DC 0 SIN(0 1 1k)\nI2 a 0\nVLP1 a b DC 0\nIVLP1_i 0 a DC 0 AC 1\n.end");
  });

  it("is a plain wire in other analyses, and says when it is wired so that it measures nothing", async () => {
    const b = new NetBuilder();
    b.part("vdc", ["a", "0"], { V: "5" });
    b.part("loop_probe", ["a", "b"]);
    b.part("resistor", ["b", "0"], { R: "1k" });
    const r = await runNetlist(generateNetlist(b.c, { analysis: "op", saveCurrents: true, pinCurrents: true }).text);
    expect(r.vectors.find((x) => x.name === "v(b)")!.re[0]).toBeCloseTo(5, 9);
    b.part("loop_probe", ["a", "a"]);
    expect(generateNetlist(b.c).warnings.join()).toMatch(/LP2 measures nothing: both its pins are on the same net/);
  });
});

describe("loop measurements", () => {
  it("a loop with two integrators starts at −180°, not +180°", () => {
    const f = Array.from({ length: 200 }, (_, i) => 10 ** (i / 40));
    // T = (1 + jf/100) · (1k/f)² · −1: the zero gives the margin
    const db = f.map((x) => 20 * Math.log10((1000 / x) ** 2 * Math.hypot(1, x / 100)));
    const ph = f.map((x) => 180 + (Math.atan(x / 100) * 180) / Math.PI);
    const pm = parseFloat(Object.fromEntries(loopMeasures(f, db, ph))["Phase margin"]);
    expect(pm).toBeGreaterThan(85);
    expect(pm).toBeLessThan(90);
  });
});

/** Tolerance runs: the draws, the spread against theory, and what causes it. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { numbersOf } from "../src/results/numbers";
import { runNetlist } from "../src/sim/engine";
import { runCount, sweepCombos, sweepTarget } from "../src/sim/sweep";
import { band, DEFAULT_TOLERANCE, draw, influences, keepOf, offValue, onGrid, random, spreadOf, toleranceParts, toleranceRuns, type ToleranceRun } from "../src/sim/tolerance";
import { eng } from "../src/model/units";
import { NetBuilder } from "./build";

const near = (got: number, want: number, rel: number) => expect(Math.abs(got / want - 1), `${got} against ${want}`).toBeLessThan(rel);

it("draws stay in the tolerance: even ones with σ = 1/√3 of it, a bell curve with σ = 1/3", () => {
  const rnd = random(1);
  const even = draw(20000, "uniform", rnd);
  const bell = draw(20000, "normal", rnd);
  for (const d of [even, bell]) expect(d.every((v) => v >= -1 && v <= 1)).toBe(true);
  near(spreadOf(even).sigma, 1 / Math.sqrt(3), 0.02);
  near(spreadOf(bell).sigma, 0.3289, 0.02); // 1/3, less what is cut off at 3σ
  expect(Math.abs(spreadOf(even).mean)).toBeLessThan(0.02);
  expect(draw(5, "uniform", random(7))).toEqual(draw(5, "uniform", random(7)));
});

describe("a divider and an RC filter", () => {
  const divider = () => {
    const b = new NetBuilder();
    b.part("vdc", ["in", "0"], { V: "10" }, "V1");
    b.part("resistor", ["in", "out"], { R: "9k" }, "R1");
    b.part("resistor", ["out", "0"], { R: "1k" }, "R2");
    b.part("resistor", ["in", "0"], { R: "{X}" }, "R3");
    b.part("capacitor", ["out", "0"], { C: "1n" }, "C1");
    return b.c;
  };

  it("varies the parts with a value and a tolerance, and nothing else", () => {
    const c = divider();
    const parts = toleranceParts(c, DEFAULT_TOLERANCE);
    expect(parts.map((p) => [p.name, p.tol])).toEqual([["R1", 0.05], ["R2", 0.05], ["C1", 0.1]]);
    const off = offValue(c, parts, [1, -1, 0.5]);
    const val = (n: string, k: string) => off.parts.find((p) => p.name === n)!.params[k];
    expect([val("R1", "R"), val("R2", "R"), val("C1", "C"), val("R3", "R"), val("V1", "V")]).toEqual(["9.45k", "950", "1.05n", "{X}", "10"]);
    expect(c.parts.find((p) => p.name === "R1")!.params.R).toBe("9k");
    expect(toleranceParts(c, { ...DEFAULT_TOLERANCE, R: "0", C: "", V: "2" }).map((p) => p.name)).toEqual(["V1"]);
    expect([toleranceRuns({ ...DEFAULT_TOLERANCE, runs: "99999" }), toleranceRuns({ ...DEFAULT_TOLERANCE, runs: "x" })]).toEqual([1000, 100]);
  });

  it("gives the spread theory gives, and shares it between the resistors", async () => {
    const b = new NetBuilder();
    b.part("vdc", ["in", "0"], { V: "10" }, "V1");
    b.part("resistor", ["in", "out"], { R: "9k" }, "R1");
    b.part("resistor", ["out", "0"], { R: "1k" }, "R2");
    b.part("resistor", ["in", "0"], { R: "1k" }, "R3");
    b.c.analysis = { ...b.c.analysis, kind: "op" };
    const parts = toleranceParts(b.c, DEFAULT_TOLERANCE);
    const rnd = random(1);
    const runs: ToleranceRun[] = [];
    for (let k = 0; k < 300; k++) {
      const dev = draw(parts.length, "uniform", rnd);
      const r = await runNetlist(generateNetlist(offValue(b.c, parts, dev)).text);
      runs.push({ dev, ...keepOf(r, new Set(["v(out)"]), 300, () => []) });
    }
    const v = runs.map((r) => numbersOf("op", r.vectors[0], r.x)[0].value);
    // V = 10·R2/(R1+R2): each resistor's 5 % moves it by 0.9 × 5 % × 1 V, evenly spread
    const s = spreadOf(v, { min: 0.95, max: 1.05 });
    near(s.sigma, (Math.SQRT2 * 0.045) / Math.sqrt(3), 0.06);
    near(s.mean, 1, 0.005);
    expect(s.min).toBeGreaterThan(10 * (950 / (950 + 9450)) - 1e-6);
    expect(s.max).toBeLessThan(10 * (1050 / (1050 + 8550)) + 1e-6);
    // the sum of two even spreads of ±45 mV is beyond ±50 mV 19.8 % of the time
    expect(Math.abs(s.pass / 300 - 0.802)).toBeLessThan(0.06);
    const why = influences(parts, runs, v);
    expect(why.map((p) => p.name).sort()).toEqual(["R1", "R2"]);
    for (const p of why) expect(Math.abs(p.share - 0.5)).toBeLessThan(0.1);
    expect(why.find((p) => p.name === "R1")!.up).toBe(false);
  });

  it("measures an AC run's corner as a number", async () => {
    const b = new NetBuilder();
    b.part("vsin", ["in", "0"], { ac: "1" }, "V1");
    b.part("resistor", ["in", "out"], { R: "1k" }, "R1");
    b.part("capacitor", ["out", "0"], { C: "100n" }, "C1");
    b.c.analysis = { ...b.c.analysis, kind: "ac", ac: { sweep: "dec", points: "50", fstart: "10", fstop: "100k" } };
    const r = await runNetlist(generateNetlist(b.c).text);
    const n = numbersOf("ac", r.vectors.find((v) => v.name === "v(out)")!, r.x!.re, { a: 1591.55 });
    const of = (l: string) => n.find((q) => q.label === l)!;
    near(of("−3 dB corner").value, 1591.55 * 0.9976, 0.003); // −3 dB is a hair before 1/√2
    near(of("Gain at cursor A").value, -3.0103, 0.003);
    near(of("Phase at cursor A").value, -45, 0.003);
  });
});

it("a flat supply still has an average, and a run without a corner isn't within limits", () => {
  const n = numbersOf("tran", { name: "v(out)", type: "voltage", re: [5, 5, 5] }, [0, 1, 2]);
  expect(n.find((q) => q.label === "Average")).toEqual({ label: "Average", value: 5, unit: "V" });
  expect(spreadOf([1, NaN, 3], { min: 0 })).toMatchObject({ n: 2, pass: 2, mean: 2 });
});

it("the band holds every run, whatever its time steps", () => {
  expect(onGrid([0, 2, 4], [0, 2, 0], [0, 1, 3, 4])).toEqual([0, 1, 1, 0]);
  expect(band([{ x: [0, 4], y: [0, 4] }, { x: [0, 2, 4], y: [1, 1, 1] }], [0, 2, 4])).toEqual({ lo: [0, 1, 1], hi: [1, 2, 4] });
});

it("long waveforms are thinned to fit, keeping both ends", () => {
  const n = 100_001;
  const x = Array.from({ length: n }, (_, k) => k);
  const r = keepOf({ ok: true, kind: "tran", plotName: "", x: { name: "time", type: "time", re: x }, vectors: [{ name: "v(a)", type: "voltage", re: x }, { name: "v(b)", type: "voltage", re: x }], complex: false, points: n, errors: [], warnings: [], ms: 0 }, new Set(["v(a)"]), 100, (v, t) => numbersOf("tran", v, t));
  expect(r.vectors.map((v) => v.name)).toEqual(["v(a)"]);
  expect(r.x!.length * 2 * 100).toBeLessThanOrEqual(1.01e7);
  expect([r.x![0], r.x![r.x!.length - 1], r.vectors[0].re.length]).toEqual([0, n - 1, r.x!.length]);
});

it("a sweep's random variables are drawn together, not in every combination", () => {
  const b = new NetBuilder();
  for (const n of ["R1", "R2", "R3"]) b.part("resistor", ["a", "0"], { R: "10k" }, n);
  const [r1, r2, r3] = ["R1", "R2", "R3"].map((n) => b.c.parts.find((p) => p.name === n)!.id);
  b.c.analysis = { ...b.c.analysis, kind: "ac", sweep: { on: true, part: r1, param: "R", values: "10k ±5% mc 8", more: [{ part: r2, param: "R", values: "1k 2k" }, { part: r3, param: "R", values: "10k ±5% mc 8" }] } };
  const { dims } = sweepTarget(b.c)!;
  const combos = sweepCombos(dims);
  expect(runCount(dims)).toBe(16);
  expect(combos).toHaveLength(16);
  // the first one slowest, as before
  expect(combos.slice(0, 2).map((x) => x[1])).toEqual(["1k", "2k"]);
  // two parts of one value don't move together
  expect(combos.every((x) => x[0] !== x[2])).toBe(true);
  expect(new Set(combos.map((x) => `${x[0]} ${x[2]}`)).size).toBe(8);
});

it("a long waveform is measured before it is thinned, and its spikes stay in the band", () => {
  // 1 % duty pulses, 5 samples to a pulse out of 500
  const n = 200_000;
  const x = Array.from({ length: n }, (_, k) => k * 1e-6);
  const y = x.map((_, k) => (k % 500 < 5 ? 1 : 0));
  const v = { name: "v(a)", type: "voltage", re: y };
  const kept = keepOf({ ok: true, kind: "tran", plotName: "", x: { name: "time", type: "time", re: x }, vectors: [v], complex: false, points: n, errors: [], warnings: [], ms: 0 }, new Set(["v(a)"]), 200, (q, t) => numbersOf("tran", q, t));
  expect(kept.x!.length).toBeLessThan(n / 5);
  expect(kept.numbers!["v(a)"]).toEqual(numbersOf("tran", v, x));
  near(kept.numbers!["v(a)"].find((q) => q.label === "RMS")!.value, 0.1, 0.02);
  // every one of the 400 pulses is still there
  const pulses = new Set(kept.x!.filter((_, k) => kept.vectors[0].re[k] === 1).map((t) => Math.floor(t / 500e-6 + 1e-6)));
  expect(pulses.size).toBe(400);
});

it("a peaking low-pass's corner is under its passband, in every run", () => {
  const f = Array.from({ length: 201 }, (_, k) => 100 * 10 ** (k / 50));
  const corner = (q: number, f0: number) => {
    const re = f.map((x) => 1 / Math.hypot(1 - (x / f0) ** 2, x / f0 / q));
    const m = numbersOf("ac", { name: "v(out)", type: "voltage", re, im: re.map(() => 0) }, f);
    const k = 1 - 1 / (2 * q * q);
    near(m.find((v) => v.label === "−3 dB corner")!.value, f0 * Math.sqrt(k + Math.sqrt(k * k + 10 ** 0.3 - 1)), 2e-3);
    // and the high-pass that mirrors it
    const h = numbersOf("ac", { name: "v(out)", type: "voltage", re: f.map((x) => (x / f0) ** 2 / Math.hypot(1 - (x / f0) ** 2, x / f0 / q)), im: re.map(() => 0) }, f);
    near(h.find((v) => v.label === "−3 dB corner")!.value, f0 / Math.sqrt(k + Math.sqrt(k * k + 10 ** 0.3 - 1)), 2e-3);
  };
  for (const q of [0.6, 0.707, 1, 1.3, 1.5, 2, 5, 9]) corner(q, 7958);
});

it("a band-pass keeps its two corners, and a tall resonance its bandwidth", () => {
  const f = Array.from({ length: 401 }, (_, k) => 10 * 10 ** (k / 100));
  // centre 1 kHz, Q 5; seen from two decades below and one above, so its ends differ
  const m = numbersOf("ac", { name: "v(out)", type: "voltage", re: f.map((x) => 1 / Math.hypot(1, 5 * (x / 1000 - 1000 / x))), im: f.map(() => 0) }, f);
  near(m.find((v) => v.label === "Bandwidth")!.value, 200, 0.02);
  near(m.find((v) => v.label === "Q")!.value, 5, 0.02);
});

it("a sweep run downwards reads the same as one run upwards", async () => {
  const run = async (start: string, stop: string, step: string) => {
    const b = new NetBuilder();
    b.part("vdc", ["in", "0"], { V: "10" }, "V1");
    b.part("resistor", ["in", "out"], { R: "1k" }, "R1");
    b.part("resistor", ["out", "0"], { R: "1k" }, "R2");
    b.c.analysis = { ...b.c.analysis, kind: "dc", dc: { source: "V1", start, stop, step } };
    const r = await runNetlist(generateNetlist(b.c).text);
    return numbersOf("dc", r.vectors.find((v) => v.name === "v(out)")!, r.x!.re, { a: 3.656 });
  };
  const [down, up] = [await run("10", "0", "-0.5"), await run("0", "10", "0.5")];
  near(down.find((v) => v.label === "Value at cursor A")!.value, 1.828, 1e-6);
  down.forEach((v, k) => expect(v.value).toBeCloseTo(up[k].value, 9));
});

it("noise between the cursors is what the Noise panel says, and 1 kHz is only named when it is there", () => {
  const f = Array.from({ length: 51 }, (_, k) => 10 * 10 ** (k / 10));
  const flat = { name: "onoise_spectrum", type: "voltage-density", re: f.map(() => 12.87e-9) };
  near(numbersOf("noise", flat, f, { a: 300, b: 3400 })[0].value, 12.87e-9 * Math.sqrt(3100), 1e-6);
  near(numbersOf("noise", flat, f, { a: 350, b: 450 })[0].value, 12.87e-9 * Math.sqrt(100), 1e-6);
  expect(numbersOf("noise", flat, f)[1].label).toBe("Density at 1 kHz");
  expect(numbersOf("noise", flat, f.map((x) => x * 1e4))[1].label).toBe("Density at 31.6 MHz");
});

it("DC sources are batteries and split supplies too, off their own voltage", async () => {
  const b = new NetBuilder();
  b.part("battery", ["a", "0"], { type: "pp3" }, "BT1");
  b.part("vsplit", ["p", "0", "n"], { V: "12" }, "VS");
  for (const n of ["a", "p", "n"]) b.part("resistor", [n, "0"], { R: "1Meg" });
  const parts = toleranceParts(b.c, { ...DEFAULT_TOLERANCE, R: "0", V: "5" });
  expect(parts.map((p) => [p.name, p.nominal])).toEqual([["BT1", 9], ["VS", 12]]);
  b.c.analysis = { ...b.c.analysis, kind: "op" };
  const r = await runNetlist(generateNetlist(offValue(b.c, parts, [1, -1])).text);
  const v = (n: string) => r.vectors.find((q) => q.name === n)!.re[0];
  near(v("v(a)"), 9.45, 1e-4);
  near(v("v(p)"), 11.4, 1e-4);
  near(v("v(n)"), -11.4, 1e-4);
});

it("a spread of hundreds shows as a number", () => expect([eng(318.4, "Hz", 2), eng(0.1123, "V", 2), eng(1234, "Hz", 2)]).toEqual(["320 Hz", "110 mV", "1.2 kHz"]));

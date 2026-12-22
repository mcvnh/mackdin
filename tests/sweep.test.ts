import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { generateNetlist } from "../src/model/netlist";
import { EXAMPLES } from "../src/io/examples";
import { mergeRuns, nearestE6, splitSwept, sweepLabel, sweepTarget, sweepValues, withValue } from "../src/sim/sweep";
import { parseSpice } from "../src/model/units";
import { magDb } from "../src/results/data";

describe("parameter sweep", () => {
  it("reads values, dropping bad numbers and capping the count", () => {
    expect(sweepValues("1k 2.2k, 4k7;10k")).toEqual(["1k", "2.2k", "4k7", "10k"]);
    expect(sweepValues("1k banana 2k")).toEqual(["1k", "2k"]);
    expect(sweepValues(Array.from({ length: 20 }, (_, i) => String(i + 1)).join(" "))).toHaveLength(12);
  });

  it("keeps tolerance limits exact, so tight tolerances still spread", () => {
    expect(sweepValues("240 ±1%")).toEqual(["237.6", "240", "242.4"]);
    expect(sweepValues("2k ±0.1%")).toEqual(["1.998k", "2k", "2.002k"]);
    expect(sweepValues("1Meg ±0.1%")).toEqual(["999k", "1Meg", "1.001Meg"]);
    expect(sweepValues("4k7 ±1%").map(parseSpice)).toEqual([4653, 4700, 4747]);
    expect(new Set(sweepValues("10k ±0.1% mc 8")).size).toBe(8);
    expect(sweepValues("lin 1k..1.004k 5")).toEqual(["1k", "1.001k", "1.002k", "1.003k", "1.004k"]);
    expect(new Set(sweepValues("log 1k..1.004k 5")).size).toBe(5);
  });

  it("is off for DC op, a missing part or no values", () => {
    const c = EXAMPLES.find((e) => e.id === "rc-lowpass")!.build();
    const r1 = c.parts.find((p) => p.type === "resistor")!;
    c.analysis.sweep = { on: true, part: r1.id, param: "R", values: "1k 2k" };
    expect(sweepTarget(c)?.values).toEqual(["1k", "2k"]);
    expect(sweepTarget({ ...c, analysis: { ...c.analysis, kind: "op" } })).toBeNull();
    expect(sweepTarget({ ...c, analysis: { ...c.analysis, sweep: { ...c.analysis.sweep, part: "gone" } } })).toBeNull();
    expect(sweepTarget({ ...c, analysis: { ...c.analysis, sweep: { ...c.analysis.sweep, values: "" } } })).toBeNull();
    expect(sweepTarget({ ...c, analysis: { ...c.analysis, sweep: { ...c.analysis.sweep, on: false } } })).toBeNull();
  });

  it("overlays an RC low-pass for three resistor values: the corner moves down as R grows", async () => {
    const c = EXAMPLES.find((e) => e.id === "rc-lowpass")!.build();
    c.analysis.kind = "ac";
    const r1 = c.parts.find((p) => p.type === "resistor")!;
    const runs = [];
    for (const v of ["1k", "2k", "4k"]) {
      const nl = generateNetlist(withValue(c, r1.id, "R", v));
      const r = await runNetlist(nl.text);
      expect(r.ok, r.errors.join()).toBe(true);
      runs.push({ label: sweepLabel(r1, { key: "R", label: "Resistance", default: "1k", unit: "Ω" }, v), r, out: nl.probes.find((p) => p.label === "out")!.vector });
    }
    expect(runs.map((q) => q.label)).toEqual(["R1=1kΩ", "R1=2kΩ", "R1=4kΩ"]);
    const merged = mergeRuns(runs);
    expect(merged.x!.re).toEqual(runs[0].r.x!.re);
    const outs = runs.map((q) => merged.vectors.find((v) => v.name === `${q.out} @ ${q.label}`)!);
    expect(outs.every(Boolean)).toBe(true);
    expect(splitSwept(outs[1].name)).toEqual({ base: runs[0].out, run: "R1=2kΩ" });
    // gain at 1 kHz falls as R grows (corner 1/(2πRC) = 159, 80, 40 Hz with C = 1 µF)
    const x = merged.x!.re;
    const k = x.findIndex((f) => f >= 1000);
    const g = outs.map((v) => magDb(v)[k]);
    expect(g[0]).toBeGreaterThan(g[1]);
    expect(g[1]).toBeGreaterThan(g[2]);
    expect(g[1] - g[0]).toBeCloseTo(-6, 0); // doubling R halves the gain well above the corner
  });

  it("resamples transient runs onto the first run's time axis", () => {
    const run = (x: number[], y: number[]) => ({ ok: true, kind: "tran" as const, plotName: "tran", x: { name: "time", type: "time", re: x }, vectors: [{ name: "v(a)", type: "voltage", re: y }], complex: false, points: x.length, errors: [], warnings: [], ms: 1 });
    const m = mergeRuns([
      { label: "a", r: run([0, 1, 2], [0, 1, 2]) },
      { label: "b", r: run([0, 0.5, 2], [0, 5, 20]) },
    ]);
    expect(m.vectors.map((v) => v.name)).toEqual(["v(a) @ a", "v(a) @ b"]);
    expect(m.vectors[1].re).toEqual([0, 5 + (20 - 5) * (0.5 / 1.5), 20]);
    expect(m.ms).toBe(2);
  });
});

describe("sweep value syntax", () => {
  it("log and lin ranges", () => {
    expect(sweepValues("log 10n..100n 3")).toEqual(["10n", "31.6n", "100n"]);
    expect(sweepValues("lin 1..5 5")).toEqual(["1", "2", "3", "4", "5"]);
  });
  it("tolerance gives the nominal value and both limits", () => {
    expect(sweepValues("10k ±5%")).toEqual(["9.5k", "10k", "10.5k"]);
    expect(sweepValues("10k +-10%")).toEqual(["9k", "10k", "11k"]);
  });
  it("Monte-Carlo stays within tolerance and is repeatable", () => {
    const a = sweepValues("10k ±5% mc 8");
    expect(a).toHaveLength(8);
    for (const v of a) expect(Math.abs(parseSpice(v) - 1e4)).toBeLessThanOrEqual(500.1);
    expect(sweepValues("10k ±5% mc 8")).toEqual(a);
  });
  it("E6 neighbours", () => {
    expect(nearestE6(11e-9)).toBeCloseTo(10e-9, 15);
    expect(nearestE6(44e-9)).toBeCloseTo(47e-9, 15);
  });
});

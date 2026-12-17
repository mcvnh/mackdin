import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { generateNetlist } from "../src/model/netlist";
import { EXAMPLES } from "../src/io/examples";
import { mergeRuns, splitSwept, sweepLabel, sweepTarget, sweepValues, withValue } from "../src/sim/sweep";
import { magDb } from "../src/results/data";

describe("parameter sweep", () => {
  it("reads values, dropping bad numbers and capping the count", () => {
    expect(sweepValues("1k 2.2k, 4k7;10k")).toEqual(["1k", "2.2k", "4k7", "10k"]);
    expect(sweepValues("1k banana 2k")).toEqual(["1k", "2k"]);
    expect(sweepValues(Array.from({ length: 20 }, (_, i) => String(i + 1)).join(" "))).toHaveLength(12);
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

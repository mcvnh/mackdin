/** A sweep's worst case for a measurement of the user's choice, against hand calculation. */
import { expect, it } from "vitest";
import { cornerNumbers } from "../src/results/corners";
import type { SimResult, Vector } from "../src/sim/engine";

const f = Array.from({ length: 401 }, (_, k) => 10 ** (1 + k / 80));
/** An RC low-pass, 100 nF, with its resistor swept. */
const run = (R: number): Vector => {
  const w = f.map((x) => 2 * Math.PI * x * R * 100e-9);
  return { name: `v(out) @ R1=${R}`, type: "voltage", re: w.map((a) => 1 / (1 + a * a)), im: w.map((a) => -a / (1 + a * a)) };
};
const sweep = (rs: number[]): SimResult => ({ ok: true, kind: "ac", plotName: "", x: { name: "frequency", type: "frequency", re: f }, vectors: rs.map(run), complex: true, points: f.length, errors: [], warnings: [], ms: 0 });

it("gives the lowest and highest corner, each with its run", () => {
  const r = sweep([1000, 500, 2000]);
  const m = cornerNumbers(r, r.vectors.map((v) => v.name), {}).get("v(out)")!.get("−3 dB corner")!;
  const fc = (R: number) => 1 / (2 * Math.PI * R * 100e-9);
  expect(m.lo.run).toBe("R1=2000");
  expect(m.lo.value / fc(2000)).toBeCloseTo(1, 2);
  expect(m.hi.run).toBe("R1=500");
  expect(m.hi.value / fc(500)).toBeCloseTo(1, 2);
  expect(m).toMatchObject({ unit: "Hz", runs: 3 });
});

it("counts the runs that have the measurement at all, and leaves out signals that aren't swept", () => {
  // 1 Ω: its corner is far above the 1 MHz the run ends at
  const r = sweep([1000, 1]);
  r.vectors.push({ ...run(1000), name: "v(in)" });
  const all = cornerNumbers(r, r.vectors.map((v) => v.name), {});
  expect([...all.keys()]).toEqual(["v(out)"]);
  expect(all.get("v(out)")!.get("−3 dB corner")!.runs).toBe(1);
});

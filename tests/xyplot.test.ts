import { expect, it } from "vitest";
import { pathOf, range, ticks } from "../src/results/XYPlot";

it("cuts an axis at round values", () => {
  expect(ticks(-0.25, 5.25, 5)).toEqual([0, 2, 4]);
  expect(ticks(-1.1, 1.1, 4)).toEqual([-1, 0, 1]);
  expect(ticks(3, 3, 4)).toEqual([3]);
});

it("ranges ignore points without a value, and are never empty", () => {
  expect(range([[0, NaN, 10], [Infinity, 5]])).toEqual([-0.5, 10.5]);
  expect(range([[5, 5]])).toEqual([4.5, 5.5]);
  expect(range([[], [NaN]])).toEqual([0, 1]);
});

it("a curve lifts the pen where a value is missing, and drops points that land on each other", () => {
  const id = (v: number) => v;
  expect(pathOf([0, 10, 20, 30], [0, 5, NaN, 5], id, id)).toBe("M0.0 0.0L10.0 5.0M30.0 5.0");
  const n = 50_000;
  const loop = Array.from({ length: n }, (_, k) => (2 * Math.PI * k * 20) / n);
  const d = pathOf(loop.map((a) => 100 * Math.cos(a)), loop.map((a) => 100 * Math.sin(a)), id, id);
  expect(d.split("L").length).toBeLessThan(35_000);
  // back where it began
  expect(d.endsWith("L100.0 -0.3")).toBe(true);
});

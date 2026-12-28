import { expect, it } from "vitest";
import { heldOn, heldSignal, hold, sameTurn } from "../src/results/held";
import type { SimResult } from "../src/sim/engine";

const run = (over: Partial<SimResult> = {}): SimResult => ({
  ok: true, kind: "tran", plotName: "", complex: false, points: 3, errors: [], warnings: [], ms: 0,
  x: { name: "time", type: "time", re: [0, 1, 2] },
  vectors: [{ name: "v(n1)", type: "voltage", re: [0, 10, 20] }, { name: "v(x_internal)", type: "voltage", re: [1, 1, 1] }],
  ...over,
});

it("finds a signal by the name it is shown by, though its net was renumbered", () => {
  const h = hold(run(), { "v(n1)": "OUT" })!;
  expect(Object.keys(h.signals)).toEqual(["OUT"]);
  expect(heldSignal(h, run({ vectors: [{ name: "v(n7)", type: "voltage", re: [] }] }), "OUT")!.re).toEqual([0, 10, 20]);
  expect(heldSignal(h, run(), "IN")).toBeNull();
});

it("isn't compared with another kind of run, or a sweep of another source", () => {
  const h = hold(run(), { "v(n1)": "OUT" })!;
  expect(heldSignal(h, run({ kind: "ac" }), "OUT")).toBeNull();
  expect(heldSignal(h, run({ x: { name: "v(v2-sweep)", type: "voltage", re: [0, 1] } }), "OUT")).toBeNull();
  expect(hold(run({ kind: "op", x: undefined }), {})).toBeNull();
});

it("is read at the new run's points, with nothing past its end, also on a falling sweep", () => {
  const h = hold(run(), { "v(n1)": "OUT" })!;
  expect(heldOn(h, [0, 10, 20], [0.5, 2, 3])).toEqual([5, 20, NaN]);
  const down = hold(run({ x: { name: "time", type: "time", re: [2, 1, 0] } }), { "v(n1)": "OUT" })!;
  expect(heldOn(down, [20, 10, 0], [2, 0.5])).toEqual([20, 5]);
});

it("a held phase is moved by whole turns to the new one", () => {
  expect(sameTurn([179.8, 170], [-179.3, -189])).toEqual([179.8 - 360, 170 - 360]);
  expect(sameTurn([NaN, -45], [-40, -50])).toEqual([NaN, -45]);
});

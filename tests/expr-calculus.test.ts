/** d() and integ() in plot expressions: along time in a transient run, along the source in a DC sweep. */
import { beforeAll, expect, it, vi } from "vitest";
import type { Circuit } from "../src/model/types";
import { unitOf } from "../src/results/data";
import { evalExpr } from "../src/results/expr";
import type { SimResult } from "../src/sim/engine";
import { NetBuilder } from "./build";

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
Object.assign(globalThis, { window: globalThis, localStorage: storage, sessionStorage: storage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
vi.mock("../src/sim/client", async () => ({ simulate: (await import("../src/sim/engine")).runNetlist, warm: async () => {}, EngineRestarted: class extends Error {} }));

let store: typeof import("../src/store/store").useStore;
let runner: typeof import("../src/sim/runner");
beforeAll(async () => {
  ({ useStore: store } = await import("../src/store/store"));
  runner = await import("../src/sim/runner");
});

const result = (kind: "tran" | "dc" | "ac", x: number[], y: number[], xName = "time") =>
  ({ kind, complex: kind === "ac", x: { name: xName, type: "time", re: x }, vectors: [{ name: "v(out)", type: "voltage", re: y }, { name: "i(r1)", type: "current", re: y }] }) as unknown as SimResult;

it("takes a slope that is exact for a parabola on uneven steps", () => {
  const x = [0, 1, 1.5, 4, 4.1];
  const d = evalExpr("d(V(out))", result("tran", x, x.map((t) => t * t)))[0];
  for (const k of [1, 2, 3]) expect(d.re[k]).toBeCloseTo(2 * x[k], 9);
  // one side only at the ends
  expect(d.re[0]).toBeCloseTo(1);
  expect(d.re[4]).toBeCloseTo(8.1);
  expect(unitOf(d)).toBe("V/s");
});

it("keeps a slope within the two beside it at a sharp edge", () => {
  const d = evalExpr("d(V(out))", result("tran", [0, 1, 1.000001], [0, 0, 1]))[0];
  expect(d.re[1]).toBeGreaterThanOrEqual(0);
  expect(d.re[1]).toBeLessThanOrEqual(1e6);
});

it("adds up the area from the first point, and skips where there is no value", () => {
  const q = evalExpr("integ(I(r1))", result("tran", [0, 1, 3], [2, 2, 4]))[0];
  expect(q.re).toEqual([0, 2, 8]);
  expect(unitOf(q)).toBe("C");
  const gap = evalExpr("integ(V(out))", result("tran", [0, 1, 2, 3, 4], [1, 1, NaN, 1, 1]))[0];
  expect(gap.re).toEqual([0, 1, NaN, 1, 2]);
});

it("names the units it makes", () => {
  const r = result("tran", [0, 1], [1, 2]);
  const unit = (src: string) => unitOf(evalExpr(src, r)[0]);
  expect(unit("integ(V(out)*I(r1))")).toBe("J");
  expect(unit("integ(V(out))")).toBe("V·s");
  expect(unit("d(I(r1))")).toBe("A/s");
  expect(unit("d(integ(V(out)))")).toBe("V");
  expect(unit("integ(V(out)/V(out))")).toBe("s");
  // a DC sweep's x axis is the source, not time
  const dc = result("dc", [0, 1], [1, 2], "v(v-sweep)");
  expect(unitOf(evalExpr("d(I(r1))", dc)[0])).toBe("S");
  expect(unitOf(evalExpr("d(V(out))", dc)[0])).toBe("");
});

it("is refused where there is no time or source to go along", () => {
  expect(() => evalExpr("d(V(out))", result("ac", [1, 10], [1, 1], "frequency"))).toThrow(/transient run or a DC sweep/);
});

it("matches the charge, energy and slew rate of an RC charging", async () => {
  // 5 V into 1 kΩ and 1 µF, from empty: τ = 1 ms
  const b = new NetBuilder();
  b.part("vdc", ["in", "0"], { V: "5" }, "V1");
  b.part("resistor", ["in", "c"], { R: "1k" }, "R1");
  b.part("capacitor", ["c", "0"], { C: "1u", ic: "0" }, "C1");
  b.b.analysis({ kind: "tran", tran: { step: "2u", stop: "5m", start: "0" } });
  store.setState({ circuit: b.c as Circuit, exprs: [], exprErrors: {}, traces: {}, result: null });
  await runner.runMain();
  for (const src of ["integ(I(R1))", "integ(V(in)*I(R1))", "d(V(c))"]) expect(runner.addExpr(src)).toBeNull();
  const r = store.getState().result!;
  const of = (src: string) => r.vectors.find((v) => v.name === `= ${src}`)!;
  const left = Math.exp(-5);
  // Q = C·V·(1 − e^-5), and the source gives Q·V
  expect(of("integ(I(R1))").re.at(-1)! / (5e-6 * (1 - left))).toBeCloseTo(1, 2);
  expect(of("integ(V(in)*I(R1))").re.at(-1)! / (25e-6 * (1 - left))).toBeCloseTo(1, 2);
  // dv/dt = (V/RC)·e^(-t/RC): 5000 V/s at the start, 5000/e after 1 ms
  const t = r.x!.re;
  const k = t.findIndex((v) => v >= 1e-3);
  expect(of("d(V(c))").re[k] / (5000 * Math.exp(-t[k] / 1e-3))).toBeCloseTo(1, 2);
});

it("reads the gain and input resistance off a DC sweep", async () => {
  const b = new NetBuilder();
  b.part("vdc", ["in", "0"], { V: "5" }, "V1");
  b.part("resistor", ["in", "m"], { R: "1k" }, "R1");
  b.part("resistor", ["m", "0"], { R: "3k" }, "R2");
  b.b.analysis({ kind: "dc", dc: { source: "V1", start: "0", stop: "5", step: "0.5" } });
  store.setState({ circuit: b.c as Circuit, exprs: [], exprErrors: {}, traces: {}, result: null });
  await runner.runMain();
  expect(runner.addExpr("d(V(m))")).toBeNull();
  expect(runner.addExpr("d(V(in))/d(I(R1))")).toBeNull();
  const r = store.getState().result!;
  const of = (src: string) => r.vectors.find((v) => v.name === `= ${src}`)!;
  for (const v of of("d(V(m))").re) expect(v).toBeCloseTo(0.75, 6);
  const res = of("d(V(in))/d(I(R1))");
  expect(res.re[3]).toBeCloseTo(4000, 3);
  expect(unitOf(res)).toBe("Ω");
});

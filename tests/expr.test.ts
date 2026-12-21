import { describe, expect, it } from "vitest";
import { evalExpr, ExprError } from "../src/results/expr";
import type { SimResult } from "../src/sim/engine";

const tran: SimResult = {
  ok: true, kind: "tran", errors: [], warnings: [], log: "", ms: 0,
  x: { name: "time", type: "time", re: [0, 1, 2] },
  vectors: [
    { name: "v(out)", type: "voltage", re: [1, 2, 3] },
    { name: "v(in)", type: "voltage", re: [2, 2, 2] },
    { name: "i(r1)", type: "current", re: [0.1, 0.2, 0.3] },
  ],
} as unknown as SimResult;

describe("expression traces", () => {
  it("divides, subtracts and multiplies signals, with units where they're clear", () => {
    expect(evalExpr("V(out)/V(in)", tran)[0].re).toEqual([0.5, 1, 1.5]);
    const d = evalExpr("v(out) - v(in)", tran)[0];
    expect(d.re).toEqual([-1, 0, 1]);
    expect(d.type).toBe("voltage");
    const p = evalExpr("V(out)*I(R1)", tran)[0];
    expect(p.type).toBe("power");
    expect(p.re[2]).toBeCloseTo(0.9);
    expect(evalExpr("-2k*I(r1) + 1", tran)[0].re[0]).toBeCloseTo(-199);
  });
  it("finds signals by their label", () => {
    expect(evalExpr("V(R1.2)", tran, { "v(out)": "V(R1.2)" })[0].re).toEqual([1, 2, 3]);
  });
  it("divides complex values for a transfer function", () => {
    const ac = { ...tran, complex: true, vectors: [{ name: "v(out)", type: "voltage", re: [0], im: [1] }, { name: "v(in)", type: "voltage", re: [1], im: [0] }] } as unknown as SimResult;
    const v = evalExpr("V(out)/V(in)", ac)[0];
    expect(v.re[0]).toBeCloseTo(0);
    expect(v.im![0]).toBeCloseTo(1);
  });
  it("gives one trace per sweep run", () => {
    const sw = { ...tran, vectors: [{ name: "v(out) @ R=1", type: "voltage", re: [1] }, { name: "v(out) @ R=2", type: "voltage", re: [4] }] } as unknown as SimResult;
    const vs = evalExpr("V(out)*2", sw, {}, ["R=1", "R=2"]);
    expect(vs.map((v) => [v.name, v.re[0]])).toEqual([["= V(out)*2 @ R=1", 2], ["= V(out)*2 @ R=2", 8]]);
  });
  it("explains mistakes", () => {
    expect(() => evalExpr("V(nope)", tran)).toThrow(ExprError);
    expect(() => evalExpr("V(out)/", tran)).toThrow(/ends too early/);
    expect(() => evalExpr("out", tran)).toThrow(/needs brackets/);
  });
});

import { describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { runCount, sweepCombos, sweepTarget } from "../src/sim/sweep";

describe("multi-variable sweeps", () => {
  it("runs every combination of the variables, first one slowest", () => {
    const b = new CircuitBuilder("corners");
    const v1 = b.add("vdc", 0, 0, { params: { V: "12" } });
    const r1 = b.add("resistor", 100, 0, { params: { R: "1k" } });
    b.c.analysis.kind = "dc";
    b.c.analysis.sweep = { on: true, part: v1, param: "V", values: "10 12 14", more: [{ part: r1, param: "R", values: "1k 2k" }] };
    const t = sweepTarget(b.c)!;
    expect(t.dims).toHaveLength(2);
    expect(runCount(t.dims)).toBe(6);
    expect(sweepCombos(t.dims)).toEqual([["10", "1k"], ["10", "2k"], ["12", "1k"], ["12", "2k"], ["14", "1k"], ["14", "2k"]]);
  });
  it("ignores a further variable that repeats the first", () => {
    const b = new CircuitBuilder("dup");
    const r1 = b.add("resistor", 0, 0, { params: { R: "1k" } });
    b.c.analysis.kind = "dc";
    b.c.analysis.sweep = { on: true, part: r1, param: "R", values: "1k 2k", more: [{ part: r1, param: "R", values: "3k" }] };
    expect(sweepTarget(b.c)!.dims).toHaveLength(1);
  });
});

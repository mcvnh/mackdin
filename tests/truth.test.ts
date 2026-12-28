import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { formula, remembering, truthKey, truthTable, withInputs, type TruthTable } from "../src/sim/truth";
import { NetBuilder } from "./build";

const inputs = (b: NetBuilder, ...names: string[]) => names.forEach((n) => b.part("logicin", [n.toLowerCase()], {}, n));

it("a full adder adds, whichever way its inputs are set on the board", async () => {
  const b = new NetBuilder();
  inputs(b, "A", "B", "C");
  b.part("xor", ["a", "b", "x"], {}, "U1");
  b.part("xor", ["x", "c", "s"], {}, "U2");
  b.part("and", ["a", "b", "g"], {}, "U3");
  b.part("and", ["x", "c", "p"], {}, "U4");
  b.part("or", ["g", "p", "q"], {}, "U5");
  b.part("resistor", ["s", "0"], { R: "1Meg" }, "RL");
  b.part("logicprobe", ["s"], {}, "SUM");
  b.part("logicprobe", ["q"], {}, "CARRY");
  const ids = b.c.parts.filter((p) => p.type === "logicin").map((p) => p.id);
  const t = await truthTable(withInputs(b.c, ids, ["1", "0", "1"]), runNetlist);
  expect(t.outputs.map((p) => p.name)).toEqual(["CARRY", "SUM"]);
  expect(t.rows).toHaveLength(8);
  for (const r of t.rows) {
    const sum = r.in.reduce((n, v) => n + Number(v), 0);
    expect(r.out, r.in.join("")).toEqual([String(sum >> 1), String(sum & 1)]);
  }
  expect(formula(t, 0)).toBe("A·B + A·C + B·C");
  expect(truthKey(withInputs(b.c, ids, ["1", "1", "0"]))).toBe(truthKey(b.c));
});

it("two outputs that fight, or an undriven wire, are not a level", async () => {
  const b = new NetBuilder();
  inputs(b, "A", "B");
  b.part("resistor", ["a", "q"], { R: "10k" }, "R1");
  b.part("resistor", ["b", "q"], { R: "10k" }, "R2");
  b.part("resistor", ["q", "0"], { R: "1G" }, "R3");
  b.part("logicprobe", ["q"], {}, "Q");
  const t = await truthTable(b.c, runNetlist);
  expect(t.rows.map((r) => r.out[0])).toEqual(["0", "?", "?", "1"]);
  expect(formula(t, 0)).toBeNull();
});

it("parts that remember are named", () => {
  const b = new NetBuilder();
  b.part("dff", ["d", "clk", "q", "nq"], {}, "U7");
  expect(remembering(b.c)).toEqual(["U7"]);
});

describe("the shortest formula", () => {
  const table = (n: number, f: (...x: boolean[]) => boolean): TruthTable => ({
    inputs: "ABCDEF".slice(0, n).split("").map((name) => ({ id: name, name })),
    outputs: [{ id: "q", name: "Q" }],
    rows: Array.from({ length: 2 ** n }, (_, k) => {
      const bits = Array.from({ length: n }, (_, i) => (k >> (n - 1 - i)) & 1);
      return { in: bits.map((v) => String(v) as "0" | "1"), out: [f(...bits.map(Boolean)) ? "1" : "0"] };
    }),
  });
  const NOT = "\u0305";
  it("drops what doesn't matter", () => {
    expect(formula(table(2, (a, b) => !(a && b)), 0)).toBe(`A${NOT} + B${NOT}`);
    expect(formula(table(3, (a, b, c) => (a && b) || (a && !b) || (c && a)), 0)).toBe("A");
    expect([formula(table(2, () => false), 0), formula(table(2, () => true), 0)]).toEqual(["0", "1"]);
  });
  it("gives the same values as the table, for every function of 3 inputs and many of 6", () => {
    const value = (f: string, on: Record<string, boolean>) => f === "1" || (f !== "0" && f.split(" + ").every((q) => q) && f.split(" + ").some((q) => q.split("·").every((l) => (l.endsWith(NOT) ? !on[l[0]] : on[l[0]]))));
    const check = (n: number, bit: (k: number) => boolean) => {
      const t = table(n, (...x) => bit(x.reduce((s, v) => s * 2 + Number(v), 0)));
      const f = formula(t, 0)!;
      for (const r of t.rows) expect(value(f, Object.fromEntries(t.inputs.map((p, i) => [p.name, r.in[i] === "1"]))), f).toBe(r.out[0] === "1");
    };
    for (let m = 0; m < 256; m++) check(3, (k) => !!((m >> k) & 1));
    for (let m = 1; m <= 12; m++) check(6, (k) => Math.imul(k + 7, 2654435761 * m) >>> 0 > 2 ** 31);
  });
});

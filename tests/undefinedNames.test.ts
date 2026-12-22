import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { undefinedNames } from "../src/model/undefinedNames";
import { runNetlist } from "../src/sim/engine";

const names = (...lines: string[]) => undefinedNames(["title", ...lines, ".end"].join("\n")).map((u) => u.name);
const rc = () => {
  const c = structuredClone(EXAMPLES.find((e) => e.id === "rc-lowpass")!.build());
  return { c, r: c.parts.find((p) => p.type === "resistor")! };
};

describe("names with no value (ngspice hangs on them)", () => {
  it("finds them in values, formulas and other definitions", () => {
    expect(names("R1 a 0 {abc}")).toEqual(["abc"]);
    expect(names("R1 a 0 {A}", ".param A={B}")).toEqual(["B"]);
    expect(names("R1 a 0 {A}", ".param A=B")).toEqual(["B"]);
    expect(names("B1 a 0 V=abc*V(b)")).toEqual(["abc"]);
    expect(names("E1 a 0 value={zz*V(b)}")).toEqual(["zz"]);
    expect(names("R1 a 0 {f(2)}", ".func f(x) {x*zz}")).toEqual(["zz"]);
    // known in a formula, but not in a value
    expect(names("R1 a 0 {pi*1k}")).toEqual(["pi"]);
  });

  it("accepts everything that is defined", () => {
    expect(names("R1 a 0 {r}", ".param R=1k")).toEqual([]);
    expect(names("R1 a 0 {A*2k+B}", ".param A = 2k B = 3k")).toEqual([]);
    expect(names("R1 a 0 {A}", ".param B=2k", "+ A={B}")).toEqual([]);
    expect(names("R1 a 0 {f(2)}", ".func f(x) {x*1k}")).toEqual([]);
    expect(names("R1 a 0 {f(2)}", ".param f(x)={x*1k}")).toEqual([]);
    expect(names("R1 a 0 {sqrt(4)*1k+temper+1e-3+2.2Meg}")).toEqual([]);
    expect(names("B1 a 0 V=pi*V(net_x, b)+I(V1)*(time > 1m ? 1 : e)")).toEqual([]);
    expect(names("* {comment}", "R1 a 0 1k ; {note}")).toEqual([]);
  });

  it("keeps a subcircuit's names inside it", () => {
    const sub = [".subckt s p params: zz=1k", ".param yy={zz*2}", "R1 p 0 {yy+top}", ".ends"];
    expect(names(...sub, "X1 a s", ".param top=1")).toEqual([]);
    expect(names(...sub, "X1 a s", "R2 a 0 {zz}", ".param top=1")).toEqual(["zz"]);
    expect(undefinedNames(["t", ...sub, "X1 a s"].join("\n"))).toEqual([{ name: "top", at: "R1", inside: "s" }]);
  });

  it("doesn't guess about files and scripts it can't see", () => {
    expect(names(".include my.lib", "R1 a 0 {abc}")).toEqual([]);
  });

  it("stops the run, naming the part, in both the live and the main netlist", () => {
    const { c, r } = rc();
    r.params.R = "{R}";
    for (const analysis of ["op", "main"] as const) expect(generateNetlist(c, { analysis }).errors.join()).toMatch(new RegExp(`${r.name} uses "R", which isn't defined.*\\.param R=1k`));
    // a component's inside is allowed its settings
    expect(generateNetlist(c, { analysis: "none" }).errors).toEqual([]);
    c.analysis.extra = ".param R=1k";
    for (const analysis of ["op", "main"] as const) expect(generateNetlist(c, { analysis }).errors).toEqual([]);
  });

  it("live runs get definitions that span lines, and functions", async () => {
    const { c, r } = rc();
    r.params.R = "{twice(A)}";
    c.analysis.extra = ".param B=2k\n+ A={B}\n.func twice(x) {2*x}";
    const nl = generateNetlist(c, { analysis: "op" });
    expect(nl.errors).toEqual([]);
    expect((await runNetlist(nl.text)).ok).toBe(true);
  }, 8000);
});

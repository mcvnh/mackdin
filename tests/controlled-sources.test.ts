/** The direction of each controlled source, which its symbol and its description state. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { getDef } from "../src/parts/library";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

/** The voltage at out+ with 1 Ω to ground, for a control of 1 V (or 1 A) and a gain of 2. */
async function output(type: string) {
  const b = new NetBuilder();
  b.part(type, ["o", "0", "c", "0"], { gain: "2" });
  b.part("resistor", ["o", "0"], { R: "1" });
  // 1 A into 1 Ω: 1 V for a voltage control; a current control is a short, so it takes the whole 1 A
  b.part("idc", ["c", "0"], { I: "1" });
  b.part("resistor", ["c", "0"], { R: "1" });
  b.c.analysis.kind = "op";
  const nl = generateNetlist(b.c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  return r.vectors.find((v) => v.name === "v(o)")!.re[0];
}

describe("controlled sources", () => {
  it("voltage outputs are positive at out+", async () => {
    expect(await output("vcvs")).toBeCloseTo(2, 3);
    expect(await output("ccvs")).toBeCloseTo(2, 3);
  });

  it("current outputs flow from out+ through the source to out−, as their arrow says", async () => {
    for (const type of ["vccs", "cccs"]) {
      expect(await output(type), type).toBeCloseTo(-2, 3);
      // the arrow's tip is at the bottom, on the out− side
      expect(getDef(type).symbol.paths[0] + getDef(type).symbol.paths.at(-1)).toContain("L0 7L3 3");
    }
  });
});

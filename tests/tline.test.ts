import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { importLtspice } from "../src/io/ltspice";
import { exportLtspice } from "../src/io/ltspiceExport";
import { generateNetlist } from "../src/model/netlist";
import { runNetlist } from "../src/sim/engine";

const deck = (rl: string) => {
  const c = EXAMPLES.find((e) => e.id === "cable-reflections")!.build();
  c.parts.find((p) => p.name === "RL")!.params.R = rl;
  return generateNetlist({ ...c, analysis: { ...c.analysis, sweep: undefined } }, { analysis: "main" });
};
async function wave(rl: string) {
  const nl = deck(rl);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  return (name: string, t: number) => {
    const at = r.x!.re.findIndex((x) => x >= t);
    return r.vectors.find((v) => v.name === nl.probes.find((p) => p.label === name)!.vector)!.re[at];
  };
}

describe("a transmission line", () => {
  it.each([["50", 2.5, 2.5], ["10k", 4.975, 4.975], ["10", 0.8333, 0.8333]])("with %s Ω at its end", async (rl, far, near) => {
    const v = await wave(rl);
    // the step sets off at 10 ns into the line's own impedance, and takes 50 ns each way
    expect(v("far", 50e-9)).toBeCloseTo(0, 3);
    expect(v("near", 50e-9)).toBeCloseTo(2.5, 2);
    expect(v("far", 80e-9)).toBeCloseTo(far, 2);
    expect(v("near", 100e-9)).toBeCloseTo(2.5, 2);
    expect(v("near", 140e-9)).toBeCloseTo(near, 2);
  });

  it("goes to LTspice and back with its settings, and the source's resistance too", () => {
    const c = EXAMPLES.find((e) => e.id === "cable-reflections")!.build();
    const { text } = exportLtspice(c);
    expect(text).toMatch(/SYMBOL tline/);
    expect(text).toMatch(/Rser=50/);
    const back = importLtspice(text).circuit;
    expect(back.parts.find((p) => p.type === "tline")!.params).toMatchObject({ Z0: "50", Td: "50n" });
    expect(back.parts.find((p) => p.type === "vpulse")!.params.rser).toBe("50");
  });

  it("takes LTspice's length in wavelengths", () => {
    const asc = (v: string) => `Version 4\nSHEET 1 880 680\nSYMBOL tline 0 0 R0\nSYMATTR InstName T1\nSYMATTR Value ${v}\n`;
    const td = (v: string) => Number(importLtspice(asc(v)).circuit.parts.find((p) => p.type === "tline")!.params.Td);
    expect(td("F=1Meg NL=0.5 Z0=75")).toBeCloseTo(5e-7, 12);
    expect(td("F=1Meg Z0=75")).toBeCloseTo(2.5e-7, 12);
  });

  it("says when what is in parallel inside a part is left out", () => {
    const asc = "Version 4\nSHEET 1 880 680\nSYMBOL ind 0 0 R0\nSYMATTR InstName L1\nSYMATTR Value 1m\nSYMATTR SpiceLine Rser=2 Cpar=10p Rpar=0\n";
    const { circuit, report } = importLtspice(asc);
    expect(circuit.parts.find((p) => p.type === "inductor")!.params.rser).toBe("2");
    expect(report.join()).toMatch(/L1: .*10pF: add a capacitor across it/);
    expect(report.join()).not.toMatch(/resistor/);
  });

  it("refuses a delay of nothing", () => {
    const c = EXAMPLES.find((e) => e.id === "cable-reflections")!.build();
    c.parts.find((p) => p.type === "tline")!.params.Td = "0";
    expect(generateNetlist(c, { analysis: "main" }).errors.join()).toMatch(/delay must be more than 0/);
  });
});

describe("a series resistance", () => {
  it("divides a source's voltage, and slows a capacitor", async () => {
    const c = EXAMPLES.find((e) => e.id === "cable-reflections")!.build();
    const [v, r] = [c.parts.find((p) => p.type === "vpulse")!, c.parts.find((p) => p.name === "RL")!];
    Object.assign(v, { type: "vdc", params: { V: "10", rser: "50" } });
    r.params.R = "150";
    const at = async () => {
      const nl = generateNetlist({ ...c, analysis: { ...c.analysis, sweep: undefined } });
      const run = await runNetlist(nl.text);
      expect(run.errors).toEqual([]);
      return run.vectors.find((x) => x.name === nl.probes.find((p) => p.label === "far")!.vector)!.re;
    };
    c.analysis.kind = "op";
    expect((await at())[0]).toBeCloseTo(7.5, 4);
    // a capacitor in the load's place: at the first moment only its series resistance is there
    Object.assign(r, { type: "capacitor", params: { C: "1n", ic: "0", esr: "50" } });
    v.params.rser = "50";
    c.analysis.kind = "ac";
    v.params.ac = "1";
    c.parts.find((p) => p.type === "tline")!.params.Td = "1f";
    c.analysis.ac = { sweep: "lin", points: "1", fstart: "1G", fstop: "1G" };
    expect((await at())[0]).toBeCloseTo(0.5, 2);
  });
});

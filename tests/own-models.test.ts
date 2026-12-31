/** Diodes and transistors that use a .model line from the circuit's extra directives. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { getDef } from "../src/parts/library";
import { modelOptions, ownModels, ownModelsFor } from "../src/parts/ownModels";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

const EXTRA = ".model MyN NPN(Bf=50)\n.model MyP PNP(Bf=50)\n.model PMOSFET VDMOS(pchan Vto=-3\n+ Kp=4)\n.model NMOSFET VDMOS(Vto=3 Kp=10)\n.model MyD D(Is=1e-14)";

/** 10 µA into the base, 1 kΩ from 5 V to the collector. */
function stage(model: string, extra: string) {
  const b = new NetBuilder();
  b.part("npn", ["c", "b", "0"], { model });
  b.part("resistor", ["vcc", "c"], { R: "1k" });
  b.part("vdc", ["vcc", "0"], { V: "5" });
  b.part("idc", ["b", "0"], { I: "10u" });
  b.c.analysis = { ...b.c.analysis, kind: "op", extra };
  return b.c;
}

describe("models of your own", () => {
  it("are found in the directives, with their kind", () => {
    expect(ownModels(EXTRA).map((m) => `${m.name}:${m.kind}${m.pchan ? "-p" : ""}`)).toEqual(["MyN:npn", "MyP:pnp", "PMOSFET:vdmos-p", "NMOSFET:vdmos", "MyD:d"]);
    expect(ownModelsFor("npn", EXTRA).map((m) => m.name)).toEqual(["MyN"]);
    expect(ownModelsFor("pmos", EXTRA).map((m) => m.name)).toEqual(["PMOSFET"]);
    expect(ownModelsFor("nmos", EXTRA).map((m) => m.name)).toEqual(["NMOSFET"]);
    expect(ownModelsFor("resistor", EXTRA)).toEqual([]);
  });

  it("are offered beside the usual ones, and a missing one is named", () => {
    const usual = getDef("npn").params[0].options!;
    expect(modelOptions("npn", "model", usual, EXTRA).at(-1)).toEqual({ value: "MyN", label: "MyN (your .model)" });
    expect(modelOptions("npn", "model", usual, "", "Gone").at(-1)).toEqual({ value: "Gone", label: "Gone (not defined)" });
    expect(modelOptions("npn", "model", usual, "", "Q2N3904")).toEqual(usual);
  });

  it("are used in the main run and in live ones", async () => {
    for (const analysis of ["main", "op"] as const) {
      const nl = generateNetlist(stage("MyN", EXTRA), { analysis, saveCurrents: false });
      expect(nl.errors).toEqual([]);
      expect(nl.warnings).toEqual([]);
      const r = await runNetlist(nl.text);
      // β = 50: 0.5 mA through 1 kΩ
      expect(r.vectors.find((v) => v.name === "v(c)")!.re[0], analysis).toBeCloseTo(4.5, 2);
    }
  });

  it("give way to the usual model, with a warning, when the line is gone", async () => {
    const nl = generateNetlist(stage("MyN", ""));
    expect(nl.errors).toEqual([]);
    expect(nl.warnings.join()).toMatch(/Q1 uses the model “MyN”, which isn't defined/);
    expect((await runNetlist(nl.text)).vectors.length).toBeGreaterThan(0);
  });

  it("work for a power MOSFET, which has no body terminal", async () => {
    const b = new NetBuilder();
    b.part("nmos", ["d", "g", "0"], { model: "NMOSFET" });
    b.part("resistor", ["vcc", "d"], { R: "10" });
    b.part("vdc", ["vcc", "0"], { V: "12" });
    b.part("vdc", ["g", "0"], { V: "10" });
    b.c.analysis = { ...b.c.analysis, kind: "op", extra: EXTRA };
    const r = await runNetlist(generateNetlist(b.c).text);
    expect(r.vectors.find((v) => v.name === "v(d)")!.re[0]).toBeLessThan(0.1);
  });
});

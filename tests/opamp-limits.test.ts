/** Op-amps run outside their supply and input ranges, or stuck at a rail in an AC run. */
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { stuckOpamps } from "../src/model/opamp";
import { overloads } from "../src/model/power";
import type { Circuit } from "../src/model/types";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { opFromValues } from "../src/sim/snapshot";
import { tranOverloads, tranStats } from "../src/sim/tranStats";
import { NetBuilder } from "./build";

async function live(c: Circuit) {
  const nl = generateNetlist(c, { analysis: "op", saveCurrents: true, pinCurrents: true });
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  const at = new Map(r.vectors.map((v) => [v.name, v.re[0]]));
  return opFromValues(nl, c, r.vectors.filter((v) => v.type === "voltage").map((v) => v.name), (n) => at.get(n));
}
const said = async (c: Circuit) => [...overloads(c, await live(c)).values()].map((o) => o.message);
/** A follower on a single supply. */
const follower = (model: string, vs: string, vin: string) => {
  const b = new NetBuilder();
  b.part("vdc", ["vp", "0"], { V: vs });
  b.part("vdc", ["in", "0"], { V: vin });
  b.part("opamp_ic", ["out", "in", "out", "vp", "0"], { model }, "U1");
  return b.c;
};

describe("supply", () => {
  it("an OPA333 on 12 V is over its 7 V, and one on 5 V is fine", async () => {
    expect((await said(follower("OPA333", "12", "2")))[0]).toMatch(/U1 has 12 V between its supply pins, over 7 V/);
    expect(await said(follower("OPA333", "5", "2"))).toEqual([]);
  });
  it("an NE5532 on 5 V hasn't enough; with no supply at all nothing is said", async () => {
    expect((await said(follower("NE5532", "5", "2.5"))).join()).toMatch(/supply of only 5 V: an NE5532 needs at least 10 V/);
    expect(await said(follower("NE5532", "0", "0"))).toEqual([]);
  });
});

describe("inputs", () => {
  it("current sensing on a 12 V bus with a 5 V op-amp: both inputs 6.9 V above V+", async () => {
    const b = new NetBuilder();
    b.part("vdc", ["bus", "0"], { V: "12" });
    b.part("vdc", ["vp", "0"], { V: "5" });
    b.part("resistor", ["bus", "load"], { R: "10m" });
    b.part("resistor", ["load", "0"], { R: "12" });
    b.part("resistor", ["bus", "p"], { R: "1k" });
    b.part("resistor", ["p", "0"], { R: "100k" });
    b.part("resistor", ["load", "n"], { R: "1k" });
    b.part("resistor", ["n", "out"], { R: "100k" });
    b.part("opamp_ic", ["n", "p", "out", "vp", "0"], { model: "OPA333" }, "U1");
    expect((await said(b.c)).join()).toMatch(/U1's inputs are 6\.88 V above V\+.*from 100 mV below V− to 100 mV above V\+.*may be damaged/);
  });
  it("an LMV358 follower on 5 V: 3 V in is fine, 4.5 V is within the 1 V it needs below V+", async () => {
    expect(await said(follower("LMV358", "5", "3"))).toEqual([]);
    expect((await said(follower("LMV358", "5", "4.5"))).join()).toMatch(/U1's inputs are within 50\d mV of V\+.*from V− to 1 V below V\+/);
  });
  it("as a comparator, one input out of range is allowed", async () => {
    const b = new NetBuilder();
    b.part("vdc", ["vp", "0"], { V: "5" });
    b.part("vdc", ["ref", "0"], { V: "2" });
    b.part("opamp_ic", ["ref", "vp", "out", "vp", "0"], { model: "LM358" });
    expect(await said(b.c)).toEqual([]);
  });
  it("in a run, a moment out of range is let go and a tenth of the time isn't", async () => {
    for (const [width, n] of [["5u", 0], ["200u", 1]] as const) {
      const b = new NetBuilder();
      b.part("vdc", ["vp", "0"], { V: "5" });
      b.part("vpulse", ["in", "0"], { v1: "2", v2: "4.5", width, period: "2m", delay: "100u" });
      b.part("opamp_ic", ["out", "in", "out", "vp", "0"], { model: "LMV358" });
      b.b.analysis({ kind: "tran", tran: { step: "5u", stop: "4m", start: "0" } });
      const nl = generateNetlist(b.c, mainOptions(b.c));
      const r = await runNetlist(nl.text);
      expect(tranOverloads(b.c, tranStats(r, nl, b.c)).size, width).toBe(n);
    }
  });
});

it("an output stuck at a rail is named for an AC run; an amplifier with feedback isn't", async () => {
  const amp = (bias: string) => {
    const b = new NetBuilder();
    b.part("vdc", ["vp", "0"], { V: "5" });
    b.part("vsin", ["in", "0"], { offset: bias });
    b.part("resistor", ["n", "0"], { R: "1k" });
    b.part("resistor", ["n", "out"], { R: "10k" });
    b.part("opamp_ic", ["n", "in", "out", "vp", "0"], { model: "MCP6002" }, "U1");
    return b.c;
  };
  expect(stuckOpamps(amp("1"), (await live(amp("1"))).nodeV)[0]).toMatch(/^U1's output is stuck at 4\.9/);
  expect(stuckOpamps(amp("0.2"), (await live(amp("0.2"))).nodeV)).toEqual([]);
});

it("no example is out of range", async () => {
  for (const e of EXAMPLES.filter((x) => x.build().parts.some((p) => p.type === "opamp_ic"))) {
    const c = e.build();
    expect((await said(c)).filter((m) => /inputs|supply/.test(m)), e.id).toEqual([]);
    expect(stuckOpamps(c, (await live(c)).nodeV), e.id).toEqual([]);
  }
});

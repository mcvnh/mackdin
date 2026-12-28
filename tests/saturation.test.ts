/** An inductor's saturation current is held against the peak of its current. */
import { expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { overloads } from "../src/model/power";
import type { Circuit } from "../src/model/types";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { tranOverloads, tranStats } from "../src/sim/tranStats";
import { NetBuilder } from "./build";

/** 10 V switched into 10 Ω, 1 mH and 100 µF: a surge that is over long before the run is. */
function surge(isat: string, irated = ""): Circuit {
  const b = new NetBuilder();
  b.part("vpulse", ["in", "0"], { v1: "0", v2: "10", delay: "0", rise: "1u", fall: "1u", width: "1", period: "2" }, "V1");
  b.part("resistor", ["in", "a"], { R: "10", prated: "50" }, "R1");
  b.part("inductor", ["a", "out"], { L: "1m", isat, irated }, "L1");
  b.part("capacitor", ["out", "0"], { C: "100u" }, "C1");
  return { ...b.c, analysis: { ...b.c.analysis, kind: "tran", tran: { step: "5u", stop: "40m", start: "0" } } };
}
async function said(c: Circuit, win?: { a: number; b: number }) {
  const nl = generateNetlist(c, mainOptions(c));
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  const id = c.parts.find((p) => p.name === "L1")!.id;
  const i = r.vectors.find((v) => v.name === nl.currents.get(id))!.re;
  return { peak: Math.max(...i.map(Math.abs)), message: tranOverloads(c, tranStats(r, nl, c, win)).get(id)?.message };
}

it("warns of a start-up surge, though the settled current is nothing", async () => {
  const { peak, message } = await said(surge("0.5"));
  // overdamped (ζ = R/2·√(C/L) = 1.58): the current peaks at V·e^(−αt)·sinh(βt)/(βL)
  const [al, be] = [5000, Math.sqrt(5000 ** 2 - 1 / (1e-3 * 1e-4))];
  const t = Math.atanh(be / al) / be;
  expect(peak / ((10 / (be * 1e-3)) * Math.exp(-al * t) * Math.sinh(be * t))).toBeCloseTo(1, 2);
  expect(message).toMatch(/^L1's current reaches 83\d(\.\d+)? mA, over its 500 mA saturation current.*keeps the inductance constant.*The peak is at 2\d\d(\.\d+)? µs/);
});

it("says nothing under it, without one, or for a stretch between the cursors that is quiet", async () => {
  expect((await said(surge("1"))).message).toBeUndefined();
  expect((await said(surge(""))).message).toBeUndefined();
  expect((await said(surge("0.5"), { a: 0.02, b: 0.03 })).message).toBeUndefined();
});

it("is apart from the RMS rating, and is checked at the operating point too", () => {
  const b = new NetBuilder();
  const l = b.part("inductor", ["a", "0"], { L: "1m", isat: "2", irated: "1" }, "L1");
  const at = (i: number) => overloads(b.c, { nodeV: { a: 0 }, partI: { [typeof l === "string" ? l : b.c.parts[0].id]: i } }).get(b.c.parts[0].id)?.message ?? "";
  expect(at(0.5)).toBe("");
  expect(at(1.5)).toMatch(/over its 1 A rating/);
  expect(at(1.5)).not.toMatch(/saturation current/);
  expect(at(-3)).toMatch(/over its 1 A rating.*over its 2 A saturation current/);
});

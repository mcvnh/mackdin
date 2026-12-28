/** Settings that are saved with the circuit: the noise analysis and the tolerance runs. */
import { beforeAll, describe, expect, it } from "vitest";
import { fromShareHash, parseCircuit, serialize, shareUrl } from "../src/io/persist";
import { generateNetlist } from "../src/model/netlist";
import { noiseOf, toleranceOf, type Circuit } from "../src/model/types";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { noiseSummary, withNoise } from "../src/sim/noise";
import { NetBuilder } from "./build";

/** V1 through a shared 1 kΩ into two branches of 1 kΩ: outputs a and b. */
function pair(noise: object = {}): Circuit {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], {}, "V1");
  b.part("resistor", ["in", "m"], { R: "1k" }, "RS");
  b.part("resistor", ["m", "a"], { R: "1k" }, "R1");
  b.part("resistor", ["m", "b"], { R: "1k" }, "R2");
  b.part("capacitor", ["a", "0"], { C: "1f" }, "C1");
  b.part("capacitor", ["b", "0"], { C: "1f" }, "C2");
  return { ...b.c, analysis: { ...b.c.analysis, kind: "ac", ac: { sweep: "dec", points: "10", fstart: "10", fstop: "10k" }, noise: { on: true, out: "a", source: "V1", ...noise } } };
}
const run = async (c: Circuit) => {
  const nl = generateNetlist(c, mainOptions(c));
  expect(nl.errors).toEqual([]);
  return { nl, s: noiseSummary(withNoise(await runNetlist(nl.text), nl, c), c)! };
};
const thermal = (R: number) => Math.sqrt(4 * 1.380649e-23 * 300.15 * R);

describe("noise between two points", () => {
  it("leaves out what both have in common, which noise to ground does not", async () => {
    const one = await run(pair());
    expect(one.s.outAt / thermal(2000)).toBeCloseTo(1, 3);
    // R2 has no current through it, so it adds nothing at a
    expect(one.s.parts.filter((p) => p.share > 1e-6).map((p) => p.name).sort()).toEqual(["R1", "RS"]);
    const two = await run(pair({ ref: "b" }));
    expect(two.nl.noise!.out).toBe("a − b");
    // R1 and R2; the shared RS moves both ends alike
    expect(two.s.outAt / thermal(2000)).toBeCloseTo(1, 3);
    expect(two.s.parts.filter((p) => p.share > 1e-6).map((p) => p.name).sort()).toEqual(["R1", "R2"]);
  });

  it("never measures from ground instead of a net that is gone, or from the output itself", () => {
    const errors = (ref: string) => { const c = pair({ ref }); return generateNetlist(c, mainOptions(c)).errors.join(); };
    expect(errors("nope")).toMatch(/measured from "nope", which is no longer on the board/);
    expect(errors("A")).toMatch(/choose two different nets/);
  });
});

describe("saved with the circuit", () => {
  const tol = { on: true, R: "1", C: "5", L: "10", V: "2", runs: "250", spread: "normal" as const };
  const c = pair({ ref: "b" });
  c.analysis.tol = tol;
  it.each([
    ["a file", (q: Circuit) => parseCircuit(JSON.parse(serialize(q)))],
    ["a link", (q: Circuit) => fromShareHash(new URL(shareUrl(q, "https://x.test/app")).hash)!],
  ])("comes back from %s", (_, trip) => {
    const back = trip(c);
    expect(noiseOf(back)).toEqual({ on: true, out: "a", source: "V1", ref: "b" });
    expect(toleranceOf(back)).toEqual(tol);
  });

  it("a circuit without them gets the usual ones, and isn't changed by opening it", () => {
    const old = parseCircuit({ parts: [], wires: [], analysis: { kind: "ac" } });
    expect(old.analysis).not.toHaveProperty("noise");
    expect(old.analysis).not.toHaveProperty("tol");
    expect(noiseOf(old).on).toBe(false);
    expect(toleranceOf(old)).toMatchObject({ on: false, R: "5", runs: "100" });
  });

  it("takes nothing of the wrong type from a file", () => {
    const bad = parseCircuit({ parts: [], wires: [], analysis: { noise: { on: "yes", out: {}, source: 7, ref: ["x"], more: 1 }, tol: { on: 1, R: null, C: 3, runs: "x".repeat(999), spread: "wild" } } });
    expect(bad.analysis.noise).toEqual({ on: false, out: "", source: "7" });
    expect(bad.analysis.tol).toMatchObject({ on: false, R: "5", C: "3", spread: "uniform" });
    expect(bad.analysis.tol!.runs.length).toBeLessThanOrEqual(40);
  });
});

describe("a part that is renamed", () => {
  let store: typeof import("../src/store/store")["useStore"];
  beforeAll(async () => {
    const mem = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    Object.assign(globalThis, { window: globalThis, localStorage: mem, sessionStorage: mem, matchMedia: () => ({ matches: false, addEventListener: () => {} }) });
    ({ useStore: store } = await import("../src/store/store"));
  });
  it("stays the noise source and the swept source", () => {
    const c = pair();
    c.analysis.dc.source = "V1";
    store.getState().loadCircuit(c);
    store.getState().rename(c.parts.find((p) => p.name === "V1")!.id, "VIN");
    expect(noiseOf(store.getState().circuit).source).toBe("VIN");
    expect(store.getState().circuit.analysis.dc.source).toBe("VIN");
  });
});

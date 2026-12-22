import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { defaultParams, getDef } from "../src/parts/library";
import type { PartInstance } from "../src/model/types";

function partLines(type: string, nets: string[], params: Record<string, string> = {}, name = "U1") {
  const def = getDef(type);
  const inst = { id: name, type, name, x: 0, y: 0, rot: 0, mirror: false, params: { ...defaultParams(def), ...params } } as PartInstance;
  const models: string[] = [];
  const lines = def.spice!(inst, nets, { model: (t: string) => void models.push(t), include: () => {}, error: () => {}, name: (pre?: string) => `${pre ?? def.prefix}${name}`, analysis: "op" } as never);
  return [...lines, ...models];
}
const run = async (lines: string[]) => {
  const r = await runNetlist(["* t", ...lines, ".end"].join("\n"));
  expect(r.ok, r.errors.join()).toBe(true);
  expect(r.convergence, r.warnings.join()).toBeUndefined();
  return { r, v: (n: string) => r.vectors.find((x) => x.name === `v(${n})`)!.re };
};
const lm317 = (vin: string, load: string, extra: string[] = [], params = {}) => [`Vi in 0 ${vin}`, ...partLines("lm317", ["in", "out", "adj"], params), "R1 out adj 240", "R2 adj 0 2k", load, ...extra];

describe("linear regulators", () => {
  it("LM317 converges from no input to dropout to a short, without stepping fallbacks", async () => {
    for (const vin of [0, 1, 3, 10, 13, 18, 40])
      for (const load of ["Il out 0 DC 0", "Il out 0 DC 0.6", "Rl out 0 1"]) {
        const { r } = await run([...lm317(`DC ${vin}`, load), ".op"]);
        expect(r.warnings.join(), `${vin} V, ${load}`).not.toMatch(/stepping failed/i);
      }
  });

  it("a load that starts at 0 A converges, and the output moves by the datasheet's 0.1 % or so", async () => {
    const { r, v } = await run([...lm317("DC 18", "Il out 0 PULSE(0 1.4 100u 1u 1u 400u 1)", ["C1 out 0 1u"]), ".tran 1u 500u 0 1u"]);
    const t = r.x!.re;
    const out = v("out");
    const at = (x: number) => out[t.findIndex((q) => q >= x)];
    const change = (at(90e-6) - at(490e-6)) / at(90e-6);
    expect(change).toBeGreaterThan(0.0005);
    expect(change).toBeLessThan(0.005);
    // the loop takes time to answer the step: the output dips well below where it settles, and recovers
    const dip = Math.min(...out.filter((_, k) => t[k] > 100e-6 && t[k] < 490e-6));
    expect(at(490e-6) - dip).toBeGreaterThan(0.1);
  });

  it("the LM317's reference is a parameter, and the output follows it", async () => {
    const lo = (await run([...lm317("DC 18", "Rl out 0 100", [], { vref: "1.2" }), ".op"])).v("out")[0];
    const hi = (await run([...lm317("DC 18", "Rl out 0 100", [], { vref: "1.3" }), ".op"])).v("out")[0];
    expect(hi / lo).toBeCloseTo(1.3 / 1.2, 2);
  });
});

describe("power MOSFETs", () => {
  // RDS(on) from the datasheets at two gate drives (Ω), and the drain current it is given at
  const on: [string, string, number, number, number][] = [
    ["nmos", "IRLZ44N", 5, 25, 25e-3],
    ["nmos", "IRLZ44N", 10, 25, 22e-3],
    ["nmos", "IRF540N", 10, 33, 33e-3],
    ["nmos", "AO3400A", 2.5, 3, 24e-3],
    ["nmos", "AO3400A", 10, 5.7, 18e-3],
    ["pmos", "IRF9540N", 10, 11, 117e-3],
    ["pmos", "AO3401A", 2.5, 2.5, 60e-3],
    ["pmos", "AO3401A", 10, 4, 41e-3],
  ];
  for (const [type, model, vgs, id, rds] of on)
    it(`${model} at ${vgs} V of gate drive is about ${rds * 1000} mΩ`, async () => {
      const s = type === "pmos" ? -1 : 1;
      const { v } = await run([`Vg g 0 ${s * vgs}`, `Id 0 d ${s * id}`, ...partLines(type, ["d", "g", "0"], { model }, "M1"), ".op"]);
      expect(Math.abs(Math.abs(v("d")[0]) / id / rds - 1)).toBeLessThan(0.12);
    });

  it("blocks with no gate drive", async () => {
    const { v } = await run(["Vd vdd 0 12", "R1 vdd d 1k", ...partLines("nmos", ["d", "0", "0"], { model: "IRLZ44N" }, "M1"), ".op"]);
    expect(v("d")[0]).toBeGreaterThan(11.9);
  });
});

it("current sources with a waveform take an AC magnitude", () => {
  expect(partLines("ipulse", ["a", "b"], { ac: "1" }, "I1")[0]).toMatch(/ AC 1 PULSE\(/);
  expect(partLines("ipwl", ["a", "b"], { ac: "1" }, "I1")[0]).toMatch(/ AC 1 PWL\(/);
  expect(partLines("ipulse", ["a", "b"], {}, "I1")[0]).not.toMatch(/ AC /);
});

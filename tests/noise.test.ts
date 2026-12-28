/** Noise analysis against hand calculations: 4kTR, kT/C, shot noise, and the op-amps' datasheet figures. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { drivenBy, noiseOutputs } from "../src/model/noise";
import type { Circuit } from "../src/model/types";
import { extractNets } from "../src/model/nets";
import { OPAMPS, PARTS } from "../src/parts/library";
import { runNetlist } from "../src/sim/engine";
import { noiseSummary, quietParts, totalRms, withNoise } from "../src/sim/noise";
import { NetBuilder } from "./build";

const KT4 = 4 * 1.380649e-23 * 300.15;
const near = (got: number, want: number, rel = 0.01) => expect(Math.abs(got / want - 1), `${got} against ${want}`).toBeLessThan(rel);

async function noise(b: NetBuilder | Circuit, o: { from?: string; to?: string; out?: string; source?: string; temp?: string } = {}) {
  const c = "c" in b ? b.c : b;
  c.analysis = { ...c.analysis, kind: "ac", ac: { sweep: "dec", points: "50", fstart: o.from ?? "1", fstop: o.to ?? "100k" }, ...(o.temp ? { temp: o.temp } : {}) };
  const nl = generateNetlist(c, { analysis: "main", saveCurrents: true, noise: { out: o.out ?? "", source: o.source ?? "" } });
  expect(nl.errors).toEqual([]);
  const r = withNoise(await runNetlist(nl.text), nl, c);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  expect(r.kind).toBe("noise");
  const f = r.x!.re;
  const y = (n: string) => r.vectors.find((v) => v.name === n)!.re;
  return { r, nl, f, y, at: (n: string, hz: number) => y(n)[f.findIndex((q) => q >= hz * 0.999)] };
}

it("a resistor and a capacitor: √(4kTR) when flat, √(kT/C) in all, and it goes with √T", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], {}, "V1");
  b.part("resistor", ["in", "out"], { R: "10k" }, "R1");
  b.part("capacitor", ["out", "0"], { C: "1n" }, "C1");
  const { at, f, y } = await noise(b, { to: "1G" });
  near(at("onoise_spectrum", 1), Math.sqrt(KT4 * 1e4), 1e-3);
  near(at("noise(r1)", 1), Math.sqrt(KT4 * 1e4), 1e-3);
  near(totalRms(f, y("onoise_spectrum")), Math.sqrt((1.380649e-23 * 300.15) / 1e-9), 0.002);
  const hot = await noise(b, { temp: "127" });
  near(hot.at("onoise_spectrum", 1) / at("onoise_spectrum", 1), Math.sqrt(400.15 / 300.15), 1e-3);
});

it("the parts' shares add up to the output's noise", async () => {
  const b = new NetBuilder();
  b.part("battery", ["vcc", "0"], { type: "custom", V: "9", rint: "2" }, "BT1");
  b.part("vsin", ["in", "0"], {}, "V1");
  b.part("capacitor", ["in", "b"], { C: "10u" }, "C1");
  b.part("resistor", ["vcc", "b"], { R: "1Meg" }, "R1");
  b.part("resistor", ["vcc", "c"], { R: "4.7k" }, "R1_2");
  b.part("npn", ["c", "b", "0"], {}, "Q1");
  const { r, y } = await noise(b, { out: "c", source: "V1" });
  const parts = r.vectors.filter((v) => v.name.startsWith("noise("));
  expect(parts.map((v) => v.name).sort()).toEqual(["noise(bt1)", "noise(q1)", "noise(r1)", "noise(r1_2)"]);
  for (const k of [0, 100, 250]) near(Math.sqrt(parts.reduce((s, v) => s + v.re[k] ** 2, 0)), y("onoise_spectrum")[k], 1e-3);
});

describe("op-amps", () => {
  /** Gain 101 from 100 Ω and 10 kΩ, as an engineer would measure it. */
  const amp = (model: string, rs = "0.001") => {
    const b = new NetBuilder();
    b.part("vsplit", ["vp", "0", "vn"], { V: OPAMPS[model].supply[1] < 10 ? "2.5" : "15" }, "VS");
    b.part("vsin", ["in", "0"], { ac: "1" }, "V1");
    b.part("resistor", ["in", "p"], { R: rs }, "Rs");
    b.part("resistor", ["n", "0"], { R: "100" }, "Rg");
    b.part("resistor", ["n", "out"], { R: "10k" }, "Rf");
    b.part("opamp_ic", ["n", "p", "out", "vp", "vn"], { model }, "U1");
    b.part("vprobe", ["out"], {}, "OUT");
    return b;
  };
  const rs = KT4 * (1 / (1 / 100 + 1 / 1e4)); // Rg ∥ Rf

  it("each has its datasheet's voltage noise and 1/f corner, referred to the input", async () => {
    for (const [model, m] of Object.entries(OPAMPS)) {
      const { at } = await noise(amp(model), { from: "1", to: "10k" });
      const [en, corner, i] = m.noise;
      for (const hz of [1, 1000]) {
        const want = Math.sqrt((en * 1e-9) ** 2 * (1 + corner / hz) + rs + (i * 1e-12 * 99) ** 2);
        near(at("inoise_spectrum", hz), want, 0.02);
      }
    }
  });

  it("current noise shows with a large source resistance: 0.7 pA in 100 kΩ is 70 nV", async () => {
    const { at } = await noise(amp("NE5532", "100k"), { to: "10k" });
    near(at("inoise_spectrum", 1000), Math.sqrt(KT4 * 1e5 + (0.7e-12 * 1e5) ** 2 + (4.9e-9) ** 2), 0.02);
  });

  it("their noise leaves the operating point alone, and is only in the noise deck", async () => {
    const c = amp("OPA333").c;
    const plain = generateNetlist({ ...c, analysis: { ...c.analysis, kind: "op" } });
    expect(plain.text).not.toContain("Ren ");
    const { nl } = await noise(c);
    expect(nl.text).toContain("Ren ne 0 RN");
    const v = async (t: string) => (await runNetlist(t)).vectors.find((q) => q.name === "v(out)" || q.name === `v(${nl.noise!.net.toLowerCase()})`)!.re[0];
    const [a, b] = [await v(plain.text), await v(nl.text.replace(/^\.noise.*$/m, ".op"))];
    expect(Math.abs(a - b)).toBeLessThan(1e-7);
  });
});

it("every source the panel offers can be the input", async () => {
  for (const def of PARTS.filter((p) => p.params.some((q) => q.key === "ac"))) {
    const b = new NetBuilder();
    b.part(def.type, ["in", "0"], { ac: "" }, "S1");
    b.part("resistor", ["in", "out"], { R: "1k" }, "R1");
    b.part("resistor", ["out", "0"], { R: "1k" }, "R2");
    const { at, r } = await noise(b, { out: "out" });
    const current = def.prefix === "I";
    near(at("onoise_spectrum", 100), Math.sqrt(KT4 * (current ? 1000 : 500)), 1e-3);
    expect(r.vectors.find((v) => v.name === "inoise_spectrum")!.type).toBe(current ? "current-density" : "voltage-density");
  }
  expect(drivenBy("V1 a 0 DC 0 AC 0 SIN(0 1 1k)")).toBe("V1 a 0 AC 1 DC 0 SIN(0 1 1k)");
  expect(drivenBy("V1 a 0 DC 0 AC 0.1 SIN(0 1 1k)")).toBe("V1 a 0 DC 0 AC 0.1 SIN(0 1 1k)");
});

it("chooses the probed output and the signal source, and takes the ones asked for", () => {
  const b = new NetBuilder();
  b.part("vdc", ["vcc", "0"], {}, "VCC");
  b.part("vsin", ["in", "0"], {}, "VIN");
  b.part("vprobe", ["in"], {}, "IN");
  b.part("resistor", ["in", "mid"], {}, "R1");
  b.part("resistor", ["mid", "vcc"], {}, "R2");
  b.part("vprobe", ["mid"], {}, "OUT");
  const c: Circuit = { ...b.c, analysis: { ...b.c.analysis, kind: "ac" } };
  expect(noiseOutputs(c, extractNets(c)).map((o) => o.name)[0]).toBe("OUT");
  const setup = (out: string, source: string) => generateNetlist(c, { analysis: "main", noise: { out, source } }).noise;
  expect(setup("", "")).toMatchObject({ net: "mid", source: "VIN" });
  expect(setup("in", "vcc")).toMatchObject({ net: "in", source: "VCC" });
  // a name the board no longer has
  expect(setup("gone", "gone")).toMatchObject({ net: "mid", source: "VIN" });
  // not asked for: the AC analysis as before
  expect(generateNetlist(c).text).toMatch(/^\.ac /m);
  expect(generateNetlist(c).noise).toBeUndefined();
});

it("says what is missing: a source, or anything to look at", () => {
  const b = new NetBuilder();
  b.part("resistor", ["a", "0"], {}, "R1");
  b.part("resistor", ["a", "0"], {}, "R2");
  const c: Circuit = { ...b.c, analysis: { ...b.c.analysis, kind: "ac" } };
  expect(generateNetlist(c, { analysis: "main", noise: { out: "", source: "" } }).errors.join()).toMatch(/needs a voltage or current source/);
});

it("an ideal op-amp and a gate add nothing: no noise from the resistors inside their models", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], { offset: "2" }, "V1");
  b.part("vdc", ["vp", "0"], { V: "5" }, "VP");
  b.part("resistor", ["in", "p"], { R: "1k" }, "R1");
  b.part("opamp5", ["out", "p", "out", "vp", "0"], {}, "U1");
  b.part("resistor", ["out", "0"], { R: "1k" }, "R2");
  b.part("not", ["in", "q"], {}, "U2");
  b.part("resistor", ["q", "0"], { R: "1k" }, "RB_1");
  const { r, at } = await noise(b, { out: "out", to: "10k" });
  expect(r.vectors.map((v) => v.name).filter((n) => /noise\(u/.test(n))).toEqual([]);
  near(at("onoise_spectrum", 100), Math.sqrt(KT4 * 1000), 0.01);
  expect(quietParts(b.c)).toEqual(["U1"]);
});

it("totals a run, or the band between the cursors, and each part's share", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], {}, "V1");
  b.part("resistor", ["in", "out"], { R: "1k" }, "R1");
  b.part("resistor", ["out", "0"], { R: "3k" }, "R2");
  const { r } = await noise(b, { from: "10", to: "10k" });
  const flat = Math.sqrt(KT4 * 750);
  const all = noiseSummary(r, b.c)!;
  near(all.rms, flat * Math.sqrt(9990), 1e-3);
  expect(all.at).toBe(1000);
  near(all.outAt, flat, 1e-3);
  near(all.inAt!, flat / 0.75, 1e-3);
  // conductances share it: 3 to 1
  expect(all.parts.map((p) => p.name)).toEqual(["R1", "R2"]);
  near(all.parts[0].share, 0.75, 1e-3);
  const part = noiseSummary(r, b.c, { a: 5432.1, b: 123.4 })!;
  expect(part.gated).toBe(true);
  near(part.rms, flat * Math.sqrt(5432.1 - 123.4), 1e-3);
});

it("adds up a band exactly for flat and 1/f noise", () => {
  const f = Array.from({ length: 31 }, (_, k) => 10 ** (k / 10));
  near(totalRms(f, f.map(() => 1e-8)), 1e-8 * Math.sqrt(999), 1e-9);
  near(totalRms(f, f.map((x) => 1e-6 / Math.sqrt(x))), 1e-6 * Math.sqrt(Math.log(1000)), 1e-9);
});

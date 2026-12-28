/** Noise faults an engineer's review found, against hand calculations. */
import { expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { extractNets } from "../src/model/nets";
import { noiseOutputs } from "../src/model/noise";
import type { Circuit } from "../src/model/types";
import { registerComponent } from "../src/parts/user";
import { runNetlist } from "../src/sim/engine";
import { noiseSummary, quietParts, withNoise } from "../src/sim/noise";
import { NetBuilder } from "./build";

const Q = 1.602177e-19;
const KT4 = 4 * 1.380649e-23 * 300.15;
const near = (got: number, want: number, rel = 0.01) => expect(Math.abs(got / want - 1), `${got} against ${want}`).toBeLessThan(rel);

async function noise(c: Circuit, out: string, source: string, temp?: string, at?: number) {
  c.analysis = { ...c.analysis, kind: "ac", ac: { sweep: "dec", points: "20", fstart: "10", fstop: "100k" }, ...(temp ? { temp } : {}) };
  const nl = generateNetlist(c, { analysis: "main", saveCurrents: true, noise: { out, source } });
  expect(nl.errors).toEqual([]);
  const r = withNoise(await runNetlist(nl.text), nl, c);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  return { nl, s: noiseSummary(r, c, { a: at })! };
}
const share = (s: { parts: { name: string; share: number }[] }, n: string) => s.parts.find((p) => p.name === n)?.share ?? 0;

it("a photodiode's current has shot noise, √(2qI), at any temperature", async () => {
  for (const temp of [undefined, "85"]) {
    const b = new NetBuilder();
    b.part("vsplit", ["vp", "0", "vn"], { V: "12" }, "VS");
    b.part("vdc", ["bias", "0"], { V: "-5" }, "VB");
    b.part("idc", ["0", "n"], { I: "0" }, "I1");
    b.part("photodiode", ["bias", "n"], { light: "66.6667", at1k: "50u" }, "D1");
    b.part("resistor", ["n", "out"], { R: "100k" }, "RF");
    b.part("capacitor", ["n", "out"], { C: "10p" }, "CF");
    b.part("opamp5", ["n", "0", "out", "vp", "vn"], {}, "U1");
    const { s } = await noise(b.c, "out", "I1", temp);
    const shot = Math.sqrt(2 * Q * 50e-6) * 1e5; // 400 nV/√Hz
    const rf = (KT4 * 1e5 * (temp ? 358.15 : 300.15)) / 300.15;
    near(s.outAt, Math.sqrt(shot ** 2 + rf), 0.02);
    expect(s.parts[0].name).toBe("D1");
    near(s.parts[0].at, shot, 0.02);
  }
});

it("the current that lights a transistor is as noisy, and the DC values stay as they were", async () => {
  const photo = new NetBuilder();
  photo.part("vsin", ["vcc", "0"], { offset: "5" }, "V1");
  photo.part("resistor", ["vcc", "c"], { R: "1k" }, "R1");
  photo.part("phototransistor", ["c", "0"], { light: "66.6667", at1k: "1m" }, "Q1");
  const opto = new NetBuilder();
  opto.part("vsin", ["vcc", "0"], { offset: "5" }, "V1");
  opto.part("vdc", ["a", "0"], { V: "5" }, "V2");
  opto.part("resistor", ["a", "led"], { R: "3.9k" }, "R2");
  opto.part("resistor", ["vcc", "c"], { R: "1k" }, "R1");
  opto.part("optocoupler", ["led", "0", "c", "0"], { ctr: "100" }, "U1");
  for (const [b, part] of [[photo, "Q1"], [opto, "U1"]] as const) {
    const plain = generateNetlist({ ...b.c, analysis: { ...b.c.analysis, kind: "op" } });
    const vc = (await runNetlist(plain.text)).vectors.find((v) => v.name === "v(c)")!.re[0];
    const ic = (5 - vc) / 1000;
    // at 10 Hz: an optocoupler is slow, and its gain falls from about 800 Hz
    const { nl, s } = await noise(b.c, "c", "V1", undefined, 10);
    // the noise deck settles at the same point
    const op = await runNetlist(nl.text.replace(/^\.noise.*$/m, ".op"));
    near(op.vectors.find((v) => v.name === "v(c)")!.re[0], vc, 1e-3);
    // base: 2q·Ib from the light and 2q·Ib of the junction, times β; collector: 2q·Ic. β = 200 (1 + Vce/Va)
    const beta = 200 * (1 + vc / 100);
    const want = Math.sqrt(2 * (2 * Q * (ic / beta)) * beta ** 2 + 2 * Q * ic) * (1000 / (1 + 1000 * (ic / (100 + vc))));
    near(s.parts.find((p) => p.name === part)!.at, want, 0.06);
  }
});

it("a probe or an output pin with nothing else on its net can be looked at", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], {}, "V1");
  b.part("resistor", ["in", "x"], { R: "10k" }, "R1");
  b.part("vprobe", ["x"], {}, "OUT");
  expect(noiseOutputs(b.c, extractNets(b.c))[0].name).toBe("OUT");
  near((await noise(b.c, "", "")).s.outAt, Math.sqrt(KT4 * 1e4), 1e-3);
});

it("a net a current source feeds is an output, and is chosen when it is probed", () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], {}, "V1");
  b.part("capacitor", ["in", "g"], { C: "10u" }, "C1");
  b.part("vdc", ["vdd", "0"], { V: "10" }, "V2");
  b.part("idc", ["vdd", "d"], { I: "1m" }, "I1");
  b.part("resistor", ["d", "g"], { R: "1Meg" }, "R1");
  b.part("nmos", ["d", "g", "0"], {}, "M1");
  b.part("vprobe", ["d"], {}, "OUT");
  expect(noiseOutputs(b.c, extractNets(b.c))[0].name).toBe("OUT");
});

it("a component's noise is its own whatever its name, and an ideal part inside is named", async () => {
  const inside = new NetBuilder();
  inside.part("resistor", ["i", "o"], { R: "10k" }, "R1");
  inside.part("opamp", ["m", "0", "m"], {}, "U9");
  const ports = [{ name: "in", side: "left" as const }, { name: "out", side: "right" as const }];
  inside.part("port", ["i"], { net: "in" }, "P1");
  inside.part("port", ["o"], { net: "out" }, "P2");
  const type = registerComponent({ id: "noisetest", rev: 1, name: "Block", prefix: "U", description: "", ports, params: [], circuit: inside.c, updated: 0 });
  for (const name of ["U1", "AMP", "XR"]) {
    const b = new NetBuilder();
    b.part("vsin", ["in", "0"], {}, "V1");
    b.part(type, ["in", "out"], {}, name);
    b.part("resistor", ["out", "0"], { R: "10k" }, "RL");
    const { s } = await noise(b.c, "out", "V1");
    near(share(s, name), 0.5, 0.01);
    near(share(s, "RL"), 0.5, 0.01);
    expect(quietParts(b.c)).toEqual([`U9 in ${name}`]);
  }
});

it("noise that belongs to no part is listed as Other", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], {}, "V1");
  b.part("resistor", ["in", "out"], { R: "10k" }, "R1");
  b.part("vprobe", ["out"], {}, "OUT");
  b.c.analysis = { ...b.c.analysis, extra: "Rzz out 0 10k" };
  const { s } = await noise(b.c, "OUT", "V1");
  near(share(s, "Other"), 0.5, 0.01);
});

it("says when the input chosen doesn't reach the output", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], {}, "V1");
  b.part("resistor", ["in", "out"], { R: "1k" }, "R1");
  b.part("resistor", ["out", "0"], { R: "1k" }, "R2");
  b.part("vdc", ["vcc", "0"], { V: "5" }, "V2");
  b.part("resistor", ["vcc", "0"], { R: "1k" }, "R3");
  expect((await noise(b.c, "out", "V1")).s.cutOff).toBe(false);
  expect((await noise(b.c, "out", "V2")).s.cutOff).toBe(true);
});

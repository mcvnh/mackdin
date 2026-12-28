/** Currents and impedances in an AC run, against jωC, R and the resonance of an RLC. */
import { expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { isOhmic, magnitude, phaseDeg, unitOf } from "../src/results/data";
import { evalExpr } from "../src/results/expr";
import { numbersOf } from "../src/results/numbers";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { NetBuilder } from "./build";

const near = (got: number, want: number, rel = 1e-3) => expect(Math.abs(got / want - 1), `${got} against ${want}`).toBeLessThan(rel);

const rlc = () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], { ac: "1" }, "V1");
  b.part("resistor", ["in", "a"], { R: "10" }, "R1");
  b.part("inductor", ["a", "b"], { L: "1m" }, "L1");
  b.part("capacitor", ["b", "0"], { C: "1u" }, "C1");
  b.part("diode", ["0", "in"], {}, "D1");
  b.c.analysis = { ...b.c.analysis, kind: "ac", ac: { sweep: "dec", points: "200", fstart: "100", fstop: "100k" } };
  return b.c;
};

it("every two-pin part has its current, and measuring it changes nothing", async () => {
  const c = rlc();
  const nl = generateNetlist(c, mainOptions(c));
  const r = await runNetlist(nl.text);
  const of = (n: string) => r.vectors.find((v) => v.name === nl.currents.get(c.parts.find((p) => p.name === n)!.id))!;
  for (const n of ["V1", "R1", "L1", "C1", "D1"]) expect(of(n), n).toBeDefined();
  const v = (net: string) => r.vectors.find((q) => q.name === `v(${net})`)!;
  const f = r.x!.re;
  for (const k of [0, 300, 600]) {
    // one loop: the same current in each, from the first pin to the second
    for (const n of ["L1", "C1"]) {
      const off = Math.hypot(of(n).re[k] - of("R1").re[k], of(n).im![k] - of("R1").im![k]);
      expect(off).toBeLessThan(1e-6 * magnitude(of("R1"))[k]);
    }
    near(magnitude(of("C1"))[k], magnitude(v("b"))[k] * 2 * Math.PI * f[k] * 1e-6);
    // the current into a capacitor leads its voltage by 90°
    near((phaseDeg(of("C1"))[k] - phaseDeg(v("b"))[k] + 720) % 360, 90);
  }
  const plain = await runNetlist(generateNetlist(c).text);
  const b = plain.vectors.find((q) => q.name === "v(b)")!;
  b.re.forEach((y, k) => expect(Math.abs(y - v("b").re[k])).toBeLessThan(1e-9 + 1e-9 * Math.abs(y)));
});

it("an impedance is in ohms, lowest at the resonance", async () => {
  const c = rlc();
  const nl = generateNetlist(c, mainOptions(c));
  const r = await runNetlist(nl.text);
  const [z] = evalExpr("V(in)/I(R1)", r, { [nl.currents.get(c.parts.find((p) => p.name === "R1")!.id)!]: "I(R1)" });
  expect([unitOf(z), isOhmic(z)]).toEqual(["Ω", true]);
  const n = numbersOf("ac", z, r.x!.re, { a: 100 });
  expect(n.map((q) => q.label)).toEqual(["Lowest", "Highest", "At cursor A", "Phase at cursor A"]);
  near(n[0].value, 10, 2e-3);
  // at 100 Hz the capacitor is nearly all of it: 1/(2πfC) − 2πfL
  near(n[2].value, Math.hypot(10, 1591.549 - 0.628));
  const k = magnitude(z).indexOf(Math.min(...magnitude(z)));
  near(r.x!.re[k], 1 / (2 * Math.PI * Math.sqrt(1e-9)), 0.01);
});

it("a noise run and the netlist shown to the user are left alone", () => {
  const c = rlc();
  expect(generateNetlist(c, mainOptions({ ...c, analysis: { ...c.analysis, noise: { on: true, out: "b", source: "V1" } } })).text).not.toMatch(/vocp/i);
  expect(generateNetlist(c).text).not.toMatch(/vocp/i);
});

it("a crystal's impedance has both resonances: its current is through the holder too", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["in", "0"], { ac: "1" }, "V1");
  b.part("crystal", ["in", "0"], {}, "Y1");
  b.c.analysis = { ...b.c.analysis, kind: "ac", ac: { sweep: "lin", points: "4001", fstart: "990k", fstop: "1.01Meg" } };
  const nl = generateNetlist(b.c, mainOptions(b.c));
  const r = await runNetlist(nl.text);
  const i = (n: string) => r.vectors.find((v) => v.name === nl.currents.get(b.c.parts.find((p) => p.name === n)!.id))!;
  const z = magnitude(i("Y1")).map((v) => 1 / v);
  const f = r.x!.re;
  near(f[z.indexOf(Math.min(...z))], 1e6, 2e-5);
  near(f[z.indexOf(Math.max(...z))], 1e6 * Math.sqrt(1 + 10e-15 / 4e-12), 2e-5);
  i("Y1").re.forEach((v, k) => expect(Math.hypot(v + i("V1").re[k], i("Y1").im![k] + i("V1").im![k])).toBeLessThan(1e-6 * magnitude(i("V1"))[k]));
});

it("a net or a source called like a sense node is passed over", async () => {
  const b = new NetBuilder();
  b.part("vsin", ["ocp1", "0"], { ac: "1" }, "V1");
  b.part("vdc", ["x", "0"], { V: "1" }, "ocp2");
  b.part("resistor", ["ocp1", "0"], { R: "1k" }, "R1");
  b.part("resistor", ["x", "0"], { R: "1k" }, "R2");
  b.c.analysis = { ...b.c.analysis, kind: "ac" };
  const nl = generateNetlist(b.c, mainOptions(b.c));
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join()).toBe(true);
  near(magnitude(r.vectors.find((v) => v.name === nl.currents.get(b.c.parts.find((p) => p.name === "R1")!.id))!)[0], 1e-3);
});

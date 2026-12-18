import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";

const build = () => EXAMPLES.find((e) => e.id === "ecm")!.build();

async function run(c: Circuit) {
  const nl = generateNetlist(c, { analysis: "main", saveCurrents: true });
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  expect(r.ok).toBe(true);
  const vector = (name: string) => r.vectors.find((v) => v.name === name)!.re;
  const probe = (label: string) => vector(nl.probes.find((p) => p.label === label)!.vector);
  const current = (name: string) => vector(nl.currents.get(c.parts.find((p) => p.name === name)!.id)!);
  const t = r.x!.re;
  const at = (s: number) => t.findIndex((x) => x >= s);
  return { r, probe, vector, current, t, at };
}

const setParam = (c: Circuit, name: string, key: string, value: string) => {
  c.parts.find((p) => p.name === name)!.params[key] = value;
  return c;
};

/** widths (s) of the stretches where `v` is below `level`, ignoring glitches under 0.5 ms */
function lowWidths(t: number[], v: number[], level: number) {
  const out: number[] = [];
  let start = -1;
  for (let i = 0; i < v.length; i++) {
    if (v[i] < level && start < 0) start = t[i];
    if (v[i] >= level && start >= 0) {
      if (t[i] - start > 0.5e-3) out.push(t[i] - start);
      start = -1;
    }
  }
  return out;
}

describe("engine management example", () => {
  it("defines its components and stays a transient run", () => {
    const c = build();
    expect(Object.keys(c.components ?? {})).toHaveLength(9);
    expect(c.analysis.kind).toBe("tran");
  });

  it("fires the injector and coil once per cam turn, runs the pump and fan, and talks on CAN", async () => {
    const { probe, vector, current, t, at, r } = await run(build());
    expect(r.ms).toBeLessThan(20_000);
    // the cam window: 1500 rpm → a 2.7 ms low pulse every 80 ms (at 13, 93, 173 and 253 ms)
    const cam = lowWidths(t, probe("cam (Hall)"), 2.5);
    expect(cam).toHaveLength(4);
    for (const w of cam) expect(w).toBeCloseTo(2.7e-3, 4);
    // the injector opens for about 2.2 ms at idle airflow (the 555 times it from the MAF voltage)
    const inj = lowWidths(t, probe("injector"), 6);
    expect(inj).toHaveLength(4);
    for (const w of inj) {
      expect(w).toBeGreaterThan(1.8e-3);
      expect(w).toBeLessThan(2.6e-3);
    }
    // the coil: about 6 A at the end of the dwell, then the plug fires at about −8 kV
    const ip = vector("i(l.xcoil1.ltcoil_p)");
    expect(Math.max(...ip)).toBeGreaterThan(5);
    expect(Math.max(...ip)).toBeLessThan(8);
    expect(Math.min(...vector("v(xcoil1.n001)"))).toBeLessThan(-8000);
    expect(Math.max(...probe("coil primary"))).toBeGreaterThan(80);
    // CAN: recessive both lines at 2.5 V; dominant about 3.5 V / 1.5 V, a 2 V difference
    const canh = probe("CAN H");
    const canl = probe("CAN L");
    expect(canh[at(0.005)]).toBeCloseTo(2.5, 1);
    expect(canl[at(0.005)]).toBeCloseTo(2.5, 1);
    const diff = canh.map((h, i) => h - canl[i]);
    expect(Math.max(...diff)).toBeGreaterThan(1.7);
    expect(Math.max(...diff)).toBeLessThan(2.5);
    // the pump runs (the crank is turning) and so does the fan (coolant at 100 °C)
    expect(Math.abs(current("M1_PUMP").at(-1)!)).toBeGreaterThan(1);
    expect(Math.abs(current("M2_FAN").at(-1)!)).toBeGreaterThan(1);
    // the EGR valve is open: warm engine, part throttle
    expect(vector("i(l.xegr.legr)").at(-1)!).toBeGreaterThan(0.5);
  }, 60_000);

  it("makes longer injector pulses with more airflow", async () => {
    const { probe, t } = await run(setParam(build(), "MAF", "flow", "100"));
    const inj = lowWidths(t, probe("injector"), 6);
    expect(inj.length).toBeGreaterThanOrEqual(3);
    for (const w of inj) expect(w).toBeGreaterThan(6e-3);
  }, 60_000);

  it("switches the fan off below about 96 °C and closes the EGR valve when cold or at full throttle", async () => {
    const warm = await run(setParam(build(), "ECT", "temp", "85"));
    expect(Math.abs(warm.current("M2_FAN").at(-1)!)).toBeLessThan(0.01);
    expect(warm.vector("i(l.xegr.legr)").at(-1)!).toBeGreaterThan(0.5);
    const cold = await run(setParam(build(), "ECT", "temp", "40"));
    expect(cold.vector("i(l.xegr.legr)").at(-1)!).toBeLessThan(0.01);
    const wot = await run(setParam(build(), "TPS", "pos", "95"));
    expect(wot.vector("i(l.xegr.legr)").at(-1)!).toBeLessThan(0.01);
  }, 120_000);

  it("stops the fuel pump when the engine stops turning", async () => {
    const c = build();
    setParam(c, "CKP", "rpm", "0");
    setParam(c, "CMP", "rpm", "0");
    const { current } = await run(c);
    expect(Math.abs(current("M1_PUMP").at(-1)!)).toBeLessThan(0.01);
  }, 60_000);
});

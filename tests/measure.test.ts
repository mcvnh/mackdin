import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { generateNetlist } from "../src/model/netlist";
import { CircuitBuilder } from "../src/io/examples";
import { meterReadings, measureWindow, powerStats, signalStats, type MeterReading } from "../src/model/measure";
import { extractNets } from "../src/model/nets";
import type { Circuit } from "../src/model/types";

/** 220 V 50 Hz mains → wattmeter → ammeter → a load; a voltmeter across the supply. */
function mainsRig(load: string, params: Record<string, string>) {
  const b = new CircuitBuilder("meters");
  const m = b.add("mains", 0, 100);
  const wm = b.add("wattmeter", 100, 70, { name: "WM1" });
  const am = b.add("ammeter", 200, 70, { name: "AM1" });
  const ld = b.add(load, 300, 100, { rot: 1, params });
  const vm = b.add("voltmeter", 100, 250, { name: "VM1", rot: 1 });
  const g = b.add("ground", 0, 200);
  b.wire([m, 0], [wm, 0]).wire([wm, 1], [am, 0]).wire([am, 1], [ld, 0]).wire([ld, 1], [g, 0]).wire([m, 1], [g, 0]).wire([wm, 2], [g, 0]);
  b.wire([vm, 0], [wm, 0]).wire([vm, 1], [g, 0]);
  b.analysis({ kind: "tran", tran: { step: "50u", stop: "200m", start: "0" } });
  return { c: b.c, wm, am, vm };
}

async function tranReadings(c: Circuit, t: number | null = null) {
  const nl = generateNetlist(c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  return { readings: meterReadings({ kind: "tran", r, nl, circuit: c, t }), r, nl };
}

const row = (m: MeterReading | undefined, label: string) => m?.rows.find((r) => r[0] === label)?.[1];
const num = (s: string | undefined) => parseFloat(s ?? "NaN");

describe("waveform statistics", () => {
  const T = 0.02;
  const x = Array.from({ length: 2001 }, (_, k) => (k * 0.1) / 2000);
  const sine = x.map((t) => 2 + 10 * Math.sin(2 * Math.PI * 50 * t));

  it("reads RMS, average, peak, frequency over whole cycles", () => {
    const w = measureWindow(x, { parts: [{ type: "mains", params: { freq: "50" } }] } as never, null);
    expect(w.T).toBeCloseTo(T);
    expect(w.t1 - w.t0).toBeCloseTo(5 * T); // 0.1 s of data: 5 whole cycles
    const s = signalStats(x, sine, w);
    expect(s.avg).toBeCloseTo(2, 2);
    expect(s.rms).toBeCloseTo(Math.sqrt(4 + 50), 2);
    expect(s.peak).toBeCloseTo(12, 2);
    expect(s.pp).toBeCloseTo(20, 2);
    expect(s.freq!).toBeCloseTo(50, 1);
    expect(s.thd!).toBeLessThan(0.002);
  });

  it("measures distortion: a square wave has 48% THD", () => {
    const sq = x.map((t) => (Math.sin(2 * Math.PI * 50 * t + 1e-9) >= 0 ? 1 : -1));
    const s = signalStats(x, sq, { t0: 0, t1: 0.1, T });
    expect(s.thd!).toBeGreaterThan(0.4); // 48% with harmonics up to the 15th
    expect(s.thd!).toBeLessThan(0.5);
  });

  it("power factor of a lagging current", () => {
    const v = x.map((t) => 311 * Math.sin(2 * Math.PI * 50 * t));
    const i = x.map((t) => 1.2 * Math.sin(2 * Math.PI * 50 * t - Math.PI / 3));
    const p = powerStats(x, v, i, { t0: 0, t1: 0.1, T });
    expect(p.pf!).toBeCloseTo(0.5, 2);
    expect(p.pfKind).toBe("lag");
    expect(p.P).toBeCloseTo((311 * 1.2 * 0.5) / 2, 0);
    expect(p.Q!).toBeGreaterThan(0);
    const lead = powerStats(x, v, x.map((t) => 1.2 * Math.sin(2 * Math.PI * 50 * t + Math.PI / 3)), { t0: 0, t1: 0.1, T });
    expect(lead.pfKind).toBe("lead");
  });

  it("without AC sources a meter reads the moment, and holds min/max since the start", () => {
    const ramp = x.map((t) => 100 * t);
    const w = measureWindow(x, { parts: [] } as never, 0.05);
    expect(w).toEqual({ t0: 0.05, t1: 0.05 });
    const s = signalStats(x, ramp, w);
    expect(s.avg).toBeCloseTo(5);
    expect(s.max).toBeCloseTo(5);
    expect(s.min).toBeCloseTo(0);
  });
});

describe("meters on a 220 V circuit (transient)", () => {
  it("a 150 W appliance with power factor 0.8 lags", async () => {
    const { c, wm, am, vm } = mainsRig("appliance", { P: "150", pf: "0.8" });
    const { readings } = await tranReadings(c);
    const w = readings.get(wm)!;
    expect(num(w.display[0])).toBeGreaterThan(146);
    expect(num(w.display[0])).toBeLessThan(154);
    expect(w.display[1]).toMatch(/^pf 0\.(79|80|81) lag$/);
    expect(num(row(w, "Apparent power"))).toBeGreaterThan(183);
    expect(num(row(w, "Apparent power"))).toBeLessThan(192);
    // 150 W / (220 V × 0.8) = 852 mA
    expect(readings.get(am)!.display[0]).toMatch(/^8(4\d|5\d|6\d) mA rms$/);
    const v = readings.get(vm)!;
    expect(v.display[0]).toMatch(/^22[01](\.\d)? V rms$/);
    expect(num(row(v, "Peak"))).toBeCloseTo(311, -1);
    expect(num(row(v, "Frequency"))).toBeCloseTo(50, 0);
    expect(v.note).toMatch(/last 10 cycles/);
  }, 30000);

  it("a heater has power factor 1, a capacitor leads", async () => {
    const heater = mainsRig("resistor", { R: "48.4", prated: "2k" });
    const h = (await tranReadings(heater.c)).readings.get(heater.wm)!;
    expect(h.display[0]).toMatch(/^(1 kW|99\d(\.\d)? W)$/); // 220² / 48.4 Ω
    expect(h.display[1]).toBe("pf 1.00");
    const cap = mainsRig("capacitor", { C: "10u" });
    const k = (await tranReadings(cap.c)).readings.get(cap.wm)!;
    expect(k.display[1]).toMatch(/^pf 0\.0\d lead$/);
  }, 30000);

  it("follows playback: at 5 ms only a quarter cycle has passed, so the meter reads that moment", async () => {
    const { c, vm } = mainsRig("resistor", { R: "1k" });
    const { readings } = await tranReadings(c, 0.005);
    expect(readings.get(vm)!.display[0]).toMatch(/^31[01](\.\d)? V$/); // the sine's crest
  }, 30000);

  it("plots the wattmeter's instantaneous power, labelled P(WM1)", async () => {
    const { c } = mainsRig("resistor", { R: "48.4", prated: "2k" });
    const { r, nl } = await tranReadings(c);
    const probe = nl.probes.find((p) => p.label === "P(WM1)")!;
    const p = r.vectors.find((v) => v.name === probe.vector)!.re;
    // a resistive load: power swings between 0 and twice the average, at 100 Hz
    expect(Math.max(...p)).toBeCloseTo(2000, -2);
    expect(Math.min(...p)).toBeGreaterThan(-1);
  }, 30000);
});

describe("meters in live simulation", () => {
  it("read steady values; with AC sources the wattmeter can only give V × I", async () => {
    const { c, wm, vm } = mainsRig("appliance", { P: "150", pf: "0.8" });
    c.analysis.kind = "op";
    const nl = generateNetlist(c, { analysis: "op", saveCurrents: true });
    const r = await runNetlist(nl.text);
    const nodeV: Record<string, number> = {};
    for (const v of r.vectors) {
      const m = /^v\((.+)\)$/.exec(v.name);
      if (m) nodeV[m[1]] = v.re[0];
    }
    const partI: Record<string, number> = {};
    for (const [id, vec] of nl.currents) partI[id] = r.vectors.find((v) => v.name === vec)!.re[0];
    const live = meterReadings({ kind: "live", op: { nodeV, partI, ok: true }, circuit: c, pinNets: extractNets(c).pinNets });
    expect(live.get(vm)!.display[0]).toBe("220 V rms");
    expect(live.get(wm)!.display[0]).toMatch(/^18[78](\.\d)? VA$/); // 150 W / 0.8
    expect(live.get(wm)!.note).toMatch(/Run a transient/);
  });
});

describe("spectrum", () => {
  it("shows a 10 V, 50 Hz sine as one 10 V line, and a square wave's odd harmonics", async () => {
    const { spectrum, spectrumSpan } = await import("../src/model/measure");
    const x = Array.from({ length: 4001 }, (_, k) => (k * 0.2) / 4000);
    const span = spectrumSpan(x, 0.02);
    expect(span).toEqual({ t0: 0, t1: 0.2, periodic: true });
    const s = spectrum(x, x.map((t) => 10 * Math.sin(2 * Math.PI * 50 * t)), span);
    const at = (hz: number) => s.amp[s.f.findIndex((f) => Math.abs(f - hz) < 1e-6)];
    expect(at(50)).toBeCloseTo(10, 1);
    expect(at(100)).toBeLessThan(0.01);
    const sq = spectrum(x, x.map((t) => (Math.sin(2 * Math.PI * 50 * t + 1e-9) >= 0 ? 1 : -1)), span);
    const sat = (hz: number) => sq.amp[sq.f.findIndex((f) => Math.abs(f - hz) < 1e-6)];
    expect(sat(50)).toBeCloseTo(4 / Math.PI, 1);
    expect(sat(150)).toBeCloseTo(4 / (3 * Math.PI), 1);
    expect(sat(100)).toBeLessThan(0.02);
  });
});

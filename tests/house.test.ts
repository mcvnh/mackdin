import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { fusesToBlow } from "../src/model/fuse";
import { runNetlist } from "../src/sim/engine";
import type { Circuit } from "../src/model/types";
import { meterReadings } from "../src/model/measure";

const build = () => EXAMPLES.find((e) => e.id === "house-wiring")!.build();
const part = (c: Circuit, name: string) => c.parts.find((p) => p.name === name)!;
const live = async (c: Circuit) => {
  const nl = generateNetlist(c, { analysis: "op", saveCurrents: true });
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  return (vec: string) => r.vectors.find((v) => v.name === vec)!.re[0];
};

describe("house wiring example", () => {
  it("live runs use the RMS voltage: each load draws its rated power", async () => {
    const v = await live(build());
    expect(v("v(l)")).toBeCloseTo(220, 0);
    // on at the start: ceiling light 100 W, TV 150 W, bedroom light 60 W, kitchen light 100 W, fridge 150 W
    // the fridge's motor (power factor 0.8) draws 150 W ÷ (220 V × 0.8): more than its watts suggest
    expect(v("i(vpmain)")).toBeCloseTo((100 + 150 + 60 + 100) / 220 + 150 / (220 * 0.8), 2);
  });

  it("either two-way switch toggles the bedroom light", async () => {
    const c = build();
    const on = Math.abs((await live(c))("i(@rbedlight[i])"));
    part(c, "S4_DOOR").params.pos = "B";
    const off = Math.abs((await live(c))("i(@rbedlight[i])"));
    part(c, "S5_BED").params.pos = "A";
    const onAgain = Math.abs((await live(c))("i(@rbedlight[i])"));
    expect(on).toBeGreaterThan(0.25);
    expect(off).toBeLessThan(1e-3);
    expect(onAgain).toBeGreaterThan(0.25);
  });

  /** what the live run trips, as the app would (fuses, breakers, the RCD) */
  const trips = async (c: Circuit) => {
    const nl = generateNetlist(c, { analysis: "op", saveCurrents: true });
    expect(nl.errors).toEqual([]);
    const r = await runNetlist(nl.text);
    const partI: Record<string, number> = {};
    for (const [id, vec] of nl.currents) {
      const v = r.vectors.find((q) => q.name === vec);
      if (v) partI[id] = v.re[0];
    }
    return fusesToBlow(c.parts, partI)
      .map((t) => t.name)
      .sort();
  };

  it("the kitchen breaker holds the kettle and microwave but trips when the toaster joins them", async () => {
    const c = build();
    part(c, "PLUG4").params.state = "closed";
    part(c, "PLUG5").params.state = "closed";
    expect(await trips(c)).toEqual([]);
    part(c, "PLUG6").params.state = "closed";
    expect(await trips(c)).toEqual(["CB_KITCHEN"]);
  });

  it("an earth fault with the earth wire in place trips the room breaker and the RCD", async () => {
    const c = build();
    part(c, "PLUG2").params.state = "closed"; // the heater is on
    part(c, "FAULT").params.state = "closed";
    expect(await trips(c)).toEqual(["CB_BED", "RCD"]);
  });

  it("with the earth wire broken, the RCD alone saves the person touching the case", async () => {
    const c = build();
    part(c, "PLUG2").params.state = "closed"; // the heater is on
    part(c, "FAULT").params.state = "closed";
    part(c, "EARTH").params.state = "open";
    const v = await live(c);
    // about 220 mA through the person: far below the 10 A breaker, far above the RCD's 30 mA
    expect(v("i(@rperson[i])")).toBeCloseTo(0.22, 2);
    expect(await trips(c)).toEqual(["RCD"]);
  });

  it("in a transient run the RCD opens within 50 ms of the fault", async () => {
    const c = build();
    part(c, "PLUG2").params.state = "closed"; // the heater is on
    part(c, "FAULT").params.state = "closed";
    part(c, "EARTH").params.state = "open";
    c.analysis = { ...c.analysis, kind: "tran", tran: { step: "100u", stop: "100m", start: "0" } };
    const r = await runNetlist(generateNetlist(c, { analysis: "main", saveCurrents: true }).text);
    expect(r.ok, r.errors.join("\n")).toBe(true);
    expect(r.stoppedAt).toBeUndefined();
    const t = r.x!.re;
    const tr = r.vectors.find((q) => q.name === "v(rcd_tr)")!.re;
    const k = tr.findIndex((x) => x > 0.5);
    expect(k).toBeGreaterThan(0);
    expect(t[k]).toBeLessThan(0.05);
    // afterwards no current reaches the person
    expect(Math.abs(r.vectors.find((q) => q.name === "i(@rperson[i])")!.re.at(-1)!)).toBeLessThan(1e-3);
  });

  it("an inductive load's current lags the voltage: the fan at power factor 0.7 lags by about 45°", async () => {
    const c = build();
    part(c, "S7").params.state = "closed";
    c.analysis = { ...c.analysis, kind: "tran", tran: { step: "50u", stop: "100m", start: "60m" } };
    const r = await runNetlist(generateNetlist(c, { analysis: "main", saveCurrents: true }).text);
    expect(r.ok, r.errors.join("\n")).toBe(true);
    const t = r.x!.re;
    const peakAt = (vals: number[]) => t[vals.indexOf(Math.max(...vals.slice(0, Math.floor(vals.length / 2))))];
    const v = r.vectors.find((q) => q.name === "v(l)")!.re;
    const i = r.vectors.find((q) => q.name === "i(@rfan[i])")!.re;
    const lagDeg = ((((peakAt(i) - peakAt(v)) / 0.02) % 1) + 1) % 1 * 360;
    expect(lagDeg).toBeGreaterThan(40);
    expect(lagDeg).toBeLessThan(50);
  });

  it("a transient run gives the 50 Hz sine wave, 311 V peak", async () => {
    const c = build();
    c.analysis = { ...c.analysis, kind: "tran", tran: { step: "100u", stop: "40m", start: "0" } };
    const r = await runNetlist(generateNetlist(c, { analysis: "main", saveCurrents: true }).text);
    expect(r.ok, r.errors.join("\n")).toBe(true);
    const vl = r.vectors.find((v) => v.name === "v(l)")!.re;
    expect(Math.max(...vl)).toBeGreaterThan(305);
    expect(Math.min(...vl)).toBeLessThan(-305);
    // two full cycles in 40 ms: the voltage falls through zero at 10 ms and 30 ms
    const t = r.x!.re;
    const downs = t.filter((_, i) => i > 0 && vl[i - 1] > 0 && vl[i] <= 0);
    expect(downs.length).toBe(2);
    expect(downs[0]).toBeCloseTo(0.01, 3);
    expect(downs[1]).toBeCloseTo(0.03, 3);
  });

  it("the power meter reads real power and power factor after a transient run", async () => {
    const c = build();
    c.analysis = { ...c.analysis, kind: "tran", tran: { step: "50u", stop: "100m", start: "0" } };
    const nl = generateNetlist(c);
    const r = await runNetlist(nl.text);
    expect(r.ok, r.errors.join("\n")).toBe(true);
    const m = meterReadings({ kind: "tran", r, nl, circuit: c, t: null });
    // 410 W of lamps and TV plus the 150 W fridge at pf 0.8: 560 W, 571 VA, pf 0.98 lagging
    const pm = m.get(part(c, "PMAIN").id)!;
    expect(parseFloat(pm.display[0])).toBeGreaterThan(550);
    expect(parseFloat(pm.display[0])).toBeLessThan(570);
    expect(pm.display[1]).toMatch(/^pf 0\.98 lag$/);
    expect(m.get(part(c, "VMAINS").id)!.display[0]).toMatch(/^22[01](\.\d)? V rms$/);
  }, 30000);
});

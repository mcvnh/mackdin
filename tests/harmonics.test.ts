import { describe, expect, it } from "vitest";
import { harmonicsOf, sourcePeriods, type Harmonics } from "../src/results/harmonics";
import { generateNetlist } from "../src/model/netlist";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

const ok = (h: ReturnType<typeof harmonicsOf>): Harmonics => {
  if ("why" in h) throw new Error(h.why);
  return h;
};
const times = (stop: number, n: number) => Array.from({ length: n + 1 }, (_, k) => (k * stop) / n);
const sine = (f: number, t: number, phase = 0) => Math.sin(2 * Math.PI * f * t + phase);

describe("harmonics of a known waveform", () => {
  const t = times(20e-3, 20000);

  it("finds a sine's amplitude and no distortion", () => {
    const h = ok(harmonicsOf(t, t.map((s) => 2 + 3 * sine(1000, s)), [1e-3]));
    expect(h.f0).toBeCloseTo(1000, 6);
    expect(h.dc).toBeCloseTo(2, 4);
    expect(h.amp[0]).toBeCloseTo(3, 4);
    expect(h.thd).toBeLessThan(1e-4);
    expect(h.settled).toBe(true);
    expect(h.cycles).toBe(10);
  });

  it("reads a square wave's odd harmonics as 1/n, 47.3 % THD up to the 50th", () => {
    const h = ok(harmonicsOf(t, t.map((s) => (sine(1000, s, 1e-4) >= 0 ? 1 : -1)), [1e-3]));
    expect(h.amp[0]).toBeCloseTo(4 / Math.PI, 2);
    expect(h.amp[1] / h.amp[0]).toBeLessThan(1e-3);
    expect(h.amp[2] / h.amp[0]).toBeCloseTo(1 / 3, 2);
    // √(Σ 1/n²) for odd n from 3 to 49 = 0.4734; every harmonic there is would give √(π²/8 − 1) = 0.4834
    expect(h.thd).toBeCloseTo(0.4734, 2);
  });

  it("adds harmonics by their squares", () => {
    const h = ok(harmonicsOf(t, t.map((s) => sine(500, s) + 0.03 * sine(1000, s, 1) + 0.04 * sine(1500, s, 2)), [2e-3]));
    expect(h.amp[1]).toBeCloseTo(0.03, 4);
    expect(h.amp[2]).toBeCloseTo(0.04, 4);
    expect(h.thd).toBeCloseTo(0.05, 4);
  });

  it("takes a ripple at twice the source's frequency as its own fundamental", () => {
    const h = ok(harmonicsOf(times(0.1, 20000), times(0.1, 20000).map((s) => Math.abs(sine(50, s))), [0.02]));
    expect(h.f0).toBeCloseTo(100, 6);
    // a full-wave rectified sine: 4/(3π) at the fundamental, 4/(15π) at the next
    expect(h.amp[0]).toBeCloseTo(4 / (3 * Math.PI), 3);
    expect(h.amp[1]).toBeCloseTo(4 / (15 * Math.PI), 3);
    expect(h.dc).toBeCloseTo(2 / Math.PI, 3);
  });

  it("measures the signal's own period when no source's fits", () => {
    const h = ok(harmonicsOf(t, t.map((s) => sine(1370, s)), [1e-3]));
    expect(h.f0).toBeCloseTo(1370, 0);
    expect(h.thd).toBeLessThan(2e-3);
  });

  it("doesn't count a slow drift as distortion, and says it is still settling", () => {
    const h = ok(harmonicsOf(t, t.map((s) => sine(1000, s) + 20 * s), [1e-3]));
    expect(h.thd).toBeLessThan(2e-3);
    expect(h.settled).toBe(false);
  });

  it("says why when there is nothing to read", () => {
    expect(harmonicsOf(t, t.map(() => 5), [1e-3])).toEqual({ why: "it doesn't vary" });
    // nor without a source to give a period
    expect(harmonicsOf(t, t.map(() => 5), [])).toEqual({ why: "it doesn't vary" });
    expect(harmonicsOf(t, t.map((s) => Math.exp(-s / 5e-3)), [1e-3])).toEqual({ why: "it doesn't repeat yet: make the run longer" });
    const short = times(1.5e-3, 2000);
    expect(harmonicsOf(short, short.map((s) => sine(1000, s)), [1e-3])).toMatchObject({ why: expect.stringMatching(/shorter than two cycles/) });
  });
});

describe("harmonics of a simulated circuit", () => {
  async function run(b: NetBuilder, stop: string, step: string, net: string) {
    const c = b.c;
    c.analysis.kind = "tran";
    c.analysis.tran = { step, stop, start: "0" };
    const nl = generateNetlist(c);
    expect(nl.errors).toEqual([]);
    const r = await runNetlist(nl.text);
    return ok(harmonicsOf(r.x!.re, r.vectors.find((v) => v.name === `v(${net})`)!.re, sourcePeriods(c)));
  }

  it("shows almost none for a sine through a resistor divider", async () => {
    const b = new NetBuilder();
    b.part("vsin", ["in", "0"], { amp: "2", freq: "1k" });
    b.part("resistor", ["in", "out"], { R: "1k" });
    b.part("resistor", ["out", "0"], { R: "1k" });
    const h = await run(b, "10m", "2u", "out");
    expect(h.f0).toBeCloseTo(1000, 6);
    expect(h.amp[0]).toBeCloseTo(1, 3);
    expect(h.thd).toBeLessThan(1e-3);
    expect(h.settled).toBe(true);
    expect(h.coarse).toBe(false);
  }, 30000);

  it("matches a pulse source's harmonics, (2A/nπ)·|sin(nπD)|", async () => {
    const b = new NetBuilder();
    b.part("vpulse", ["out", "0"], { v1: "0", v2: "5", rise: "10n", fall: "10n", width: "0.25m", period: "1m" });
    b.part("resistor", ["out", "0"], { R: "1k" });
    const h = await run(b, "10m", "1u", "out");
    expect(h.dc).toBeCloseTo(1.25, 2);
    for (const n of [1, 2, 3, 5]) expect(h.amp[n - 1]).toBeCloseTo(((2 * 5) / (n * Math.PI)) * Math.abs(Math.sin(n * Math.PI * 0.25)), 2);
    expect(h.amp[3]).toBeLessThan(0.01);
  }, 30000);
});

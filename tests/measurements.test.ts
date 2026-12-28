import { describe, expect, it } from "vitest";
import { acMeasures, phaseAgainst, tranMeasures } from "../src/results/measurements";

describe("plot measurements", () => {
  it("finds a first-order low-pass corner and its slope", () => {
    const f = Array.from({ length: 301 }, (_, i) => 10 ** (1 + i / 50)); // 10 Hz – 1 MHz, 50/dec
    const db = f.map((x) => -10 * Math.log10(1 + (x / 1000) ** 2));
    const m = Object.fromEntries(acMeasures(f, db));
    expect(m["−3 dB corner"]).toMatch(/^99[0-9.]* Hz|^1\.00 kHz|^1 kHz/);
    // measured 2–20× past the corner, where a first-order filter is already close to its −20 dB/dec
    expect(m["Roll-off 2–20× fc"]).toMatch(/^-1[89]\.|^-20\./);
  });
  it("measures a 1 kHz, 25 % square wave", () => {
    const t = Array.from({ length: 4001 }, (_, i) => i * 1e-6); // 4 ms
    const y = t.map((x) => ((x * 1000) % 1 < 0.25 ? 3.3 : 0));
    const m = Object.fromEntries(tranMeasures(t, y, "V"));
    expect(m.Frequency).toMatch(/^1(\.000)? kHz/);
    expect(m.Duty).toMatch(/^25\.\d %/);
    expect(m["Peak-to-peak"]).toBe("3.3 V");
  });

  it("reports a second-order low-pass's peaking and the Q that gives it", () => {
    const f = Array.from({ length: 301 }, (_, i) => 10 ** (1 + i / 50));
    const q = 2;
    const db = f.map((x) => {
      const u = x / 1000;
      return -10 * Math.log10((1 - u * u) ** 2 + (u / q) ** 2);
    });
    const m = Object.fromEntries(acMeasures(f, db));
    expect(m.Peaking).toMatch(/^6\.\d+ dB \(Q ≈ (1\.9|2\.0)/);
  });
});

describe("overshoot and rise time (EE-10)", () => {
  /** samples bunched at the start of each cycle, as the simulator's are */
  const times = (cycles: number, T: number) =>
    Array.from({ length: cycles }, (_, c) => Array.from({ length: 400 }, (_, i) => (c + (i / 400) ** 2) * T)).flat();
  const measure = (t: number[], f: (t: number) => number) => Object.fromEntries(tranMeasures(t, t.map(f), "V"));

  it("a first-order rise that is cut off has none, once or every cycle", () => {
    const tau = 0.1;
    const t = times(5, 1);
    // on for half the cycle, off for the other half
    const rl = (x: number) => (x % 1 < 0.5 ? 1 - Math.exp(-(x % 1) / tau) : Math.exp(-((x % 1) - 0.5) / tau));
    expect(measure(t, rl).Overshoot).toBeUndefined();
    expect(measure(t, rl)["Rise 10–90 %"]).toBeDefined();
    expect(measure(times(1, 1), (x) => 1 - Math.exp(-x / 0.4)).Overshoot).toBeUndefined();
  });
  it("nor has a sine, or a ripple on a level that was reached once", () => {
    const t = Array.from({ length: 4001 }, (_, i) => i / 1000);
    expect(measure(t, (x) => Math.sin(2 * Math.PI * x)).Overshoot).toBeUndefined();
    expect(measure(t, (x) => 1 - Math.exp(-x / 0.1) + 0.02 * Math.sin(2 * Math.PI * 10 * x)).Overshoot).toBeUndefined();
  });
  it("a second-order step has e^(−πζ/√(1−ζ²)), alone or on every edge of a square wave", () => {
    for (const z of [0.2, 0.5]) {
      const want = 100 * Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z)); // 52.7 % and 16.3 %
      const wd = 2 * Math.PI * 10 * Math.sqrt(1 - z * z);
      const s = z * 2 * Math.PI * 10;
      const step = (x: number) => 1 - Math.exp(-s * x) * (Math.cos(wd * x) + (s / wd) * Math.sin(wd * x));
      const t = Array.from({ length: 8001 }, (_, i) => i / 8000);
      expect(Math.abs(parseFloat(measure(t, step).Overshoot) - want)).toBeLessThan(0.5);
      const sq = Array.from({ length: 16001 }, (_, i) => i / 4000);
      expect(Math.abs(parseFloat(measure(sq, (x) => (x % 1 < 0.6 ? step(x % 1) : 0)).Overshoot) - want)).toBeLessThan(0.5);
    }
  });
  it("microvolts of noise on a rail are a flat line; millivolts of ripple are not", () => {
    const t = Array.from({ length: 1000 }, (_, i) => i / 1000);
    const flat = measure(t, (x) => 4.996 + (x > 0.3 ? 1.3e-6 : 0));
    expect(Object.keys(flat)).toEqual(["Min / max"]);
    const ripple = measure(t, (x) => 12 + 2.5e-3 * Math.sin(2 * Math.PI * 10 * x));
    expect(ripple["Peak-to-peak"]).toMatch(/^5(\.0+)? mV/);
    expect(ripple.Frequency).toMatch(/^10(\.0+)? Hz/);
    expect(ripple.Overshoot ?? ripple["Rise 10–90 %"]).toBeUndefined();
  });
});

describe("phase between two signals", () => {
  const n = 4001;
  const t = Array.from({ length: n }, (_, k) => (5e-3 * k) / (n - 1)); // 5 cycles of 1 kHz
  const wave = (deg: number, f = 1000) => t.map((x) => 2 + 3 * Math.sin(2 * Math.PI * f * x + (deg * Math.PI) / 180));
  it("gives the angle and the delay, behind or ahead", () => {
    const p = phaseAgainst(t, wave(-45), wave(0), 1000, 1000)!;
    expect(p.deg).toBeCloseTo(-45, 1);
    expect(p.delay).toBeCloseTo(125e-6, 7);
    expect(phaseAgainst(t, wave(30), wave(-10), 1000, 1000)!.deg).toBeCloseTo(40, 1);
    expect(phaseAgainst(t, wave(170), wave(-170), 1000, 1000)!.deg).toBeCloseTo(-20, 1);
  });
  it("reads square waves by their edges", () => {
    const sq = (late: number) => t.map((x) => ((((x - late) * 1000) % 1) + 1) % 1 < 0.5 ? 5 : 0);
    expect(phaseAgainst(t, sq(100e-6), sq(0), 1000, 1000)!.delay).toBeCloseTo(100e-6, 6);
  });
  it("has no answer for two frequencies, or less than a cycle", () => {
    expect(phaseAgainst(t, wave(0, 2000), wave(0), 2000, 1000)).toBeNull();
    expect(phaseAgainst(t, wave(0), wave(0), 100, 100)).toBeNull();
  });
});

it("a calculation with no value at the start is measured over the rest", () => {
  const t = Array.from({ length: 1001 }, (_, k) => k * 1e-5);
  const y = t.map((_, k) => (k === 0 ? NaN : k % 2 ? 20 : 10));
  const m = Object.fromEntries(tranMeasures(t, y, "Ω").map(([a, b]) => [a, b]));
  expect(m).toMatchObject({ "Min / max": "10 Ω / 20 Ω", "Peak-to-peak": "10 Ω", Average: "15 Ω" });
});

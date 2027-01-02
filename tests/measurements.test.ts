import { describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { acMeasures, phaseAgainst, tranMeasures } from "../src/results/measurements";
import { runNetlist } from "../src/sim/engine";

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
    const p = phaseAgainst(t, wave(-45), wave(0))!;
    expect(p.deg).toBeCloseTo(-45, 1);
    expect(p.delay).toBeCloseTo(125e-6, 7);
    expect(phaseAgainst(t, wave(30), wave(-10))!.deg).toBeCloseTo(40, 1);
    expect(phaseAgainst(t, wave(170), wave(-170))!.deg).toBeCloseTo(-20, 1);
  });
  it("reads square waves by their edges", () => {
    const sq = (late: number) => t.map((x) => ((((x - late) * 1000) % 1) + 1) % 1 < 0.5 ? 5 : 0);
    expect(phaseAgainst(t, sq(100e-6), sq(0))!.delay).toBeCloseTo(100e-6, 6);
  });
  it("has no answer for two frequencies, or less than a cycle", () => {
    expect(phaseAgainst(t, wave(0, 2000), wave(0))).toBeNull();
    expect(phaseAgainst(t, wave(0, 100), wave(0, 100))).toBeNull();
  });
});

it("a calculation with no value at the start is measured over the rest", () => {
  const t = Array.from({ length: 1001 }, (_, k) => k * 1e-5);
  const y = t.map((_, k) => (k === 0 ? NaN : k % 2 ? 20 : 10));
  const m = Object.fromEntries(tranMeasures(t, y, "Ω").map(([a, b]) => [a, b]));
  expect(m).toMatchObject({ "Min / max": "10 Ω / 20 Ω", "Peak-to-peak": "10 Ω", Average: "15 Ω" });
});

describe("the \u22123 dB corner", () => {
  const sweep = (from: number, to: number, per = 50) => Array.from({ length: Math.round(Math.log10(to / from) * per) + 1 }, (_, k) => from * 10 ** (k / per));
  const db = (re: number, im: number) => 10 * Math.log10(re * re + im * im);
  /** a gain with a lower corner standing on a pedestal of 1, and an upper corner */
  const shelf = (gain: number, f1: number, f2: number) => (f: number) => {
    // 1 + (gain \u2212 1)\u00b7jx/(1 + jx), x = f/f1
    const x = f / f1;
    const re = 1 + ((gain - 1) * x * x) / (1 + x * x);
    const im = ((gain - 1) * x) / (1 + x * x);
    return db(re, im) - 10 * Math.log10(1 + (f / f2) ** 2);
  };
  const get = (f: number[], h: (x: number) => number) => Object.fromEntries(acMeasures(f, f.map(h)).map(([k, v, raw]) => [k, { v, raw }]));

  it("is the passband's own for an amplifier on a pedestal, wherever the sweep starts and stops", () => {
    for (const gain of [2, 3, 5, 9])
      for (const from of [0.01, 0.1, 1])
        for (const to of [1e7, 1e9]) {
          const m = get(sweep(from, to), shelf(gain, 11, 2e5));
          const upper = m["\u22123 dB"] ?? m["\u22123 dB corner"];
          const last = upper.v.split(", ").at(-1)!;
          expect(last, `gain ${gain}, ${from} to ${to}`).toMatch(/^(19\d(\.\d)?|20\d(\.\d)?) kHz$/);
        }
  });

  it("is 3 dB under the top when the sweep starts on the way up", () => {
    const h = (f: number) => -10 * Math.log10(1 + (10 / f) ** 2) - 10 * Math.log10(1 + (f / 2e4) ** 2);
    const m = get(sweep(20, 1e7), h);
    expect((m["\u22123 dB corner"] ?? m["\u22123 dB"]).raw! / 2e4).toBeCloseTo(1, 1);
  });

  it("a band-pass over a flat feedthrough keeps its own two", () => {
    const h = (f: number) => {
      const x = 5 * (f / 1000 - 1000 / f);
      return 10 * Math.log10(1 / (1 + x * x) + 0.04) - 10 * Math.log10(1 + (f / 3e4) ** 2);
    };
    const m = get(sweep(10, 1e7, 200), h);
    expect(m.Bandwidth.raw! / 200).toBeCloseTo(1, 0);
  });

  it("stays one quantity however tall the resonance, whose width has its own name", () => {
    const f = sweep(100, 1e6, 400);
    for (const q of [0.8, 1, 1.5, 5, 9.9, 10.1, 30]) {
      const m = get(f, (x) => -10 * Math.log10((1 - (x / 5033) ** 2) ** 2 + (x / 5033 / q) ** 2));
      const k = 1 - 1 / (2 * q * q);
      expect(m["\u22123 dB corner"].raw! / (5033 * Math.sqrt(k + Math.sqrt(k * k + 10 ** 0.3 - 1))), `Q ${q}`).toBeCloseTo(1, 2);
      if (q > 5) expect(m["Resonance width"].raw! / (5033 / q)).toBeCloseTo(1, 1);
    }
  });

  it("names a notch's crossings beside the corner", () => {
    const h = (f: number) => {
      const u = (f / 50 - 50 / f) * 5;
      return 10 * Math.log10((u * u + 1e-6) / (1 + u * u)) - 10 * Math.log10(1 + (f / 2e4) ** 2);
    };
    const m = get(sweep(1, 1e6, 400), h);
    expect(m["\u22123 dB corner"].raw! / 2e4).toBeCloseTo(1, 2);
    expect(m["Also crosses \u22123 dB at"].v).toMatch(/^45\.\d+ Hz, 55\.\d+ Hz$/);
  });
});

describe("phase of signals that aren't twins", () => {
  const grid = (T: number, n = 20_001) => Array.from({ length: n }, (_, k) => (T * k) / (n - 1));
  it("an RC low-pass shows its 45\u00b0 in five cycles, start-up and all", () => {
    const t = grid(5e-3);
    const w = 2 * Math.PI * 1000;
    // the steady wave and the start-up that makes it begin at 0
    const y = t.map((x) => Math.SQRT1_2 * (Math.sin(w * x - Math.PI / 4) + Math.SQRT1_2 * Math.exp(-w * x)));
    const p = phaseAgainst(t, y, t.map((x) => Math.sin(w * x)))!;
    expect(p.deg).toBeCloseTo(-45, 0);
    expect(p.delay! * 1e6).toBeCloseTo(125, 0);
  });
  it("two frequencies close together have none", () => {
    for (const [f, T] of [[1005, 1], [1005, 0.1], [1004, 1], [1020, 0.05]]) {
      const t = grid(T, 100_001);
      expect(phaseAgainst(t, t.map((x) => Math.sin(2 * Math.PI * f * x)), t.map((x) => Math.sin(2 * Math.PI * 1000 * x))), `${f} Hz`).toBeNull();
    }
  });
  it("pulses of another width have an angle and no delay", () => {
    const t = grid(5e-3);
    const pulse = (duty: number) => t.map((x) => ((x * 1000 + 1e-9) % 1 < duty ? 5 : 0));
    const p = phaseAgainst(t, pulse(0.6), pulse(0.2))!;
    expect(p.deg).toBeCloseTo(-72, 0);
    expect(p.delay).toBeNull();
  });
});

it("a wide amplifier has no peaking and no Q; two settled cycles still have a phase", () => {
  const f = Array.from({ length: 401 }, (_, k) => 10 ** (k / 50));
  const m = acMeasures(f, f.map((x) => 20 - 10 * Math.log10(1 + (100 / x) ** 2) - 10 * Math.log10(1 + (x / 1e5) ** 2))).map(([k]) => k);
  expect(m).toContain("Bandwidth");
  expect(m).not.toContain("Peaking");
  expect(m).not.toContain("Q");
  const t = Array.from({ length: 2001 }, (_, k) => 3e-3 + k * 1e-6);
  const p = phaseAgainst(t, t.map((x) => Math.sin(2 * Math.PI * 1000 * x - Math.PI / 4)), t.map((x) => Math.sin(2 * Math.PI * 1000 * x) + 1e-9))!;
  expect(p.deg).toBeCloseTo(-45, 1);
});

describe("fall time and settling time", () => {
  const measure = (t: number[], f: (t: number) => number) => {
    const m = tranMeasures(t, t.map(f), "V");
    return Object.fromEntries(m.map(([k, , raw]) => [k, raw])) as Record<string, number | undefined>;
  };
  const times = (end: number, n = 20000) => Array.from({ length: n + 1 }, (_, i) => (i * end) / n);
  const tau = 1e-3;
  /** an RC charging from 2 ms on */
  const charge = (x: number) => (x < 2e-3 ? 0 : 5 * (1 - Math.exp(-(x - 2e-3) / tau)));

  it("an RC falls in τ·ln 9 and settles in τ·ln 50, whichever way it steps", () => {
    for (const f of [charge, (x: number) => 5 - charge(x)]) {
      const m = measure(times(14e-3), f);
      expect(m["Settling to 2 %"]! / (tau * Math.log(50))).toBeCloseTo(1, 2);
    }
    expect(measure(times(14e-3), (x) => 5 - charge(x))["Fall 90–10 %"]! / (tau * Math.log(9))).toBeCloseTo(1, 2);
    expect(measure(times(14e-3), charge)["Fall 90–10 %"]).toBeUndefined();
  });

  it("a ringing step settles when it last leaves the 2 % band", () => {
    const z = 0.2;
    const wn = 2 * Math.PI * 100;
    const wd = wn * Math.sqrt(1 - z * z);
    const step = (x: number) => 1 - Math.exp(-z * wn * x) * (Math.cos(wd * x) + ((z * wn) / wd) * Math.sin(wd * x));
    const t = times(0.1, 100000);
    const last = [...t].reverse().find((x) => Math.abs(step(x) - 1) > 0.02)!;
    const first = t.find((x) => step(x) > 0.005)!;
    expect(measure(t, step)["Settling to 2 %"]).toBeCloseTo(last - first, 4);
  });

  it("gives none for a run that stops too early, a pulse, a wave or a ramp", () => {
    const settle = (t: number[], f: (t: number) => number) => measure(t, f)["Settling to 2 %"];
    expect(settle(times(6e-3), charge)).toBeUndefined(); // 4τ after the step
    expect(settle(times(20e-3), (x) => charge(x) - (x < 8e-3 ? 0 : charge(x - 6e-3)))).toBeUndefined(); // back to 0
    expect(settle(times(10e-3), (x) => Math.sin(2 * Math.PI * 300 * x))).toBeUndefined();
    expect(settle(times(1), (x) => x)).toBeUndefined();
    // a pulse first, and the step later
    expect(settle(times(20), (x) => ((x > 1 && x < 2) || x > 5 ? 1 : 0))).toBeUndefined();
    // a square wave that happens to end on its high level
    expect(settle(times(2.9), (x) => (x % 1 < 0.5 ? 0 : 1))).toBeUndefined();
  });

  it("gives no fall time across cycles of a wave that drifts down", () => {
    // its top is reached in the first cycle only, and the bottom two cycles later
    const drift = (x: number) => Math.sin(2 * Math.PI * x) + 1.5 * Math.exp(-x / 2);
    expect(measure(times(8), drift)["Fall 90–10 %"]).toBeUndefined();
  });

  it("times the edge of a square wave, not the ringing on its top", () => {
    const edge = 0.01;
    const f = (x: number) => {
      const u = x % 1;
      if (u < 0.5) return 1 - Math.exp(-u / 0.005) + (u > 0.02 ? 0.15 * Math.exp(-u / 0.1) * Math.sin(40 * Math.PI * u) : 0);
      return Math.max(0, 1 - (u - 0.5) / edge);
    };
    // 80 % of a straight 10 ms edge from the full level, which the ringing put at about 1.1
    const fall = measure(times(2, 40000), f)["Fall 90–10 %"]!;
    expect(fall).toBeGreaterThan(0.007);
    expect(fall).toBeLessThan(0.0095);
  });
});

it("an RC charged by a pulse source in the simulator settles in about τ·ln 50", async () => {
  const b = new CircuitBuilder("rc");
  const v = b.add("vpulse", 100, 200, { params: { v1: "0", v2: "5", delay: "1m", rise: "1u", fall: "1u", width: "1", period: "2" } });
  const r = b.add("resistor", 190, 170, { params: { R: "1k" } });
  const c = b.add("capacitor", 260, 200, { rot: 1, params: { C: "1u" } });
  const g1 = b.add("ground", 100, 260);
  const g2 = b.add("ground", 260, 260);
  b.add("label", 260, 170, { params: { net: "out" } });
  b.wire([v, 0], [r, 0]).wire([r, 1], [c, 0]).wire([v, 1], [g1, 0]).wire([c, 1], [g2, 0]);
  const nl = generateNetlist(b.analysis({ kind: "tran", tran: { step: "5u", stop: "12m", start: "0" } }).c);
  expect(nl.errors).toEqual([]);
  const sim = await runNetlist(nl.text);
  const out = sim.vectors.find((q) => q.name === "v(out)")!;
  const m = Object.fromEntries(tranMeasures(sim.x!.re, out.re, "V").map(([k, , raw]) => [k, raw]));
  // τ = 1 ms: ln 50 = 3.912 ms, and ln 9 = 2.197 ms for 10–90 %
  expect(m["Settling to 2 %"]! * 1000).toBeCloseTo(3.91, 1);
  expect(m["Rise 10–90 %"]! * 1000).toBeCloseTo(2.197, 2);
});

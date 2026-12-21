import { describe, expect, it } from "vitest";
import { acMeasures, tranMeasures } from "../src/results/measurements";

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

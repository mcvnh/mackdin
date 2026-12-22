import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { describe, expect, it } from "vitest";
import { eng, parseSpice, spiceValue } from "../src/model/units";

describe("eng formatting", () => {
  it("never puts a prefix on dB or degrees", () => {
    expect(eng(-6000, "dB", 4)).toBe("−∞ dB");
    expect(eng(-2.584, "dB", 4)).toBe("-2.584 dB");
    expect(eng(-1234.5, "dB", 3)).toBe("−∞ dB");
    expect(eng(-89.62, "°", 4)).toBe("-89.62°");
    expect(eng(-270.4, "°", 3)).toBe("-270°");
    expect(eng(0.004, "dB")).toBe("0.004 dB");
  });
  it("still prefixes SI units", () => {
    expect(eng(0.0047, "F")).toBe("4.7 mF");
    expect(eng(1500, "Hz")).toBe("1.5 kHz");
  });
});

describe("reading typed values", () => {
  it("reads schematic notation, prefixes and units", () => {
    const cases: [string, number][] = [
      ["4k7", 4700],
      ["4K7", 4700],
      ["2R2", 2.2],
      ["0R01", 0.01],
      ["4n7", 4.7e-9],
      ["4µ7", 4.7e-6],
      ["1M5", 1.5e6],
      ["1m5", 1.5e-3],
      ["3V3", 3.3],
      ["4k7Ω", 4700],
      ["4.7k", 4700],
      ["10 k", 10e3],
      ["10uF", 10e-6],
      ["1Meg", 1e6],
      ["10 kohm", 10e3],
      ["2.2e-3", 2.2e-3],
      ["12/230", 12 / 230],
    ];
    for (const [text, v] of cases) expect(parseSpice(text) / v, text).toBeCloseTo(1, 9);
  });
  it("refuses what it can't read in full instead of guessing", () => {
    for (const text of ["4,7k", "10k 5", "1.2.3", "4k7k7", "10k5.5", "2*3", "k", ""]) expect(parseSpice(text), text).toBeNaN();
  });
  it("hands SPICE the value the label shows (ngspice reads 4k7 as 4k)", () => {
    expect(spiceValue("4k7", "Ω")).toBe("4.7k");
    expect(spiceValue("4k7Ω", "Ω")).toBe("4.7k");
    expect(spiceValue("2R2", "Ω")).toBe("2.2");
    expect(spiceValue("1M5", "Ω")).toBe("1.5Meg");
    expect(spiceValue("4n7F", "F")).toBe("4.7n");
    expect(spiceValue("3V3", "V")).toBe("3.3");
    expect(spiceValue("10 k", "Ω")).toBe("10k");
    // never quietly a different number
    expect(spiceValue("10k 5", "Ω")).toBe("{10k 5}");
    expect(spiceValue("4,7k", "Ω")).toBe("{4,7k}");
  });
  it("stops a run that has an unreadable value, naming it (ngspice hangs on one)", () => {
    const c = structuredClone(EXAMPLES.find((e) => e.id === "rc-lowpass")!.build());
    const r = c.parts.find((p) => p.type === "resistor")!;
    expect(generateNetlist(c).errors).toEqual([]);
    r.params.R = "4,7k";
    expect(generateNetlist(c).errors.join()).toMatch(new RegExp(`${r.name} resistance: can't read "4,7k"`));
    r.params.R = "4k7";
    c.analysis.kind = "tran";
    c.analysis.tran.stop = "1,5m";
    expect(generateNetlist(c).errors.join()).toMatch(/Stop time: can't read "1,5m"/);
  });
});

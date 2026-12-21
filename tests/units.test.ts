import { describe, expect, it } from "vitest";
import { eng } from "../src/model/units";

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

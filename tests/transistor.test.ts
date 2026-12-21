import { describe, expect, it } from "vitest";
import { transistorState } from "../src/model/transistor";

describe("transistor readout", () => {
  it("an NPN switch driven hard is saturated, with its forced β", () => {
    // C at 0.1 V, B at 0.8 V, E at ground; 20 mA into C, 2.6 mA into B
    const s = transistorState("npn", [0.1, 0.8, 0], [0.02, 0.0026, -0.0226])!;
    expect(s.region).toBe("saturated");
    expect(Object.fromEntries(s.rows)["β (forced)"]).toBe("7.69");
  });
  it("an NPN with no base drive is cut off", () => {
    expect(transistorState("npn", [4, 0, 0], [1e-12, -1e-12, 0])!.region).toBe("cut-off");
  });
  it("an NPN amplifier is active", () => {
    expect(transistorState("npn", [6, 1.65, 1], [1e-3, 5e-6, -1.005e-3])!.region).toBe("active");
  });
  it("reads a PNP like an NPN", () => {
    // E at 5 V, B at 4.3 V, C at 2 V: current flows out of C and B
    expect(transistorState("pnp", [2, 4.3, 5], [-1e-3, -5e-6, 1.005e-3])!.region).toBe("active");
  });
  it("an NMOS pulled hard on is in triode", () => {
    const s = transistorState("nmos", [0.05, 5, 0], [0.1, 0, -0.1])!;
    expect(s.region).toBe("on (triode)");
    expect(Object.fromEntries(s.rows).Rds).toBe("0.500 Ω");
  });
});

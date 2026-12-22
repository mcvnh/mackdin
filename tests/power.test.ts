import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { generateNetlist } from "../src/model/netlist";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { overloadOf, overloads, packageOf, partPower, pinPower } from "../src/model/power";
import type { Circuit, PartInstance } from "../src/model/types";

/** Live values for a circuit's DC operating point, keyed like the app's liveOp. */
async function opValues(c: Circuit) {
  c.analysis.kind = "op";
  const nl = generateNetlist(c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join()).toBe(true);
  const nodeV: Record<string, number> = {};
  for (const v of r.vectors) {
    const m = /^v\((.+)\)$/.exec(v.name);
    if (m && v.type === "voltage") nodeV[m[1]] = v.re[0];
  }
  const partI: Record<string, number> = {};
  for (const [id, vec] of nl.currents) {
    const v = r.vectors.find((x) => x.name === vec);
    if (v) partI[id] = v.re[0];
  }
  return { nodeV, partI };
}

describe("power and ratings", () => {
  it("power is |ΔV·I| for two-pin parts only", () => {
    expect(partPower(["n1", "0"], { n1: 5 }, -0.01)).toBeCloseTo(0.05);
    expect(partPower(["N1", "N2"], { n1: 5, n2: 2 }, 0.1)).toBeCloseTo(0.3);
    expect(partPower(["n1", "n2", "n3"], { n1: 5 }, 0.1)).toBeUndefined();
    expect(partPower(["n1", "0"], { n1: 5 }, undefined)).toBeUndefined();
  });

  it("flags a resistor over its power rating and an LED over its max current", () => {
    const r = { id: "r", type: "resistor", name: "R1", x: 0, y: 0, rot: 0, params: { R: "10", prated: "250m" } } as never;
    expect(overloadOf(r, 0.2, 0.1)).toBeNull();
    expect(overloadOf(r, 0.9, 0.3)?.message).toMatch(/R1 takes 900 mW, over its 250 mW rating/);
    const led = { id: "d", type: "led", name: "D1", x: 0, y: 0, rot: 0, params: { color: "red", imax: "30m" } } as never;
    expect(overloadOf(led, 0.04, 0.02)).toBeNull();
    expect(overloadOf(led, 0.2, -0.08)?.message).toMatch(/D1 carries 80 mA, over its 30 mA maximum/);
    const cap = { id: "c", type: "capacitor", name: "C1", x: 0, y: 0, rot: 0, params: {} } as never;
    expect(overloadOf(cap, 100, 100)).toBeNull();
  });

  it("finds an LED with too small a series resistor in a real circuit", async () => {
    const b = new CircuitBuilder("hot LED");
    const v = b.add("vdc", 0, 100, { params: { V: "9" } });
    const r = b.add("resistor", 100, 0, { params: { R: "22" } });
    const d = b.add("led", 200, 100, { rot: 1 });
    const g = b.add("ground", 0, 200);
    b.wire([v, 0], [r, 0]).wire([r, 1], [d, 0]).wire([d, 1], [g, 0]).wire([v, 1], [g, 0]);
    const over = overloads(b.c, await opValues(b.c));
    expect([...over.keys()].sort()).toEqual([d, r].sort());
    expect(over.get(r)!.message).toMatch(/^R1 takes .*W, over its 250 mW rating/);
  });

  it("no example circuit overloads a part", async () => {
    for (const e of EXAMPLES) {
      const c = e.build();
      if (c.analysis.kind !== "op" && c.analysis.kind !== "tran") continue;
      const over = overloads(c, await opValues(c));
      expect([...over.values()].map((o) => o.message), e.id).toEqual([]);
    }
  }, 60000);
});

describe("power in multi-pin parts", () => {
  it("is Σ V·I over the pins (7805: 12 V in at 156 mA, 5 V out at 151 mA, 5 mA to ground)", () => {
    const p = pinPower(["in", "out", "0"], { in: 12, out: 5 }, [0.156, -0.151, -0.005]);
    expect(p).toBeCloseTo(12 * 0.156 - 5 * 0.151, 6); // 1.117 W
  });

  it("needs every pin's current", () => {
    expect(pinPower(["a", "b", "0"], { a: 1, b: 2 }, [0.1, NaN, -0.1])).toBeUndefined();
    expect(pinPower(["a", "b", "0"], { a: 1, b: 2 }, undefined)).toBeUndefined();
  });

  it("warns when a regulator sheds more than its package can without a heatsink", () => {
    const reg: PartInstance = { id: "u", type: "reg78", name: "U1", x: 0, y: 0, rot: 0, mirror: false, params: {} };
    expect(overloadOf(reg, 1.1, undefined)).toBeNull();
    expect(overloadOf(reg, 2.6, undefined)?.message).toMatch(/U1 dissipates 2\.6 W.*TO-220.*heatsink/);
  });

  it("rates small transistors as TO-92", () => {
    const q: PartInstance = { id: "q", type: "npn", name: "Q1", x: 0, y: 0, rot: 0, mirror: false, params: { model: "Q2N3904" } };
    // 200 °C/W, 125 °C junction in 40 °C air: 85 / 200
    expect(packageOf(q)).toEqual({ pkg: "TO-92", max: 0.425 });
    expect(overloadOf(q, 0.7, 0.1)?.message).toMatch(/TO-92/);
  });
});

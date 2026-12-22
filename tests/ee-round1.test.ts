/** Findings of docs/ee-feedback-2026-12-22.md (round 1), each as a regression test. */
import { beforeAll, describe, expect, it } from "vitest";
import { routeWire } from "../src/editor/router";
import { CircuitBuilder } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { extractNets } from "../src/model/nets";
import { footprintOf, heatsinkFor } from "../src/model/kicad";
import { overloadOf, overloads, packageOf, stressesOf, stressOverload, THETA_JA } from "../src/model/power";
import { onSegment, toWorld, type PartInstance } from "../src/model/types";
import { defaultParams, getDef, reg78Limit } from "../src/parts/library";
import { cursorWindow, keepCursors, windowSlice } from "../src/results/cursors";
import { tranMeasures } from "../src/results/measurements";
import { runNetlist, type SimResult } from "../src/sim/engine";
import { settledWindow, tranOverloads, tranStats } from "../src/sim/tranStats";

// the runner reads the store, which wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
let mainOptions: typeof import("../src/sim/runner").mainOptions;
beforeAll(async () => {
  ({ mainOptions } = await import("../src/sim/runner"));
});

/** A circuit joined by names: each part's nets in pin order. */
function board(parts: { type: string; name: string; nets: string[]; params?: Record<string, string> }[], stop: string, step = "10u") {
  const b = new CircuitBuilder("t");
  parts.forEach(({ type, name, nets, params }, i) => {
    const id = b.add(type, i * 300, 0, { name, params });
    nets.forEach((net, k) => {
      const at = b.pin([id, k]);
      if (net === "0") b.add("ground", at.x, at.y);
      else b.add("label", at.x, at.y, { params: { net } });
    });
  });
  b.c.analysis = { ...b.c.analysis, kind: "tran", tran: { step, stop, start: "0" } };
  return b.c;
}
async function tran(c: ReturnType<typeof board>, cursors?: { a?: number; b?: number }) {
  const nl = generateNetlist(c, mainOptions(c));
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join()).toBe(true);
  const st = tranStats(r, nl, c, cursors)!;
  const id = (name: string) => c.parts.find((p) => p.name === name)!.id;
  return { r, nl, st, of: (name: string) => st.parts.get(id(name))!, over: (name: string) => tranOverloads(c, st).get(id(name)) };
}
/** Job 2: IRLZ44N low side, 2 mH + 6 Ω, 1N5819 across the load, 12 V, 5 kHz, 50 %. */
const pwm = (stop: string, o: { period?: string; width?: string } = {}) =>
  board(
    [
      { type: "vdc", name: "V1", nets: ["vdd", "0"], params: { V: "12" } },
      { type: "vpulse", name: "V2", nets: ["drv", "0"], params: { v1: "0", v2: "5", delay: "0", rise: "50n", fall: "50n", width: o.width ?? "100u", period: o.period ?? "200u" } },
      { type: "resistor", name: "Rg", nets: ["drv", "g"], params: { R: "100" } },
      { type: "nmos", name: "M1", nets: ["d", "g", "0"], params: { model: "IRLZ44N" } },
      { type: "inductor", name: "L1", nets: ["vdd", "x"], params: { L: "2m" } },
      { type: "resistor", name: "R2", nets: ["x", "d"], params: { R: "6" } },
      { type: "schottky", name: "D1", nets: ["d", "vdd"], params: { model: "D1N5819" } },
    ],
    stop,
  );

describe("EE-5: a second wire to a pin never runs through other pins", () => {
  /** battery at the left; resistor, MOSFET and ground in a column */
  const board = () => {
    const b = new CircuitBuilder("low-side switch");
    const v = b.add("battery", 0, 0);
    const r = b.add("resistor", 200, 0, { rot: 1 });
    const m = b.add("nmos", 190, 100);
    const drainX = b.pin([m, 0]).x;
    b.c.parts.find((p) => p.id === r)!.x = drainX;
    const g = b.add("ground", drainX, 180);
    return { b, v, r, m, g };
  };

  it("keeps drain and source apart when battery − goes to the same ground symbol", () => {
    const { b, v, r, m, g } = board();
    b.wire([v, 0], [r, 0]).wire([r, 1], [m, 0]).wire([m, 2], [g, 0]).wire([v, 1], [g, 0]);
    const n = extractNets(b.c).pinNets;
    expect(getDef("nmos").pins.map((p) => p.name)).toEqual(["D", "G", "S"]);
    const [d, gate, s] = n.get(m)!;
    expect(s).toBe("0");
    expect(n.get(v)![1]).toBe("0");
    expect(d).toBe(n.get(r)![1]);
    expect(new Set([d, gate, s, n.get(v)![0]]).size).toBe(4);
    // and it goes round the parts: no segment covers a pin of another net
    const w = b.c.wires.at(-1)!.points;
    for (const p of b.c.parts)
      getDef(p.type).pins.forEach((pin, i) => {
        if (n.get(p.id)![i] === "0") return;
        const q = toWorld(pin, p);
        expect(w.some((e, k) => k > 0 && onSegment(q, w[k - 1], e)), `${p.type} ${pin.name}`).toBe(false);
      });
  });

  it("joins up to three wires on a ground symbol or a source's end, each from its own side", () => {
    for (const type of ["ground", "vdc"]) {
      const b = new CircuitBuilder("star");
      const g = b.add(type, 200, 100);
      const rs = [0, 200, 400].map((x) => b.add("resistor", x, -60, { rot: 1 }));
      for (const r of rs) b.wire([r, 1], [g, 0]);
      const n = extractNets(b.c).pinNets;
      expect(new Set(rs.map((r) => n.get(r)![1])).size).toBe(1);
      expect(new Set(rs.map((r) => n.get(r)![0])).size).toBe(3);
    }
  });

  it("gives no route, not a short, when a pin is walled in by other wires", () => {
    const b = new CircuitBuilder("walled");
    const at = { x: 200, y: 0 };
    // wire ends on all four sides of the target
    [[10, 0], [-10, 0], [0, 10], [0, -10]].forEach(([dx, dy], i) => {
      const p = { x: at.x + dx, y: at.y + dy };
      b.c.wires.push({ id: `w${i}`, points: [p, { x: p.x + dx, y: p.y + dy }] });
    });
    expect(routeWire(b.c, { x: 0, y: 0 }, at)).toBeNull();
  });

  it("still joins points too far apart for the search grid", () => {
    const b = new CircuitBuilder("far");
    b.add("resistor", 3000, 0);
    const pts = routeWire(b.c, { x: 0, y: 0 }, { x: 6000, y: 0 })!;
    b.c.wires.push({ id: "w", points: pts });
    expect(pts.at(-1)).toEqual({ x: 6000, y: 0 });
    const n = extractNets(b.c);
    const [p1, p2] = n.pinNets.get(b.c.parts[0].id)!;
    expect(p1).not.toBe(p2);
    expect(p1).not.toBe(n.wireNets.get("w"));
  });
});

describe("EE-2: cursors left over from another run", () => {
  it("a window past the end of the run gives the settled figures, not one sample's", async () => {
    const { st, of } = await tran(pwm("4.05m"), { a: 5e-3, b: 10e-3 });
    expect(st.basis).toBe("settled");
    expect(st.t1 - st.t0).toBeGreaterThan(1.5e-3);
    // the diode carries the load current for half of each cycle: 0.5 × 0.965 A
    expect(of("D1").iAvg!).toBeGreaterThan(0.45);
    expect(of("D1").iAvg!).toBeLessThan(0.5);
  });

  it("a window inside the run is still the user's", async () => {
    const { st } = await tran(pwm("4m"), { a: 3e-3, b: 2e-3 });
    expect(st.basis).toBe("cursors");
    expect(st.t0).toBeCloseTo(2e-3, 5);
    expect(st.t1).toBeCloseTo(3e-3, 5);
  });

  it("measures the whole run when the cursors miss it", () => {
    const x = [0, 1, 2, 3, 4];
    expect(cursorWindow(x, { a: 5, b: 9 })).toBeNull();
    expect(cursorWindow(x, { a: 4, b: 9 })).toBeNull();
    expect(cursorWindow(x, { a: 3, b: 1 })).toEqual([1, 3]);
    expect(cursorWindow([...x].reverse(), { a: 3, b: 1 })).toEqual([1, 3]);
    expect(windowSlice(x, null)).toEqual([0, 5]);
    expect(windowSlice(x, [1, 3])).toEqual([1, 4]);
    expect(windowSlice(x, [3.5, 9])).toEqual([4, 5]);
  });

  it("a new result keeps only the cursors that lie in it, and none from another axis", () => {
    const res = (kind: string, name: string, re: number[]) => ({ kind, x: { name, type: "", re } }) as unknown as SimResult;
    const long = res("tran", "time", [0, 5e-3, 10e-3]);
    const short = res("tran", "time", [0, 2e-3, 4.05e-3]);
    const at = { a: 1e-3, b: 10e-3 };
    expect(keepCursors(at, long, long)).toBe(at);
    expect(keepCursors(at, long, short)).toEqual({ a: 1e-3 });
    // 5 V on a sweep is not 5 s, even where the numbers overlap
    expect(keepCursors({ a: 2, b: 4 }, res("dc", "v-sweep", [0, 5]), res("tran", "time", [0, 10]))).toEqual({});
    expect(keepCursors({ a: 0.2 }, res("dc", "v-sweep", [0, 5]), res("dc", "i-sweep", [0, 1]))).toEqual({});
  });
});

/** One regulator on a DC supply with a resistor load, at the operating point: its output voltage. */
async function regOut(type: string, params: Record<string, string>, vin: number, load: number) {
  const def = getDef(type);
  const models = new Set<string>();
  const inst = { id: "u", type, name: "U1", x: 0, y: 0, rot: 0, mirror: false, params: { ...defaultParams(def), ...params } } as PartInstance;
  const lines = def.spice!(inst, ["in", "out", type === "lm317" ? "adj" : "0"], { model: (t: string) => void models.add(t), include() {}, error() {}, name: (q?: string) => `${q ?? def.prefix}U1`, analysis: "op" } as never);
  const r = await runNetlist(["* t", `V1 in 0 ${vin}`, ...(type === "lm317" ? ["Ra adj 0 1m"] : []), `RL out 0 ${load}`, ...lines, ...models, ".op", ".end"].join("\n"));
  expect(r.ok, r.errors.join()).toBe(true);
  expect(r.convergence).toBeUndefined();
  expect(r.warnings.join()).not.toMatch(/stepping failed/i);
  return r.vectors.find((v) => v.name === "v(out)")!.re[0];
}

describe("EE-8: a regulator's current limit is the current it gives", () => {
  const cases: [string, Record<string, string>, number][] = [
    ["reg78", { model: "7805" }, 1.5],
    ["reg78", { model: "7805", ilim: "0.1" }, 0.1],
    ["reg78", { model: "7812", ilim: "0.5" }, 0.5],
    ["ldo", { model: "3.3" }, 1],
    ["lm317", {}, 1.5],
  ];
  for (const [type, params, limit] of cases)
    it(`${type} ${JSON.stringify(params)} stays within 5 % of ${limit} A into an overload and a short`, async () => {
      // a load that would take 1.5, 5 times the limit at the rated voltage, and a short
      const vset = type === "lm317" ? 1.25 : type === "ldo" ? 3.3 : params.model === "7812" ? 12 : 5;
      for (const load of [vset / limit / 1.5, vset / limit / 5, 0.01]) {
        const i = (await regOut(type, params, 18, load)) / load;
        expect(Math.abs(i / limit - 1), `${load} Ω: ${i} A`).toBeLessThan(0.05);
      }
    });

  it("still regulates up to 90 % of the limit", async () => {
    expect(await regOut("reg78", { model: "7805" }, 12, 5 / 1.35)).toBeCloseTo(5, 1);
    expect(await regOut("reg78", { model: "78L33" }, 8, 3.3 / 0.135)).toBeCloseTo(3.3, 1);
  });
});

describe("EE-4: a 78L is the 100 mA regulator in a TO-92", () => {
  const u = (params: Record<string, string>) => ({ id: "u", type: "reg78", name: "U1", x: 0, y: 0, rot: 0, mirror: false, params }) as PartInstance;
  it("limits near 150 mA by itself, and in a circuit saved with the old 1.5 A default", async () => {
    for (const ilim of ["", "1.5"]) {
      const i = (await regOut("reg78", { model: "78L33", ilim }, 8, 10)) / 10;
      expect(i).toBeGreaterThan(0.14);
      expect(i).toBeLessThan(0.16);
    }
    expect(reg78Limit({ model: "78L33", ilim: "0.1" })).toBe(0.1);
    expect(reg78Limit({ model: "7805", ilim: "" })).toBe(1.5);
    expect(reg78Limit({ model: "7805", ilim: "1" })).toBe(1);
  });
  it("is rated and exported in the same package", () => {
    expect(packageOf(u({ model: "78L33" }))!.pkg).toBe("TO-92");
    expect(footprintOf(u({ model: "78L33" }), "tht")!.fp).toMatch(/TO-92/);
    expect(packageOf(u({ model: "7805" }))!.pkg).toBe("TO-220");
    // (8 − 1.5) × 0.15 = 0.98 W
    expect(overloadOf(u({ model: "78L33" }), 0.98, undefined)?.message).toMatch(/TO-92/);
    expect(overloadOf(u({ model: "7805" }), 0.98, undefined)).toBeNull();
  });
});

describe("EE-6: averages once settled cover whole cycles of a pulse source", () => {
  /** pulse source at its defaults (0–5 V, 1 kHz, 50 %) into 1 mH + 10 Ω */
  const rl = (stop: string, rser = "") =>
    board(
      [
        { type: "vpulse", name: "V1", nets: ["a", "0"] },
        { type: "inductor", name: "L1", nets: ["a", "b"], params: { L: "1m", rser } },
        { type: "resistor", name: "R1", nets: ["b", "0"], params: { R: "10" } },
      ],
      stop,
    );

  it("gives the same power whether the half run holds 2.5 cycles or 3", async () => {
    // the source gives 5 V × ∫i dt while on, with i = 0.5 A × (1 − e^(−t/τ)) and τ = L/R = 0.1 ms:
    // 5 × 0.5 × (0.5 − 0.1) ms per 1 ms cycle = 1.00 W, all of it lost in R1
    for (const stop of ["5m", "6m", "7.3m"]) {
      const { st, of } = await tran(rl(stop));
      expect(of("R1").pAvg!, stop).toBeGreaterThan(0.98);
      expect(of("R1").pAvg!, stop).toBeLessThan(1.02);
      expect((st.t1 - st.t0) / 1e-3).toBeCloseTo(Math.floor((parseFloat(stop) / 2)), 1);
    }
  });

  const x = Array.from({ length: 101 }, (_, k) => k * 1e-4); // 0 to 10 ms
  const src = (...list: [string, Record<string, string>][]) => board(list.map(([type, params], i) => ({ type, name: `S${i}`, nets: [`n${i}`, "0"], params })), "10m");
  const width = (c: ReturnType<typeof src>) => {
    const [a, b] = settledWindow(x, c);
    return (b - a) * 1e3;
  };
  it("leaves a single step alone, and one that starts late", () => {
    expect(width(src(["vpulse", { period: "1" }]))).toBeCloseTo(5);
    expect(width(src(["vpulse", { period: "2m", delay: "8m" }]))).toBeCloseTo(5);
    expect(width(src(["vpulse", { period: "2m", delay: "1m" }]))).toBeCloseTo(4);
  });
  it("fits every source when it can, and the slowest when it can't", () => {
    expect(width(src(["vpulse", { period: "1m" }], ["vpulse", { period: "1.5m" }]))).toBeCloseTo(3);
    expect(width(src(["ipulse", { period: "0.7m" }], ["vsin", { freq: "500" }]))).toBeCloseTo(4);
    expect(width(src(["vpulse", { period: "1" }], ["vsin", { freq: "500" }]))).toBeCloseTo(4);
  });

  it("EE-7: an ideal inductor loses nothing, and one with resistance loses I²R", async () => {
    const ideal = await tran(rl("6m"));
    expect(ideal.of("L1").pAvg!).toBeLessThan(1e-3);
    expect(ideal.of("L1").pPeak!).toBeGreaterThan(0.5);
    const real = await tran(rl("6m", "0.5"));
    expect(real.of("L1").pAvg!).toBeCloseTo(real.of("L1").iRms! ** 2 * 0.5, 6);
    expect(real.of("L1").pAvg!).toBeGreaterThan(0.03);
  });
});

describe("EE-7: energy given back isn't heat", () => {
  it("job 2: the inductor 0 W, the load 5.6 W, and what the supply gives equals what the parts lose", async () => {
    const { of } = await tran(pwm("10m"));
    expect(of("L1").pAvg!).toBeLessThan(0.01);
    expect(of("R2").pAvg!).toBeGreaterThan(5.5);
    expect(of("R2").pAvg!).toBeLessThan(5.8);
    // MOSFET: 12 mW conduction + 13 mW switching, ±40 %
    expect(of("M1").pAvg!).toBeGreaterThan(0.015);
    expect(of("M1").pAvg!).toBeLessThan(0.035);
    const lost = ["R2", "M1", "D1"].reduce((s, n) => s + of(n).pAvg!, 0);
    expect(of("V1").pAvg! / lost).toBeCloseTo(1, 1);
  });
  it("a capacitor's loss is its ESR's, even while it charges", async () => {
    const { of } = await tran(
      board(
        [
          { type: "vdc", name: "V1", nets: ["a", "0"], params: { V: "10" } },
          { type: "resistor", name: "R1", nets: ["a", "b"], params: { R: "100" } },
          { type: "electrolytic", name: "C1", nets: ["b", "0"], params: { C: "100u", esr: "1", ic: "0" } },
          { type: "capacitor", name: "C2", nets: ["b", "0"], params: { C: "1u" } },
        ],
        "10m",
      ),
    );
    expect(of("C2").pAvg).toBe(0);
    expect(of("C1").pAvg!).toBeCloseTo(of("C1").iRms! ** 2, 9);
  });
});

describe("EE-1: a regulator is judged by its output", () => {
  const reg = (vin: string, load: string, type = "reg78", model = "7805") =>
    board(
      [
        { type: "vdc", name: "V1", nets: ["in", "0"], params: { V: vin } },
        { type, name: "U1", nets: ["in", "out", "0"], params: { model } },
        { type: "resistor", name: "RL", nets: ["out", "0"], params: { R: load } },
      ],
      "10m",
    );
  /** 10 V peak, 50 Hz, a bridge, a reservoir, a 7805 and 10 Ω */
  const mains = (c: string) =>
    board(
      [
        { type: "vsin", name: "V1", nets: ["a", "b"], params: { amp: "10", freq: "50" } },
        { type: "bridge", name: "D1", nets: ["a", "b", "in", "0"] },
        { type: "electrolytic", name: "C1", nets: ["in", "0"], params: { C: c } },
        { type: "reg78", name: "U1", nets: ["in", "out", "0"], params: { model: "7805" } },
        { type: "resistor", name: "RL", nets: ["out", "0"], params: { R: "10" } },
      ],
      "100m",
      "50u",
    );

  it("warns when it drops out under load: 7805 on 6 V, AMS1117-3.3 on 3.5 V", async () => {
    // 6 − 2 = 4 V, and 3.5 − 1.1 = 2.4 V
    expect((await tran(reg("6", "10"))).over("U1")?.message).toMatch(/^U1 drops out of regulation: its output is 4 V at its lowest instead of 5 V/);
    expect((await tran(reg("3.5", "10", "ldo", "3.3"))).over("U1")?.message).toMatch(/drops out of regulation: its output is 2\.(39|4) V/);
    expect((await tran(reg("8", "100"))).over("U1")).toBeUndefined();
  });

  it("says so when it's the current limit instead", async () => {
    const m = (await tran(reg("12", "1"))).over("U1")!.message;
    expect(m).toMatch(/U1 is in current limit: its output is 1\.\d+ V at its lowest instead of 5 V.*1\.5 A/);
    expect(m).not.toMatch(/drops out/);
  });

  it("catches a mains supply whose reservoir is too small, and passes one that is big enough", async () => {
    expect((await tran(mains("470u"))).over("U1")?.message).toMatch(/drops out of regulation.*reservoir/);
    expect((await tran(mains("4700u"))).over("U1")?.message ?? "").not.toMatch(/regulation|limit/);
  });

  it("the same live, and not before its input is on", () => {
    const c = reg("6", "10");
    const u = c.parts.find((p) => p.name === "U1")!;
    const live = (vin: number, out: number) => overloads(c, { nodeV: { in: vin, out }, partI: {} }).get(u.id)?.message;
    expect(live(6, 4)).toMatch(/drops out/);
    expect(live(12, 1.5)).toMatch(/current limit/);
    expect(live(12, 4.99)).toBeUndefined();
    expect(live(0, 0)).toBeUndefined();
  });

  it("a short dip as the load steps isn't a dropout", () => {
    const u = { id: "u", type: "reg78", name: "U1", x: 0, y: 0, rot: 0, mirror: false, params: { model: "7805" } } as PartInstance;
    const range = (lowFor: number) => stressesOf(u).map((s) => (s.role === "output" ? { max: 5, min: 4.5, other: 7, lowFor } : { max: 0, min: 0 }));
    expect(stressOverload(u, range(0.002))).toBeNull();
    expect(stressOverload(u, range(0.2))).not.toBeNull();
  });
});

describe("EE-9: a reversed regulator input", () => {
  const rev = (type: string, params: Record<string, string>, v: string) =>
    board(
      [
        { type: "vdc", name: "V1", nets: ["in", "0"], params: { V: v } },
        { type, name: "U1", nets: ["in", "out", type === "lm317" ? "adj" : "0"], params },
        ...(type === "lm317" ? [{ type: "resistor", name: "R1", nets: ["out", "adj"], params: { R: "240" } }, { type: "resistor", name: "R2", nets: ["adj", "0"], params: { R: "720" } }] : []),
        { type: "resistor", name: "RL", nets: ["out", "0"], params: { R: "100" } },
      ],
      "1m",
    );
  it("is reported for all three, and a correct one isn't", async () => {
    expect((await tran(rev("reg78", { model: "7805" }, "-12"))).over("U1")?.message).toMatch(/U1's input is reversed: IN is 12 V below GND/);
    expect((await tran(rev("reg78", { model: "78L33" }, "-8"))).over("U1")?.message).toMatch(/reversed/);
    expect((await tran(rev("ldo", { model: "3.3" }, "-5"))).over("U1")?.message).toMatch(/reversed/);
    expect((await tran(rev("lm317", {}, "-9"))).over("U1")?.message).toMatch(/reversed: IN is .* below OUT/);
    for (const [t, p] of [["reg78", { model: "7805" }], ["ldo", { model: "3.3" }], ["lm317", {}]] as const) expect((await tran(rev(t, p, "8"))).over("U1")).toBeUndefined();
  });
});

describe("EE-3: one verdict on heat", () => {
  const p = (type: string, model = "") => ({ id: "u", type, name: "U1", x: 0, y: 0, rot: 0, mirror: false, params: { model } }) as PartInstance;
  it("warns exactly when the junction passes 125 °C in 40 °C air, for every package", () => {
    for (const q of [p("reg78", "7805"), p("reg78", "78L33"), p("lm317"), p("ldo", "3.3"), p("npn", "Q2N3904"), p("nmos", "IRLZ44N"), p("nmos", "AO3400A"), p("ne555")]) {
      const { pkg, max, thetaJa } = packageOf(q)!;
      const at = (tj: number) => (tj - 40) / (thetaJa ?? THETA_JA[pkg]);
      expect(overloadOf(q, at(126), undefined)?.message, pkg).toMatch(/125 °C junction in 40 °C air/);
      expect(overloadOf(q, at(124), undefined), pkg).toBeNull();
      expect(max).toBeCloseTo(at(125), 9);
      if (!thetaJa) expect([!!heatsinkFor(pkg, at(126)), !!heatsinkFor(pkg, at(124))]).toEqual([true, false]);
    }
  });
  it("a 7805 on 8.5 V into 10 Ω, at 151 °C, is reported", async () => {
    const { over } = await tran(
      board(
        [
          { type: "vdc", name: "V1", nets: ["in", "0"], params: { V: "8.5" } },
          { type: "reg78", name: "U1", nets: ["in", "out", "0"], params: { model: "7805" } },
          { type: "resistor", name: "RL", nets: ["out", "0"], params: { R: "10" } },
        ],
        "10m",
      ),
    );
    // 3.5 V × 0.5 A + 8.5 V × 5 mA = 1.79 W, over 85 / 62 = 1.37 W
    expect(over("U1")?.message).toMatch(/1\.79 W, over the ~1\.37 W a TO-220/);
  });
});

describe("EE-10: no overshoot or rise time where there is none", () => {
  const measures = async (c: ReturnType<typeof board>, name: string, settled = false) => {
    const { r, nl } = await tran(c);
    const part = c.parts.find((p) => p.name === name)!;
    const x = r.x!.re;
    const y = r.vectors.find((v) => v.name === (nl.currents.get(part.id) ?? name))!.re;
    const i0 = settled ? x.findIndex((t) => t >= settledWindow(x, c)[0]) : 0;
    return Object.fromEntries(tranMeasures(x.slice(i0), y.slice(i0), "A"));
  };
  it("the ripple current of job 2, whole run and settled", async () => {
    expect((await measures(pwm("10m"), "L1")).Overshoot).toBeUndefined();
    const m = await measures(pwm("10m"), "L1", true);
    expect(m.Overshoot).toBeUndefined();
    // (12.42 / 6) × (1 − a) / (1 + a), a = e^(−0.3) → 308 mA
    expect(parseFloat(m["Peak-to-peak"])).toBeGreaterThan(300);
    expect(parseFloat(m["Peak-to-peak"])).toBeLessThan(315);
  });
  it("a 7805's output on a DC input is flat", async () => {
    const c = board(
      [
        { type: "vdc", name: "V1", nets: ["in", "0"], params: { V: "12" } },
        { type: "reg78", name: "U1", nets: ["in", "out", "0"], params: { model: "7805" } },
        { type: "resistor", name: "RL", nets: ["out", "0"], params: { R: "10" } },
      ],
      "10m",
    );
    expect(Object.keys(await measures(c, "RL"))).toEqual(["Min / max"]);
  });
});

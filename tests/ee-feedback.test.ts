/** The findings of the 2026-12-22 electrical-engineer session, each as a regression test. */
import { beforeAll, describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { parseComponents } from "../src/io/persist";
import { hitPart } from "../src/editor/hit";
import { netLabelBox, placeOnWire, type Rect } from "../src/editor/labels";
import { footprintOf } from "../src/model/kicad";
import { generateNetlist } from "../src/model/netlist";
import { stressOverload, overloadOf, packageOf } from "../src/model/power";
import { emptyCircuit, type ComponentDef, type PartInstance } from "../src/model/types";
import { componentType, mosfetPins, previewDef, registerComponent } from "../src/parts/user";
import { mosfetShape, parseSpice, wrapModels } from "../src/parts/spiceImport";
import { tickLabels } from "../src/results/data";
import { evalExpr } from "../src/results/expr";
import { tranMeasures } from "../src/results/measurements";
import { runNetlist, type SimResult } from "../src/sim/engine";
import { MAX_RUNS, runCount, sweepCombos, sweepTarget } from "../src/sim/sweep";
import { tranOverloads, tranStats } from "../src/sim/tranStats";

// the runner reads the store, which wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
let mainOptions: typeof import("../src/sim/runner").mainOptions;
let runSignature: typeof import("../src/sim/runner").runSignature;
beforeAll(async () => {
  ({ mainOptions, runSignature } = await import("../src/sim/runner"));
});

const part = (type: string, params: Record<string, string>, name = "X1"): PartInstance => ({ id: name, type, name, x: 0, y: 0, rot: 0, mirror: false, params }) as PartInstance;

describe("frequency response with no AC source", () => {
  const rc = (ac?: string) => {
    const b = new CircuitBuilder("ac");
    const i = b.add("ipulse", 0, 0, { params: { i1: "0", i2: "1m", ...(ac ? { ac } : {}) } });
    const r = b.add("resistor", 100, 0, { params: { R: "1k" } });
    const g = b.add("ground", 0, 100);
    b.wire([i, 0], [r, 0]);
    b.wire([i, 1], [g, 0]);
    b.wire([r, 1], [g, 0]);
    b.c.analysis.kind = "ac";
    return b.c;
  };
  it("is an error that names the sources to set", () => {
    const { errors } = generateNetlist(rc(), mainOptions(rc()));
    expect(errors.join()).toMatch(/No source has an AC magnitude.*I1/);
    expect(generateNetlist(rc("0"), mainOptions(rc("0"))).errors).toHaveLength(1);
  });
  it("runs once one is set", () => {
    for (const ac of ["1", "0.5", "10m"]) expect(generateNetlist(rc(ac), mainOptions(rc(ac))).errors).toEqual([]);
  });
  it("doesn't stop the live operating point", () => {
    expect(generateNetlist(rc(), { analysis: "op" }).errors).toEqual([]);
  });
});

it("a ground symbol wired to nothing is reported, not sent to the engine (it would hang for 30 s)", () => {
  const b = new CircuitBuilder("loose ground");
  const v = b.add("vsin", 0, 0);
  b.add("resistor", 200, 0);
  const g = b.add("ground", 0, 200);
  expect(generateNetlist(b.c, { analysis: "op" }).errors.join()).toMatch(/^No ground connected/);
  b.wire([v, 1], [g, 0]);
  expect(generateNetlist(b.c, { analysis: "op" }).errors).toEqual([]);
});

describe("out-of-date results", () => {
  const make = (r = "2k", values = "2k ±5%", dx = 0) => {
    const b = new CircuitBuilder("sig");
    const v = b.add("vdc", 0, 0);
    const res = b.add("resistor", 100 + dx, 0, { params: { R: r } });
    const g = b.add("ground", 0, 100);
    b.wire([v, 0], [res, 0]);
    b.wire([v, 1], [g, 0]);
    b.wire([res, 1], [g, 0]);
    b.c.analysis.sweep = { on: true, part: res, param: "R", values };
    return b.c;
  };
  const sig = (c: ReturnType<typeof make>) => runSignature(c, "schematic", "");
  it("differ for a new value or sweep, but not for a moved part or a new title", () => {
    expect(sig(make("3k"))).not.toBe(sig(make()));
    expect(sig(make("2k", "2k ±2%"))).not.toBe(sig(make()));
    expect(sig(make("2k", "2k ±5%", 20))).toBe(sig(make()));
    expect(sig({ ...make(), title: "Renamed" })).toBe(sig(make()));
  });
});

describe("plot axis labels", () => {
  it("tell neighbouring ticks apart on a large DC level", () => {
    expect(tickLabels([11.76, 11.765, 11.77], "V")).toEqual(["11.76 V", "11.765 V", "11.77 V"]);
    expect(tickLabels([11.75, 11.775, 11.8], "V")).toEqual(["11.75 V", "11.775 V", "11.8 V"]);
    expect(new Set(tickLabels([3.29998, 3.3, 3.30002], "V")).size).toBe(3);
  });
  it("stay short on ordinary axes, and zero is zero", () => {
    expect(tickLabels([-5, 1e-17, 5, 10], "V")).toEqual(["-5 V", "0 V", "5 V", "10 V"]);
    expect(tickLabels([0, 0.002, 0.004], "A")).toEqual(["0 A", "2 mA", "4 mA"]);
    expect(tickLabels([null, 1], "V")).toEqual(["", "1 V"]);
  });
});

it("an expression's unit follows its signals", () => {
  const v = (name: string, type: string) => ({ name, type, re: [1, 2] });
  const r = { ok: true, kind: "tran", x: { name: "time", type: "time", re: [0, 1] }, vectors: [v("v(d)", "voltage"), v("v(s)", "voltage"), v("i(l1)", "current"), v("i(d1)", "current")] } as unknown as SimResult;
  const type = (s: string) => evalExpr(s, r)[0].type;
  expect(type("V(d)*(I(L1)-I(D1))")).toBe("power");
  expect(type("(V(d)-V(s))/I(L1)")).toBe("resistance");
  expect(type("2*V(d)+1")).toBe("voltage");
  expect(type("abs(I(L1))")).toBe("current");
  expect(type("sqrt(V(d)*V(d))")).toBe("voltage");
  expect(type("V(d)+I(L1)")).toBe("expression");
  expect(type("V(d)/V(s)")).toBe("expression");
});

describe("measurements of a single event", () => {
  const t = Array.from({ length: 4001 }, (_, i) => i * 10e-6);
  const names = (y: number[]) => tranMeasures(t, y, "V").map(([k]) => k);
  it("a clamped drain has no frequency, duty or overshoot", () => {
    // 24 V, on (0 V) for 15 ms, clamped at 40 V for 2 ms, back to 24 V
    const y = t.map((x) => (x < 5e-3 ? 24 : x < 20e-3 ? 0 : x < 22e-3 ? 40 : 24));
    for (const k of ["Frequency", "Duty", "Overshoot"]) expect(names(y)).not.toContain(k);
    // the same, ringing regularly at 4 kHz through the midpoint for 1 ms once the coil is empty
    const ring = t.map((x, i) => (x >= 22e-3 && x < 23e-3 ? 24 + 14 * Math.cos(2 * Math.PI * 4000 * (x - 22e-3)) : y[i]));
    for (const k of ["Frequency", "Duty", "Overshoot"]) expect(names(ring)).not.toContain(k);
  });
  it("a step response still has its overshoot, and a repeating wave its frequency", () => {
    const step = t.map((x) => (x < 1e-3 ? 0 : 1 - Math.exp(-(x - 1e-3) / 1e-3) * Math.cos((x - 1e-3) * 4000)));
    expect(names(step)).toContain("Overshoot");
    expect(names(t.map((x) => Math.sin(2 * Math.PI * 100 * x)))).toContain("Frequency");
  });
});

it("a sweep can combine four toleranced resistors, and runs every corner", () => {
  const b = new CircuitBuilder("diff amp");
  const rs = [0, 1, 2, 3].map((k) => b.add("resistor", k * 100, 0, { params: { R: "10k" } }));
  const dim = (p: string) => ({ part: p, param: "R", values: "10k ±0.1%" });
  b.c.analysis.sweep = { on: true, ...dim(rs[0]), more: rs.slice(1).map(dim) };
  const t = sweepTarget(b.c)!;
  expect(runCount(t.dims)).toBe(81);
  expect(MAX_RUNS).toBeGreaterThanOrEqual(81);
  expect(new Set(sweepCombos(t.dims).map((x) => x.join())).size).toBe(81);
});

describe("ratings", () => {
  it("diodes are checked on average current, Zeners on power, inductors on their rating", () => {
    expect(overloadOf(part("diode", { model: "D1N4148" }), undefined, 1)?.message).toMatch(/1 A on average.*1N4148/);
    expect(overloadOf(part("diode", { model: "D1N4001" }), undefined, 0.9)).toBeNull();
    expect(overloadOf(part("zener", { bv: "15" }), 0.85, 0.05)?.message).toMatch(/850 mW, over its 500 mW rating/);
    expect(overloadOf(part("zener", { bv: "15", prated: "1.3" }), 0.85, 0.05)).toBeNull();
    expect(overloadOf(part("inductor", { L: "50m", irated: "0.5" }), undefined, 1)?.message).toMatch(/over its 500 mA rating/);
    expect(overloadOf(part("inductor", { L: "50m" }), undefined, 1)).toBeNull();
  });
  it("MOSFETs are checked on drain and gate voltage, either polarity", () => {
    const n = part("nmos", { model: "IRLZ44N" });
    const r = (max: number, min = max) => ({ max, min });
    expect(stressOverload(n, [r(70), r(5), r(-5)])?.message).toMatch(/70 V between its drain and source, over 55 V/);
    expect(stressOverload(n, [r(24), r(-24), r(24)])?.message).toMatch(/gate/);
    expect(stressOverload(n, [r(24), r(5), r(-5)])).toBeNull();
    expect(packageOf(n)).toMatchObject({ pkg: "TO-220" });
    expect(packageOf(part("pmos", { model: "AO3401A" }))).toMatchObject({ pkg: "SOT-23" });
  });
  it("footprints follow the rating and the current", () => {
    const fp = (p: PartInstance, st = {}) => footprintOf(p, "tht", st)!;
    expect(fp(part("zener", { bv: "15" })).fp).toMatch(/DO-35/);
    expect(fp(part("zener", { bv: "15", prated: "1" })).fp).toMatch(/DO-41/);
    expect(fp(part("inductor", { L: "10u" })).fp).toMatch(/Axial/);
    expect(fp(part("inductor", { L: "50m" }), { iRms: 1.5 }).fp).toMatch(/Radial_D12/);
    expect(fp(part("inductor", { L: "50m", irated: "5" })).fp).toMatch(/Toroid/);
    // TO-220 is gate, drain, source; SOT-23 gate, source, drain (pins here are D, G, S)
    expect(fp(part("nmos", { model: "IRLZ44N" }))).toMatchObject({ pads: ["2", "1", "3"], sym: "Transistor_FET:IRLZ44N" });
    expect(fp(part("nmos", { model: "AO3400A" }))).toMatchObject({ fp: "Package_TO_SOT_SMD:SOT-23", pads: ["3", "1", "2"] });
    expect(footprintOf(part("nmos", { model: "AO3400A" }), "smd")!.warn).toBeUndefined();
    expect(footprintOf(part("nmos", { model: "IRF540N" }), "smd")!.fp).toMatch(/TO-220/);
  });
});

describe("importing a transistor's .model line", () => {
  const MODEL = ".model MYFET VDMOS(Rg=3 Vto=1.8 Rd=8m Rs=6m Kp=80\n+ Cgdmax=1.2n Cgdmin=100p Cgs=1.5n Cjo=900p Bv=55 Is=10p Rb=5m mfg=Me Vds=55 Ron=22m Qg=48n)";
  it("wraps it as a subcircuit; other text is left alone", () => {
    const text = wrapModels(MODEL);
    expect(parseSpice(text)).toMatchObject({ errors: [], subckts: [{ name: "MYFET", nodes: ["D", "G", "S"] }] });
    expect(mosfetShape(text, "MYFET")).toBe("nmos");
    expect(mosfetShape(wrapModels(".model P1 VDMOS(pchan Vto=-2)"), "P1")).toBe("pmos");
    expect(parseSpice(wrapModels(".model A NPN(Bf=100)\n.model B D(Is=1n)")).subckts.map((s) => s.nodes.length)).toEqual([3, 2]);
    expect(wrapModels(".model S SW(Vt=1)")).toBe(".model S SW(Vt=1)");
    expect(parseSpice(wrapModels(".model S SW(Vt=1)")).errors).toHaveLength(1);
    const sub = `.subckt X a b\nR1 a b 1k\n.ends`;
    expect(wrapModels(sub)).toBe(sub);
  });

  const def = (over: Partial<ComponentDef> = {}): ComponentDef => ({
    id: "eefet", rev: 1, name: "MYFET", prefix: "M", description: "",
    ports: [{ name: "D", side: "left", node: "D" }, { name: "G", side: "left", node: "G" }, { name: "S", side: "right", node: "S" }],
    params: [], circuit: emptyCircuit(), spice: wrapModels(MODEL), symbol: { shape: "nmos" }, updated: 1, ...over,
  });
  it("is drawn as a MOSFET when its pins are D, G and S, and the shape survives a file", () => {
    expect(mosfetPins(["Drain", "gate", "S"])).toEqual([0, 1, 2]);
    expect(mosfetPins(["a", "b", "c"])).toBeNull();
    const d = previewDef(def());
    expect(d.pins.map((p) => [p.name, p.x, p.y])).toEqual([["D", 10, -30], ["G", -20, 0], ["S", 10, 30]]);
    expect(previewDef(def({ symbol: undefined })).pins[0]).not.toMatchObject({ x: 10, y: -30 });
    expect(Object.values(parseComponents({ x: def() }))[0].symbol).toEqual({ shape: "nmos" });
  });

  it("reports its power and pin currents over a transient, and a series diode's overload", async () => {
    const type = registerComponent(def());
    expect(type).toBe(componentType(def()));
    const b = new CircuitBuilder("solenoid");
    const vdd = b.add("vdc", 0, 0, { params: { V: "24" } });
    const vg = b.add("vpulse", 0, 200, { params: { v1: "0", v2: "5", delay: "1m", rise: "1u", fall: "1u", width: "20m", period: "1" } });
    const l = b.add("inductor", 300, -200, { params: { L: "5m" } });
    const r = b.add("resistor", 500, -200, { params: { R: "24" } });
    const d1 = b.add("diode", 300, -400, { params: { model: "D1N4148" } });
    // a small-signal diode wrongly put in series with the coil
    const d2 = b.add("diode", 700, -400, { params: { model: "D1N4148" } });
    const m = b.add(type, 700, 0);
    // joined by name: a label on each pin
    const net = (name: string, ...pins: [string, number][]) => {
      for (const ref of pins) {
        const at = b.pin(ref);
        b.add("label", at.x, at.y, { params: { net: name } });
      }
    };
    net("vdd", [vdd, 0], [l, 0], [d1, 1]);
    net("a", [l, 1], [r, 0]);
    net("k", [r, 1], [d2, 0], [d1, 0]);
    net("drain", [d2, 1], [m, 0]);
    net("gate", [vg, 0], [m, 1]);
    for (const ref of [[vdd, 1], [vg, 1], [m, 2]] as [string, number][]) b.add("ground", b.pin(ref).x, b.pin(ref).y);
    b.c.analysis = { ...b.c.analysis, kind: "tran", tran: { step: "10u", stop: "20m", start: "0" } };
    const nl = generateNetlist(b.c, mainOptions(b.c));
    expect(nl.errors).toEqual([]);
    const res = await runNetlist(nl.text);
    expect(res.ok, res.errors.join()).toBe(true);
    const st = tranStats(res, nl, b.c)!;
    const s = st.parts.get(m)!;
    // fully on at about 1 A: tens of milliwatts, all of the coil's current through D and S, none through G
    expect(s.pins).toHaveLength(3);
    expect(s.pins![0].rms).toBeCloseTo(0.95, 1);
    expect(s.pins![1].rms).toBeLessThan(1e-3);
    expect(s.pAvg!).toBeGreaterThan(0.005);
    expect(s.pAvg!).toBeLessThan(0.05);
    const over = tranOverloads(b.c, st);
    expect(over.get(d2)?.message).toMatch(/on average, over the 150 mA/);
    expect(over.has(d1)).toBe(false);
  });
});

describe("schematic labels", () => {
  it("clicking a net label's name selects it", () => {
    const c = emptyCircuit();
    for (const rot of [0, 1, 2, 3] as const) {
      const p = { ...part("label", { net: "VOUT_LONG" }, "VOUT_LONG"), rot };
      const b = netLabelBox(p);
      expect(hitPart({ ...c, parts: [p] }, { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 })?.id).toBe(p.id);
      expect(hitPart({ ...c, parts: [p] }, { x: b.x2 + 20, y: b.y2 + 20 })).toBeNull();
    }
  });
  it("values on one wire don't cover each other, or a part beside it", () => {
    const seg = { a: { x: 0, y: 0 }, b: { x: 60, y: 0 } };
    const partBeside: Rect = { x1: 10, y1: -20, x2: 50, y2: -4 };
    const taken = [partBeside];
    const boxes = [placeOnWire([seg], { w: 36, h: 8 }, taken, "above"), placeOnWire([seg, { a: { x: 60, y: 0 }, b: { x: 60, y: 40 } }], { w: 32, h: 7 }, taken, "below")];
    expect(boxes.every(Boolean)).toBe(true);
    const hit = (a: Rect, b: Rect) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
    expect(taken).toHaveLength(3);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(hit(taken[i], taken[j])).toBe(false);
  });
  it("a current with no clear place is left out; a voltage takes the least bad one", () => {
    const seg = [{ a: { x: 0, y: 0 }, b: { x: 20, y: 0 } }];
    const wall: Rect = { x1: -50, y1: -50, x2: 50, y2: 50 };
    expect(placeOnWire(seg, { w: 32, h: 7 }, [wall], "below", true)).toBeNull();
    expect(placeOnWire(seg, { w: 36, h: 8 }, [wall], "above")).not.toBeNull();
  });
});

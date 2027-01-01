import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { DESIGNS, type Solution } from "../src/model/design";
import { extractNets } from "../src/model/nets";
import { emptyCircuit } from "../src/model/types";

// the store reads browser storage and the colour scheme when it loads
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});

let useStore: typeof import("../src/store/store").useStore;
beforeAll(async () => {
  ({ useStore } = await import("../src/store/store"));
});

/** Battery driving two resistors in series; the wire between them is the net to name. */
function divider() {
  const b = new CircuitBuilder("divider");
  const bat = b.add("vdc", 0, 100);
  const r1 = b.add("resistor", 100, 0);
  const r2 = b.add("resistor", 100, 200);
  const g = b.add("ground", 0, 250);
  b.wire([bat, 0], [r1, 0]).wire([r1, 1], [r2, 1]).wire([r2, 0], [bat, 1]).wire([bat, 1], [g, 0]);
  return { c: b.c, mid: b.c.wires[1].id };
}

describe("naming a net from a wire", () => {
  beforeEach(() => {
    const { c } = divider();
    useStore.getState().loadCircuit(c);
  });
  const st = () => useStore.getState();
  const netOf = (wireId: string) => extractNets(st().circuit).wireNets.get(wireId);

  it("adds a label on the wire, then renames that label", () => {
    const mid = st().circuit.wires[1].id;
    expect(netOf(mid)).toMatch(/^N\d+$/);
    expect(st().nameNet(mid, "Vout")).toBeNull();
    expect(netOf(mid)).toBe("Vout");
    expect(st().circuit.parts.filter((p) => p.type === "label")).toHaveLength(1);
    // naming again renames the existing label instead of adding a second one
    expect(st().nameNet(mid, "mid point")).toBeNull();
    expect(netOf(mid)).toBe("mid_point");
    expect(st().circuit.parts.filter((p) => p.type === "label")).toHaveLength(1);
    // one undo step per rename
    st().undo();
    expect(netOf(mid)).toBe("Vout");
  });

  it("refuses names that would join nets or mean ground", () => {
    const [top, mid] = st().circuit.wires.map((w) => w.id);
    expect(st().nameNet(top, "Vin")).toBeNull();
    expect(st().nameNet(mid, "Vin")).toMatch(/already called/);
    expect(netOf(mid)).not.toBe("Vin");
    expect(st().nameNet(mid, "gnd")).toMatch(/ground/);
    expect(st().nameNet(mid, "  ")).toMatch(/Enter a name/);
  });
});

describe("wires follow moved parts", () => {
  let reattachWires: typeof import("../src/store/store").reattachWires;
  let pinPositions: typeof import("../src/store/store").pinPositions;
  beforeAll(async () => {
    ({ reattachWires, pinPositions } = await import("../src/store/store"));
  });
  type P = { x: number; y: number };
  const shift = (d: P) => (q: P) => ({ x: q.x + d.x, y: q.y + d.y });
  const connectedAt = (pts: P[], q: P) => pts.some((p, i) => i > 0 && (p.x === q.x || p.y === q.y) && ((p.x === pts[i - 1].x && p.x === q.x && q.y >= Math.min(p.y, pts[i - 1].y) && q.y <= Math.max(p.y, pts[i - 1].y)) || (p.y === pts[i - 1].y && p.y === q.y && q.x >= Math.min(p.x, pts[i - 1].x) && q.x <= Math.max(p.x, pts[i - 1].x))));

  /** Move part `idx` by `delta` the way a drag does. */
  function move(c: import("../src/model/types").Circuit, idx: number, delta: P) {
    const d = structuredClone(c);
    const p = d.parts[idx];
    const before = new Map([[p.id, pinPositions(p)]]);
    p.x += delta.x;
    p.y += delta.y;
    reattachWires(d, before, new Set(), delta);
    return d;
  }

  /** R1 on the left, R2 far right; wires added by each test. */
  function two() {
    const b = new CircuitBuilder("two");
    b.add("resistor", 100, 100);
    b.add("resistor", 400, 300);
    const c = b.c;
    return { c, r1: pinPositions(c.parts[0]), r2: pinPositions(c.parts[1]) };
  }

  it("a wire with a free end keeps its shape and moves exactly", () => {
    const { c, r1 } = two();
    const pts = [r1[1], { x: r1[1].x + 40, y: r1[1].y }, { x: r1[1].x + 40, y: r1[1].y - 50 }];
    c.wires.push({ id: "a", points: pts });
    const delta = { x: 20, y: 30 };
    expect(move(c, 0, delta).wires[0].points).toEqual(pts.map(shift(delta)));
  });

  it("a chain of wires joined end to end comes along, then a last stretch goes back to the fixed pin", () => {
    const { c, r1, r2 } = two();
    const corner = { x: r1[1].x + 60, y: r1[1].y };
    const a = [r1[1], corner];
    const bPts = [corner, { x: corner.x, y: r2[0].y }, r2[0]];
    c.wires.push({ id: "a", points: a }, { id: "b", points: bPts });
    const delta = { x: 0, y: -40 };
    const out = move(c, 0, delta);
    const [wa, wb] = out.wires;
    expect(wa.points).toEqual(a.map(shift(delta)));
    // b starts where a now ends, keeps its shape, and still ends on R2
    expect(wb.points[0]).toEqual(shift(delta)(corner));
    expect(wb.points.at(-1)).toEqual(r2[0]);
  });

  it("stops at a junction of several wires and stays connected to it", () => {
    const { c, r1 } = two();
    const j = { x: r1[1].x + 60, y: r1[1].y };
    c.wires.push({ id: "a", points: [r1[1], j] }, { id: "b", points: [j, { x: j.x, y: j.y + 80 }] }, { id: "c", points: [j, { x: j.x + 50, y: j.y }] });
    const out = move(c, 0, { x: 0, y: -40 });
    expect(out.wires[0].points.at(-1)).toEqual(j);
    expect(out.wires[1].points).toEqual(c.wires[1].points);
    expect(out.wires[2].points).toEqual(c.wires[2].points);
  });

  it("a wire ending on the middle of a moved wire stays connected to it", () => {
    const { c, r1 } = two();
    const a = [r1[1], { x: r1[1].x + 80, y: r1[1].y }];
    const tee = { x: r1[1].x + 40, y: r1[1].y };
    const t = [{ x: tee.x, y: tee.y + 70 }, tee];
    c.wires.push({ id: "a", points: a }, { id: "t", points: t });
    const delta = { x: 0, y: -30 };
    const out = move(c, 0, delta);
    const wt = out.wires[1].points;
    expect(wt[0]).toEqual(t[0]);
    expect(connectedAt(out.wires[0].points, wt.at(-1)!)).toBe(true);
  });

  it("a wire between two parts starts at the moved pin and still ends on the other part", () => {
    const { c, r1, r2 } = two();
    c.wires.push({ id: "a", points: [r1[1], { x: r1[1].x + 100, y: r1[1].y }, { x: r1[1].x + 100, y: r2[0].y }, r2[0]] });
    const delta = { x: 10, y: 20 };
    const out = move(c, 0, delta).wires[0].points;
    expect(out[0]).toEqual(shift(delta)(r1[1]));
    expect(out.at(-1)).toEqual(r2[0]);
  });
});

describe("a button or a key held down", () => {
  const st = () => useStore.getState();
  let knob = "";
  beforeEach(() => {
    const b = new CircuitBuilder("held");
    knob = b.add("encoder", 0, 0);
    b.add("switch", 200, 0, { name: "S1" });
    st().loadCircuit(b.c);
  });
  const params = () => st().circuit.parts[0].params;

  it("never gets into the history, whatever is changed meanwhile", () => {
    const before = st().circuit;
    st().press(knob, { pressed: "yes" });
    expect(params().pressed).toBe("yes");
    st().release();
    expect(st().circuit).toBe(before);
    expect(st().past).toHaveLength(0);

    st().press(knob, { pressed: "yes" });
    st().beginGesture();
    st().setParam(knob, "pos", "5", true);
    st().endGesture();
    st().commit((d) => void (d.parts[1].params.state = "closed"));
    st().release();
    expect(params()).toMatchObject({ pos: "5", pressed: "no" });
    expect(st().circuit.parts[1].params.state).toBe("closed");
    expect(st().past.map((c) => c.parts[0].params.pressed)).toEqual(["no", "no"]);
    st().undo();
    st().undo();
    expect(params()).toMatchObject({ pos: "0", pressed: "no" });
    expect(st().future.every((c) => c.parts[0].params.pressed === "no")).toBe(true);
  });

  it("two parts can be held at once, and let go in either order", () => {
    const second = "k2";
    st().commit((d) => void d.parts.push({ ...d.parts[0], id: second, name: "SW9", params: { ...d.parts[0].params } }));
    const before = st().circuit;
    const on = () => st().circuit.parts.filter((p) => p.params.pressed === "yes").map((p) => p.id);
    st().press(knob, { pressed: "yes" });
    st().press(second, { pressed: "yes" });
    expect(on()).toEqual([knob, second]);
    st().release(knob);
    expect(on()).toEqual([second]);
    st().release(knob);
    expect(on()).toEqual([second]);
    st().release(second);
    expect(st().circuit.parts).toEqual(before.parts);
  });

  it("isn't in what is saved", async () => {
    st().press(knob, { pressed: "yes" });
    expect(await st().saveToLibrary()).toBe(true);
    expect([...mem.values()].join()).not.toMatch(/pressed\W+yes/);
    st().release();
    expect(st().doc!.saved).toBe((await import("../src/io/library")).fingerprint(st().circuit));
  });

  it("undo while it is held lets it go", () => {
    st().setParam(knob, "pos", "3");
    st().press(knob, { pressed: "yes" });
    st().undo();
    expect(params()).toMatchObject({ pos: "0", pressed: "no" });
    st().release();
    st().redo();
    expect(params()).toMatchObject({ pos: "3", pressed: "no" });
  });

  it("a slider let go without a change, and a second key, leave nothing behind", () => {
    st().press(knob, { pressed: "yes" });
    st().beginGesture();
    st().release();
    st().endGesture();
    expect(st().past).toHaveLength(0);
  });
});

describe("Swap connections", () => {
  it("turns a part around between its wires, which rotating it doesn't", () => {
    const st = () => useStore.getState();
    const b = new CircuitBuilder("t");
    const v = b.add("vdc", 0, 0);
    const d = b.add("diode", 200, 0);
    b.wire([v, 0], [d, 0]).wire([v, 1], [d, 1]);
    st().loadCircuit(b.c);
    const on = () => extractNets(st().circuit).pinNets;
    const [a, k] = on().get(d)!;
    st().select([d], []);
    st().rotateSelection();
    st().rotateSelection();
    expect(on().get(d)![0] === on().get(v)![0]).toBe(true);
    st().undo();
    st().undo();
    st().swapPins(d);
    expect(on().get(d)).toEqual([k, a]);
    expect(st().past).toHaveLength(1);
    const wires = st().circuit.wires;
    st().swapPins(b.c.parts[0].id);
    expect(st().circuit.wires).toBe(wires);
  });

  it("gives each Component pin a name of its own", () => {
    useStore.getState().loadCircuit(new CircuitBuilder("t").c);
    for (let k = 0; k < 4; k++) useStore.getState().addPart("port", { x: 100 * k, y: 0 });
    expect(useStore.getState().circuit.parts.map((p) => p.params.net)).toEqual(["in", "out", "p3", "p4"]);
  });
});

describe("adding a design to the board", () => {
  const design = (id: string) => {
    const d = DESIGNS.find((x) => x.id === id)!;
    return d.solve(Object.fromEntries(d.fields.map((f) => [f.key, f.default]))) as Solution;
  };
  it("an empty board takes its analysis and title; a second one goes beside it and joins nothing", () => {
    const st = () => useStore.getState();
    st().loadCircuit(emptyCircuit());
    st().insertCircuit(design("rc").build(true));
    expect(st().circuit.analysis.kind).toBe("ac");
    expect(st().circuit.title).toBe("RC low-pass filter");
    const before = st().circuit.parts.length;
    const nets = extractNets(st().circuit).netPoints.size;
    for (const d of DESIGNS) st().insertCircuit(design(d.id).build(true));
    const c = st().circuit;
    expect(c.analysis.kind).toBe("ac");
    expect(st().selParts.every((id) => c.parts.some((p) => p.id === id))).toBe(true);
    expect(new Set(c.parts.map((p) => p.name)).size).toBe(c.parts.length);
    // every net is its own, but for ground
    const alone = DESIGNS.reduce((n, d) => n + extractNets(design(d.id).build(true)).netPoints.size - 1, nets);
    expect(extractNets(c).netPoints.size).toBe(alone);
    st().undo();
    expect(st().circuit.parts.length).toBeGreaterThan(before);
  });

  it("an empty board keeps its name, its temperature and the models imported into it", () => {
    const st = () => useStore.getState();
    const c = emptyCircuit();
    const extra = ".model MYNPN NPN(BF=321)";
    st().loadCircuit({ ...c, title: "My lamp", analysis: { ...c.analysis, extra, temp: "50" } });
    st().insertCircuit(design("rc").build(true));
    expect(st().circuit.title).toBe("My lamp");
    expect(st().circuit.analysis).toMatchObject({ kind: "ac", extra, temp: "50" });
  });
});

/** Findings of docs/ee-feedback-2026-12-22.md (round 2), each as a regression test. */
import { beforeAll, describe, expect, it } from "vitest";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { extractNets } from "../src/model/nets";
import { key, onSegment, type Circuit, type Pt } from "../src/model/types";

// the store wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
let S: typeof import("../src/store/store");
beforeAll(async () => {
  S = await import("../src/store/store");
});

/** The circuit after dragging these parts by d, as the canvas does it. */
function drag(c: Circuit, ids: string[], d: Pt, wires: string[] = []): Circuit {
  const out = structuredClone(c);
  const before = new Map(out.parts.filter((p) => ids.includes(p.id)).map((p) => [p.id, S.pinPositions(p)]));
  for (const p of out.parts) if (ids.includes(p.id)) (p.x += d.x), (p.y += d.y);
  for (const w of out.wires) if (wires.includes(w.id)) w.points = w.points.map((q) => ({ x: q.x + d.x, y: q.y + d.y }));
  S.reattachWires(out, before, new Set(wires), d);
  return out;
}

/** How the nets of `b` differ from those of `a`, pin by pin. Moved probes are left out: they measure whatever they are put on. */
function compare(a: Circuit, b: Circuit, moved: string[]) {
  const [na, nb] = [extractNets(a).pinNets, extractNets(b).pinNets];
  const into = new Map<string, Set<string>>();
  const from = new Map<string, Set<string>>();
  let probes = 0;
  const seen: [string, string][] = [];
  for (const p of a.parts) {
    if (p.type === "vprobe") continue;
    na.get(p.id)!.forEach((n, i) => {
      const m = nb.get(p.id)![i];
      seen.push([n, m]);
      into.set(m, (into.get(m) ?? new Set()).add(n));
      from.set(n, (from.get(n) ?? new Set()).add(m));
    });
  }
  for (const p of a.parts) {
    if (p.type !== "vprobe" || moved.includes(p.id)) continue;
    const n = na.get(p.id)![0];
    if (from.has(n) && !from.get(n)!.has(nb.get(p.id)![0])) probes++;
  }
  return { shorts: [...into.values()].filter((s) => s.size > 1).length, opens: [...from.values()].filter((s) => s.size > 1).length, probes };
}

/** Is one of these points, or moved wires, on a pin or wire the moved parts weren't on? That joins them on purpose. */
function onOther(a: Circuit, ids: string[], pins: Pt[], moved: Pt[][], except: string[] = []) {
  const own = new Set(a.parts.filter((x) => ids.includes(x.id)).flatMap(S.pinPositions).map(key));
  const others = a.parts.filter((x) => !ids.includes(x.id)).flatMap(S.pinPositions);
  const wires = a.wires.filter((w) => !except.includes(w.id) && !own.has(key(w.points[0])) && !own.has(key(w.points.at(-1)!)));
  const on = (q: Pt, pts: Pt[]) => pts.some((r, i) => i > 0 && onSegment(q, pts[i - 1], r));
  return (
    pins.some((q) => others.some((o) => key(o) === key(q)) || wires.some((w) => on(q, w.points))) ||
    moved.some((m) => others.some((o) => on(o, m)) || wires.some((w) => w.points.some((q) => on(q, m)) || m.some((q) => on(q, w.points))))
  );
}
function dropped(a: Circuit, ids: string[], d: Pt, wires: string[] = []) {
  const by = (q: Pt) => ({ x: q.x + d.x, y: q.y + d.y });
  return onOther(a, ids, a.parts.filter((x) => ids.includes(x.id)).flatMap(S.pinPositions).map(by), a.wires.filter((w) => wires.includes(w.id)).map((w) => w.points.map(by)), wires);
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Counts what moves break, over all examples. `each` lists the moves of one circuit. */
function sweep(each: (c: Circuit) => Iterable<[string, string[], () => Circuit | null]>) {
  const n = { moves: 0, skipped: 0, shorts: 0, opens: 0, probes: 0 };
  const bad: string[] = [];
  for (const ex of EXAMPLES) {
    const c = ex.build();
    for (const [what, ids, move] of each(c)) {
      const out = move();
      if (!out) {
        n.skipped++;
        continue;
      }
      n.moves++;
      const r = compare(c, out, ids);
      for (const k of ["shorts", "opens", "probes"] as const) if (r[k]) n[k]++;
      if (r.shorts || r.opens || r.probes) bad.push(`${ex.id} ${what}: ${JSON.stringify(r)}`);
    }
  }
  if (process.env.SWEEP) console.log(JSON.stringify(n), "\n" + bad.slice(0, 40).join("\n"));
  return { ...n, bad };
}

describe("EE-11, EE-12, EE-15: a move keeps every connection", () => {
  it("dragging any part of any example, 20 and 40 units each way", () => {
    const r = sweep(function* (c) {
      for (const p of c.parts)
        for (const step of [20, 40])
          for (const [x, y] of DIRS) {
            const d = { x: x * step, y: y * step };
            if (p.type !== "note") yield [`${p.name} ${d.x},${d.y}`, [p.id], () => (dropped(c, [p.id], d) ? null : drag(c, [p.id], d))];
          }
    });
    expect(r.moves).toBeGreaterThan(3000);
    expect(r.bad).toEqual([]);
  }, 120_000);

  it("putting a part on another pin or wire disconnects nothing", () => {
    const r = sweep(function* (c) {
      for (const p of c.parts)
        for (const step of [20, 40])
          for (const [x, y] of DIRS) {
            const d = { x: x * step, y: y * step };
            if (p.type !== "note") yield [`${p.name} ${d.x},${d.y}`, [p.id], () => (dropped(c, [p.id], d) ? drag(c, [p.id], d) : null)];
          }
    });
    expect(r.moves).toBeGreaterThan(300);
    expect(r.opens).toBe(0);
  }, 120_000);

  it("dragging two neighbouring parts together, with and without the wires between them", () => {
    const r = sweep(function* (c) {
      const parts = c.parts.filter((p) => p.type !== "note");
      for (let i = 1; i < parts.length; i++)
        for (const [x, y] of DIRS) {
          const d = { x: x * 20, y: y * 20 };
          const ids = [parts[i - 1].id, parts[i].id];
          const pins = new Set(c.parts.filter((p) => ids.includes(p.id)).flatMap(S.pinPositions).map(key));
          const wires = c.wires.filter((w) => pins.has(key(w.points[0])) || pins.has(key(w.points.at(-1)!))).map((w) => w.id);
          yield [`${parts[i - 1].name}+${parts[i].name} ${d.x},${d.y}`, ids, () => (dropped(c, ids, d) ? null : drag(c, ids, d))];
          yield [`${parts[i - 1].name}+${parts[i].name} +wires ${d.x},${d.y}`, ids, () => (dropped(c, ids, d, wires) ? null : drag(c, ids, d, wires))];
        }
    });
    expect(r.bad).toEqual([]);
  }, 120_000);

  it("rotating and mirroring any part of any example", () => {
    const r = sweep(function* (c) {
      for (const p of c.parts)
        if (p.type !== "note")
          for (const turn of ["rotateSelection", "mirrorSelection"] as const)
            yield [`${p.name} ${turn}`, [p.id], () => {
              S.useStore.setState({ circuit: c, selParts: [p.id], selWires: [], tool: { kind: "select" } });
              S.useStore.getState()[turn]();
              const out = S.useStore.getState().circuit;
              return onOther(c, [p.id], S.pinPositions(out.parts.find((x) => x.id === p.id)!), []) ? null : out;
            }];
    });
    expect(r.bad).toEqual([]);
  }, 120_000);
});

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
const named = (c: Circuit, name: string) => c.parts.find((p) => p.name === name)!;
const nets = (c: Circuit, name: string) => extractNets(c).pinNets.get(named(c, name).id)!;
const same = { shorts: 0, opens: 0, probes: 0 };

describe("the engineer's own cases", () => {
  it("EE-11: moving the rectifier's probe leaves every wire alone", () => {
    const c = example("rectifier");
    const out = drag(c, [named(c, "out").id], { x: 10, y: -10 });
    expect(out.wires).toEqual(c.wires);
  });

  it("EE-11: a probe at the end of its own wire still takes that wire along", () => {
    const b = new CircuitBuilder("t");
    const r = b.add("resistor", 100, 100);
    const p = b.add("vprobe", 200, 100);
    b.c.wires.push({ id: "w", points: [b.pin([r, 1]), S.pinPositions(b.c.parts[1])[0]] });
    const out = drag(b.c, [p], { x: 0, y: -30 });
    expect(extractNets(out).pinNets.get(p)![0]).toBe(extractNets(out).pinNets.get(r)![1]);
  });

  it("EE-12: the regulators' battery isn't shorted by moving U1", () => {
    const c = example("regulators");
    const u1 = named(c, "U1").id;
    const out = drag(c, [u1], { x: 40, y: 0 });
    expect(nets(out, "BT1")[0]).not.toBe("0");
    expect(compare(c, out, [u1])).toEqual(same);
  });

  it("EE-15: the feedback resistor stays on the wire Rin's move shortens", () => {
    const c = example("opamp-inverting");
    for (const x of [10, 20, 30]) {
      const out = drag(c, [named(c, "Rin").id], { x, y: 0 });
      expect(nets(out, "Rf")).toContain(nets(out, "Rin")[1]);
      expect(compare(c, out, [])).toEqual(same);
    }
  });

  it("EE-13: a probe on a part's pin goes along when the part moves or turns", () => {
    const b = new CircuitBuilder("t");
    const c1 = b.add("capacitor", 200, 200);
    const top = b.pin([c1, 0]);
    const p = b.add("vprobe", 0, 0);
    const probe = b.c.parts[1];
    const tip = S.pinPositions(probe)[0];
    probe.x += top.x - tip.x;
    probe.y += top.y - tip.y;
    const on = (c: Circuit) => extractNets(c).pinNets.get(p)![0] === extractNets(c).pinNets.get(c1)![0];
    expect(on(b.c)).toBe(true);
    expect(on(drag(b.c, [c1], { x: 20, y: 0 }))).toBe(true);
    S.useStore.setState({ circuit: b.c, selParts: [c1], selWires: [], tool: { kind: "select" }, past: [] });
    S.useStore.getState().rotateSelection();
    expect(on(S.useStore.getState().circuit)).toBe(true);
    // one undo step, which puts the probe back too
    expect(S.useStore.getState().past).toHaveLength(1);
    S.useStore.getState().undo();
    expect(S.useStore.getState().circuit).toEqual(b.c);
  });

  it("EE-13: a probe on nothing is reported, one on a part isn't", () => {
    const c = example("rc-lowpass");
    const probeWarnings = (x: Circuit) => generateNetlist(x, { analysis: "main" }).warnings.filter((w) => /^Probe/.test(w));
    expect(probeWarnings(c)).toEqual([]);
    const off = structuredClone(c);
    named(off, "out").y -= 500;
    expect(probeWarnings(off)).toEqual([expect.stringContaining("“out”")]);
  });

  it("EE-14: R1 of the BJT amplifier stays on VCC, whichever of the two moves", () => {
    const c = example("bjt-amp");
    const r1 = named(c, "R1");
    const label = c.parts.find((p) => p.type === "label" && key(S.pinPositions(p)[0]) === key(S.pinPositions(r1)[0]))!;
    for (const [x, y] of DIRS) {
      const d = { x: x * 20, y: y * 20 };
      expect(nets(drag(c, [r1.id], d), "R1")[0]).toBe("vcc");
      const out = drag(c, [label.id], d);
      expect(nets(out, "R1")[0]).toBe("vcc");
      expect(compare(c, out, [])).toEqual(same);
    }
  });

  it("EE-14: two parts pin to pin get a wire between them when one moves", () => {
    const b = new CircuitBuilder("t");
    const r1 = b.add("resistor", 100, 100);
    const w = S.pinPositions(b.c.parts[0]);
    const r2 = b.add("resistor", 100 + w[1].x - w[0].x, 100);
    const out = drag(b.c, [r2], { x: 40, y: 20 });
    const n = extractNets(out).pinNets;
    expect(n.get(r1)![1]).toBe(n.get(r2)![0]);
    expect(out.wires).toHaveLength(1);
    // back where it started: nothing to add
    expect(drag(b.c, [r2], { x: 0, y: 0 }).wires).toEqual([]);
  });

  it("a pin put on another pin or wire still joins it, and nothing else changes", () => {
    const b = new CircuitBuilder("t");
    const r1 = b.add("resistor", 100, 100);
    const r2 = b.add("resistor", 300, 100);
    const r3 = b.add("resistor", 300, 200);
    b.c.wires.push({ id: "w", points: [b.pin([r2, 1]), { x: 400, y: 100 }, { x: 400, y: 200 }, b.pin([r3, 1])] });
    const onPin = drag(b.c, [r1], { x: b.pin([r2, 0]).x - b.pin([r1, 1]).x, y: 0 });
    let n = extractNets(onPin).pinNets;
    expect(n.get(r1)![1]).toBe(n.get(r2)![0]);
    expect(n.get(r1)![0]).not.toBe(n.get(r1)![1]);
    const onWire = drag(b.c, [r1], { x: 400 - b.pin([r1, 0]).x, y: 50 });
    n = extractNets(onWire).pinNets;
    expect(n.get(r1)![0]).toBe(n.get(r2)![1]);
    expect(onWire.wires).toEqual(b.c.wires);
  });

  it("with no way through, the connection is left open and reported, never shorted", () => {
    const b = new CircuitBuilder("t");
    const r = b.add("resistor", 100, 100);
    const g = b.add("resistor", 400, 100);
    const at = b.pin([g, 0]);
    b.c.wires.push({ id: "w", points: [b.pin([r, 1]), at] });
    // a wall of other wires' ends around where R1 goes
    const to = { x: b.pin([r, 1]).x, y: 400 };
    let i = 0;
    for (let x = -40; x <= 40; x += 10)
      for (let y = -40; y <= 40; y += 10) {
        const q = { x: to.x + x, y: to.y + y };
        if (Math.max(Math.abs(x), Math.abs(y)) === 40) b.c.wires.push({ id: `x${i++}`, points: [q, { x: q.x + Math.sign(x) * 10, y: q.y + (Math.abs(x) === 40 ? 0 : Math.sign(y) * 10) }] });
      }
    const c = b.c;
    const out = structuredClone(c);
    const before = new Map([[r, S.pinPositions(out.parts[0])]]);
    out.parts[0].y += 300;
    expect(S.reattachWires(out, before, new Set(), { x: 0, y: 300 })).toBe(false);
    const n = extractNets(out);
    const wall = new Set(Array.from({ length: i }, (_, k) => n.wireNets.get(`x${k}`)));
    expect(wall.has(n.pinNets.get(r)![1])).toBe(false);
    expect(wall.has(n.pinNets.get(g)![0])).toBe(false);
  });
});

describe("EE-16: traces belong to signals, not to node numbers", () => {
  let R: typeof import("../src/sim/runner");
  beforeAll(async () => {
    R = await import("../src/sim/runner");
  });
  const traces = () => S.useStore.getState().traces;
  /** What the plot does when this circuit's run comes in. */
  function ran(c: Circuit, only = (_: string) => true) {
    const nl = generateNetlist(c, { analysis: "main" });
    const names = [...new Set([...nl.nets.pinNets.values()].flat())].filter((n) => n !== "0").map((n) => `v(${n.toLowerCase()})`).filter(only);
    R.updateTraces({ ok: true, kind: "tran", plotName: "", complex: false, points: 1, errors: [], warnings: [], ms: 1, vectors: names.map((name) => ({ name, type: "voltage", re: [0] })) } as never, nl, c);
    return (part: string, pin = 0) => traces()[`v(${nl.nets.pinNets.get(named(c, part).id)![pin].toLowerCase()})`];
  }

  it("a probe added last to a plotted circuit is plotted", () => {
    const full = example("rc-lowpass");
    const bare = { ...full, parts: full.parts.filter((p) => p.type !== "vprobe") };
    S.useStore.setState({ traces: {} });
    ran(bare);
    // the user unticks everything but the input
    const input = extractNets(bare).pinNets.get(named(bare, "R1").id)![0].toLowerCase();
    S.useStore.setState({ traces: Object.fromEntries(Object.entries(traces()).map(([k, t]) => [k, { ...t, visible: k === `v(${input})` }])) });
    const one = { ...full, parts: full.parts.filter((p) => p.type !== "vprobe" || p.name === "out") };
    expect(ran(one)("out").visible).toBe(true);
    // unticked by the user, it stays off
    const vec = Object.keys(traces()).find((k) => traces()[k] === ran(one)("out"))!;
    S.useStore.setState({ traces: { ...traces(), [vec]: { ...traces()[vec], visible: false } } });
    expect(ran(one)("out").visible).toBe(false);
  });

  it("each signal keeps its colour and tick when an edit renumbers the nodes", () => {
    const c = example("bjt-amp");
    S.useStore.setState({ traces: {} });
    let t = ran(c);
    const [a, b, e] = [t("in").color, t("out").color, t("Q1", 2)];
    expect([t("in").visible, t("out").visible, e.visible]).toEqual([true, true, false]);
    // a part put first in the list, on nets of its own, moves every number on by two
    const r = new CircuitBuilder("t");
    r.add("resistor", -500, -500, { name: "R99" });
    const more: Circuit = { ...c, parts: [...r.c.parts, ...c.parts] };
    expect(nets(more, "out")).not.toEqual(nets(c, "out"));
    t = ran(more);
    expect([t("in").color, t("out").color]).toEqual([a, b]);
    expect([t("in").visible, t("out").visible]).toEqual([true, true]);
    expect(t("Q1", 2)).toEqual(e);
    // and back, as undo does
    t = ran(c);
    expect([t("in").color, t("out").color, t("Q1", 2)]).toEqual([a, b, e]);
  });

  it("a net keeps its trace when it is given a name", () => {
    const c = example("bjt-amp");
    S.useStore.setState({ traces: {} });
    const e = ran(c)("Q1", 1);
    const at = S.pinPositions(named(c, "Q1"))[1];
    const b = new CircuitBuilder("t");
    b.add("label", at.x, at.y, { params: { net: "base" } });
    const label = b.c.parts[0];
    const tip = S.pinPositions(label)[0];
    const out: Circuit = { ...c, parts: [...c.parts, { ...label, x: label.x + at.x - tip.x, y: label.y + at.y - tip.y }] };
    ran(out);
    expect(traces()["v(base)"]).toEqual(e);
  });
});

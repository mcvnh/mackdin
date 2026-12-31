/** Findings of docs/ee-feedback-2026-12-22.md (round 3), each as a regression test. */
import { beforeAll, describe, expect, it } from "vitest";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { kicadNetlist } from "../src/model/kicad";
import { generateNetlist } from "../src/model/netlist";
import { extractNets } from "../src/model/nets";
import { overloadOf, overloads, stressOverload } from "../src/model/power";
import type { Circuit, PartInstance, Pt } from "../src/model/types";
import { runNetlist } from "../src/sim/engine";
import { settledWindow, tranOverloads, tranStats } from "../src/sim/tranStats";

// the store wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
let S: typeof import("../src/store/store");
let mainOptions: typeof import("../src/sim/runner").mainOptions;
beforeAll(async () => {
  S = await import("../src/store/store");
  ({ mainOptions } = await import("../src/sim/runner"));
});
const st = () => S.useStore.getState();
const open = (c: Circuit) => S.useStore.setState({ circuit: c, selParts: [], selWires: [], clipboard: null, viewing: null, tool: { kind: "select" }, past: [] });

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
async function tran(c: Circuit) {
  const nl = generateNetlist(c, mainOptions(c));
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join()).toBe(true);
  const stats = tranStats(r, nl, c)!;
  const id = (name: string) => c.parts.find((p) => p.name === name)!.id;
  return { of: (name: string) => stats.parts.get(id(name))!, over: (name: string) => tranOverloads(c, stats).get(id(name))?.message };
}

/** The pins ("id:index") each pin is joined to by drawing alone: labels and grounds don't join by name here. */
function joined(c: Circuit): Map<string, Set<string>> {
  const bare = { ...c, parts: c.parts.map((p) => (["label", "ground", "port"].includes(p.type) ? { ...p, type: "vprobe" } : p)) };
  // a one-pin part's pin may sit elsewhere on a probe: give each part its own pins
  const at = new Map(c.parts.map((p) => [p.id, S.pinPositions(p)]));
  const nets = extractNets(bare, (p) => at.get(p.id)!).pinNets;
  const on = new Map<string, Set<string>>();
  for (const [id, ns] of nets) ns.forEach((n, i) => on.set(n, (on.get(n) ?? new Set()).add(`${id}:${i}`)));
  return new Map([...on.values()].flatMap((s) => [...s].map((k) => [k, s] as const)));
}

/** Duplicates the selection and lists what is wrong with the result. */
function duplicateBreaks(c: Circuit, parts: string[], wires: string[] = []): string[] {
  open(c);
  st().set({ selParts: parts, selWires: wires });
  st().duplicate();
  const out = st().circuit;
  const old = new Set(c.parts.map((p) => p.id));
  const [was, is] = [joined(c), joined(out)];
  const bad: string[] = [];
  for (const [k, s] of is) {
    const mine = old.has(k.split(":")[0]);
    if ([...s].some((q) => old.has(q.split(":")[0]) !== mine)) bad.push(`${k} joins the copy to the original`);
    if (mine && [...s].sort().join() !== [...was.get(k)!].sort().join()) bad.push(`${k} changed`);
  }
  if (out.wires.slice(0, c.wires.length).some((w, i) => w !== c.wires[i])) bad.push("a wire changed");
  return bad;
}

describe("EE-17: a copy joins nothing on the board", () => {
  it("duplicating any part, any neighbouring pair, and the whole of any example", () => {
    let n = 0;
    const bad: string[] = [];
    for (const ex of EXAMPLES) {
      const c = ex.build();
      const all = c.parts.map((p) => p.id);
      const sets = [...all.map((id) => [id]), ...all.slice(1).map((id, i) => [all[i], id])];
      for (const ids of sets) {
        n++;
        bad.push(...duplicateBreaks(c, ids).map((b) => `${ex.id} ${ids}: ${b}`));
      }
      bad.push(...duplicateBreaks(c, all, c.wires.map((w) => w.id)).map((b) => `${ex.id} whole: ${b}`));
    }
    expect(n).toBeGreaterThan(500);
    expect(bad).toEqual([]);
  }, 120_000);

  it("keeps the connections inside what is copied, however often it is pasted", () => {
    for (const ex of EXAMPLES) {
      const c = ex.build();
      // a circuit has one programmable board, so its copy comes without (tests/esp32.test.ts)
      if (c.parts.some((p) => p.type === "esp32")) continue;
      open(c);
      st().set({ selParts: c.parts.map((p) => p.id), selWires: c.wires.map((w) => w.id) });
      st().copy();
      for (let k = 1; k <= 3; k++) {
        st().paste();
        const parts = st().circuit.parts;
        const copy = { ...c, parts: parts.slice(k * c.parts.length), wires: st().circuit.wires.slice(k * c.wires.length) };
        const index = (x: Circuit) => {
          const nth = new Map(x.parts.map((p, i) => [p.id, i]));
          return [...joined(x)].map(([key, s]) => [key, s].flat().map((q) => (typeof q === "string" ? q.replace(/^[^:]+/, (id) => String(nth.get(id))) : [...q].map((r) => r.replace(/^[^:]+/, (id) => String(nth.get(id)))).sort().join())).join("=")).sort();
        };
        expect(index(copy), `${ex.id} paste ${k}`).toEqual(index(c));
      }
    }
  }, 120_000);

  /** The engineer's relay driver: a coil and its diode, with wires where a copy 40 units away used to land. */
  const relay = () => {
    const b = new CircuitBuilder("relay");
    const v = b.add("vdc", -100, 150);
    const k = b.add("relay_spst", 200, 60);
    const d = b.add("diode", 130, 60, { rot: 3 });
    const q = b.add("npn", 160, 170);
    const wire = (a: Pt, z: Pt, id: string) => b.c.wires.push({ id, points: a.x === z.x || a.y === z.y ? [a, z] : [a, { x: z.x, y: a.y }, z] });
    wire(b.pin([v, 0]), b.pin([k, 0]), "w1");
    wire(b.pin([d, 1]), b.pin([k, 0]), "w2");
    wire(b.pin([d, 0]), b.pin([k, 1]), "w3");
    wire(b.pin([k, 1]), b.pin([q, 0]), "w4");
    return { c: b.c, k, d };
  };

  it("the relay and its diode: separate at once, and after the copy is dragged away", () => {
    const { c, k, d } = relay();
    expect(duplicateBreaks(c, [k, d])).toEqual([]);
    expect(duplicateBreaks(c, [k])).toEqual([]);
    expect(duplicateBreaks(c, [d])).toEqual([]);
    duplicateBreaks(c, [k, d]);
    const { circuit, selParts, selWires } = st();
    const moved = structuredClone(circuit);
    const before = new Map(moved.parts.filter((p) => selParts.includes(p.id)).map((p) => [p.id, S.pinPositions(p)]));
    for (const p of moved.parts) if (before.has(p.id)) p.y += 400;
    for (const w of moved.wires) if (selWires.includes(w.id)) w.points = w.points.map((q) => ({ x: q.x, y: q.y + 400 }));
    expect(S.reattachWires(moved, before, new Set(selWires), { x: 0, y: 400 })).toBe(true);
    expect(moved.wires).toHaveLength(circuit.wires.length);
    expect(moved.wires.slice(0, c.wires.length)).toEqual(c.wires);
  });

  it("with no room nearby, the copy goes beside the circuit", () => {
    const b = new CircuitBuilder("t");
    const r = b.add("resistor", 0, 0);
    // a mesh of long wires over every place nearby
    for (let y = -600; y <= 600; y += 10) if (y) b.c.wires.push({ id: `h${y}`, points: [{ x: -600, y }, { x: 600, y }] });
    b.c.wires.push({ id: "l", points: [{ x: -600, y: 0 }, { x: -100, y: 0 }] }, { id: "r", points: [{ x: 100, y: 0 }, { x: 600, y: 0 }] });
    b.c.wires.push({ id: "m", points: [{ x: 40, y: 0 }, { x: 100, y: 0 }] }, { id: "n", points: [{ x: -100, y: 0 }, { x: -40, y: 0 }] });
    expect(duplicateBreaks(b.c, [r])).toEqual([]);
    expect(st().circuit.parts[1].x).toBeGreaterThan(600);
    expect(st().toast).toMatch(/right of the circuit/);
  });

  it("a copy with room keeps the usual place, 40 down and to the right", () => {
    const b = new CircuitBuilder("t");
    const r = b.add("resistor", 0, 0);
    duplicateBreaks(b.c, [r]);
    expect([st().circuit.parts[1].x, st().circuit.parts[1].y]).toEqual([40, 40]);
  });
});

describe("EE-19: a short run is judged on a whole period", () => {
  it("0 to 12 V, half the time, into 100 Ω: 720 mW and a warning after 1, 1.5, 2 and 2.5 periods", async () => {
    for (const stop of ["1m", "1.5m", "2m", "2.5m"]) {
      const { of, over } = await tran(
        board(
          [
            { type: "vpulse", name: "V1", nets: ["a", "0"], params: { v1: "0", v2: "12", delay: "0", width: "0.5m", period: "1m" } },
            { type: "resistor", name: "R1", nets: ["a", "0"], params: { R: "100" } },
          ],
          stop,
        ),
      );
      // 12² / 100 × 0.5
      expect(Math.abs(of("R1").pAvg! / 0.72 - 1), stop).toBeLessThan(0.01);
      expect(over("R1"), stop).toMatch(/250 mW rating/);
      // one period is the whole run: there is no start-up left out of it
      expect(over("R1"), stop).toMatch(stop === "1m" ? /over the whole run, 0 s–1 ms/ : /once settled/);
    }
  });

  const x = Array.from({ length: 101 }, (_, k) => k * 1e-4); // 0 to 10 ms
  const window = (...list: [string, Record<string, string>][]) =>
    settledWindow(x, board(list.map(([type, params], i) => ({ type, name: `S${i}`, nets: [`n${i}`, "0"], params })), "10m")).map((t) => +(t * 1e3).toFixed(4));
  it("takes the last whole period when one fits, and the second half when none does", () => {
    expect(window(["vpulse", { period: "10m" }])).toEqual([0, 10]);
    expect(window(["vpulse", { period: "7m" }])).toEqual([3, 10]);
    expect(window(["vsin", { freq: "125" }])).toEqual([2, 10]);
    expect(window(["vpulse", { period: "7m", delay: "3m" }])).toEqual([3, 10]);
    // not a whole period after its delay
    expect(window(["vpulse", { period: "7m", delay: "4m" }])).toEqual([5, 10]);
    expect(window(["vpulse", { period: "11m" }])).toEqual([5, 10]);
  });
  it("the slowest source that completes a period decides, with the others in whole cycles when that fits", () => {
    expect(window(["vpulse", { period: "8m" }], ["vsin", { freq: "1k" }])).toEqual([2, 10]);
    expect(window(["vpulse", { period: "6m" }], ["vpulse", { period: "4.5m" }])).toEqual([4, 10]);
    expect(window(["vpulse", { period: "6m" }], ["vpulse", { period: "4m" }])).toEqual([4, 10]);
  });
});

describe("EE-18, EE-20: transistors have voltage and current limits", () => {
  /** Job 3: 12 V, a 400 Ω coil with 0.5 H, a 2N3904 driven at 5 V through 4.7 kΩ, 50 ms on in 100 ms. */
  const relay = (diode: boolean, model = "Q2N3904") =>
    board(
      [
        { type: "vdc", name: "V1", nets: ["vcc", "0"], params: { V: "12" } },
        { type: "vpulse", name: "V2", nets: ["drv", "0"], params: { v1: "0", v2: "5", delay: "0", width: "50m", period: "100m" } },
        { type: "resistor", name: "R1", nets: ["drv", "b"], params: { R: "4.7k" } },
        { type: "resistor", name: "R2", nets: ["b", "0"], params: { R: "10k" } },
        { type: "npn", name: "Q1", nets: ["c", "b", "0"], params: { model } },
        { type: "inductor", name: "L1", nets: ["vcc", "x"], params: { L: "0.5" } },
        { type: "resistor", name: "Rk", nets: ["x", "c"], params: { R: "400", prated: "1" } },
        ...(diode ? [{ type: "diode", name: "D1", nets: ["c", "vcc"], params: { model: "D1N4148" } }] : []),
      ],
      "100m",
      "20u",
    );
  it("a relay driver without a flyback diode warns, and with one doesn't", async () => {
    expect((await tran(relay(false))).over("Q1")).toMatch(/^Q1 has .*V between its collector and emitter, over 40 V: the 2N3904 is rated for 40 V.*flyback diode/);
    const { of, over } = await tran(relay(true));
    // 12 V and the diode's drop
    expect(of("Q1").stress![0].max).toBeCloseTo(12.75, 1);
    expect(over("Q1")).toBeUndefined();
    // a model with no datasheet has no limit
    expect((await tran(relay(false, "QNPN"))).over("Q1")).toBeUndefined();
  });

  /** A 12 V 5 W lamp on the collector, the base from 5 V through 330 Ω. */
  const lamp = (model: string) =>
    board(
      [
        { type: "vdc", name: "V1", nets: ["vcc", "0"], params: { V: "12" } },
        { type: "vdc", name: "V2", nets: ["drv", "0"], params: { V: "5" } },
        { type: "resistor", name: "R1", nets: ["drv", "b"], params: { R: "330" } },
        { type: "lamp", name: "LA1", nets: ["vcc", "c"], params: { V: "12", P: "5" } },
        { type: "npn", name: "Q1", nets: ["c", "b", "0"], params: { model } },
      ],
      "10m",
    );
  it("a 5 W lamp is too much for a 2N3904, not for a 2N2222", async () => {
    // 12 V / 28.8 Ω less the transistor's drop: just under 0.42 A
    const { of, over } = await tran(lamp("Q2N3904"));
    expect(of("Q1").iPeak!).toBeGreaterThan(0.38);
    expect(of("Q1").iPeak!).toBeLessThan(0.417);
    expect(over("Q1")).toMatch(/Q1's collector carries \d+ mA, over the 200 mA a 2N3904 is rated for/);
    expect((await tran(lamp("Q2N2222"))).over("Q1") ?? "").not.toMatch(/collector carries/);
    expect((await tran(lamp("QNPN"))).over("Q1") ?? "").not.toMatch(/collector carries/);
  });

  it("a MOSFET is judged on its RMS drain current", async () => {
    // 5 V into 10 Ω and the 2N7000's few ohms, gate at 10 V
    const fet = (model: string, width: string, r: string) =>
      board(
        [
          { type: "vdc", name: "V1", nets: ["vdd", "0"], params: { V: "5" } },
          { type: "vpulse", name: "V2", nets: ["g", "0"], params: { v1: "0", v2: "10", delay: "0", width, period: "1m" } },
          { type: "resistor", name: "R1", nets: ["vdd", "d"], params: { R: r, prated: "100" } },
          { type: "nmos", name: "M1", nets: ["d", "g", "0"], params: { model } },
        ],
        "4m",
        "1u",
      );
    const long = await tran(fet("M2N7000", "0.9m", "10"));
    expect(long.over("M1")).toMatch(/M1's drain carries \d+ mA, over the 200 mA a 2N7000 is rated for/);
    const short = await tran(fet("M2N7000", "0.05m", "10"));
    expect(short.of("M1").iPeak!).toBeGreaterThan(0.25);
    expect(short.over("M1") ?? "").not.toMatch(/drain/);
    const big = await tran(fet("IRLZ44N", "0.5m", "1"));
    // 5 A for half the time: 3.5 A RMS
    expect(big.of("M1").iRms!).toBeGreaterThan(3.3);
    expect(big.of("M1").iRms!).toBeLessThan(3.6);
    expect(big.over("M1")).toBeUndefined();
  });

  it("the same live, both polarities, and only for models with a datasheet", () => {
    const q = (type: string, model: string) => ({ id: "q", type, name: "Q1", x: 0, y: 0, rot: 0, mirror: false, params: { model } }) as PartInstance;
    for (const [type, model, i, name] of [["npn", "Q2N3904", 0.2, "a 2N3904"], ["pnp", "Q2N3906", 0.2, "a 2N3906"], ["npn", "Q2N2222", 0.6, "a 2N2222"], ["nmos", "M2N7000", 0.2, "a 2N7000"], ["pmos", "MBS250", 0.18, "a BS250"], ["nmos", "IRLZ44N", 47, "an IRLZ44N"], ["pmos", "AO3401A", 4, "an AO3401A"]] as const) {
      for (const sign of [1, -1]) {
        expect(overloadOf(q(type, model), 0, sign * i * 1.01)?.message, model).toContain(name);
        expect(overloadOf(q(type, model), 0, sign * i * 0.99), model).toBeNull();
      }
    }
    for (const [type, model] of [["npn", "QNPN"], ["pnp", "QPNP"], ["nmos", "MNMOS"], ["nmos", "N90"], ["pmos", "MPMOS"], ["npn", "MYBJT"]]) {
      expect(overloadOf(q(type, model), 0, 100), model).toBeNull();
      expect(stressOverload(q(type, model), [{ max: 5000, min: 0 }]), model).toBeNull();
    }
    const b = board([{ type: "pnp", name: "Q1", nets: ["0", "b", "e"], params: { model: "Q2N3906" } }], "1m");
    const id = b.parts.find((p) => p.name === "Q1")!.id;
    expect(overloads(b, { nodeV: { e: 45, b: 44.3 }, partI: {} }).get(id)?.message).toMatch(/45 V between its collector and emitter/);
    expect(overloads(b, { nodeV: { e: 35, b: 34.3 }, partI: {} }).get(id)).toBeUndefined();
  });

  it("no example's run gives a warning about a transistor", async () => {
    for (const ex of EXAMPLES) {
      const c = ex.build();
      if (c.analysis.kind !== "tran" || !c.parts.some((p) => /^(npn|pnp|nmos|pmos)$/.test(p.type))) continue;
      const { over } = await tran(c);
      for (const p of c.parts) if (/^(npn|pnp|nmos|pmos)$/.test(p.type)) expect(over(p.name), ex.id).toBeUndefined();
    }
  }, 60_000);
});

describe("EE-24: a large inductor on the board", () => {
  const out = (L: string, irated = "") =>
    kicadNetlist(
      board(
        [
          { type: "inductor", name: "L1", nets: ["a", "b"], params: { L, irated } },
          { type: "resistor", name: "R1", nets: ["a", "b"], params: { R: "4.7k" } },
        ],
        "1m",
      ),
    );
  it("has its unit in the netlist, as in the parts list", () => {
    const value = (r: ReturnType<typeof out>, ref: string) => new RegExp(`\\(comp \\(ref "${ref}"\\)\\s*\\(value "([^"]*)"\\)`).exec(r.text)![1];
    expect(value(out("0.5"), "L1")).toBe("500 mH");
    expect(value(out("10u"), "L1")).toBe("10 µH");
    expect(value(out("0.5", "2"), "L1")).toBe("500 mH 2 A");
    // resistors keep KiCad's short form
    expect(value(out("0.5"), "R1")).toBe("4.7k");
    expect(out("0.5").table.find((t) => t.ref === "L1")!.value).toBe("500 mH");
  });
  it("is in the list of parts to check above 10 mH, once", () => {
    const about = (r: ReturnType<typeof out>) => r.warnings.filter((w) => /L1/.test(w));
    expect(about(out("0.5"))).toEqual([expect.stringMatching(/^No standard footprint fits an inductor over about 10 mH/)]);
    expect(about(out("0.5", "2"))).toEqual([expect.stringMatching(/^No standard footprint/)]);
    expect(about(out("10m"))).toEqual([]);
    expect(about(out("100u", "2"))).toEqual([expect.stringMatching(/sized by its current alone/)]);
  });
});

describe("EE-22: a drop that joins two nets says so", () => {
  const shift = (c: Circuit, ids: string[], d: Pt) => {
    const out = structuredClone(c);
    const before = new Map(out.parts.filter((p) => ids.includes(p.id)).map((p) => [p.id, S.pinPositions(p)]));
    for (const p of out.parts) if (ids.includes(p.id)) (p.x += d.x), (p.y += d.y);
    expect(S.reattachWires(out, before, new Set(), d)).toBe(true);
    return S.joinMessage(c, out, ids);
  };
  /** Q1's collector goes to R1; 40 above it passes a wire from V1 to R2. R3 and the label are on their own. */
  const make = () => {
    const b = new CircuitBuilder("t");
    const q = b.add("npn", 0, 100);
    const c = b.pin([q, 0]);
    const r1 = b.add("resistor", 200, 200);
    b.c.wires.push({ id: "c", points: [c, { x: 100, y: c.y }, { x: 100, y: 200 }, b.pin([r1, 0])] });
    const v = b.add("vdc", -200, 100);
    const r2 = b.add("resistor", 300, c.y - 40);
    const plus = b.pin([v, 0]);
    b.c.wires.push({ id: "v", points: [plus, { x: plus.x, y: c.y - 40 }, b.pin([r2, 0])] });
    const r3 = b.add("resistor", 0, 400);
    const g = b.add("ground", 300, 500);
    return { c: b.c, q, r3, g, at: c };
  };

  it("names the pin that landed and one it is now joined to", () => {
    const { c, q } = make();
    expect(shift(c, [q], { x: 0, y: -40 })).toBe("Q1.C is now joined to V1.+. Undo to separate them.");
    expect(shift(c, [q], { x: 0, y: -20 })).toBeNull();
  });
  it("says nothing about a loose part or a ground put there on purpose", () => {
    const { c, r3, g, at } = make();
    const pin = S.pinPositions(c.parts.find((p) => p.id === r3)!)[0];
    expect(shift(c, [r3], { x: at.x - pin.x, y: at.y - pin.y })).toBeNull();
    const gnd = S.pinPositions(c.parts.find((p) => p.id === g)!)[0];
    expect(shift(c, [g], { x: at.x - gnd.x, y: at.y - gnd.y })).toBeNull();
  });
  it("shows it when a turn does the same", () => {
    const b = new CircuitBuilder("t");
    const r = b.add("resistor", 0, 0);
    const [p0, p1] = S.pinPositions(b.c.parts[0]);
    const half = (p1.x - p0.x) / 2;
    const [x, y, z] = [b.add("resistor", -200, 0), b.add("resistor", 200, 0), b.add("resistor", 300, -half)];
    const w = b.add("resistor", -300, -half);
    b.c.wires.push({ id: "1", points: [b.pin([x, 1]), p0] }, { id: "2", points: [p1, b.pin([y, 0])] }, { id: "3", points: [b.pin([w, 1]), b.pin([z, 0])] });
    open(b.c);
    st().set({ selParts: [r], toast: null });
    st().rotateSelection();
    expect(st().toast).toMatch(/^R1\.\S+ is now joined to R[45]\.\S+\. Undo to separate them\.$/);
  });
  it("over the examples, it speaks only when two nets became one", () => {
    let joins = 0;
    for (const ex of EXAMPLES) {
      const c = ex.build();
      for (const p of c.parts)
        for (const [x, y] of [[20, 0], [-20, 0], [0, 20], [0, -20]]) {
          if (p.type === "note") continue;
          const out = structuredClone(c);
          const before = new Map([[p.id, S.pinPositions(p)]]);
          const q = out.parts.find((o) => o.id === p.id)!;
          (q.x += x), (q.y += y);
          S.reattachWires(out, before, new Set(), { x, y });
          const msg = S.joinMessage(c, out, [p.id]);
          // when it does speak, two nets really became one
          const count = (k: Circuit) => new Set([...extractNets(k).pinNets.values()].flat()).size;
          if (msg) joins++, expect(count(out), `${ex.id} ${p.name} ${x},${y}`).toBeLessThan(count(c));
        }
    }
    expect(joins).toBeLessThan(100);
  }, 60_000);
});

describe("EE-25: deleting parts leaves no wire attached to nothing", () => {
  /** three resistors in a row, a wire between each two, and a branch from the first wire's middle to a fourth */
  const row = () => {
    const b = new CircuitBuilder("row");
    const [r1, r2, r3] = [0, 200, 400].map((x) => b.add("resistor", x, 0));
    const r4 = b.add("resistor", 100, 200);
    const [a, z] = [b.pin([r1, 1]), b.pin([r2, 0])];
    const mid = { x: 100, y: a.y };
    const end = b.pin([r4, 0]);
    b.c.wires.push({ id: "w12", points: [a, z] }, { id: "w23", points: [b.pin([r2, 1]), b.pin([r3, 0])] });
    b.c.wires.push({ id: "branch", points: [mid, { x: mid.x, y: 100 }, { x: end.x, y: 100 }, end] }, { id: "loose", points: [{ x: 0, y: 600 }, { x: 100, y: 600 }] });
    return { c: b.c, r1, r2, r3, r4 };
  };
  const after = (c: Circuit, parts: string[], wires: string[] = []) => {
    open(c);
    st().set({ selParts: parts, selWires: wires });
    st().deleteSelection();
    return st().circuit.wires.map((w) => w.id);
  };

  it("removes a wire once nothing is left on it, also through a branch, and undoes in one step", () => {
    const { c, r1, r2, r3, r4 } = row();
    expect(after(c, [r2, r3])).toEqual(["w12", "branch", "loose"]);
    expect(after(c, [r1, r2, r4])).toEqual(["w23", "loose"]);
    expect(st().past).toHaveLength(1);
    st().undo();
    expect(st().circuit).toEqual(c);
  });

  it("keeps a wire that still reaches a part, and those that a deleted wire or an earlier edit left loose", () => {
    const { c, r1, r2, r4 } = row();
    expect(after(c, [r2])).toEqual(["w12", "w23", "branch", "loose"]);
    // R4 still holds the branch, and the branch the wire
    expect(after(c, [r1, r2])).toEqual(["w12", "w23", "branch", "loose"]);
    expect(after(c, [], ["w23"])).toEqual(["w12", "branch", "loose"]);
    expect(after(c, [r1, r2, r4], ["branch"])).toEqual(["w23", "loose"]);
  });

  it("a copy whose parts are clicked and deleted leaves the original wires only", () => {
    for (const ex of EXAMPLES) {
      const c = ex.build();
      const ids = c.parts.filter((p) => p.type !== "note").map((p) => p.id);
      open(c);
      st().set({ selParts: ids, selWires: [] });
      st().duplicate();
      const copies = st().circuit.parts.filter((p) => !c.parts.some((q) => q.id === p.id)).map((p) => p.id);
      expect(after(st().circuit, copies), ex.id).toEqual(c.wires.map((w) => w.id));
    }
  });
});

describe("EE-21: moved wires stay tidy", () => {
  const drag = (c: Circuit, id: string, d: Pt) => {
    const out = structuredClone(c);
    const p = out.parts.find((x) => x.id === id)!;
    const before = new Map([[id, S.pinPositions(p)]]);
    p.x += d.x;
    p.y += d.y;
    S.reattachWires(out, before, new Set(), d);
    return out;
  };
  const length = (c: Circuit) => c.wires.reduce((n, w) => n + w.points.reduce((m, q, i) => (i ? m + Math.abs(q.x - w.points[i - 1].x) + Math.abs(q.y - w.points[i - 1].y) : 0), 0), 0);
  /** wires that pass the same point twice */
  const loops = (c: Circuit) =>
    c.wires.filter(({ points }) => {
      const seen = points.slice(1).flatMap((b, i) => {
        const a = points[i];
        const n = (Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / 10;
        return Array.from({ length: n }, (_, t) => `${a.x + ((b.x - a.x) * t) / n},${a.y + ((b.y - a.y) * t) / n}`);
      });
      seen.push(`${points.at(-1)!.x},${points.at(-1)!.y}`);
      return new Set(seen).size < seen.length;
    }).length;

  it("no wire of any example crosses or overlaps itself after a move, and moving back adds little", () => {
    let [was, back] = [0, 0];
    for (const ex of EXAMPLES) {
      const c = ex.build();
      expect(loops(c), ex.id).toBe(0);
      for (const p of c.parts)
        for (const step of [20, 40])
          for (const [x, y] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
            const out = drag(c, p.id, { x, y });
            expect(loops(out), `${ex.id} ${p.name} ${x},${y}`).toBe(0);
            // dropped on another part's pin it joins that, and stays joined when it goes back
            const joins = S.pinPositions({ ...p, x: p.x + x, y: p.y + y }).some((q) => c.parts.some((o) => o.id !== p.id && S.pinPositions(o).some((r) => r.x === q.x && r.y === q.y)));
            if (step === 20 || joins) continue;
            was += length(c);
            back += length(drag(out, p.id, { x: -x, y: -y }));
          }
    }
    expect(back / was).toBeLessThan(1.007);
  }, 120_000);

  it("loops don't build up over 30 moves in a row", () => {
    for (const ex of EXAMPLES) {
      let c = ex.build();
      const ids = c.parts.map((p) => p.id);
      for (let i = 0; i < 30; i++) c = drag(c, ids[(i * 7) % ids.length], [{ x: 20, y: 0 }, { x: 0, y: 20 }, { x: -20, y: 0 }, { x: 0, y: -20 }][i % 4]);
      expect(loops(c), ex.id).toBe(0);
    }
  }, 120_000);
});

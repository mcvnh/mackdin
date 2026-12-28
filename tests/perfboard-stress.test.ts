import { describe, expect, it } from "vitest";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import type { BoardLink, Circuit } from "../src/model/types";
import { checkBoard } from "../src/perfboard/check";
import { boardNetlist } from "../src/perfboard/parts";
import { boardOf } from "../src/perfboard/place";
import { routeRest } from "../src/perfboard/route";
import { boardHeat, linkAmps } from "../src/perfboard/stress";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { tranStats } from "../src/sim/tranStats";

Object.assign(globalThis, { window: globalThis, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
const { stressOf } = await import("../src/sim/useStress");

/** Two resistors across a 5 V supply. */
function loads(r1: string, r2: string) {
  const b = new CircuitBuilder("loads");
  const v = b.add("vdc", 0, 100, { params: { V: "5" } });
  const a = b.add("resistor", 100, 100, { rot: 1, params: { R: r1 } });
  const c = b.add("resistor", 200, 100, { rot: 1, params: { R: r2 } });
  const g = b.add("ground", 0, 200);
  b.wire([v, 0], [a, 0]);
  b.wire([a, 0], [c, 0]);
  b.wire([v, 1], [a, 1]);
  b.wire([a, 1], [c, 1]);
  b.wire([v, 1], [g, 0]);
  return structuredClone(b.c) as Circuit;
}
const stress = (c: Circuit, amps: Record<string, number>, watts: Record<string, number> = {}) => ({
  parts: new Map(c.parts.filter((p) => p.name in amps).map((p) => [p.id, { iRms: amps[p.name], pAvg: watts[p.name] }])),
  over: new Map(),
  from: "a test",
});

/** V1, R1 and R2 in a row, their + sides joined by two links. */
function inARow(c: Circuit, kind: BoardLink["kind"]) {
  const nl = boardNetlist(c);
  const key = (ref: string) => nl.parts.find((p) => p.ref === ref)!.key;
  const board = {
    cols: 20,
    rows: 10,
    places: { [key("V1")]: { x: 0, y: 0, rot: 1 as const }, [key("R1")]: { x: 4, y: 0, rot: 1 as const }, [key("R2")]: { x: 8, y: 0, rot: 1 as const } },
    links: kind === "trace" ? [{ id: "a", kind, points: [{ x: 0, y: 0 }, { x: 4, y: 0 }] }, { id: "b", kind, points: [{ x: 4, y: 0 }, { x: 8, y: 0 }] }] : [],
  };
  return { nl, board, check: checkBoard(nl, board) };
}

describe("current in the wiring", () => {
  it("adds up towards the supply", () => {
    const c = loads("5", "2.5");
    const { board, check } = inARow(c, "trace");
    const amps = linkAmps(c, board, check, stress(c, { V1: 3, R1: 1, R2: 2 }));
    expect(amps.get("a")).toBe(3);
    expect(amps.get("b")).toBe(2);
  });
  it("is still known with one unknown part, and not with two", () => {
    const c = loads("5", "2.5");
    const { board, check } = inARow(c, "trace");
    const one = linkAmps(c, board, check, stress(c, { R1: 1, R2: 2 }));
    expect([one.get("a"), one.get("b")]).toEqual([3, 2]);
    const two = linkAmps(c, board, check, stress(c, { R2: 2 }));
    expect([two.get("a"), two.get("b")]).toEqual([undefined, 2]);
  });
  it("warns above what solder takes, and about small resistors that get hot", () => {
    const c = loads("5", "2.5");
    const { nl, board, check } = inARow(c, "trace");
    const text = (amps: Record<string, number>, watts = {}) => boardHeat(c, nl, board, check, stress(c, amps, watts)).warnings.map((w) => w.text).join("\n");
    expect(text({ V1: 0.5, R1: 0.2, R2: 0.3 })).toBe("");
    expect(text({ V1: 3, R1: 1, R2: 2 })).toMatch(/traces A1 → E1, E1 → I1 may carry up to 3 A.*bare copper wire/);
    expect(text({ V1: 9, R1: 1, R2: 8 })).toMatch(/too much for a perfboard/);
    // 0.2 W: within a ¼ W part's rating, but it runs hot
    expect(text({ R1: 0.2 }, { R1: 0.2 })).toMatch(/R1 turns 200 mW into heat.*Use a 0.5 W one/);
    expect(text({ R1: 0.1 }, { R1: 0.1 })).toBe("");
  });
  it("says nothing without a simulation", () => {
    const c = loads("5", "2.5");
    const { nl, board, check } = inARow(c, "trace");
    expect(boardHeat(c, nl, board, check, { parts: new Map(), over: new Map(), from: null }).warnings).toEqual([]);
  });
});

it("goes by a real transient run", async () => {
  const c = EXAMPLES.find((e) => e.id === "555-blinker")!.build();
  const net = generateNetlist(c, mainOptions(c));
  const r = await runNetlist(net.text);
  const s = stressOf(c, tranStats(r, net, c), null);
  expect(s.from).toBe("the transient run");
  const nl = boardNetlist(c);
  const empty = boardOf(c);
  const board = { ...empty, links: routeRest(nl, empty).links };
  const check = checkBoard(nl, board);
  const amps = linkAmps(c, board, check, s);
  expect(amps.size).toBeGreaterThan(5);
  // a few milliamps through an LED: nothing to warn about
  expect(Math.max(...amps.values())).toBeLessThan(0.1);
  expect(boardHeat(c, nl, board, check, s).warnings).toEqual([]);
}, 30_000);

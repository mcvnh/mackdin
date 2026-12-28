import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { DEFAULT_TOLERANCE } from "../src/model/types";
import { checkBoard } from "../src/perfboard/check";
import { boardNetlist } from "../src/perfboard/parts";
import { boardOf } from "../src/perfboard/place";
import { routeRest } from "../src/perfboard/route";

// the store and the runner expect a browser
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
const { buildSteps } = await import("../src/perfboard/output");
const { sameElectrics } = await import("../src/sim/runner");

const c = EXAMPLES.find((e) => e.id === "555-blinker")!.build();
const nl = boardNetlist(c);
const empty = boardOf(c);
const board = { ...empty, links: routeRest(nl, empty).links };
const groups = buildSteps(board, checkBoard(nl, board));
const steps = groups.flatMap((g) => g.steps);
const how = (ref: string) => steps.find((s) => s.what.startsWith(`${ref} `))!.how;

describe("the build checklist", () => {
  it("has a step for every part, trace and jumper", () => {
    expect(steps).toHaveLength(nl.parts.length + board.links.length);
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
  });
  it("solders low parts before tall ones", () => {
    const parts = groups.find((g) => g.title.startsWith("Parts"))!.steps.map((s) => s.what.split(" ")[0]);
    expect(parts.indexOf("R1")).toBeLessThan(parts.indexOf("U1"));
    expect(parts.indexOf("U1")).toBeLessThan(parts.indexOf("D1"));
  });
  it("says which way round a part goes", () => {
    expect(how("D1")).toMatch(/^cathode \(short lead, flat side\) in [A-Z]+\d+, anode in [A-Z]+\d+$/);
    expect(how("U1")).toMatch(/^pin 1 \(by the notch\) in [A-Z]+\d+, pin 4 in [A-Z]+\d+, pin 8 in [A-Z]+\d+; use a socket$/);
    expect(how("R1")).toMatch(/either way round$/);
    // 10 µF may well be electrolytic, 10 nF isn't
    expect(how("C1")).toContain("if yours is electrolytic");
    expect(how("C2")).toMatch(/either way round$/);
  });
});

describe("what the simulation depends on", () => {
  it("is not the layout, but is the schematic", () => {
    expect(sameElectrics({ ...c, perfboard: board }, c)).toBe(true);
    expect(sameElectrics({ ...c, perfboard: board, parts: [...c.parts] }, c)).toBe(false);
    expect(sameElectrics({ ...c, wires: c.wires.slice(1) }, c)).toBe(false);
    // settings kept in the circuit count too, also when they change together with the layout
    expect(sameElectrics({ ...c, perfboard: board, analysis: { ...c.analysis, tol: { ...DEFAULT_TOLERANCE, on: true } } }, c)).toBe(false);
  });
});

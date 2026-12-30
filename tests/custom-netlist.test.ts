import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { NETLIST_MAX } from "../src/model/types";

// the store reads browser storage and the colour scheme when it loads
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});

let useStore: typeof import("../src/store/store").useStore;
let io: typeof import("../src/io/persist");
let runner: typeof import("../src/sim/runner");
let text: typeof import("../src/netlist/text");
beforeAll(async () => {
  ({ useStore } = await import("../src/store/store"));
  io = await import("../src/io/persist");
  runner = await import("../src/sim/runner");
  text = await import("../src/netlist/text");
});

const OWN = "* mine\nV1 in 0 1\nR1 in 0 1k\n.op\n.end";
const st = () => useStore.getState();
function rc() {
  const b = new CircuitBuilder("RC");
  const v = b.add("vdc", 0, 100);
  const r = b.add("resistor", 100, 100, { rot: 1 });
  const g = b.add("ground", 0, 200);
  b.wire([v, 0], [r, 0]).wire([r, 1], [v, 1]).wire([v, 1], [g, 0]);
  return b.c;
}

describe("a circuit's own netlist", () => {
  beforeEach(() => st().loadCircuit(rc()));

  it("comes back from a file, a reload and a link", () => {
    const c = { ...st().circuit, netlist: OWN };
    expect(io.parseCircuit(JSON.parse(io.serialize(c))).netlist).toBe(OWN);
    io.autosave(c);
    expect(io.loadAutosave()!.circuit.netlist).toBe(OWN);
    expect(io.fromShareHash(new URL(io.shareUrl(c, "https://x.test/app")).hash)!.netlist).toBe(OWN);
  });

  it("is left out when blank, too long, not text, or inside a component", () => {
    const parse = (netlist: unknown, depth = 0) => io.parseCircuit({ ...rc(), netlist }, depth);
    for (const bad of [" \n", "x".repeat(NETLIST_MAX + 1), 5, { a: 1 }]) expect(parse(bad)).not.toHaveProperty("netlist");
    expect(parse(OWN, 1)).not.toHaveProperty("netlist");
  });

  it("follows the drawing until it is changed", () => {
    const drawn = text.customText(st().circuit);
    expect(drawn).toBe(text.drawnNetlist(st().circuit).text);
    const r = st().circuit.parts.find((p) => p.type === "resistor")!;
    st().setParam(r.id, "R", "2k");
    expect(text.customText(st().circuit)).not.toBe(drawn);
    st().setNetlist(OWN);
    st().setParam(r.id, "R", "3k");
    expect(text.customText(st().circuit)).toBe(OWN);
  });

  it("takes one undo step for typing, and undoing an earlier edit keeps the text of then", () => {
    const r = st().circuit.parts.find((p) => p.type === "resistor")!;
    st().setNetlist("a");
    st().setNetlist("ab");
    expect(st().past).toHaveLength(1);
    st().setParam(r.id, "R", "2k");
    st().setNetlist("abc");
    st().undo();
    expect(st().circuit.netlist).toBe("ab");
    st().undo();
    expect(st().circuit.netlist).toBe("ab");
    st().undo();
    expect(st().circuit).not.toHaveProperty("netlist");
    st().redo();
    expect(st().circuit.netlist).toBe("ab");
  });

  it("a reset is a step of its own, so undo brings the text back", () => {
    st().setNetlist("typed");
    st().setNetlist(undefined);
    expect(st().circuit).not.toHaveProperty("netlist");
    st().undo();
    expect(st().circuit.netlist).toBe("typed");
    st().undo();
    expect(st().circuit).not.toHaveProperty("netlist");
  });

  it("doesn't belong to the next circuit opened, and never runs by itself", () => {
    st().setNetlist(OWN);
    st().set({ netlistMode: "custom" });
    st().loadCircuit(rc());
    expect(st().circuit).not.toHaveProperty("netlist");
    st().loadCircuit({ ...rc(), netlist: OWN });
    expect(st().netlistMode).toBe("schematic");
  });

  it("doesn't make results of the drawing out of date, and does its own", () => {
    const c = st().circuit;
    const own = { ...c, netlist: OWN };
    expect(runner.sameElectrics(c, own)).toBe(true);
    expect(runner.runSignature(own, "schematic")).toBe(runner.runSignature(c, "schematic"));
    expect(runner.runSignature(own, "custom")).not.toBe(runner.runSignature({ ...c, netlist: `${OWN}\n` }, "custom"));
  });

  it("can be tried in the read-only view, without history", () => {
    st().loadCircuit(rc(), { viewing: "Ab3dEf9h" });
    st().setNetlist(OWN);
    expect(st().circuit.netlist).toBe(OWN);
    expect(st().past).toHaveLength(0);
  });
});

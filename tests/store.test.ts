import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { extractNets } from "../src/model/nets";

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

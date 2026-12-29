import { beforeAll, describe, expect, it } from "vitest";
import { validateComponent } from "../src/parts/user";
import { withBoard } from "./build";

// the store wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
let useStore: (typeof import("../src/store/store"))["useStore"];
beforeAll(async () => {
  ({ useStore } = await import("../src/store/store"));
});

describe("one board in a circuit", () => {
  const st = () => useStore.getState();
  it("a second one can't be added or pasted, but the rest of a copy can", () => {
    const { c } = withBoard({ "2": "x" }, {}, (b) => void b.part("resistor", ["x", "0"], { R: "1k" }));
    st().loadCircuit(c);
    expect(st().addPart("esp32", { x: 900, y: 900 })).toBe("");
    expect(st().toast).toMatch(/one programmable board/);
    const boards = () => st().circuit.parts.filter((p) => p.type === "esp32").length;
    const resistors = () => st().circuit.parts.filter((p) => p.type === "resistor").length;
    st().set({ selParts: c.parts.map((p) => p.id), selWires: [] });
    st().duplicate();
    expect([boards(), resistors()]).toEqual([1, 2]);
    // cut and pasted elsewhere, it is still the only one
    st().set({ selParts: [c.parts.find((p) => p.type === "esp32")!.id], selWires: [] });
    st().cut();
    expect(boards()).toBe(0);
    st().paste();
    expect(boards()).toBe(1);
  });

  it("can't go inside a component", () => {
    const { c } = withBoard({ "2": "x" });
    const errors = validateComponent({ id: "a", rev: 1, name: "A", prefix: "U", description: "", ports: [], params: [], circuit: c, updated: 0 } as never);
    expect(errors.join(" ")).toMatch(/board can't be inside a component/);
  });
});

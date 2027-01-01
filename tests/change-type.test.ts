/** Changing a part's type leaves every wire on the pin it was on. */
import { describe, expect, it } from "vitest";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { extractNets } from "../src/model/nets";
import { generateNetlist } from "../src/model/netlist";
import type { PartInstance, Rot } from "../src/model/types";
import { defaultParams, designator, getDef, PARTS } from "../src/parts/library";
import { asType, otherTypes, withType } from "../src/store/changeType";
import { pinPositions } from "../src/store/reattach";

const next = (type: string) => `${designator(type)}9`;
const at = (p: PartInstance) => pinPositions(p).map((q) => `${q.x},${q.y}`);

describe("changing a part into another type", () => {
  it("keeps every pin in place, however the part is turned, and two-pin parts keep their order", () => {
    let pairs = 0;
    for (const d of PARTS)
      for (const to of otherTypes(d.type))
        for (const rot of [0, 1, 2, 3] as Rot[])
          for (const mirror of [false, true]) {
            pairs++;
            const p: PartInstance = { id: "p", type: d.type, name: "X1", x: 100, y: 200, rot, mirror, params: defaultParams(d) };
            const q = asType(p, to.type, next);
            if (d.pins.length === 2) expect(at(q), `${d.type} → ${to.type}`).toEqual(at(p));
            else for (const x of at(p)) expect(at(q), `${d.type} → ${to.type}`).toContain(x);
          }
    expect(pairs).toBeGreaterThan(5000);
  });

  it("offers what makes sense", () => {
    const of = (t: string) => otherTypes(t).map((d) => d.type);
    expect(of("npn")).toEqual(expect.arrayContaining(["pnp", "nmos", "pmos"]));
    expect(of("opamp")).toContain("opamp_ic");
    // its supply wires would be left in the air
    expect(of("opamp_ic")).not.toContain("opamp");
    expect(of("resistor")).toEqual(expect.arrayContaining(["lamp", "led", "motor", "vdc"]));
    expect(of("resistor")).not.toContain("not");
    expect(of("resistor")[0]).toBe("capacitor");
    expect(of("nand")).toContain("nor");
    // an input would be left open, and a supply would land on ground
    expect(of("and")).not.toContain("and3");
    expect(of("and3")).toEqual(["or3"]);
    for (const t of ["pir", "dht", "ds18b20", "servo", "wiper_motor"]) expect(of(t)).toEqual([]);
    expect(of("lm317")).toEqual(["reg78", "ldo"]);
    expect(of("ne555")).toEqual([]);
    expect(of("ground")).toEqual([]);
  });

  it("takes along the values that mean the same, and a new number", () => {
    const led: PartInstance = { id: "p", type: "lamp", name: "L1", x: 0, y: 0, rot: 0, mirror: false, params: { ...defaultParams(getDef("lamp")) } };
    expect(asType({ ...led, type: "capacitor", name: "C3", params: { ...defaultParams(getDef("capacitor")), C: "47u" } }, "electrolytic", next).params.C).toBe("47u");
    expect(asType({ ...led, type: "capacitor", name: "C3", params: { ...defaultParams(getDef("capacitor")), C: "47u" } }, "electrolytic", next).name).toBe("C3");
    expect(asType({ ...led, type: "resistor", name: "R3", params: { R: "1k" } }, "lamp", next).name).toBe(next("lamp"));
    expect(asType({ ...led, type: "resistor", name: "Load", params: { R: "1k" } }, "lamp", next).name).toBe("Load");
    const npn: PartInstance = { ...led, type: "npn", name: "Q1", params: defaultParams(getDef("npn")) };
    // a model of the old type is no model of the new one
    expect(asType(npn, "pnp", next).params.model).toBe(defaultParams(getDef("pnp")).model);
  });

  it("leaves a whole circuit's connections alone", () => {
    const c = EXAMPLES.find((e) => e.id === "bjt-amp")!.build();
    const joined = (x: typeof c) => [...extractNets(x).netPoints.keys()].length;
    for (const p of c.parts)
      for (const to of otherTypes(p.type)) {
        const d = withType(c, [p.id], to.type, (_, t) => next(t));
        expect(d.parts.find((x) => x.id === p.id)!.type).toBe(to.type);
        expect(joined(d)).toBe(joined(c));
        expect(generateNetlist(d, { analysis: "op" }).errors, `${p.name} → ${to.type}`).toEqual([]);
      }
  });

  it("takes the settings that go by its name along", () => {
    const b = new CircuitBuilder("x");
    const v = b.add("vdc", 0, 0, { name: "V1" });
    b.c.analysis.dc.source = "v1";
    b.c.analysis.noise = { on: true, out: "", source: "V1" };
    const c = withType(b.c, [v], "idc", () => "I1");
    expect([c.parts[0].name, c.analysis.dc.source, c.analysis.noise?.source]).toEqual(["I1", "I1", "I1"]);
    expect(b.c.analysis.dc.source).toBe("v1");
  });

  it("does nothing for a type that doesn't fit", () => {
    const b = new CircuitBuilder("x");
    const r = b.add("resistor", 0, 0);
    expect(withType(b.c, [r], "ne555", () => "U1")).toBe(b.c);
    // an op-amp's supply pin would join a wire that passes over it
    const u = b.add("opamp", 200, 200);
    const real = withType(b.c, [u], "opamp_ic", () => "U1");
    expect(real.parts.at(-1)!.type).toBe("opamp_ic");
    b.line({ x: 150, y: 170 }, { x: 260, y: 170 });
    expect(withType(b.c, [u], "opamp_ic", () => "U1")).toBe(b.c);
  });
});

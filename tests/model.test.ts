import { describe, expect, it } from "vitest";
import { parseSpice, spiceValue, eng } from "../src/model/units";
import { extractNets } from "../src/model/nets";
import { generateNetlist } from "../src/model/netlist";
import { routeWire, partBox } from "../src/editor/router";
import { EXAMPLES, CircuitBuilder } from "../src/io/examples";
import { EXAMPLE_GROUPS, EXAMPLE_INFO } from "../src/io/exampleInfo";
import { PARTS, defaultParams } from "../src/parts/library";
import { onSegment, type Circuit } from "../src/model/types";

describe("units", () => {
  it("parses SPICE numbers", () => {
    expect(parseSpice("4.7k")).toBeCloseTo(4700);
    expect(parseSpice("1Meg")).toBeCloseTo(1e6);
    expect(parseSpice("1M")).toBeCloseTo(1e6);
    expect(parseSpice("1m")).toBeCloseTo(1e-3);
    expect(parseSpice("10uF")).toBeCloseTo(1e-5);
    expect(parseSpice("2.2e-3")).toBeCloseTo(2.2e-3);
    expect(parseSpice("abc")).toBeNaN();
  });
  it("sanitizes values for SPICE", () => {
    expect(spiceValue("10uF", "F")).toBe("10u");
    expect(spiceValue("1f", "F")).toBe("1f");
    expect(spiceValue("4.7kΩ", "Ω")).toBe("4.7k");
    expect(spiceValue("1M", "Ω")).toBe("1Meg");
    expect(spiceValue("10µ")).toBe("10u");
    expect(spiceValue("")).toBe("0");
  });
  it("formats engineering values", () => {
    expect(eng(4700, "Ω")).toBe("4.7 kΩ");
    expect(eng(0.00159, "F")).toBe("1.59 mF");
    expect(eng(0)).toBe("0");
  });
});

describe("nets", () => {
  it("never gives an unnamed net the name of a label", () => {
    // a label called N001 used to be shorted to the first net without a name
    const b = new CircuitBuilder("t");
    const r1 = b.add("resistor", 100, 0);
    const r2 = b.add("resistor", 100, 200);
    b.add("label", 70, 200, { params: { net: "n001" } });
    const { pinNets } = extractNets(b.c);
    const names = [...pinNets.get(r1)!, ...pinNets.get(r2)!].map((n) => n.toLowerCase());
    expect(names).toContain("n001");
    expect(new Set(names).size).toBe(4);
  });

  it("joins pins via wires, T-junctions and labels", () => {
    const b = new CircuitBuilder("t");
    const v = b.add("vdc", 0, 0);
    const r = b.add("resistor", 100, -30);
    const g = b.add("ground", 0, 60);
    b.wire([v, 0], [r, 0]);
    b.wire([v, 1], [g, 0]);
    b.add("label", 130, -30, { params: { net: "out" } });
    const r2 = b.add("resistor", 200, 100, { rot: 1 });
    b.add("label", 200, 70, { params: { net: "out" } });
    b.add("ground", 200, 130);
    const n = extractNets(b.c);
    expect(n.pinNets.get(v)).toEqual([n.pinNets.get(r)![0], "0"]);
    expect(n.pinNets.get(r)![1]).toBe("out");
    expect(n.pinNets.get(r2)).toEqual(["out", "0"]);
  });
  it("detects junction dots where three wires meet", () => {
    const c: Circuit = new CircuitBuilder("j").c;
    c.wires = [
      { id: "a", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
      { id: "b", points: [{ x: 50, y: 0 }, { x: 50, y: 50 }] },
    ];
    const n = extractNets(c);
    expect(n.wireNets.get("a")).toBe(n.wireNets.get("b"));
    expect(n.junctions).toEqual([{ x: 50, y: 0 }]);
  });
});

describe("router", () => {
  it("routes around a part body without crossing it", () => {
    const b = new CircuitBuilder("r");
    const r = b.add("resistor", 100, 0);
    const pts = routeWire(b.c, { x: 0, y: 0 }, { x: 200, y: 0 })!;
    const box = partBox(b.c.parts.find((p) => p.id === r)!);
    for (let i = 1; i < pts.length; i++) {
      const [a, c] = [pts[i - 1], pts[i]];
      for (let x = box.x1; x <= box.x2; x += 10)
        for (let y = Math.ceil(box.y1 / 10) * 10; y <= box.y2; y += 10) expect(onSegment({ x, y }, a, c)).toBe(false);
    }
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts.at(-1)).toEqual({ x: 200, y: 0 });
    for (let i = 1; i < pts.length; i++) expect(pts[i].x === pts[i - 1].x || pts[i].y === pts[i - 1].y).toBe(true);
  });
  it("never overlaps an existing wire", () => {
    const c = new CircuitBuilder("o").c;
    c.wires.push({ id: "w", points: [{ x: 0, y: 0 }, { x: 200, y: 0 }] });
    const pts = routeWire(c, { x: 50, y: -50 }, { x: 150, y: 50 })!;
    const n = extractNets({ ...c, wires: [...c.wires, { id: "n", points: pts }] });
    expect(n.wireNets.get("n")).not.toBe(n.wireNets.get("w"));
  });
});

describe("netlist", () => {
  it("emits every part type", () => {
    const b = new CircuitBuilder("all");
    PARTS.forEach((d, i) => b.add(d.type, (i % 6) * 120, Math.floor(i / 6) * 120, { params: defaultParams(d) }));
    const nl = generateNetlist(b.c);
    expect(nl.text).toMatch(/^\* all/);
    expect(nl.text).toMatch(/\.end$/);
    expect(nl.errors.filter((e) => /Duplicate/.test(e))).toEqual([]);
  });
  it("reports missing ground", () => {
    const b = new CircuitBuilder("ng");
    b.add("resistor", 0, 0);
    expect(generateNetlist(b.c).errors.join()).toMatch(/ground/i);
  });
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("example %s has no errors or dangling nets", (_id, ex) => {
    const nl = generateNetlist(ex.build());
    expect(nl.errors).toEqual([]);
    expect(nl.warnings).toEqual([]);
  });
});

describe("lamp and fuse", () => {
  it("lamp resistance is V²/P", async () => {
    const { lampResistance } = await import("../src/parts/library");
    expect(lampResistance({ V: "12", P: "5" })).toBeCloseTo(28.8);
  });
  it("blows only intact fuses above their rating", async () => {
    const { fusesToBlow } = await import("../src/model/fuse");
    const b = new CircuitBuilder("f");
    const a = b.add("fuse", 0, 0, { params: { rating: "1" } });
    const c = b.add("fuse", 0, 100, { params: { rating: "500m" } });
    const d = b.add("fuse", 0, 200, { params: { rating: "1", state: "blown" } });
    expect(fusesToBlow(b.c.parts, { [a]: -0.9, [c]: -0.6, [d]: 5 }).map((x) => x.id)).toEqual([c]);
  });
});

describe("result units", () => {
  it("motor speed is rad/s, other node vectors are volts", async () => {
    const { unitOf } = await import("../src/results/data");
    const vec = (name: string, type: string) => ({ name, type, re: [] }) as never;
    expect(unitOf(vec("v(rm1_w)", "voltage"))).toBe("rad/s");
    expect(unitOf(vec("v(n001)", "voltage"))).toBe("V");
    expect(unitOf(vec("i(@rm1[i])", "current"))).toBe("A");
  });
});

describe("example write-ups", () => {
  it("every example has a group, a description and things to try, and no write-up is orphaned", () => {
    for (const e of EXAMPLES) {
      const info = EXAMPLE_INFO[e.id];
      expect(info, e.id).toBeDefined();
      expect(EXAMPLE_GROUPS).toContain(info.group);
      expect(info.details.length, e.id).toBeGreaterThan(0);
      expect(info.tryIt.length, e.id).toBeGreaterThan(0);
    }
    expect(Object.keys(EXAMPLE_INFO).sort()).toEqual(EXAMPLES.map((e) => e.id).sort());
  });
});

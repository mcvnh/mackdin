import { describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { extractNets } from "../src/model/nets";
import type { Circuit, ComponentDef } from "../src/model/types";
import { getDef } from "../src/parts/library";
import { componentType, detectParams, layoutPorts, paramDefaults, portsOf, registerComponent, subckt, validateComponent, withComponents } from "../src/parts/user";
import { fromShareHash, parseCircuit, serialize, shareUrl } from "../src/io/persist";
import { runNetlist } from "../src/sim/engine";

let n = 0;
const nextId = () => `t${Date.now().toString(36)}${n++}`;

/** A divider: in -[R1 {R}]- out -[R2 {R}]- ground, with Component pins "in" and "out". */
function dividerInside(): Circuit {
  const b = new CircuitBuilder("Divider");
  const pin = b.add("port", 80, 100, { rot: 2, params: { net: "in" } });
  const r1 = b.add("resistor", 150, 100, { params: { R: "{R}" } });
  const r2 = b.add("resistor", 260, 140, { rot: 1, params: { R: "{R}" } });
  const out = b.add("port", 320, 100, { params: { net: "out" } });
  const g = b.add("ground", 260, 200);
  b.wire([pin, 0], [r1, 0]);
  b.wire([r1, 1], [r2, 0]);
  b.wire([r2, 0], [out, 0]);
  b.wire([r2, 1], [g, 0]);
  const c = b.c;
  c.analysis.extra = ".param R=1k";
  return c;
}

function makeDef(inside: Circuit, over: Partial<ComponentDef> = {}): ComponentDef {
  return {
    id: nextId(),
    rev: 1,
    name: "Divider",
    prefix: "U",
    description: "Halves a voltage",
    ports: portsOf(inside).map(({ name, side }) => ({ name, side })),
    params: detectParams(inside).map((key) => ({ key, default: paramDefaults(inside)[key] ?? "1" })),
    circuit: inside,
    updated: 1,
    ...over,
  };
}

/** 10 V into a component's first pin, a probe "out" on its second, and a load if asked. */
function useIn(type: string, params: Record<string, string> = {}): Circuit {
  const b = new CircuitBuilder("Uses it");
  const v = b.add("vdc", 60, 160, { params: { V: "10" } });
  const u = b.add(type, 220, 140, { params });
  const pr = b.add("vprobe", 320, 100, { name: "out" });
  const g = b.add("ground", 60, 240);
  b.wire([v, 0], [u, 0]);
  b.wire([u, 1], [pr, 0]);
  b.wire([v, 1], [g, 0]);
  const c = b.c;
  c.analysis.kind = "op";
  return c;
}

const opValue = async (c: Circuit, probe = "out") => {
  const nl = generateNetlist(c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors, nl.text).toEqual([]);
  const vec = nl.probes.find((p) => p.label === probe)!.vector;
  return r.vectors.find((v) => v.name.toLowerCase() === vec)!.re[0];
};

describe("user components", () => {
  it("finds pins, parameters and their defaults in the circuit", () => {
    const inside = dividerInside();
    expect(portsOf(inside).map((p) => [p.name, p.side])).toEqual([
      ["in", "left"],
      ["out", "right"],
    ]);
    expect(detectParams(inside)).toEqual(["R"]);
    expect(paramDefaults(inside)).toEqual({ R: "1k" });
    expect(validateComponent(makeDef(inside))).toEqual([]);
  });

  it("becomes a part with grid-aligned pins and a subcircuit", () => {
    const def = makeDef(dividerInside());
    const type = registerComponent(def);
    const pd = getDef(type);
    expect(pd.title).toBe("Divider");
    expect(pd.pins.map((p) => p.name)).toEqual(["in", "out"]);
    for (const p of pd.pins) expect(p.x % 10 === 0 && p.y % 10 === 0).toBe(true);
    const s = subckt(def);
    expect(s.errors).toEqual([]);
    expect(s.text).toMatch(/^\.subckt oc_\w+ in out params: R=1k$/m);
    expect(s.text).toMatch(/^\.ends/m);
  });

  it("simulates: the divider halves 10 V, and its parameter can be set per instance", async () => {
    const type = registerComponent(makeDef(dividerInside()));
    expect(await opValue(useIn(type))).toBeCloseTo(5, 3);
    // a 10 k load on the output: with R = 1k the divider sags a little, with R = 100 it barely does
    const loaded = (r: string) => {
      const c = useIn(type, { R: r });
      const load = { id: "load", type: "resistor", name: "RL", x: 360, y: 180, rot: 1 as const, mirror: false, params: { R: "1k" } };
      c.parts.push(load);
      const out = getDef(type).pins[1];
      const u = c.parts.find((p) => p.type === type)!;
      c.wires.push({ id: "wl", points: [{ x: u.x + out.x, y: u.y + out.y }, { x: 360, y: u.y + out.y }, { x: 360, y: 150 }] });
      c.parts.push({ id: "g2", type: "ground", name: "GND9", x: 360, y: 220, rot: 0, mirror: false, params: {} });
      c.wires.push({ id: "wg", points: [{ x: 360, y: 210 }, { x: 360, y: 220 }] });
      return c;
    };
    const sagged = await opValue(loaded("1k"));
    const stiff = await opValue(loaded("100"));
    expect(sagged).toBeLessThan(4.9);
    expect(stiff).toBeGreaterThan(sagged);
  });

  it("nests: a component made of components", async () => {
    const innerType = registerComponent(makeDef(dividerInside()));
    // a quarter: two dividers in a row
    const b = new CircuitBuilder("Quarter");
    const pin = b.add("port", 40, 140, { rot: 2, params: { net: "in" } });
    const a = b.add(innerType, 160, 140);
    const c2 = b.add(innerType, 360, 140, { params: { R: "100k" } });
    const out = b.add("port", 480, 140, { params: { net: "out" } });
    b.wire([pin, 0], [a, 0]);
    b.wire([a, 1], [c2, 0]);
    b.wire([c2, 1], [out, 0]);
    const inside = withComponents(b.c);
    const quarter = makeDef(inside, { name: "Quarter" });
    expect(validateComponent(quarter)).toEqual([]);
    const type = registerComponent(quarter);
    const v = await opValue(useIn(type));
    expect(v).toBeGreaterThan(2.3);
    expect(v).toBeLessThan(2.5);
  });

  it("travels with the circuit: file and share link carry the definitions", () => {
    const def = makeDef(dividerInside());
    const type = registerComponent(def);
    const c = useIn(type, { R: "2k" });
    const back = parseCircuit(JSON.parse(serialize(c)));
    expect(back.components?.[type]?.name).toBe("Divider");
    expect(back.parts.find((p) => p.type === type)?.params.R).toBe("2k");
    Object.assign(globalThis, { window: { location: { href: "https://x.test/" } } });
    const shared = fromShareHash(new URL(shareUrl(c)).hash)!;
    expect(shared.components?.[type]?.circuit.parts.length).toBe(def.circuit.parts.length);
    expect(extractNets(shared).pinNets.get(shared.parts.find((p) => p.type === type)!.id)?.length).toBe(2);
  });

  it("opens a file whose component this session has never seen", () => {
    const def = makeDef(dividerInside());
    // as if written by someone else: the definition is only in the file
    const type = componentType(def);
    const c = { title: "Theirs", parts: [{ id: "u", type, name: "U1", x: 0, y: 0, rot: 0, mirror: false, params: {} }], wires: [], components: { [type]: def } };
    const back = parseCircuit(JSON.parse(JSON.stringify(c)));
    expect(back.parts.some((p) => p.type === type)).toBe(true);
    expect(getDef(type).pins).toHaveLength(2);
  });

  it("drops malformed definitions from untrusted files", () => {
    const bad = {
      "user:x:1": { id: "../evil", rev: 1, name: "x", ports: [], params: [], circuit: { parts: [], wires: [] } },
      "user:y:1": { id: "y", rev: "one", circuit: { parts: [], wires: [] } },
      "user:z:1": { id: "z", rev: 1, name: "<b>z</b>", prefix: "1;rm", ports: [{ name: "a b" }, { name: "ok", side: "weird" }], params: [{ key: "x y", default: "1" }], circuit: { parts: [], wires: [] } },
    };
    const c = parseCircuit({ title: "t", parts: [{ id: "a", type: "user:x:1" }, { id: "b", type: "user:z:1" }], wires: [], components: bad });
    expect(c.parts.map((p) => p.type)).toEqual(["user:z:1"]);
    const z = c.components!["user:z:1"];
    expect(z.prefix).toBe("U");
    expect(z.ports).toEqual([{ name: "ok", side: "left" }]);
    expect(z.params).toEqual([]);
  });

  it("refuses components that can't work, with reasons", () => {
    const inside = dividerInside();
    expect(validateComponent(makeDef(inside, { ports: [] }))).toContain("Add at least one Component pin to the circuit.");
    expect(validateComponent(makeDef(inside, { ports: [{ name: "in", side: "left" }, { name: "IN", side: "right" }] }))).toContain("Two pins are both named “IN”.");
    expect(validateComponent(makeDef(inside, { ports: [{ name: "nope", side: "left" }] }))).toContain("Pin nope is missing from the circuit.");
    // pins shorted together
    const shorted = dividerInside();
    const pins = shorted.parts.filter((p) => p.type === "port");
    shorted.wires.push({ id: "short", points: [{ x: pins[0].x, y: pins[0].y }, { x: pins[0].x, y: 60 }, { x: pins[1].x, y: 60 }, { x: pins[1].x, y: pins[1].y }] });
    expect(validateComponent(makeDef(shorted)).join(" ")).toMatch(/connected together/);
  });

  it("lays pins out on all four sides", () => {
    const lay = layoutPorts([
      { name: "a", side: "left" },
      { name: "b", side: "left" },
      { name: "c", side: "right" },
      { name: "vcc", side: "top" },
      { name: "gnd", side: "bottom" },
    ]);
    expect(lay.pins.map((p) => [p.x % 10, p.y % 10].every((v) => v === 0))).toEqual([true, true, true, true, true]);
    expect(lay.pins[3].y).toBeLessThan(lay.body.y);
    expect(lay.pins[4].y).toBeGreaterThan(lay.body.y + lay.body.h);
    expect(lay.pins[2].y).toBe(0); // a lone right pin sits in the middle
  });
});

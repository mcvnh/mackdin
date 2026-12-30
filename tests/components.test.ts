import { describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { extractNets } from "../src/model/nets";
import type { Circuit, ComponentDef } from "../src/model/types";
import { getDef } from "../src/parts/library";
import { updateCopies, componentType, detectParams, layoutPorts, paramDefaults, portsOf, registerComponent, subckt, validateComponent, withComponents } from "../src/parts/user";
import { fromShareHash, parseCircuit, serialize, shareUrl } from "../src/io/persist";
import { runNetlist } from "../src/sim/engine";
import { parseSpice, pinName, renameSpice } from "../src/parts/spiceImport";
import { emptyCircuit } from "../src/model/types";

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

  it("a pin named GND stays its own node, not ngspice's global ground", async () => {
    // inside: IN -[1k]- GND, with no ground of its own
    const b = new CircuitBuilder("Load");
    const pin = b.add("port", 80, 100, { rot: 2, params: { net: "IN" } });
    const r = b.add("resistor", 150, 100, { params: { R: "1k" } });
    const gp = b.add("port", 260, 100, { params: { net: "GND" } });
    b.wire([pin, 0], [r, 0]);
    b.wire([r, 1], [gp, 0]);
    const def = makeDef(b.c, { name: "Load" });
    const s = subckt(def);
    expect(s.errors).toEqual([]);
    const header = s.text.split("\n")[0].split(/\s+/);
    expect(header.slice(2)).toEqual(["IN", "GND_n"]);
    for (const n of header.slice(2)) expect(n).not.toMatch(/^(0|gnd)$/i);
    // a label shows its own name, whatever node it becomes
    expect(b.c.parts.find((p) => p.id === gp)!.params.net).toBe("GND");

    // outside: 10 V -> IN, GND -> 1k -> ground: two equal resistors in series, 5 mA through both
    const type = registerComponent(def);
    const o = new CircuitBuilder("Uses it");
    const v = o.add("vdc", 60, 160, { params: { V: "10" } });
    const u = o.add(type, 220, 140);
    const rl = o.add("resistor", 360, 180, { rot: 1, params: { R: "1k" } });
    const g = o.add("ground", 60, 260);
    const g2 = o.add("ground", 360, 260);
    o.wire([v, 0], [u, 0]);
    o.wire([u, 1], [rl, 0]);
    o.wire([rl, 1], [g2, 0]);
    o.wire([v, 1], [g, 0]);
    const c = o.c;
    c.analysis.kind = "op";
    const nl = generateNetlist(c, { analysis: "op", saveCurrents: true, pinCurrents: true });
    expect(nl.errors).toEqual([]);
    const res = await runNetlist(nl.text);
    expect(res.errors, nl.text).toEqual([]);
    const [iIn, iGnd] = nl.pinVectors.get(u)!.map((vec) => res.vectors.find((x) => x.name === vec)!.re[0]);
    expect(iIn).toBeCloseTo(5e-3, 6);
    expect(iGnd).toBeCloseTo(-5e-3, 6);
    expect(Math.abs(iIn + iGnd)).toBeLessThan(1e-9);
  });

  it("a label named gnd (any case) gets a node of its own that no other label uses", () => {
    const b = new CircuitBuilder("Labels");
    const r1 = b.add("resistor", 100, 100);
    const r2 = b.add("resistor", 100, 200);
    const l1 = b.add("label", 200, 100, { params: { net: "gnd" } });
    const l2 = b.add("label", 200, 200, { params: { net: "gnd_n" } });
    b.add("ground", 0, 300);
    b.wire([r1, 1], [l1, 0]);
    b.wire([r2, 1], [l2, 0]);
    const nets = extractNets(b.c);
    const a = nets.pinNets.get(l1)![0];
    const c2 = nets.pinNets.get(l2)![0];
    expect(a).not.toMatch(/^(0|gnd)$/i);
    expect(a).not.toBe(c2);
    expect(c2).toBe("gnd_n");
  });

  it("travels with the circuit: file and share link carry the definitions", () => {
    const def = makeDef(dividerInside());
    const type = registerComponent(def);
    const c = useIn(type, { R: "2k" });
    const back = parseCircuit(JSON.parse(serialize(c)));
    expect(back.components?.[type]?.name).toBe("Divider");
    expect(back.parts.find((p) => p.type === type)?.params.R).toBe("2k");
    // (no stand-in window: the SPICE engine changes how it runs if one ever existed)
    const url = shareUrl(c, "https://x.test/");
    const shared = fromShareHash(new URL(url).hash)!;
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
    expect(validateComponent(makeDef(inside, { ports: [{ name: "in", side: "left" }, { name: "IN", side: "right" }] }))).toContainEqual(expect.stringContaining("Several pins are named “IN”"));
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

  it("updating copies to a version with moved pins keeps their connections", async () => {
    const v1 = makeDef(dividerInside());
    const t1 = registerComponent(v1);
    // version 2: "out" moves to the bottom, "in" to the top
    const t2 = registerComponent({ ...v1, rev: 2, ports: [{ name: "in", side: "top" }, { name: "out", side: "bottom" }] });
    const c = useIn(t1);
    expect(await opValue(c)).toBeCloseTo(5, 3);
    const { circuit: up, labels } = updateCopies(c, t1, t2);
    expect(labels).toBe(0);
    expect(up.parts.some((p) => p.type === t2)).toBe(true);
    const u = up.parts.find((p) => p.type === t2)!;
    const before = extractNets(c).pinNets.get(c.parts.find((p) => p.type === t1)!.id);
    expect(extractNets(up).pinNets.get(u.id)?.map((n) => (n === "0" ? "gnd" : "net"))).toEqual(before?.map((n) => (n === "0" ? "gnd" : "net")));
    // wires stay square
    for (const w of up.wires) for (let i = 1; i < w.points.length; i++) expect(w.points[i].x === w.points[i - 1].x || w.points[i].y === w.points[i - 1].y).toBe(true);
    expect(await opValue(up)).toBeCloseTo(5, 3);
  });

  it("draws a triangle symbol with styled size, hidden pin names and its own label", () => {
    const def = makeDef(dividerInside(), { symbol: { shape: "triangle", w: 2, h: 1, pinNames: false, label: "½" } });
    const part = getDef(registerComponent(def));
    expect(part.symbol.paths[0]).toMatch(/^M-?\d+ -?\d+L\d+ 0L/);
    expect(part.symbol.texts?.map((t) => t.t)).toEqual(["½"]);
    expect(part.pins.every((p) => p.x % 10 === 0 && p.y % 10 === 0)).toBe(true);
    const plain = getDef(registerComponent(makeDef(dividerInside())));
    expect(part.box.w).toBeGreaterThan(plain.box.w);
  });
});

/** A small op-amp model in the style of vendor files: comments, continuations, a helper model. */
const OPAMP = `* Simple op-amp
.SUBCKT MYAMP inp inn
+ out params: GAIN=100k
Rin inp inn 1Meg
E1 mid 0 inp inn {GAIN}
Ro mid out 10 ; output resistance
D1 out 0 DCLAMP
.ENDS MYAMP
.model DCLAMP D(Is=1e-14 N=40)
.end`;

describe("imported SPICE models", () => {
  it("reads subcircuits: pins, parameters, comments and continuation lines", () => {
    const p = parseSpice(OPAMP);
    expect(p.errors).toEqual([]);
    expect(p.subckts).toEqual([{ name: "MYAMP", nodes: ["inp", "inn", "out"], params: [{ key: "GAIN", default: "100k" }] }]);
  });

  it("refuses anything that could run outside the model", () => {
    for (const bad of [".control\nshell rm -rf /\n.endc", ".include /etc/passwd", "V1 1 0 5", ".subckt A 1 2\nR1 1 2 1k\n.tran 1m 1"])
      expect(parseSpice(bad).errors.length, bad).toBeGreaterThan(0);
    expect(parseSpice("x".repeat(300_000)).errors[0]).toMatch(/too large/);
  });

  it("renames the model and its helpers so two imports can't clash", () => {
    const { block, extra } = renameSpice(OPAMP, "MYAMP", "oc_abc_r1");
    expect(block.split("\n")[0]).toMatch(/^\.SUBCKT oc_abc_r1 inp inn out params:/);
    expect(block).toContain("D1 out 0 oc_abc_r1_dclamp");
    expect(block).toMatch(/\.ENDS oc_abc_r1$/);
    expect(extra).toEqual([".model oc_abc_r1_dclamp D(Is=1e-14 N=40)"]);
  });

  it("makes usable pin names from node names", () => {
    const used = new Set<string>();
    expect(["1", "IN+", "a b", "1"].map((n) => pinName(n, used))).toEqual(["p1", "IN+", "a_b", "p1_2"]);
  });

  it("simulates as a component: a follower made from the imported op-amp", async () => {
    const def: ComponentDef = {
      id: nextId(), rev: 1, name: "My amp", prefix: "U", description: "",
      ports: [{ name: "inp", side: "left" }, { name: "inn", side: "left" }, { name: "out", side: "right" }],
      params: [{ key: "GAIN", default: "100k" }],
      circuit: emptyCircuit(), spice: OPAMP, updated: 1,
    };
    expect(validateComponent(def)).toEqual([]);
    const type = registerComponent(def);
    // 2 V on +, output tied back to - : the output follows at 2 V
    const b = new CircuitBuilder("Follower");
    const v = b.add("vdc", 60, 160, { params: { V: "2" } });
    const u = b.add(type, 220, 140);
    const pr = b.add("vprobe", 340, 100, { name: "out" });
    const g = b.add("ground", 60, 240);
    b.wire([v, 0], [u, 0]);
    b.wire([u, 2], [u, 1]);
    b.wire([u, 2], [pr, 0]);
    b.wire([v, 1], [g, 0]);
    const c = b.c;
    c.analysis.kind = "op";
    expect(await opValue(c)).toBeCloseTo(2, 3);
    // and it survives a file round trip
    const back = parseCircuit(JSON.parse(serialize(c)));
    expect(back.components?.[type]?.spice).toBe(OPAMP);
  });

  it("swapping two input pins in a new version keeps a follower a follower", async () => {
    const base: ComponentDef = {
      id: nextId(), rev: 1, name: "Amp", prefix: "U", description: "",
      ports: [{ name: "inp", side: "left", node: "inp" }, { name: "inn", side: "left", node: "inn" }, { name: "out", side: "right", node: "out" }],
      params: [{ key: "GAIN", default: "100k" }], circuit: emptyCircuit(), spice: OPAMP, updated: 1,
    };
    const t1 = registerComponent(base);
    const t2 = registerComponent({ ...base, rev: 2, ports: [base.ports[1], base.ports[0], base.ports[2]] });
    const b = new CircuitBuilder("Follower");
    const v = b.add("vdc", 60, 160, { params: { V: "2" } });
    const u = b.add(t1, 220, 140);
    const pr = b.add("vprobe", 340, 100, { name: "out" });
    const g = b.add("ground", 60, 240);
    b.wire([v, 0], [u, 0]);
    b.wire([u, 2], [u, 1]);
    b.wire([u, 2], [pr, 0]);
    b.wire([v, 1], [g, 0]);
    const c = b.c;
    c.analysis.kind = "op";
    const xline = (cc: Circuit) => generateNetlist(cc).text.split("\n").find((l) => l.startsWith("XU1"))!.replace(/ oc_\S+/, "");
    const { circuit: up } = updateCopies(c, t1, t2);
    // same connections, by net (label names may replace generated ones)
    const shape = (cc: Circuit) => { const ids = new Map<string, number>(); return xline(cc).split(" ").slice(1, 4).map((n) => (ids.has(n) ? ids.get(n) : (ids.set(n, ids.size), ids.size - 1))); };
    expect(shape(up)).toEqual(shape(c));
    expect(await opValue(up)).toBeCloseTo(2, 3);
  });

  it("drops a hand-crafted model that skips the checks, from files and links", () => {
    const evil: ComponentDef = { id: nextId(), rev: 1, name: "Evil", prefix: "U", description: "", ports: [{ name: "a", side: "left" }], params: [], circuit: emptyCircuit(), spice: ".subckt evil a\nR1 a 0 1k\n.ends evil\n.control\nquit\n.endc", updated: 1 };
    const type = componentType(evil);
    const file = { title: "Trap", parts: [{ id: "u", type, name: "U1", x: 0, y: 0, rot: 0, mirror: false, params: {} }], wires: [], components: { [type]: evil } };
    const back = parseCircuit(JSON.parse(JSON.stringify(file)));
    expect(back.components?.[type]).toBeUndefined();
    expect(getDef(type).title).toMatch(/missing/i);
  });

  it("refuses to simulate a component with problems instead of emitting it", () => {
    const def: ComponentDef = { id: nextId(), rev: 1, name: "Bad", prefix: "U", description: "", ports: [{ name: "a", side: "left" }, { name: "b", side: "right" }], params: [], circuit: emptyCircuit(), spice: ".subckt bad a b\nR1 a b 1k\n.ends bad\n.include /x", updated: 1 };
    const type = registerComponent(def); // registered directly, as if it slipped past loading
    const nl = generateNetlist(useIn(type));
    expect(nl.errors.join()).toMatch(/U1 \(Bad\) can't be simulated/);
    expect(nl.text).not.toContain(".include /x");
  });

  it("flags a pin count that doesn't match the model", () => {
    const def: ComponentDef = { id: nextId(), rev: 1, name: "Bad", prefix: "U", description: "", ports: [{ name: "a", side: "left" }], params: [], circuit: emptyCircuit(), spice: OPAMP, updated: 1 };
    expect(validateComponent(def).join()).toMatch(/3 pins but the component has 1/);
  });
});

describe("extra SPICE directives from untrusted circuits", () => {
  it("refuses control scripts and file includes, keeps ordinary directives", () => {
    const c = dividerInside();
    for (const bad of [".control\nshell ls\n.endc", ".include /etc/passwd", "  .LIB x.lib"]) {
      c.analysis.extra = bad;
      expect(generateNetlist(c).errors.join(), bad).toMatch(/can't use \./);
    }
    c.analysis.extra = ".param R=2k\n.meas tran vmax MAX v(out)";
    expect(generateNetlist(c).errors.join()).not.toMatch(/can't use/);
  });
});

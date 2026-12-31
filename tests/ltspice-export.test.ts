/** Circuits written as LTspice schematics are wired and work as they do here. */
import { describe, expect, it } from "vitest";
import { connections, type Drawing } from "../src/io/drawing";
import { EXAMPLES } from "../src/io/examples";
import { importLtspice } from "../src/io/ltspice";
import { exportLtspice, ltFormula } from "../src/io/ltspiceExport";
import { generateNetlist } from "../src/model/netlist";
import { emptyCircuit, toWorld, type Circuit, type Pt, type Rot } from "../src/model/types";
import { defaultParams, getDef, PARTS } from "../src/parts/library";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

/** Where the symbols of LTspice's library have their pins, in the order of its netlist, and what a name starts with. */
const SYMBOLS: Record<string, [string, [number, number][]]> = {
  res: ["R", [[16, 16], [16, 96]]], cap: ["C", [[16, 0], [16, 64]]], polcap: ["C", [[16, 0], [16, 64]]], ind: ["L", [[16, 16], [16, 96]]],
  diode: ["D", [[16, 0], [16, 64]]], schottky: ["D", [[16, 0], [16, 64]]], zener: ["D", [[16, 0], [16, 64]]], led: ["D", [[16, 0], [16, 64]]],
  npn: ["Q", [[64, 0], [0, 48], [64, 96]]], pnp: ["Q", [[64, 0], [0, 48], [64, 96]]], nmos: ["M", [[48, 0], [0, 80], [48, 96]]], pmos: ["M", [[48, 0], [0, 80], [48, 96]]],
  njf: ["J", [[48, 0], [0, 64], [48, 96]]], pjf: ["J", [[48, 0], [0, 64], [48, 96]]], voltage: ["V", [[0, 16], [0, 96]]], current: ["I", [[0, 0], [0, 80]]],
  e: ["E", [[0, 16], [0, 96], [-48, 32], [-48, 80]]], g2: ["G", [[0, 96], [0, 16], [-48, 80], [-48, 32]]], sw: ["S", [[0, 16], [0, 96], [-48, 80], [-48, 32]]],
  tline: ["T", [[-48, -16], [-48, 16], [48, -16], [48, 16]]],
  bv: ["B", [[0, 16], [0, 96]]], bi2: ["B", [[0, 80], [0, 0]]],
  "Opamps\\\\opamp": ["X", [[-32, 48], [-32, 80], [32, 64]]], "Opamps\\\\opamp2": ["X", [[-32, 80], [-32, 48], [0, 32], [0, 96], [32, 64]]],
};

/** "if(a,b,c)…" the way ngspice has it: (a) ? (b) : (c) */
function choose(s: string): string {
  const at = s.search(/\bif\(/);
  if (at < 0) return s;
  const args = [""];
  let depth = 1;
  let i = at + 3;
  for (; depth; i++) {
    if (s[i] === "(") depth++;
    if (s[i] === ")") depth--;
    if (s[i] === "," && depth === 1) args.push("");
    else if (depth) args[args.length - 1] += s[i];
  }
  const [a, b, c] = args.map(choose);
  return choose(`${s.slice(0, at)}((${a}) ? (${b}) : (${c}))${s.slice(i)}`);
}
/** ngspice gives a power MOSFET three nodes. */
const POWER = /^M(\S+) (\S+ \S+ (\S+)) \3 (\S+)/;

/** The netlist LTspice makes of a drawing, in ngspice's words: only what an export writes. */
function netlistOf(asc: string): string {
  const d: Drawing = { wires: [], flags: [] };
  const parts: { file: string; at: Pt[]; attr: Record<string, string> }[] = [];
  const code: string[] = [];
  for (const l of asc.split("\r\n")) {
    const w = l.split(" ");
    if (w[0] === "WIRE") d.wires.push([{ x: +w[1], y: +w[2] }, { x: +w[3], y: +w[4] }]);
    else if (w[0] === "FLAG") d.flags.push({ at: { x: +w[1], y: +w[2] }, name: w[3] });
    else if (w[0] === "SYMBOL") {
      const at = SYMBOLS[w[1]][1].map(([x, y]) => {
        for (let k = +w[4].slice(1); k; k -= 90) [x, y] = [-y, x];
        return { x: +w[2] + (w[4][0] === "M" ? -x : x), y: +w[3] + y };
      });
      parts.push({ file: w[1], at, attr: {} });
    } else if (w[0] === "SYMATTR") parts.at(-1)!.attr[w[1]] = w.slice(2).join(" ");
    else if (w[0] === "TEXT" && l.includes(" !")) code.push(...l.slice(l.indexOf(" !") + 2).split("\\n"));
  }
  const id = connections(d, [...d.flags.map((f) => f.at), ...parts.flatMap((p) => p.at)]);
  const name = new Map(d.flags.map((f, i) => [id[i], f.name]));
  let k = d.flags.length;
  const lines = parts.map(({ file, at, attr }) => {
    const nodes = at.map(() => {
      const n = id[k++];
      return name.get(n) ?? `auto${n}`;
    });
    const [prefix] = SYMBOLS[file];
    if (prefix === "M") nodes.push(nodes[2]);
    const own = attr.InstName[0].toUpperCase() === prefix ? attr.InstName : prefix + attr.InstName;
    // ngspice has no ratings, and no series resistance in a capacitor or an inductor
    const rser = /\bRser=(\S+)/.exec(attr.SpiceLine ?? "")?.[1];
    const more = [attr.Value2, attr.SpiceLine].filter(Boolean).join(" ").replace(/\b(Rser|V)=\S+/g, "").trim();
    return rser ? `${own} ${nodes[0]} ${own}_r ${attr.Value} ${more}\nR${own}_r ${own}_r ${nodes[1]} ${rser}` : `${own} ${nodes.join(" ")} ${attr.Value} ${more}`;
  });
  const back = (l: string) => {
    const run = /^\.tran 0 (\S+) (\S+) (\S+)$/.exec(l);
    if (run) return `.tran ${run[3]} ${run[1]} ${run[2]}`;
    return l.replace(/\bSINE\(/, "SIN(").replace(/[&|]/g, "$&$&").replace(/\bif\(.*$/, choose);
  };
  const power = new Set(code.flatMap((l) => /^\.model (\S+) VDMOS/i.exec(l)?.[1] ?? []));
  lines.forEach((l, i) => (lines[i] = l.replace(POWER, (all, n, nodes, _, model) => (power.has(model) ? `M${n} ${nodes} ${model}` : all))));
  return ["* from LTspice", ".options method=gear", ".options rshunt=1e12", ...[...lines.flatMap((l) => l.split("\n")), ...code].map(back), ".end"].join("\n");
}

/** The voltages of a circuit's own names, here and in the file, at the end of the run or at the operating point. */
async function both(c: Circuit) {
  // the sweep sets the value by another name: only the circuit is compared
  const { text, notes } = exportLtspice({ ...c, analysis: { ...c.analysis, sweep: undefined } });
  const op = (n: string) => n.replace(/^\.(tran|ac|dc|noise)\b.*$/gim, ".op");
  const here = await runNetlist(op(generateNetlist(c).text));
  const there = await runNetlist(op(netlistOf(text)));
  return { here, there, notes, text };
}

/** Which pins of the parts are joined, whatever the nets are called. */
function shape(netlist: string): string[] {
  const at = new Map<string, string[]>();
  let inside = false;
  for (const l of netlist.split("\n")) {
    const w = l.split(/\s+/);
    // our op-amp has its output third, LTspice's last
    if (/^X/.test(w[0]) && /OC_OPAMP Avol/.test(l)) w.splice(3, 0, ...w.splice(5, 1));
    const count = { X: 5, R: 2, C: 2, D: 2, V: 2, I: 2, L: 2, Q: 3, M: 3, J: 3, E: 4, G: 4, S: 4, B: 2 }[l[0]];
    if (/^\.subckt/.test(l)) inside = true;
    if (/^\.ends/.test(l)) inside = false;
    if (!count || inside || /_/.test(w[0])) continue;
    for (let i = 1; i <= count; i++) at.set(w[i], [...(at.get(w[i]) ?? []), `${w[0]}.${i}`]);
  }
  return [...at].map(([n, pins]) => `${n === "0" ? "0: " : ""}${pins.sort().join(" ")}`).filter((x) => / /.test(x)).sort();
}

describe("LTspice export", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s: works there as it does here", async (_, e) => {
    const { here, there, notes, text } = await both(e.build());
    expect(text).toMatch(/^Version 4\r\nSHEET 1 \d+ \d+\r\n/);
    expect(text).toMatch(/^[\x20-\x7e\r\n]*$/);
    expect(notes.join()).not.toMatch(/Net labels stand in|Left out/);
    expect(here.errors).toEqual([]);
    expect(there.errors).toEqual([]);
    const all = (r: typeof here) => new Map(r.vectors.filter((v) => /^v\(/.test(v.name)).map((v) => [v.name, v.re[0]]));
    const [a, b] = [all(here), all(there)];
    const shared = [...a.keys()].filter((n) => b.has(n));
    for (const n of shared) expect(Math.abs(a.get(n)! - b.get(n)!), `${n}: ${a.get(n)} here, ${b.get(n)} there`).toBeLessThan(1e-3 + 1e-3 * Math.abs(a.get(n)!));
    // and each voltage without a shared name is found there too
    const rest = [...b.values()];
    for (const [n, v] of a) expect(rest.some((x) => Math.abs(x - v) < 1e-3 + 1e-3 * Math.abs(v)), `${n} = ${v}`).toBe(true);
  });

  it.each(PARTS.filter((d) => d.pins.length > 1).map((d) => [d.type, d] as const))("a %s keeps its behaviour", async (_, d) => {
    const b = new NetBuilder();
    b.part(d.type, d.pins.map((_, i) => `p${i}`), {}, "X1");
    d.pins.forEach((_, i) => {
      // an op-amp needs a supply it can work on: without one the solver takes ages to find a balance
      const volts = d.type === "opamp_ic" ? [3, 2, 1, 5, 0][i] : 3 - (i % 4);
      b.part("vdc", [`s${i}`, "0"], { V: String(volts) }, `V${i + 1}`);
      b.part("resistor", [`s${i}`, `p${i}`], { R: "1k" }, `R${i + 1}`);
    });
    b.c.analysis.kind = "op";
    const { here, there, notes } = await both(b.c);
    expect(notes.join()).not.toMatch(/Left out/);
    expect(here.errors).toEqual([]);
    expect(there.errors).toEqual([]);
    for (const v of here.vectors.filter((x) => /^v\(p\d+\)$/.test(x.name))) {
      const other = there.vectors.find((x) => x.name === v.name)?.re[0];
      expect(other, v.name).toBeDefined();
      expect(Math.abs(v.re[0] - other!), `${v.name}: ${v.re[0]} here, ${other} there`).toBeLessThan(2e-3);
    }
  });

  it("follows parts turned and mirrored any way, with labels where a wire would touch another", async () => {
    // a small generator of its own, so that a failure can be repeated
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const types = ["resistor", "capacitor", "diode", "npn", "pnp", "nmos", "pmos", "njfet", "vdc", "idc", "vcvs", "vccs", "vswitch", "opamp5", "electrolytic", "inductor", "bsource"];
    let labelled = 0;
    for (let run = 0; run < 60; run++) {
      const c = emptyCircuit();
      const n = 4 + rnd(6);
      const ends: Pt[] = [];
      for (let k = 0; k < n; k++) {
        const type = types[rnd(types.length)];
        const p = { id: `p${k}`, type, name: `${getDef(type).prefix}${k + 1}`, x: 60 + (k % 3) * 100 + rnd(3) * 10, y: 60 + Math.floor(k / 3) * 100 + rnd(3) * 10, rot: rnd(4) as Rot, mirror: !!rnd(2), params: defaultParams(getDef(type)) };
        c.parts.push(p);
        ends.push(...getDef(type).pins.map((q) => toWorld(q, p)));
      }
      for (let k = 0; k < n - 1; k++) {
        const [a, b] = [ends[rnd(ends.length)], ends[rnd(ends.length)]];
        if (a.x !== b.x || a.y !== b.y) c.wires.push({ id: `w${k}`, points: a.x === b.x || a.y === b.y ? [a, b] : [a, { x: b.x, y: a.y }, b] });
      }
      ends.forEach((at, k) => k % 5 || c.parts.push({ id: `l${k}`, type: k % 2 ? "label" : "ground", name: `t${rnd(4)}`, x: at.x, y: at.y, rot: 0, mirror: false, params: { net: `t${rnd(4)}` } }));
      const { text, notes } = exportLtspice(c);
      labelled += Number(/Net labels stand in/.test(notes.join()));
      expect(shape(netlistOf(text)), `run ${run}`).toEqual(shape(generateNetlist(c, { saveCurrents: false, analysis: "main" }).text));
    }
    expect(labelled).toBeLessThan(6);
  });

  it("writes the run, the sweep and the user's own lines, and names a probed net", () => {
    const c = EXAMPLES.find((e) => e.id === "rc-lowpass")!.build();
    const r1 = c.parts.find((p) => p.type === "resistor")!;
    c.analysis = { ...c.analysis, kind: "ac", extra: ".param big=2Meg", sweep: { on: true, part: r1.id, param: "R", values: "1k 4.7k 1M" } };
    const lines = exportLtspice(c).text.split("\r\n");
    expect(lines.filter((l) => l.startsWith("TEXT")).map((l) => l.replace(/^.* 2 /, ""))).toEqual(expect.arrayContaining([expect.stringMatching(/^!\.ac dec \d+ \S+ \S+$/), "!.step param swept list 1k 4.7k 1Meg", "!.param big=2Meg"]));
    expect(lines).toContain("SYMATTR Value {swept}");
    c.analysis.sweep = { on: true, part: "@temp", param: "temp", values: "0 25 50" };
    expect(exportLtspice(c).text).toMatch(/!\.step temp list 0 25 50/);
    c.analysis = { ...c.analysis, kind: "tran", sweep: undefined, temp: "85" };
    expect(exportLtspice(c).text).toMatch(/!\.temp 85\r\n/);
    expect(exportLtspice(EXAMPLES.find((e) => e.id === "tl431-supply")!.build()).text).toMatch(/FLAG \d+ \d+ out\r\n/);
  });

  it("opens again as the same circuit", async () => {
    for (const id of ["bjt-amp", "opamp-inverting", "rlc-bandpass", "rectifier", "cmos-inverter", "slew-rate"]) {
      const c = EXAMPLES.find((e) => e.id === id)!.build();
      const back = importLtspice(exportLtspice(c).text, c.title).circuit;
      const kinds = (x: Circuit) => x.parts.map((p) => p.type).filter((t) => !/label|ground|note|probe/.test(t)).sort();
      expect(kinds(back), id).toEqual(kinds(c));
      const op = async (x: Circuit) => (await runNetlist(generateNetlist({ ...x, analysis: { ...x.analysis, kind: "op" } }).text)).vectors.filter((v) => /^v\(/.test(v.name)).map((v) => v.re[0]).sort((a, b) => a - b);
      const [a, b] = [await op(c), await op(back)];
      expect(b.length, id).toBe(a.length);
      a.forEach((v, i) => expect(Math.abs(v - b[i]), `${id}: ${v}, ${b[i]}`).toBeLessThan(0.05));
    }
  });

  it("writes formulas LTspice's way", () => {
    expect(ltFormula("(V(x) > V(vp)) ? (V(x)-V(vp)) : ((V(x) < V(vn)) ? 1 : 0)")).toBe("if((V(x) > V(vp)),(V(x)-V(vp)),(if((V(x) < V(vn)),1,0)))");
    expect(ltFormula("(I(V1)/16)^2")).toBe("(I(V1)/16)**2");
    expect(ltFormula("V(a)>1 && V(b)>1 ? 5 : 0")).toBe("if(V(a)>1 & V(b)>1,5,0)");
    expect(ltFormula("max(V(a) ? 1 : 2, 3)")).toBe("max(if(V(a),1,2), 3)");
    expect(ltFormula("mystery(V(a))")).toBeNull();
  });
});

interface Chain {
  c: Circuit;
  part(...a: Parameters<NetBuilder["part"]>): Chain;
}

describe("LTspice export of formulas, names and settings", () => {
  const made = (build: (b: Chain) => unknown) => {
    const b = new NetBuilder();
    const chain: Chain = { c: b.c, part: (...a) => (b.part(...a), chain) };
    chain.part("vdc", ["in", "0"], { V: "5" }, "V1").part("resistor", ["in", "0"], { R: "1k" }, "R1");
    build(chain);
    return exportLtspice(b.c);
  };
  it.each([
    ["V(in)>1 ? 5 : 0", "v", /SYMBOL bv [\s\S]*Value V=if\(V\(in\)>1,5,0\)/],
    ["V(in)>1 ? 5m : 0", "i", /SYMBOL bi2 [\s\S]*Value I=if\(V\(in\)>1,5m,0\)/],
  ])("%s as a %s source", (expr, out, says) => {
    expect(made((b) => b.part("bsource", ["x", "0"], { expr, out }, "B1").part("resistor", ["x", "0"], { R: "1k" }, "R2")).text).toMatch(says);
  });
  it("writes formulas in values and lines the way LTspice has them", () => {
    const { text, notes } = made((b) => {
      b.part("resistor", ["in", "0"], { R: "{2^3*x}" }, "R2").part("resistor", ["in", "0"], { R: "{x>1?1k:2k}" }, "R3");
      b.part("bsource", ["y", "0"], { expr: "sq(V(in))+temper" }, "B1").part("resistor", ["y", "0"], {}, "R4");
      b.c.analysis.extra = ".param x=2 y={x^2} z = x>1 ? 3 : 4\n.func sq(a) {a^2}\nE7 e 0 vol='V(in)^2'\nR7 e 0 1k\nB8 f 0 V={V(in)>1 ? 5 : 0}\nR8 f 0 1k";
    });
    expect(notes.join()).not.toMatch(/Left out/);
    for (const w of ["{2**3*x}", "{if(x>1,1k,2k)}", "y={x**2}", "sq(a) {a**2}", "value={V(in)**2}", "V={if(V(in)>1,5,0)}", "V=sq(V(in))+temp"]) expect(text).toContain(w);
    expect(text).toMatch(/z = if\(x>1,3,4\)/);
    expect(text).not.toMatch(/\^|\?|temper/);
  });
  it("names the nets that a formula mentions", () => {
    const c = emptyCircuit();
    const add = (type: string, name: string, x: number, y: number, params = {}) => c.parts.push({ id: name, type, name, x, y, rot: 1, mirror: false, params: { ...defaultParams(getDef(type)), ...params } });
    add("resistor", "R1", 100, 100), add("resistor", "R2", 100, 200);
    c.wires.push({ id: "w", points: [{ x: 100, y: 130 }, { x: 100, y: 170 }] });
    const net = generateNetlist(c).nets.pinNets.get("R1")![1];
    expect(net).toMatch(/^N\d+$/);
    c.analysis.extra = `.ic V(${net})=3`;
    expect(exportLtspice(c).text).toMatch(new RegExp(`FLAG \\d+ \\d+ ${net}\\b`));
  });
  it("takes labels that differ in capitals for one net", () => {
    expect(made((b) => b.part("resistor", ["in", "Out"], {}, "R2").part("resistor", ["out", "0"], {}, "R3")).text).toMatch(/^Version 4/);
  });
  it("keeps the settings that LTspice has, and says which are gone", () => {
    const { text, notes } = made((b) => void (b.c.analysis.extra = ".options method=gear reltol=1e-6 abstol=1p\n.options rshunt=1e9 gmin=1e-15"));
    expect(text).toContain("!.options method=gear reltol=1e-6 abstol=1p");
    expect(text).toContain("!.options gmin=1e-15");
    expect(notes.join()).toMatch(/rshunt=1e9/);
  });
  it("writes a noise run, and mentions tolerance runs", () => {
    const { text } = made((b) => {
      Object.assign(b.c.analysis, { kind: "ac", noise: { on: true, out: "in", source: "V1" } });
      b.c.parts.find((p) => p.name === "V1")!.params.ac = "1";
    });
    expect(text).toMatch(/!\.noise v\(in\) V1 dec \S+ \S+ \S+\r/i);
  });
  it("gives swept values their unit, and a name of their own", () => {
    const { text } = made((b) => {
      b.part("capacitor", ["in", "0"], { C: "1F" }, "C1");
      Object.assign(b.c.analysis, { kind: "tran", extra: ".param swept=3k", sweep: { on: true, part: b.c.parts.find((p) => p.name === "C1")!.id, param: "C", values: "1F 2F" } });
    });
    expect(text).toContain(".step param swept2 list 1 2");
    expect(text).toContain("Value {swept2}");
  });
  it("gives every part a name of its own", () => {
    const { text } = made((b) => b.part("opamp", ["a", "in", "b"], {}, "A 1").part("opamp", ["a", "in", "c"], {}, "A_1"));
    const names = [...text.matchAll(/InstName (\S+)/g)].map((m) => m[1].toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});

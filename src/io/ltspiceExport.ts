/**
 * Writes a circuit as an LTspice schematic (.asc).
 *
 * Parts that LTspice has a symbol for become that symbol, next to where they are here, with short wires to
 * the places our pins have. Every other part comes along as SPICE lines on the sheet, which LTspice adds to
 * its netlist as they are, and its pins get net labels. So the whole circuit runs there, not only what can
 * be drawn. Afterwards the connections of the drawing are worked out as LTspice does and compared with ours:
 * if one is wrong, net labels replace all wires.
 */
import { generateNetlist } from "../model/netlist";
import { isGroundName, sanitizeNet } from "../model/nets";
import { eq, noiseOf, toWorld, type Circuit, type PartInstance, type Pt } from "../model/types";
import { statements } from "../model/undefinedNames";
import { spiceValue } from "../model/units";
import { getDef } from "../parts/library";
import { sweepTarget, TEMP_ID } from "../sim/sweep";
import { connections, on, type Drawing } from "./drawing";
import { OPAMP5, SHAPES } from "./ltspice";

/** Our 10 px are a step of LTspice's grid. */
const SCALE = 1.6;
const STEP = 16;
const grid = (v: number) => Math.round(v / STEP) * STEP;

// ---------- formulas ----------

/** What LTspice's formulas know of what ours use. */
const FUNCTIONS = /^(v|i|abs|acos|asin|atan|atan2|ceil|cos|cosh|exp|floor|if|int|limit|ln|log|log10|max|min|pow|pwr|sgn|sin|sinh|sqrt|tan|tanh|u|uramp|table)$/i;

/** "a ? b : c" as if(a,b,c), at any depth. */
function noTernary(s: string): string {
  let depth = 0;
  // what stands in parentheses, or between commas, is a formula of its own
  let out = "";
  let piece = "";
  const flat = (t: string): string => {
    let level = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === "(") level++;
      else if (t[i] === ")") level--;
      else if (t[i] === "?" && !level) {
        let open = 0;
        for (let k = i + 1; k < t.length; k++) {
          if (t[k] === "(") level++;
          else if (t[k] === ")") level--;
          else if (level) continue;
          else if (t[k] === "?") open++;
          else if (t[k] === ":" && open-- === 0) return `if(${t.slice(0, i).trim()},${flat(t.slice(i + 1, k)).trim()},${flat(t.slice(k + 1)).trim()})`;
        }
        return t;
      }
    }
    return t;
  };
  for (const ch of s) {
    if (ch === "(" && depth++ === 0) {
      out += `${piece}(`;
      piece = "";
    } else if (ch === ")" && --depth === 0) {
      out += `${list(piece)})`;
      piece = "";
    } else piece += ch;
  }
  return flat(out + piece);

  function list(inner: string): string {
    const parts: string[] = [];
    let level = 0;
    let from = 0;
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === "(") level++;
      else if (inner[i] === ")") level--;
      else if (inner[i] === "," && !level) {
        parts.push(inner.slice(from, i));
        from = i + 1;
      }
    }
    return [...parts, inner.slice(from)].map(noTernary).join(",");
  }
}

/** A formula as LTspice writes it, or null when it uses something LTspice hasn't got. */
export function ltFormula(given: string, own: ReadonlySet<string> = NONE): string | null {
  // the same lookup under another name
  const expr = given.replace(/\bpwl\s*\(/gi, "table(");
  // what is in braces is a formula by itself
  const inner: string[] = [];
  const bare = expr.replace(/\{([^{}]*)\}/g, (_, t: string) => `\u0001${inner.push(t) - 1}\u0001`);
  if (/[=!]=/.test(bare)) return null;
  for (const [, name] of bare.matchAll(/([a-z_]\w*)\s*\(/gi)) if (!FUNCTIONS.test(name) && !own.has(name.toLowerCase())) return null;
  // "^" is an exclusive or there, "&&" is "&", and the temperature has another name
  const out = noTernary(bare.replace(/\*\*|\^/g, "**").replace(/&&/g, "&").replace(/\|\|/g, "|").replace(/\btemper\b/gi, "temp"));
  if (out.includes("?")) return null;
  const done = inner.map((t) => ltFormula(t, own));
  return done.includes(null) ? null : out.replace(/\u0001(\d+)\u0001/g, (_, k: string) => `{${done[+k]}}`);
}
const NONE: ReadonlySet<string> = new Set();

/** A line whose formulas, in braces or quotes, are as LTspice writes them, or null when one can't be. */
function ltBraces(line: string, own: ReadonlySet<string>): string | null {
  let ok = true;
  const out = line.replace(/\{([^{}]*)\}|'([^']*)'/g, (_, a: string | undefined, b: string | undefined) => {
    const f = ltFormula(a ?? b ?? "", own);
    ok &&= f !== null;
    return `{${f}}`;
  });
  return ok ? out : null;
}

/** A line of our netlist as LTspice reads it, or null when it can't. */
function ltLine(line: string, own: ReadonlySet<string> = NONE): string | null {
  const l = line.trim();
  if (/^a/i.test(l) || /^\.include/i.test(l) || /^\.model\s+\S+\s+(d_|a[a-z]*_|adc|dac)/i.test(l)) return null;
  const b = /^(b\S*\s+\S+\s+\S+\s+[vi]\s*=)(.*)$/i.exec(l);
  if (b) {
    const f = ltFormula(b[2].trim(), own);
    return f && `${b[1]}${f}`;
  }
  if (/^\.params?\s/i.test(l)) {
    // a value needs no braces there
    let ok = true;
    const out = l.replace(/([a-z_]\w*\s*=(?!=)\s*)((?:(?!\s[a-z_]\w*\s*=(?!=)).)*)/gi, (_, name: string, v: string) => {
      const f = ltBraces(v, own);
      const g = f && (/^\{[^{}]*\}$/.test(f.trim()) ? f : ltFormula(f, own));
      ok &&= g !== null;
      return `${name}${g}`;
    });
    return ok ? out : null;
  }
  // a source whose whole value is a formula
  const made = /^[eg]/i.test(l) ? l.replace(/\b(vol|cur)\s*=\s*(?=['{])/i, "value=") : l;
  return ltBraces(made.replace(/\bSIN\s*\(/i, "SINE("), own);
}

/** Statements of a netlist, with each .subckt and its inside as one. */
function blocks(netlist: string): string[][] {
  const out: string[][] = [];
  let inside = 0;
  for (const l of statements(netlist)) {
    if (/^\.subckt\b/i.test(l) && inside++ === 0) out.push([l]);
    else if (inside) out.at(-1)!.push(l);
    else out.push([l]);
    if (/^\.ends\b/i.test(l)) inside = Math.max(0, inside - 1);
  }
  return out;
}

// ---------- parts with a symbol ----------

interface Symbol {
  file: string;
  name: string;
  value: string;
  more?: string;
  /** LTspice's pins, and which of ours each is */
  pins: [number, number][];
  map: number[];
  /** definitions it needs, that our netlist hasn't got */
  needs?: string;
}

const FOLDER: Record<string, string> = { opamp: "Opamps\\\\opamp" };
const IDEAL = ".subckt OC_IDEAL inn inp out params: Aol=1Meg\nE1 out 0 inp inn {Aol}\n.ends OC_IDEAL";
const OPAMP = [".subckt OC_OPAMP inp inn vp vn out params: Avol=100k GBW=1Meg", "Rin inp inn 10Meg", "G1 0 int inp inn {Avol/1k}", "R1 int 0 1k", "C1 int 0 {Avol/(6.2832*1k*GBW)}", "B1 o1 0 V=max(min(V(int),V(vp)-0.05),V(vn)+0.05)", "Ro o1 out 10", "Rq vp vn 100k", ".ends OC_OPAMP"].join("\n");

/** Parts whose one line in the netlist is all there is to say, by type. */
const SIMPLE: Record<string, string> = {
  resistor: "res", capacitor: "cap", inductor: "ind",
  diode: "diode", schottky: "schottky", zener: "zener", led: "led",
  npn: "npn", pnp: "pnp", nmos: "nmos", pmos: "pmos", njfet: "njf", pjfet: "pjf",
  vdc: "voltage", vsin: "voltage", mains: "voltage", vpulse: "voltage", vpwl: "voltage", vexp: "voltage",
  idc: "current", isin: "current", ipulse: "current", ipwl: "current",
  vcvs: "e", vccs: "g2", vswitch: "sw",
};
/** How many nodes a line has, by its first letter. */
const NODES: Record<string, number> = { r: 2, c: 2, l: 2, d: 2, v: 2, i: 2, b: 2, q: 3, j: 3, m: 4, e: 4, g: 4, s: 4 };

function symbolOf(p: PartInstance, lines: string[], own: ReadonlySet<string>): Symbol | null {
  const param = (k: string) => p.params[k] ?? getDef(p.type).params.find((q) => q.key === k)?.default ?? "";
  const from = (file: string, value: string, more?: string): Symbol => ({ file: FOLDER[file] ?? file, name: lines[0].split(/\s+/)[0], value, more, pins: SHAPES[file].pins[0].slice(0, SHAPES[file].map.length), map: SHAPES[file].map });
  if (p.type === "opamp") return { ...from("opamp", "OC_IDEAL", `Aol=${lines[0].split(/\s+/)[5]}`), file: "Opamps\\\\opamp", name: p.name, needs: IDEAL };
  if (p.type === "opamp5") return { file: "Opamps\\\\opamp2", name: p.name, value: "OC_OPAMP", more: `Avol=${spiceValue(param("A"))} GBW=${spiceValue(param("GBW"), "Hz")}`, pins: OPAMP5.pins[0], map: OPAMP5.map, needs: OPAMP };
  if (p.type === "opamp_ic" && lines.length === 1) return { file: "Opamps\\\\opamp2", name: p.name, value: `${lines[0].split(/\s+/)[6]}_LT`, pins: OPAMP5.pins[0], map: OPAMP5.map };
  if (p.type === "electrolytic") {
    const extra = [`Rser=${spiceValue(param("esr") || "0")}`, `V=${spiceValue(param("vrated"))}`, ...(param("ic") ? [`IC=${spiceValue(param("ic"), "V")}`] : [])];
    return from("polcap", spiceValue(param("C"), "F"), extra.join(" "));
  }
  if (p.type === "inductor" && lines.length <= 2 && !lines.some((l) => /^b/i.test(l))) return from("ind", spiceValue(param("L"), "H"), param("rser") ? `Rser=${spiceValue(param("rser"), "Ω")}` : undefined);
  if (p.type === "tline") return { ...from("tline", `Td=${spiceValue(param("Td"), "s")} Z0=${spiceValue(param("Z0"), "Ω")}`), name: lines[1].split(/\s+/)[0] };
  // the second line is its series resistance
  if (lines.length === 2 && p.type === "capacitor" && param("esr")) return from("cap", spiceValue(param("C"), "F"), [`Rser=${spiceValue(param("esr"), "Ω")}`, ...(param("ic") ? [`IC=${spiceValue(param("ic"), "V")}`] : [])].join(" "));
  const inner = lines.length === 2 && SIMPLE[p.type] === "voltage" && param("rser") ? `Rser=${spiceValue(param("rser"), "Ω")}` : "";
  if (lines.length !== 1 && !inner) return null;
  const words = lines[0].split(/\s+/);
  const letter = words[0][0].toLowerCase();
  // a power MOSFET's model has no pin for the substrate, any other has it on the source
  const rest = words.slice(1 + (letter === "m" && words[3] !== words[4] ? 3 : NODES[letter])).join(" ");
  if (p.type === "bsource") {
    const [, out, expr] = /^([vi])\s*=\s*(.*)$/i.exec(rest) ?? [];
    const f = expr ? ltFormula(expr, own) : null;
    return f ? from(/i/i.test(out) ? "bi2" : "bv", `${out.toUpperCase()}=${f}`) : null;
  }
  const file = Object.hasOwn(SIMPLE, p.type) ? SIMPLE[p.type] : undefined;
  if (!file) return null;
  if (file === "voltage" || file === "current") {
    const ac = /\bAC\s+\S+/i.exec(rest)?.[0];
    const wave = rest.replace(/\bAC\s+\S+/i, "").replace(/\bSIN\s*\(/i, "SINE(").trim();
    return from(file, /\(/.test(wave) ? wave.replace(/^DC\s+\S+\s*/i, "") : wave.replace(/^DC\s+/i, "") || "0", [ac, inner].filter(Boolean).join(" ") || undefined);
  }
  // a switch's ends in the netlist's order, though either will do
  if (file === "sw") return { ...from(file, rest), map: [0, 1, 2, 3] };
  const at = rest.search(/\s/);
  // a device's name, and then its size
  return at > 0 && /[dqjm]/.test(letter) ? from(file, rest.slice(0, at), rest.slice(at + 1)) : from(file, rest);
}

const TURNS = ["R0", "R90", "R180", "R270", "M0", "M90", "M180", "M270"];
/** LTspice turns a symbol and mirrors it after that. */
function turned([x, y]: [number, number], turn: string): Pt {
  for (let k = Number(turn.slice(1)) / 90; k > 0; k--) [x, y] = [-y, x];
  return { x: (turn[0] === "M" ? -x : x) + 0, y: y + 0 };
}

/** Only plain characters: LTspice's older versions read a file in the computer's own code page. */
const plain = (s: string) =>
  s.replace(/Ω/g, "Ohm").replace(/[µμ]/g, "u").replace(/[−–—]/g, "-").replace(/[“”]/g, '"').replace(/[’‘]/g, "'").replace(/×/g, "x").replace(/·/g, "*").replace(/≈/g, "~").replace(/°/g, " deg ").replace(/±/g, "+/-").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e\n]/g, "?");

interface Pin {
  at: Pt;
  net: string;
}

export interface LtspiceFile {
  text: string;
  /** what is different there, or left out */
  notes: string[];
}

export function exportLtspice(c: Circuit): LtspiceFile {
  const nl = generateNetlist(c, { saveCurrents: false, analysis: "main" });
  const functions = new Set([...c.analysis.extra.matchAll(/^\s*\.func\s+([a-z_]\w*)/gim)].map((m) => m[1].toLowerCase()));
  const notes: string[] = [];
  const pt = (p: Pt): Pt => ({ x: grid(p.x * SCALE), y: grid(p.y * SCALE) });
  const isZero = (n: string) => isGroundName(n);
  const d: Drawing = { wires: [], flags: [] };
  const flag = (at: Pt, net: string) => d.flags.some((f) => eq(f.at, at)) || d.flags.push({ at, name: isZero(net) ? "0" : net });

  // which lines of the netlist are whose
  const deck = blocks(nl.text);
  const owner = new Map<string, string>();
  for (const [id, els] of nl.partElements) for (const e of els) owner.set(e, id);
  const own = new Map<string, string[]>();
  const rest: string[][] = [];
  for (const b of deck) {
    const id = b.length === 1 && !b[0].startsWith(".") ? owner.get(b[0].split(/\s+/)[0].toLowerCase()) : undefined;
    if (id) own.set(id, [...(own.get(id) ?? []), b[0]]);
    else rest.push(b);
  }

  // our wires and labels, and the places our pins have
  const places: Pin[] = [];
  const texts: { at: Pt; text: string; code: boolean }[] = [];
  const symbols: { s: Symbol; at: Pt; turn: string; pins: Pin[] }[] = [];
  const drawn: { p: PartInstance; s: Symbol; pins: Pin[] }[] = [];
  const asLines: string[] = [];
  const gone: string[] = [];
  const needs = new Set<string>();
  for (const w of c.wires) for (let i = 1; i < w.points.length; i++) if (!eq(pt(w.points[i - 1]), pt(w.points[i]))) d.wires.push([pt(w.points[i - 1]), pt(w.points[i])]);
  const swept = sweepTarget(c);
  const sweepLines: string[] = [];
  for (const p of c.parts) {
    const def = getDef(p.type);
    const nets = nl.nets.pinNets.get(p.id) ?? [];
    const pins = def.pins.map((pin, i): Pin => ({ at: pt(toWorld(pin, p)), net: nets[i] }));
    if (p.type === "note") {
      if (p.params.text?.trim()) texts.push({ at: pt(p), text: p.params.text.trim(), code: false });
      continue;
    }
    const lines = own.get(p.id) ?? [];
    if (!lines.length) {
      // labels and grounds
      if (p.type === "ground" || p.type === "label") for (const q of pins) flag(q.at, q.net);
      else if (pins.length && !/probe/.test(p.type)) gone.push(p.name);
      continue;
    }
    const s = symbolOf(p, lines, functions);
    const [value, more] = s ? [ltBraces(s.value, functions), ltBraces(s.more ?? "", functions)] : [];
    if (s && typeof value === "string" && typeof more === "string") {
      s.value = value;
      if (s.more) s.more = more;
      if (swept?.dims.length === 1 && swept.part.id === p.id && /^(R|C|L|V|I)$/.test(swept.param.key) && !/\s/.test(s.value)) {
        let name = "swept";
        for (let k = 2; new RegExp(`\\b${name}\\b`, "i").test(nl.text); k++) name = `swept${k}`;
        s.value = `{${name}}`;
        sweepLines.push(`.step param ${name} list ${swept.values.map((v) => spiceValue(v, swept.param.unit)).join(" ")}`);
      }
      drawn.push({ p, s, pins });
      if (s.needs) needs.add(s.needs);
      places.push(...pins);
      continue;
    }
    const code = lines.map((l) => ltLine(l, functions));
    if (code.some((l) => l === null)) {
      gone.push(p.name);
      continue;
    }
    // a board has many pins that nothing uses
    const words = new Set((code as string[]).join(" ").split(/[^\w+-]+/));
    const named = pins.filter((q) => words.has(q.net) && (q.net !== "0" || def.pins.length < 9));
    places.push(...pins);
    for (const q of named) flag(q.at, q.net);
    texts.push({ at: { x: pins[0].at.x, y: pins[0].at.y - 3 * STEP }, text: `${p.name}: ${def.title}`, code: false });
    asLines.push([`* ${p.name}: ${def.title}`, ...(code as string[])].join("\n"));
  }

  // symbols, as near to our pins as they get without touching what they shouldn't
  const count = new Map<string, number>();
  for (const q of places) count.set(q.net, (count.get(q.net) ?? 0) + 1);
  const netOf = netsOf(d, places);
  const taken: Pin[] = [...places];
  for (const { s, pins } of drawn) {
    const goal = s.map.map((k) => pins[k]);
    let best = { cost: Infinity, at: { x: 0, y: 0 }, turn: "R0" };
    for (const turn of TURNS) {
      const at = s.pins.map((q) => turned(q, turn));
      const mean = (k: "x" | "y") => goal.reduce((t, g, i) => t + g.at[k] - at[i][k], 0) / goal.length;
      const [mx, my] = [grid(mean("x")), grid(mean("y"))];
      for (const dx of [0, -STEP, STEP]) for (const dy of [0, -STEP, STEP]) {
        const place = at.map((a) => ({ x: a.x + mx + dx, y: a.y + my + dy }));
        let cost = place.reduce((t, a, i) => t + Math.abs(a.x - goal[i].at.x) + Math.abs(a.y - goal[i].at.y) + (a.x !== goal[i].at.x && a.y !== goal[i].at.y ? STEP : 0), 0);
        if (cost >= best.cost) continue;
        place.forEach((a, i) => {
          if (taken.some((q) => q.net !== goal[i].net && eq(q.at, a)) || d.wires.some(([p, q], k) => netOf[k] !== goal[i].net && on(a, p, q))) cost += 1000;
        });
        if (cost < best.cost) best = { cost, at: { x: mx + dx, y: my + dy }, turn };
      }
    }
    const at = s.pins.map((q, i): Pin => ({ at: { x: turned(q, best.turn).x + best.at.x, y: turned(q, best.turn).y + best.at.y }, net: goal[i].net }));
    taken.push(...at);
    symbols.push({ s, at: best.at, turn: best.turn, pins: at });
  }

  // short wires from the symbols' pins to the places ours have, or labels at both ends
  const wireNet = [...netOf];
  const clear = (path: Pt[], net: string) =>
    path.slice(1).every((b, i) => {
      const a = path[i];
      return (
        !taken.some((q) => q.net !== net && on(q.at, a, b)) &&
        !d.flags.some((f) => f.name !== (isZero(net) ? "0" : net) && on(f.at, a, b)) &&
        !d.wires.some(([p, q], k) => wireNet[k] !== net && (on(p, a, b) || on(q, a, b) || on(a, p, q) || on(b, p, q)))
      );
    });
  drawn.forEach(({ s, pins }, n) => {
    s.map.forEach((k, i) => {
      const [from, to, net] = [symbols[n].pins[i].at, pins[k].at, pins[k].net];
      if (eq(from, to) || count.get(net)! < 2 && !d.flags.some((f) => eq(f.at, to))) return;
      const tries: Pt[][] = from.x === to.x || from.y === to.y ? [[from, to]] : [[from, { x: from.x, y: to.y }, to], [from, { x: to.x, y: from.y }, to]];
      for (const by of [1, -1, 2, -2, 3, -3]) {
        const [x, y] = [from.x + by * STEP, from.y + by * STEP];
        tries.push([from, { x, y: from.y }, { x, y: to.y }, to], [from, { x: from.x, y }, { x: to.x, y }, to]);
      }
      const path = tries.map((t) => t.filter((p, j) => !j || !eq(p, t[j - 1]))).find((t) => clear(t, net));
      if (path)
        for (let j = 1; j < path.length; j++) {
          d.wires.push([path[j - 1], path[j]]);
          wireNet.push(net);
        }
      else {
        flag(from, net);
        flag(to, net);
      }
    });
  });

  const all: Pin[] = [...symbols.flatMap((s) => s.pins), ...places.filter((q) => d.flags.some((f) => eq(f.at, q.at)))];
  const joined = (): boolean => {
    const id = connections(d, [...all.map((q) => q.at), ...d.flags.map((f) => f.at)]);
    const net = new Map<number, string>();
    const back = new Map<string, number>();
    return [...all.map((q) => q.net), ...d.flags.map((f) => f.name)].every((raw, i) => {
      const n = isZero(raw) ? "0" : raw.toLowerCase();
      if (!net.has(id[i]) && !back.has(n)) net.set(id[i], n), back.set(n, id[i]);
      return net.get(id[i]) === n && back.get(n) === id[i];
    });
  };
  if (!joined()) {
    d.wires.length = 0;
    d.flags.length = 0;
    for (const q of all) flag(q.at, q.net);
    if (!joined()) throw new Error("This circuit's connections can't be drawn for LTspice.");
    notes.push("Net labels stand in for the wires: they couldn't be drawn on LTspice's grid. Everything is still connected as it is here.");
  }

  // everything that isn't a part: models, subcircuits, the user's own lines, the run
  const used = [...symbols.map(({ s }) => `${s.value} ${s.more ?? ""}`), ...asLines].join("\n").toLowerCase();
  const code: string[] = [...needs, ...asLines];
  const skipped: string[] = [];
  const typed = new Set(statements(`\n${c.analysis.extra}`).map((l) => l.trim().toLowerCase()));
  for (const b of rest) {
    const head = b[0];
    const mine = typed.has(head.trim().toLowerCase());
    if (/^\.(save|end|tran|ac|dc|op|noise|temp)\b/i.test(head)) {
      if (mine && !/^\.(save|end)\b/i.test(head)) skipped.push(head.trim());
      continue;
    }
    if (/^\.opt(ions?)?\b/i.test(head)) {
      const all = head.trim().replace(/\s*=\s*/g, "=").split(/\s+/).slice(1);
      const kept = all.filter((o) => (mine || !/^method=/i.test(o)) && /^(reltol|abstol|vntol|gmin|chgtol|trtol|itl\d|tnom|method)=/i.test(o));
      if (kept.length) code.push(`.options ${kept.join(" ")}`);
      const lost = all.filter((o) => !kept.includes(o));
      if (mine && lost.length) skipped.push(`.options ${lost.join(" ")}`);
      continue;
    }
    if (/^\.subckt\b/i.test(head)) {
      const name = head.split(/\s+/)[1];
      const amp = used.includes(`${name.toLowerCase()}_lt`);
      if (name === "OC_OPAMP" && !asLines.some((l) => /\bOC_OPAMP\b/.test(l))) continue;
      const body = b.map((l) => ltLine(l, functions));
      if (body.some((l) => l === null)) skipped.push(name);
      else code.push(...[(body as string[]).join("\n")], ...(amp ? [`.subckt ${name}_LT inp inn vp vn out\nX1 inp inn out vp vn ${name}\n.ends ${name}_LT`] : []));
      continue;
    }
    if (/^\.include\s+\S*modelcard/i.test(head)) {
      notes.push("The models of the CMOS process aren't in the file: its transistors need a .include line for models of your own there.");
      continue;
    }
    const l = ltLine(head, functions);
    if (l === null) skipped.push(head.split(/\s+/).slice(0, 2).join(" "));
    else code.push(l);
  }
  if (gone.length) notes.push(`Left out, because LTspice can't simulate ${gone.length > 1 ? "them" : "it"}: ${gone.join(", ")}.`);
  if (skipped.length) notes.push(`Left out, because LTspice doesn't know ${skipped.length > 1 ? "them" : "it"}: ${skipped.join(", ")}.`);
  if (asLines.length) notes.push("Parts without a symbol in LTspice are there as SPICE lines, joined to the drawing by net labels.");
  if (c.parts.some((p) => p.type === "esp32")) notes.push("LTspice can't run an ESP32's program: its pins do nothing there.");

  const noise = c.analysis.kind === "ac" && noiseOf(c).on ? generateNetlist(c, { saveCurrents: false, analysis: "main", noise: noiseOf(c) }) : null;
  const run = (noise ?? nl).text.split("\n").filter((l) => /^\.(tran|ac|dc|op|noise|temp)\b/i.test(l) && !typed.has(l.trim().toLowerCase())).map((l) => {
    const [cmd, ...a] = l.trim().split(/\s+/);
    if (/^\.noise$/i.test(cmd)) return `${cmd} ${a.slice(0, 6).join(" ")}`;
    // LTspice has the step last, and the name of a source as it is in the netlist
    if (/^\.tran$/i.test(cmd)) return `.tran 0 ${a[1]} ${a[2] ?? "0"} ${a[0]}`;
    return l.trim();
  });
  if (swept && !sweepLines.length) {
    if (swept.dims.length === 1 && swept.part.id === TEMP_ID) sweepLines.push(`.step temp list ${swept.values.map((v) => spiceValue(v)).join(" ")}`);
    else notes.push("The sweep is left out.");
  }
  if (c.analysis.tol?.on) notes.push("The tolerance runs are left out: this is the circuit with every part at its own value.");

  // a probe's name helps to find the signal there, on a net that has no name yet
  const names = new Set([...nl.nets.pinNets.values()].flat().map((n) => n.toLowerCase()));
  const spoken = [...code, ...run, ...symbols.map(({ s }) => s.value)].join("\n").toLowerCase();
  // a net that a formula or a line names must have that name there too, where LTspice counts in its own way
  const said = new Set(spoken.split(/[^\w+-]+|(?<=\()[+-]/));
  for (const q of [...symbols.flatMap((s) => s.pins), ...places]) {
    const n = q.net.toLowerCase();
    if (!isZero(q.net) && said.has(n) && !d.flags.some((f) => f.name.toLowerCase() === n)) flag(q.at, q.net);
  }
  for (const p of c.parts) {
    const net = p.type === "vprobe" ? nl.nets.pinNets.get(p.id)?.[0] : undefined;
    const name = sanitizeNet(p.name);
    const at = pt(p.type === "vprobe" ? toWorld(getDef(p.type).pins[0], p) : p);
    if (!net || !/^n\d+$/i.test(net) || names.has(name.toLowerCase()) || isZero(name) || spoken.includes(net.toLowerCase()) || d.flags.some((f) => f.name === net) || !d.wires.some(([a, b]) => on(at, a, b))) continue;
    names.add(name.toLowerCase());
    d.flags.push({ at, name });
  }

  const xs = [...d.wires.flat(), ...symbols.map((s) => s.at), ...d.flags.map((f) => f.at)];
  const left = Math.min(0, ...xs.map((p) => p.x));
  let y = Math.max(0, ...xs.map((p) => p.y)) + 10 * STEP;
  const out = ["Version 4", `SHEET 1 ${Math.max(880, ...xs.map((p) => p.x + 200))} ${Math.max(680, y + 400)}`];
  for (const [a, b] of d.wires) out.push(`WIRE ${b.x} ${b.y} ${a.x} ${a.y}`);
  for (const f of d.flags) out.push(`FLAG ${f.at.x} ${f.at.y} ${f.name}`);
  // names that differ here only in a sign or an accent
  const inUse = new Set(asLines.flatMap((l) => l.split("\n").map((x) => x.split(/\s+/)[0].toLowerCase())));
  const unique = (name: string) => {
    const base = plain(name).replace(/\s+/g, "_");
    let n = base;
    for (let k = 2; inUse.has(n.toLowerCase()); k++) n = `${base}_${k}`;
    inUse.add(n.toLowerCase());
    return n;
  };
  for (const { s, at, turn } of symbols) {
    out.push(`SYMBOL ${s.file} ${at.x} ${at.y} ${turn}`, `SYMATTR InstName ${unique(s.name)}`, `SYMATTR Value ${plain(s.value)}`);
    if (s.more) out.push(`SYMATTR ${/^AC\b|^[WL]=/i.test(s.more) ? "Value2" : "SpiceLine"} ${plain(s.more)}`);
  }
  const write = (at: Pt, text: string, mark: "!" | ";") => out.push(`TEXT ${at.x} ${at.y} Left 2 ${mark}${plain(text).replace(/\n/g, "\\n")}`);
  for (const t of texts) write(t.at, t.text, ";");
  for (const block of [...run, ...sweepLines, ...code]) {
    write({ x: left, y }, block, "!");
    y += (block.split("\n").length + 1) * 2 * STEP;
  }
  return { text: `${out.join("\r\n")}\r\n`, notes };
}

/** The net of each wire, from the pins and labels on it. */
function netsOf(d: Drawing, pins: Pin[]): string[] {
  const id = connections(d, [...d.wires.map(([a]) => a), ...pins.map((p) => p.at), ...d.flags.map((f) => f.at)]);
  const n = d.wires.length;
  const net = new Map<number, string>();
  pins.forEach((p, i) => net.set(id[n + i], p.net));
  d.flags.forEach((f, i) => net.has(id[n + pins.length + i]) || net.set(id[n + pins.length + i], f.name));
  return d.wires.map((_, i) => net.get(id[i]) ?? `?${id[i]}`);
}

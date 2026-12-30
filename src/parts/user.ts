/**
 * User-made components: a ComponentDef (pure data) becomes a part like any other, with a
 * generated box symbol and a SPICE subcircuit generated from its inner circuit.
 */
import { boardOf } from "./esp32";
import { toWorld, uid, type Circuit, type ComponentDef, type PortSide, type Pt, type SymbolStyle } from "../model/types";
import { parseSpice, renameSpice } from "./spiceImport";
import { generateNetlist } from "../model/netlist";
import { spiceValue as sv } from "../model/units";
import { getDef, isUserType, nmos, pmos, registerUserDef, userDef } from "./library";
import type { PartDef, Symbol } from "./types";

const COMPONENTS = new Map<string, ComponentDef>();

export const componentType = (d: Pick<ComponentDef, "id" | "rev">) => `user:${d.id}:${d.rev}`;
export const componentOf = (type: string) => COMPONENTS.get(type);
/** The library id of a user part type ("user:<id>:<rev>" → id). */
export const componentId = (type: string) => (isUserType(type) ? type.split(":")[1] : null);

const subcktName = (d: ComponentDef) => `oc_${d.id}_r${d.rev}`.replace(/[^A-Za-z0-9_]/g, "_").toLowerCase();

/** Make a component known in this session (and the components it uses). The first copy of a version wins. */
export function registerComponent(d: ComponentDef) {
  const type = componentType(d);
  if (COMPONENTS.has(type)) return type;
  for (const inner of Object.values(d.circuit.components ?? {})) registerComponent(inner);
  COMPONENTS.set(type, d);
  registerUserDef(buildPartDef(d));
  return type;
}

export function registerComponents(map: Record<string, ComponentDef> | undefined) {
  for (const d of Object.values(map ?? {})) registerComponent(d);
}

/** Definitions of the user components a circuit uses (for saving it), or undefined if none. */
export function collectComponents(c: Circuit): Record<string, ComponentDef> | undefined {
  const out: Record<string, ComponentDef> = {};
  for (const p of c.parts) {
    if (!isUserType(p.type) || out[p.type]) continue;
    const d = COMPONENTS.get(p.type) ?? c.components?.[p.type];
    if (d) out[p.type] = d;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The circuit with exactly the component definitions it uses attached. */
export function withComponents(c: Circuit): Circuit {
  const { components: _old, ...rest } = c;
  const components = collectComponents(c);
  return components ? { ...rest, components } : rest;
}

// ---------- symbol ----------

const STEP = 20;
const LEAD = 20;

/** To the 10 px grid. */
const snap = (v: number) => Math.round(v / 10) * 10;

export interface Layout {
  pins: { name: string; x: number; y: number }[];
  body: { x: number; y: number; w: number; h: number };
}

/** Longest name shown in full in the middle of the box. */
const NAME_FIT = 16;
/** Approximate text widths at the symbol's font sizes. */
const pinTextW = (s: string) => s.length * 4.3;
const nameTextW = (s: string) => Math.min(s.length, NAME_FIT) * 5;

/** The text in the middle of a symbol. */
const labelOf = (name: string, st: SymbolStyle = {}) => st.label ?? name;

/** Pins on the sides of a box, on the 10 px grid, each at the end of a 20 px lead; wide enough for the pin names and the title. */
export function layoutPorts(ports: { name: string; side: PortSide }[], title = "", st: SymbolStyle = {}): Layout {
  const names = st.pinNames !== false;
  const tri = st.shape === "triangle";
  const on = (s: PortSide) => ports.map((p, i) => ({ ...p, i })).filter((p) => p.side === s);
  const L = on("left");
  const R = on("right");
  const T = on("top");
  const B = on("bottom");
  const rows = Math.max(L.length, R.length, 1);
  const cols = Math.max(T.length, B.length, 1);
  const sideText = names ? Math.max(0, ...L.map((p) => pinTextW(p.name) + 5)) + (tri ? 0 : Math.max(0, ...R.map((p) => pinTextW(p.name) + 5))) : 0;
  const label = labelOf(title, st);
  const extraW = Math.max(0, Math.min(20, Math.round(st.w ?? 0))) * STEP;
  const extraH = Math.max(0, Math.min(20, Math.round(st.h ?? 0))) * STEP;
  // a triangle's right-hand pins must stay well inside its slanted sides
  const h = Math.max(40, (rows + 1) * STEP, tri ? (R.length + 1) * 2 * STEP : 0) + extraH;
  // the title sits between the left and right pin names, in steps of 20
  const w = Math.max(40, (cols + 1) * STEP * (tri ? 2 : 1), Math.ceil((sideText + nameTextW(label) * (tri ? 1.6 : 1) + 10) / STEP) * STEP, tri ? h : 0) + extraW;
  const pins: Layout["pins"] = new Array(ports.length);
  const place = (list: typeof L, at: (k: number, n: number) => { x: number; y: number }) => list.forEach((p, k) => (pins[p.i] = { name: p.name, ...at(k, list.length) }));
  const span = (n: number) => (k: number) => -((n - 1) * STEP) / 2 + k * STEP;
  // centre each side's pins on the body (the body's size is a multiple of 20, so pins stay on the grid)
  place(L, (k, n) => ({ x: -w / 2 - LEAD, y: snap(span(n)(k)) }));
  // a triangle's right-hand pins sit close to its tip
  place(R, (k, n) => ({ x: w / 2 + LEAD, y: snap(span(n)(k)) }));
  // a triangle's top and bottom pins sit on the wide half, where its sides are
  const tx = tri ? -w / 4 : 0;
  place(T, (k, n) => ({ x: snap(tx + span(n)(k)), y: -h / 2 - LEAD }));
  place(B, (k, n) => ({ x: snap(tx + span(n)(k)), y: h / 2 + LEAD }));
  return { pins, body: { x: -w / 2, y: -h / 2, w, h } };
}

function symbolOf(d: ComponentDef, lay: Layout): Symbol {
  const st = d.symbol ?? {};
  const tri = st.shape === "triangle";
  const names = st.pinNames !== false;
  const { body: b } = lay;
  const half = b.h / 2;
  // where a lead meets the body: a triangle's slanted sides, or the box's edges
  const rightEdge = (y: number) => (tri ? b.x + b.w * (1 - Math.abs(y) / half) : b.x + b.w);
  const topEdge = (x: number) => (tri ? -half + ((x - b.x) / b.w) * half : b.y);
  const paths = [tri ? `M${b.x} ${b.y}L${b.x + b.w} 0L${b.x} ${b.y + b.h}Z` : `M${b.x} ${b.y}H${b.x + b.w}V${b.y + b.h}H${b.x}Z`];
  const texts: NonNullable<Symbol["texts"]> = [];
  const r1 = (v: number) => Math.round(v * 10) / 10;
  d.ports.forEach((port, i) => {
    const p = lay.pins[i];
    const n = pinTextW(port.name) / 2 + 3;
    if (port.side === "left") {
      paths.push(`M${p.x} ${p.y}H${b.x}`);
      if (names) texts.push({ x: b.x + n, y: p.y + 2.5, t: port.name, size: 7 });
    } else if (port.side === "right") {
      paths.push(`M${p.x} ${p.y}H${r1(rightEdge(p.y))}`);
      if (names && !tri) texts.push({ x: b.x + b.w - n, y: p.y + 2.5, t: port.name, size: 7 });
    } else if (port.side === "top") {
      const e = r1(topEdge(p.x));
      paths.push(`M${p.x} ${p.y}V${e}`);
      if (names) texts.push({ x: p.x, y: e + 9, t: port.name, size: 7 });
    } else {
      const e = r1(-topEdge(p.x));
      paths.push(`M${p.x} ${p.y}V${e}`);
      if (names) texts.push({ x: p.x, y: e - 4, t: port.name, size: 7 });
    }
  });
  // the label in the middle (between the pin names), shortened if long
  const label = labelOf(d.name, st);
  if (label) {
    const t = label.length > NAME_FIT ? `${label.slice(0, NAME_FIT - 1)}…` : label;
    const side = (s: PortSide) => (names ? Math.max(0, ...d.ports.filter((p) => p.side === s).map((p) => pinTextW(p.name) + 5)) : 0);
    // a triangle's label sits in its wide half
    const x = tri ? b.x + side("left") + nameTextW(t) / 2 + 6 : (side("left") - side("right")) / 2;
    texts.push({ x: r1(x), y: 3, t, size: 8 });
  }
  return { paths, texts };
}

// ---------- SPICE ----------

/** The .subckt block for a component, and lines that must sit at the top level of the netlist. */
export function subckt(d: ComponentDef): { text: string; includes: string[]; topLevel: string[]; errors: string[] } {
  if (d.spice !== undefined) return spiceSubckt(d);
  const inner = d.circuit;
  const nl = generateNetlist(inner, { analysis: "none", saveCurrents: false });
  // a component needn't have its own ground: it may sit between its pins
  const errors = nl.errors.filter((e) => !e.startsWith("No ground"));
  const nodes = d.ports.map((port) => {
    const part = inner.parts.find((p) => p.type === "port" && (p.params.net ?? "") === port.name);
    return part ? nl.nets.pinNets.get(part.id)?.[0] : undefined;
  });
  nodes.forEach((n, i) => {
    if (!n) errors.push(`Pin ${d.ports[i].name} is missing from the circuit.`);
    else if (n === "0") errors.push(`Pin ${d.ports[i].name} is connected to ground, which every circuit shares: delete that Component pin, the component doesn't need it.`);
  });
  const seen = new Map<string, string>();
  nodes.forEach((n, i) => {
    if (n && n !== "0" && seen.has(n)) errors.push(`Pins ${seen.get(n)} and ${d.ports[i].name} are connected together.`);
    if (n) seen.set(n, d.ports[i].name);
  });
  const includes: string[] = [];
  const topLevel: string[] = [];
  const body: string[] = [];
  for (const line of nl.text.split("\n").slice(1)) {
    const l = line.trim();
    // .param lines are the inside's own test values: the component's settings replace them
    if (!l || l === ".end" || l.startsWith(".save") || /^\.param\s/i.test(l)) continue;
    if (l.startsWith(".include ")) includes.push(l.slice(9));
    else if (l.startsWith(".options")) topLevel.push(l);
    else body.push(line);
  }
  const params = d.params.length ? ` params: ${d.params.map((p) => `${p.key}=${sv(p.default)}`).join(" ")}` : "";
  const header = `.subckt ${subcktName(d)} ${nodes.map((n, i) => n ?? `nc_${i}`).join(" ")}${params}`;
  return { text: [header, ...body, `.ends ${subcktName(d)}`].join("\n"), includes, topLevel, errors };
}

/** An imported model: its main .subckt renamed for this version; helper blocks go to the top level. */
function spiceSubckt(d: ComponentDef) {
  const parsed = parseSpice(d.spice ?? "");
  const errors = [...parsed.errors];
  const main = parsed.subckts[0];
  if (!main) return { text: "", includes: [], topLevel: [], errors };
  if (main.nodes.length !== d.ports.length) errors.push(`The model has ${main.nodes.length} pins but the component has ${d.ports.length}.`);
  else if (d.ports.some((p) => p.node !== undefined) && main.nodes.some((n) => d.ports.filter((p) => p.node === n).length !== 1))
    errors.push("Each of the model's nodes needs exactly one pin.");
  const { block, extra } = renameSpice(d.spice ?? "", main.name, subcktName(d));
  return { text: block, includes: [], topLevel: extra, errors };
}

/** An imported model's nets in the model's node order (its pins can be in any order on the symbol). */
function modelOrder(d: ComponentDef, nets: string[]): string[] {
  if (d.spice === undefined || !d.ports.some((p) => p.node !== undefined)) return nets;
  const nodes = parseSpice(d.spice).subckts[0]?.nodes ?? [];
  return nodes.map((n) => nets[d.ports.findIndex((p) => p.node === n)] ?? "0");
}

/** The part a draft would become, without making it known (for previews). */
export const previewDef = (d: ComponentDef) => buildPartDef(d);

/** Which of D, G and S each of three pins is, by its name's first letter; null when it isn't a MOSFET's three. */
export function mosfetPins(names: string[]): number[] | null {
  const at = names.map((n) => "dgs".indexOf(n[0]?.toLowerCase() ?? " "));
  return names.length === 3 && new Set(at).size === 3 && !at.includes(-1) ? at : null;
}

function buildPartDef(d: ComponentDef): PartDef {
  const shape = d.symbol?.shape;
  const roles = shape === "nmos" || shape === "pmos" ? mosfetPins(d.ports.map((p) => p.name)) : null;
  const mos = roles ? (shape === "nmos" ? nmos : pmos) : null;
  const lay = mos ? { pins: d.ports.map((p, i) => ({ ...mos.pins[roles![i]], name: p.name })), body: mos.box } : layoutPorts(d.ports, d.name, d.symbol);
  const { body: b } = lay;
  const ext = lay.pins.reduce((a, p) => ({ x1: Math.min(a.x1, p.x), y1: Math.min(a.y1, p.y), x2: Math.max(a.x2, p.x), y2: Math.max(a.y2, p.y) }), { x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y + b.h });
  let block: ReturnType<typeof subckt> | null = null;
  return {
    type: componentType(d),
    title: d.name,
    category: "My components",
    prefix: d.prefix || "U",
    description: d.description || (d.spice !== undefined ? "A component made from an imported SPICE model." : "A component you made from a circuit."),
    keywords: ["custom", "component", "subcircuit", ...d.ports.map((p) => p.name)],
    pins: lay.pins,
    box: { x: ext.x1, y: ext.y1, w: ext.x2 - ext.x1, h: ext.y2 - ext.y1 },
    symbol: mos ? mos.symbol : symbolOf(d, lay),
    params: d.params.map((p) => ({ key: p.key, label: p.key, default: p.default })),
    // a transistor's symbol has no room for the name: it goes beside it, as a built-in's model does
    summary: mos ? () => labelOf(d.name, d.symbol) : d.params.length ? (v) => d.params.map((p) => `${p.key}=${v[p.key] ?? p.default}`).join(" ") : undefined,
    spice(inst, nets, ctx) {
      block ??= subckt(d);
      // never simulate a component with problems (an unchecked model from someone else's file, a missing pin)
      if (block.errors.length) {
        ctx.error(`${inst.name} (${d.name}) can't be simulated: ${block.errors[0]}`);
        return [];
      }
      for (const f of block.includes) ctx.include(f);
      for (const t of block.topLevel) ctx.model(t);
      // initial voltages (holdIc in library.ts) are for the start of a transient run only
      ctx.model(ctx.analysis === "tran" || ctx.inside ? block.text : block.text.replace(/^B\S*_ic .*\(time > 0\).*\n/gm, ""));
      const values = d.params.map((p) => `${p.key}=${sv(inst.params[p.key] ?? p.default)}`).join(" ");
      return [`${ctx.name("X")} ${modelOrder(d, nets).join(" ")} ${subcktName(d)}${values ? ` ${values}` : ""}`];
    },
  };
}

// ---------- updating placed copies ----------

/**
 * Switch every copy of `from` to `to` (a newer version). Each wire that ended on a pin moves with
 * that pin (matched by name), so reordered or moved pins keep their connections; values that still
 * exist are kept. Pins that no longer exist keep their wires where they were.
 */
export function updateCopies(c: Circuit, from: string, to: string): { circuit: Circuit; labels: number } {
  const oldDef = getDef(from);
  const newDef = getDef(to);
  const keys = new Set(newDef.params.map((p) => p.key));
  /** old pin position → new position, and the direction pointing away from the body */
  const moves = new Map<string, { to: Pt; dir: Pt; pin: string; part: string }>();
  const parts = c.parts.map((p) => {
    if (p.type !== from) return p;
    const next = { ...p, type: to };
    const centre = toWorld({ x: 0, y: 0 }, next);
    oldDef.pins.forEach((pin) => {
      const now = newDef.pins.find((q) => q.name === pin.name);
      if (!now) return;
      const a = toWorld(pin, p);
      const b = toWorld(now, next);
      const dx = b.x - centre.x;
      const dy = b.y - centre.y;
      const dir = Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) || 1 };
      if (a.x !== b.x || a.y !== b.y) moves.set(`${a.x},${a.y}`, { to: b, dir, pin: pin.name, part: p.name });
    });
    return { ...next, params: Object.fromEntries([...newDef.params.map((q) => [q.key, q.default]), ...Object.entries(p.params).filter(([k]) => keys.has(k))]) };
  });
  if (!moves.size) return { circuit: { ...c, parts }, labels: 0 };

  // every pin on the board after the update: a re-routed wire mustn't touch one by accident
  const pins = parts.flatMap((p) => getDef(p.type).pins.map((q) => toWorld(q, p)));
  const same = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;
  const onSeg = (q: Pt, a: Pt, b: Pt) => (a.x === b.x ? q.x === a.x && q.y >= Math.min(a.y, b.y) && q.y <= Math.max(a.y, b.y) : q.y === a.y && q.x >= Math.min(a.x, b.x) && q.x <= Math.max(a.x, b.x));
  const at = (q: Pt) => moves.get(`${q.x},${q.y}`);

  // first lift every moved end off its old pin, so wires waiting their turn don't block (or join) anything
  type Job = { wi: number; atStart: boolean; to: Pt; dir: Pt; pin: string; part: string };
  /** where each wire's re-routed ends are: wires may meet there, nowhere else */
  const routedTo = new Map<number, Pt[]>();
  const jobs: Job[] = [];
  const wires = c.wires.map((w, wi) => {
    let pts = [...w.points];
    const last = pts.length > 1 ? at(pts[pts.length - 1]) : undefined;
    if (last) {
      pts = pts.slice(0, -1);
      jobs.push({ wi, atStart: false, ...last });
    }
    const first = at(pts[0]);
    if (first && pts.length > 1) {
      pts = pts.slice(1);
      jobs.push({ wi, atStart: true, ...first });
    } else if (first) {
      // both ends were on moved pins with nothing between: start at the first pin's new place
      pts = [first.to];
      routedTo.set(wi, [first.to]);
    }
    return { ...w, points: pts };
  });

  /** A square path from `from` (kept) to the pin at `end`, touching nothing it shouldn't; null if there's none. */
  const route = (wi: number, from: Pt, end: Pt, dir: Pt): Pt[] | null => {
    const others = wires.filter((_, i) => i !== wi);
    const sharedEnd = (o: (typeof wires)[number], q: Pt) => same(q, end) && (routedTo.get(wires.indexOf(o)) ?? []).some((e) => same(e, end));
    const clean = (path: Pt[]) => {
      const pts = [from, ...path];
      const segs = pts.slice(1).map((q, i) => [pts[i], q] as const);
      for (const o of others) {
        for (const q of o.points) if (!same(q, from) && !sharedEnd(o, q) && segs.some(([a, b]) => onSeg(q, a, b))) return false;
        for (let i = 1; i < o.points.length; i++)
          for (const q of path) if (onSeg(q, o.points[i - 1], o.points[i]) && !(same(q, end) && (sharedEnd(o, o.points[i - 1]) || sharedEnd(o, o.points[i])))) return false;
      }
      for (const q of pins) if (!same(q, end) && !same(q, from) && segs.some(([a, b]) => onSeg(q, a, b))) return false;
      return true;
    };
    const square = (a: Pt, b: Pt): Pt[][] => (a.x === b.x || a.y === b.y ? [[b]] : [[{ x: b.x, y: a.y }, b], [{ x: a.x, y: b.y }, b]]);
    const tries: Pt[][] = [...square(from, end)];
    // step out from the pin first, then across; then also around, beside the pin
    for (let k = 1; k <= 8; k++) {
      const out = { x: end.x + dir.x * 10 * k, y: end.y + dir.y * 10 * k };
      for (const p of square(from, out)) tries.push([...p, end]);
      for (let m = 1; m <= 8; m++)
        for (const sgn of [-1, 1]) {
          // a sideways jog: out from the pin, aside, then over to the wire
          const side = dir.x ? { x: out.x, y: out.y + sgn * 10 * m } : { x: out.x + sgn * 10 * m, y: out.y };
          for (const p of square(from, side)) tries.push([...p, out, end]);
        }
    }
    const tidy = (t: Pt[]) => t.filter((q, i) => !same(q, i === 0 ? from : t[i - 1]));
    return tries.map(tidy).find(clean) ?? null;
  };

  // where no wire fits, a pair of net labels makes the connection instead
  let labels = 0;
  const added: Circuit["parts"] = [];
  const taken = new Set(c.parts.filter((p) => p.type === "label").map((p) => (p.params.net ?? "").toLowerCase()));
  const rotFor = (d: Pt): 0 | 1 | 2 | 3 => (d.x > 0 ? 0 : d.y > 0 ? 1 : d.x < 0 ? 2 : 3);
  const label = (q: Pt, d: Pt, net: string) => added.push({ id: uid("p"), type: "label", name: net, x: q.x, y: q.y, rot: rotFor(d), mirror: false, params: { net } });
  for (const j of jobs) {
    const w = wires[j.wi];
    const from = j.atStart ? w.points[0] : w.points[w.points.length - 1];
    const path = from ? route(j.wi, from, j.to, j.dir) : null;
    if (!path) {
      // in+ → U1_inp, in- → U1_inn: readable, and different
      const base = `${j.part}_${j.pin}`.replace(/\+/g, "p").replace(/-/g, "n").replace(/[^A-Za-z0-9_]/g, "_");
      let net = base;
      for (let k = 2; taken.has(net.toLowerCase()); k++) net = `${base}_${k}`;
      taken.add(net.toLowerCase());
      // at the wire's loose end, pointing on along the wire; and at the pin, pointing away from the part
      const near = j.atStart ? w.points[1] : w.points[w.points.length - 2];
      const along = near ? { x: Math.sign(from.x - near.x), y: Math.sign(from.y - near.y) } : { x: -j.dir.x, y: -j.dir.y };
      label(from, along.x || along.y ? along : { x: -j.dir.x, y: -j.dir.y }, net);
      label(j.to, j.dir, net);
      labels++;
      continue;
    }
    w.points = j.atStart ? [...[...path].reverse(), ...w.points] : [...w.points, ...path];
    routedTo.set(j.wi, [...(routedTo.get(j.wi) ?? []), j.to]);
  }
  return { circuit: { ...c, parts: [...parts, ...added], wires }, labels };
}

// ---------- making a component from a circuit ----------

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Names that can't be parameters (SPICE functions and constants would be shadowed). */
const RESERVED = new Set(["time", "temper", "hertz", "pi", "e", "sqrt", "exp", "log", "ln", "sin", "cos", "tan", "abs", "if", "min", "max", "pow", "params"]);

/** Parameter names used as {name} in the circuit's part values. */
export function detectParams(c: Circuit): string[] {
  const out = new Set<string>();
  for (const p of c.parts)
    for (const v of Object.values(p.params))
      for (const m of v.matchAll(/\{([^}]*)\}/g)) for (const id of m[1].match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) if (!RESERVED.has(id.toLowerCase())) out.add(id);
  return [...out];
}

/** Values given with .param in the circuit's extra SPICE directives (used as defaults). */
export function paramDefaults(c: Circuit): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of c.analysis.extra.split("\n")) {
    const m = /^\s*\.param\s+(.*)$/i.exec(line);
    if (!m) continue;
    for (const a of m[1].matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\{[^}]*\}|\S+)/g)) out[a[1]] = a[2];
  }
  return out;
}

/** The pin side a Component pin part asks for, or its side of the circuit when automatic. */
export function suggestedSide(c: Circuit, partId: string): PortSide {
  const part = c.parts.find((p) => p.id === partId)!;
  const s = part.params.side;
  if (s === "left" || s === "right" || s === "top" || s === "bottom") return s;
  const xs = c.parts.map((p) => p.x);
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  return part.x <= mid ? "left" : "right";
}

/** Pin order on the symbol: by side, then top to bottom (left/right) or left to right (top/bottom). */
export function portsOf(c: Circuit): { partId: string; name: string; side: PortSide }[] {
  const order: PortSide[] = ["left", "right", "top", "bottom"];
  return c.parts
    .filter((p) => p.type === "port")
    .map((p) => ({ partId: p.id, name: (p.params.net ?? "").trim(), side: suggestedSide(c, p.id), x: p.x, y: p.y }))
    .sort((a, b) => order.indexOf(a.side) - order.indexOf(b.side) || (a.side === "left" || a.side === "right" ? a.y - b.y : a.x - b.x))
    .map(({ partId, name, side }) => ({ partId, name, side }));
}

/** Problems that stop a draft component from being saved (empty when it's fine). */
export function validateComponent(d: ComponentDef): string[] {
  const errs: string[] = [];
  if (!d.name.trim()) errs.push("Give the component a name.");
  if (!/^[A-Za-z]{1,4}$/.test(d.prefix)) errs.push("The name prefix must be 1 to 4 letters, like U or AMP.");
  if (boardOf(d.circuit)) errs.push("A programmable board can't be inside a component. Take it out, and put it on the schematic that uses the component.");
  if (!d.ports.length) errs.push("Add at least one Component pin to the circuit.");
  const names = new Set<string>();
  for (const p of d.ports) {
    if (!/^[A-Za-z_][A-Za-z0-9_+-]{0,30}$/.test(p.name)) errs.push(`Pin name “${p.name}” must start with a letter and use only letters, digits, _ + or -.`);
    else if (names.has(p.name.toLowerCase()) && !errs.some((e) => e.startsWith(`Several pins are named “${p.name}”`))) errs.push(`Several pins are named “${p.name}”, which joins them: select a Component pin on the board and change its Pin name.`);
    names.add(p.name.toLowerCase());
  }
  for (const p of d.params) {
    if (!IDENT.test(p.key)) errs.push(`Parameter “${p.key}” must be a name like R or gain.`);
    if (!p.default.trim()) errs.push(`Give parameter ${p.key} a default value.`);
  }
  if (d.spice !== undefined) {
    if (!errs.length) errs.push(...subckt(d).errors);
    return errs;
  }
  if (!d.circuit.parts.some((p) => getDef(p.type).spice)) errs.push("The circuit has no components inside.");
  if (d.circuit.parts.some((p) => isUserType(p.type) && !userDef(p.type))) errs.push("The circuit uses a component whose definition is missing.");
  if (!errs.length) errs.push(...subckt(d).errors);
  return errs;
}

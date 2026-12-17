/**
 * User-made components: a ComponentDef (pure data) becomes a part like any other, with a
 * generated box symbol and a SPICE subcircuit generated from its inner circuit.
 */
import type { Circuit, ComponentDef, PortSide } from "../model/types";
import { generateNetlist } from "../model/netlist";
import { spiceValue as sv } from "../model/units";
import { getDef, isUserType, registerUserDef, userDef } from "./library";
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

export interface Layout {
  pins: { name: string; x: number; y: number }[];
  body: { x: number; y: number; w: number; h: number };
}

/** Longest name shown in full in the middle of the box. */
const NAME_FIT = 16;
/** Approximate text widths at the symbol's font sizes. */
const pinTextW = (s: string) => s.length * 4.3;
const nameTextW = (s: string) => Math.min(s.length, NAME_FIT) * 5;

/** Pins on the sides of a box, on the 10 px grid, each at the end of a 20 px lead; wide enough for the pin names and the title. */
export function layoutPorts(ports: { name: string; side: PortSide }[], title = ""): Layout {
  const on = (s: PortSide) => ports.map((p, i) => ({ ...p, i })).filter((p) => p.side === s);
  const L = on("left");
  const R = on("right");
  const T = on("top");
  const B = on("bottom");
  const rows = Math.max(L.length, R.length, 1);
  const cols = Math.max(T.length, B.length, 1);
  const sideText = Math.max(0, ...L.map((p) => pinTextW(p.name) + 5)) + Math.max(0, ...R.map((p) => pinTextW(p.name) + 5));
  // the title sits between the left and right pin names, in steps of 20
  const w = Math.max(40, (cols + 1) * STEP, Math.ceil((sideText + nameTextW(title) + 10) / STEP) * STEP);
  const h = Math.max(40, (rows + 1) * STEP);
  const pins: Layout["pins"] = new Array(ports.length);
  const place = (list: typeof L, at: (k: number, n: number) => { x: number; y: number }) => list.forEach((p, k) => (pins[p.i] = { name: p.name, ...at(k, list.length) }));
  // centre each side's pins: the first sits half the spare rows down
  place(L, (k, n) => ({ x: -w / 2 - LEAD, y: -h / 2 + STEP + (rows - n) * (STEP / 2) + k * STEP }));
  place(R, (k, n) => ({ x: w / 2 + LEAD, y: -h / 2 + STEP + (rows - n) * (STEP / 2) + k * STEP }));
  place(T, (k, n) => ({ x: -w / 2 + STEP + (cols - n) * (STEP / 2) + k * STEP, y: -h / 2 - LEAD }));
  place(B, (k, n) => ({ x: -w / 2 + STEP + (cols - n) * (STEP / 2) + k * STEP, y: h / 2 + LEAD }));
  return { pins, body: { x: -w / 2, y: -h / 2, w, h } };
}

function symbolOf(d: ComponentDef, lay: Layout): Symbol {
  const { body: b } = lay;
  const paths = [`M${b.x} ${b.y}H${b.x + b.w}V${b.y + b.h}H${b.x}Z`];
  const texts: NonNullable<Symbol["texts"]> = [];
  d.ports.forEach((port, i) => {
    const p = lay.pins[i];
    const n = pinTextW(port.name) / 2 + 3;
    if (port.side === "left") {
      paths.push(`M${p.x} ${p.y}H${b.x}`);
      texts.push({ x: b.x + n, y: p.y + 2.5, t: port.name, size: 7 });
    } else if (port.side === "right") {
      paths.push(`M${p.x} ${p.y}H${b.x + b.w}`);
      texts.push({ x: b.x + b.w - n, y: p.y + 2.5, t: port.name, size: 7 });
    } else if (port.side === "top") {
      paths.push(`M${p.x} ${p.y}V${b.y}`);
      texts.push({ x: p.x, y: b.y + 9, t: port.name, size: 7 });
    } else {
      paths.push(`M${p.x} ${p.y}V${b.y + b.h}`);
      texts.push({ x: p.x, y: b.y + b.h - 4, t: port.name, size: 7 });
    }
  });
  // the component's name in the middle (between the pin names), shortened if long
  const name = d.name.length > NAME_FIT ? `${d.name.slice(0, NAME_FIT - 1)}…` : d.name;
  const leftW = Math.max(0, ...d.ports.filter((p) => p.side === "left").map((p) => pinTextW(p.name) + 5));
  const rightW = Math.max(0, ...d.ports.filter((p) => p.side === "right").map((p) => pinTextW(p.name) + 5));
  texts.push({ x: (leftW - rightW) / 2, y: 3, t: name, size: 8 });
  return { paths, texts };
}

// ---------- SPICE ----------

/** The .subckt block for a component, and lines that must sit at the top level of the netlist. */
export function subckt(d: ComponentDef): { text: string; includes: string[]; topLevel: string[]; errors: string[] } {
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
    else if (n === "0") errors.push(`Pin ${d.ports[i].name} is connected to ground.`);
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

/** The part a draft would become, without making it known (for previews). */
export const previewDef = (d: ComponentDef) => buildPartDef(d);

function buildPartDef(d: ComponentDef): PartDef {
  const lay = layoutPorts(d.ports, d.name);
  const { body: b } = lay;
  const ext = lay.pins.reduce((a, p) => ({ x1: Math.min(a.x1, p.x), y1: Math.min(a.y1, p.y), x2: Math.max(a.x2, p.x), y2: Math.max(a.y2, p.y) }), { x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y + b.h });
  let block: ReturnType<typeof subckt> | null = null;
  return {
    type: componentType(d),
    title: d.name,
    category: "My components",
    prefix: d.prefix || "U",
    description: d.description || "A component you made from a circuit.",
    keywords: ["custom", "component", "subcircuit", ...d.ports.map((p) => p.name)],
    pins: lay.pins,
    box: { x: ext.x1, y: ext.y1, w: ext.x2 - ext.x1, h: ext.y2 - ext.y1 },
    symbol: symbolOf(d, lay),
    params: d.params.map((p) => ({ key: p.key, label: p.key, default: p.default })),
    summary: d.params.length ? (v) => d.params.map((p) => `${p.key}=${v[p.key] ?? p.default}`).join(" ") : undefined,
    spice(inst, nets, ctx) {
      block ??= subckt(d);
      for (const f of block.includes) ctx.include(f);
      for (const t of block.topLevel) ctx.model(t);
      ctx.model(block.text);
      const values = d.params.map((p) => `${p.key}=${sv(inst.params[p.key] ?? p.default)}`).join(" ");
      return [`${ctx.name("X")} ${nets.join(" ")} ${subcktName(d)}${values ? ` ${values}` : ""}`];
    },
  };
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
  if (!d.ports.length) errs.push("Add at least one Component pin to the circuit.");
  const names = new Set<string>();
  for (const p of d.ports) {
    if (!/^[A-Za-z_][A-Za-z0-9_+-]{0,30}$/.test(p.name)) errs.push(`Pin name “${p.name}” must start with a letter and use only letters, digits, _ + or -.`);
    else if (names.has(p.name.toLowerCase())) errs.push(`Two pins are both named “${p.name}”.`);
    names.add(p.name.toLowerCase());
  }
  for (const p of d.params) {
    if (!IDENT.test(p.key)) errs.push(`Parameter “${p.key}” must be a name like R or gain.`);
    if (!p.default.trim()) errs.push(`Give parameter ${p.key} a default value.`);
  }
  if (!d.circuit.parts.some((p) => getDef(p.type).spice)) errs.push("The circuit has no components inside.");
  if (d.circuit.parts.some((p) => isUserType(p.type) && !userDef(p.type))) errs.push("The circuit uses a component whose definition is missing.");
  if (!errs.length) errs.push(...subckt(d).errors);
  return errs;
}

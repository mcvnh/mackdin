/**
 * Opens KiCad schematics (.kicad_sch, KiCad 6 and later) as MackDin circuits.
 *
 * KiCad's 1.27 mm grid becomes 10 px here, or 20 or 30 when its symbols are too small and close for ours. The file holds its symbols' pins, so for each symbol with a
 * counterpart we look for the place and the turn that put our pins nearest to KiCad's, and join what is
 * left with short wires (drawing.ts then checks that everything is connected as in the file). A pin that
 * can't be reached cleanly gets a net label instead.
 *
 * Whatever has no counterpart is left out and named in the circuit's notes.
 */
import { sanitizeNet } from "../model/nets";
import { defaultAnalysis, emptyCircuit, eq, NOTES_MAX, onSegment, snap, toWorld, uid, type Circuit, type PartInstance, type Pt, type Rot } from "../model/types";
import { PointIndex, SegmentIndex } from "../model/segments";
import { eng, parseSpice } from "../model/units";
import { BOARD_PADS, ESP32 } from "../parts/esp32";
import { defaultParams, designator, getDef } from "../parts/library";
import { NOTE_MAX } from "../parts/note";
import { ownModels, ownModelsFor } from "../parts/ownModels";
import { HC595, HC595_PADS } from "../parts/shiftRegister";
import { connections, LABELS_NOTE, netNames, pinLabel, wireUp, type Drawing, type Link } from "./drawing";
import { calculate, paramsOf } from "./formula";
import { device, directives, led, OPAMP_ICS, source, zener, type Made, type Maker } from "./ltspice";

export const MAX_SCH = 20_000_000;
export const isKicadSch = (text: string) => /^\s*\(kicad_sch\b/.test(text);

// ---------- the file ----------

type Node = (string | Node)[];

/** S-expressions as nested lists. */
export function parseSexpr(text: string): Node {
  const stack: Node[] = [[]];
  const re = /\(|\)|"([^"\\]*(?:\\[^][^"\\]*)*)("|\\?$)|[^\s()"]+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[2] !== undefined && m[2] !== '"') throw new Error("The KiCad file is incomplete.");
    if (m[0] === "(") stack.push([]);
    else if (m[0] === ")") {
      if (stack.length < 2) throw new Error("The KiCad file is damaged: it closes more than it opens.");
      const list = stack.pop()!;
      stack.at(-1)!.push(list);
    } else stack.at(-1)!.push(m[1] === undefined ? m[0] : m[1].replace(/\\(.)/gs, (_, ch: string) => (ch === "n" ? "\n" : ch === "t" ? "\t" : ch)));
  }
  if (stack.length !== 1) throw new Error("The KiCad file is incomplete.");
  return (stack[0][0] as Node) ?? [];
}
const all = (l: Node | undefined, name: string): Node[] => (l ?? []).filter((x): x is Node => Array.isArray(x) && x[0] === name);
const one = (l: Node | undefined, name: string): Node | undefined => all(l, name)[0];
const str = (l: Node | undefined, i = 1): string => (typeof l?.[i] === "string" ? (l[i] as string) : "");
const num = (l: Node | undefined, i: number) => Number(str(l, i)) || 0;

/** Whole numbers, a ten-thousandth of a millimetre each, so that places compare exactly. */
const UNIT = 1e4;
const mm = (l: Node | undefined): Pt => ({ x: Math.round(num(l, 1) * UNIT), y: Math.round(num(l, 2) * UNIT) });
/** Turns a place in the file into one on the board. */
type ToBoard = (p: Pt) => Pt;
const board = (scale: number): ToBoard => (p) => ({ x: snap((p.x / UNIT / 1.27) * 10 * scale), y: snap((p.y / UNIT / 1.27) * 10 * scale) });

export interface KiPin {
  num: string;
  name: string;
  kind: string;
  /** on the sheet, in file units */
  at: Pt;
}
export interface KiSymbol {
  /** the library symbol's own name, such as R or LM358 */
  name: string;
  lib: string;
  ref: string;
  value: string;
  unit: number;
  field: Record<string, string>;
  /** what the library says about it: its description and keywords */
  about: string;
  at: Pt;
  pins: KiPin[];
  power: boolean;
}

function readSymbols(root: Node, report: string[]): KiSymbol[] {
  const lib = new Map(all(one(root, "lib_symbols"), "symbol").map((s) => [str(s), s]));
  const props = (n: Node | undefined) => Object.fromEntries(all(n, "property").map((p) => [str(p), str(p, 2)]));
  const out: KiSymbol[] = [];
  const skipped: Record<string, string[]> = { "marked as not fitted": [], "marked as left out of the simulation": [] };
  for (const s of all(root, "symbol")) {
    const id = str(one(s, "lib_id"));
    let def = lib.get(str(one(s, "lib_name")) || id);
    const own = props(def);
    // a symbol made from another one has its pins there
    const base = str(one(def, "extends"));
    if (base) def = lib.get(base) ?? lib.get(`${id.split(":")[0]}:${base}`) ?? def;
    const unit = num(one(s, "unit"), 1) || 1;
    const style = num(one(s, "convert") ?? one(s, "body_style"), 1) || 1;
    const at = one(s, "at");
    const place = mm(at);
    const turns = (((Math.round(num(at, 3) / 90) % 4) + 4) % 4) as Rot;
    const mirror = str(one(s, "mirror"));
    // the library's y points up. KiCad turns a symbol anticlockwise first, and then mirrors it
    const world = (x: number, y: number): Pt => {
      let [a, b] = [x, -y];
      for (let k = 0; k < turns; k++) [a, b] = [b, -a];
      if (mirror === "x") b = -b;
      if (mirror === "y") a = -a;
      return { x: place.x + Math.round(a * UNIT), y: place.y + Math.round(b * UNIT) };
    };
    const pins = all(def, "symbol").flatMap((u) => {
      const [, un, st] = /_(\d+)_(\d+)$/.exec(str(u)) ?? [];
      if (un === undefined || (+un !== 0 && +un !== unit) || (+st !== 0 && +st !== style)) return [];
      return all(u, "pin").map((p): KiPin => {
        const a = one(p, "at");
        return { num: str(one(p, "number")), name: str(one(p, "name")).replace(/~\{([^}]*)\}/g, "$1"), kind: str(p), at: world(num(a, 1), num(a, 2)) };
      });
    });
    const field = { ...own, ...props(s) };
    const [libName, name] = id.includes(":") ? [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)] : ["", id];
    const sym: KiSymbol = { name, lib: libName, ref: field.Reference ?? "", value: (field.Value ?? "").trim(), unit, field, about: `${own.Description ?? own.ki_description ?? ""} ${own.ki_keywords ?? ""}`, at: place, pins, power: !!one(def, "power") || /^#/.test(field.Reference ?? "") };
    const no = (k: string) => str(one(s, k)) === "yes";
    const why = sym.power ? "" : no("dnp") ? "marked as not fitted" : no("exclude_from_sim") || field["Sim.Enable"] === "0" ? "marked as left out of the simulation" : "";
    if (why) skipped[why].push(sym.ref);
    else out.push(sym);
  }
  for (const [why, refs] of Object.entries(skipped)) if (refs.length) report.push(`Left out, as they are ${why} in KiCad: ${refs.join(", ")}.`);
  return out;
}

// ---------- values ----------

/** A value as people write it in KiCad, in our units: 4k7, 100nF, 1M (mega), 2,2uF, 10R. Null when it isn't one. */
export function kiNumber(raw: string | undefined): string | null {
  const s = (raw ?? "").trim().replace(/[µμ]/g, "u").replace(/[ΩΩ]/g, "R").replace(/\s*(?:ohms?|farads?|henr(?:y|ies)|volts?|amp(?:ere)?s?|hertz|watts?)\b.*$/i, "");
  if (/^\{.*\}$/.test(s)) return s;
  // V in place of the decimal point: 3V7
  const volts = /^([+-]?\d+)V(\d+)(?=$|\s)/i.exec(s);
  if (volts) return `${volts[1]}.${volts[2]}`;
  const suffix = (u: string) => (/^meg$/i.test(u) || u === "M" ? "Meg" : u === "R" || u === "" ? "" : u === "G" || u === "T" ? u : u.toLowerCase());
  // the prefix in place of the decimal point: 4k7, 2u2, 4R7, R47
  const infix = /^(\d*)([RrkKmMuUnNpPG])(\d+)(?![\d.])/.exec(s);
  if (infix && !/^\d+e/i.test(s)) return `${infix[1] || 0}.${infix[3]}${infix[2] === "r" ? "" : suffix(infix[2])}`;
  const m = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?)\s*(meg|[TGMkKmuUnNpPR](?![a-z]{3})|f(?=F$))?/i.exec(s);
  if (!m) return null;
  return m[1].replace(",", ".").replace(/^([+-]?)\./, "$10.").replace(/\.$/, "") + suffix(m[2] === "r" ? "" : (m[2] ?? ""));
}

/** "dc=0 ampl=1 f=1k", with spaces around the = or not, and quoted values. */
function simParams(s: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of (s ?? "").matchAll(/(?<![\w.])([\w.]+)\s*=\s*(?:"([^"]*)"|([^\s"]+))/g)) out[m[1].toLowerCase()] = m[2] ?? m[3];
  return out;
}

// ---------- counterparts ----------

interface Match extends Made {
  /** KiCad's pin for each of ours, where it has one */
  pins: (KiPin | undefined)[];
}
interface Ask extends Maker {
  s: KiSymbol;
  sim: Record<string, string>;
}

/** The first pin with one of these numbers or names. */
const find = (s: KiSymbol, ...names: string[]) => {
  for (const n of names) {
    const hit = s.pins.find((p) => p.num === n) ?? s.pins.find((p) => p.name.toUpperCase() === n.toUpperCase());
    if (hit) return hit;
  }
  return undefined;
};
const named = (s: KiSymbol, ...names: string[]) => s.pins.find((p) => names.some((n) => p.name.toUpperCase() === n.toUpperCase()));
/** The pin that the simulation settings give a role, e.g. "1=K 2=A". */
const role = (s: KiSymbol, ...roles: string[]) => {
  const pairs = [...(s.field["Sim.Pins"] ?? "").matchAll(/(\S+?)=(\S+)/g)];
  const n = pairs.find((m) => roles.some((r) => r.toLowerCase() === m[2].toLowerCase()))?.[1];
  return n === undefined ? undefined : s.pins.find((p) => p.num === n);
};
const two = (s: KiSymbol) => [find(s, "1") ?? s.pins[0], find(s, "2") ?? s.pins[1]];

function amount(q: Ask, field: string, what: string, fallback: string): string {
  const text = q.sim[field] ?? q.sim.model ?? q.s.value.replace(new RegExp(`^${field}\\s*=\\s*`, "i"), "");
  const v = kiNumber(text);
  if (v !== null) return v;
  q.say(text && text !== q.s.name ? `its ${what}, “${text.slice(0, 60)}”, can't be used here: ${fallback} is set instead` : `it had no ${what}: ${fallback} is set`);
  return fallback;
}
/** A rating written after the value: 100u/25V, 10R 2W, 10 1/4W. */
function rating(q: Ask, unit: string): string | undefined {
  const m = new RegExp(`(?:^|[\\s/;,_])(?:(\\d+)/)?(\\d+(?:\\.\\d+)?)\\s*${unit}\\b`, "i").exec(q.s.value.replace(/^[^\s/;,_]+/, ""));
  return m ? String(m[1] ? Math.round((+m[1] / +m[2]) * 1000) / 1000 : +m[2]) : undefined;
}

const SI = (sim: Record<string, string>, k: string, d: string) => kiNumber(sim[k]) ?? d;

function supply(q: Ask, volts: boolean): Match {
  const { s, sim } = q;
  const plus = role(s, "+") ?? two(s)[0];
  const minus = role(s, "-") ?? two(s)[1];
  // a current source sends its current out of what SPICE calls its − end
  const pins = volts ? [plus, minus] : [minus, plus];
  const v = (k: string, d = "0") => SI(sim, k, d);
  const ac = kiNumber(sim.ac) ?? "";
  // the kind is in the settings, and in the symbol's name when nothing was set
  const kind = (s.field["Sim.Type"] ?? "").toUpperCase() || (Object.keys(sim).length ? /^[VI](SIN|PULSE|PWL|EXP|DC)$/i.exec(s.name)?.[1].toUpperCase() : "") || "";
  const mm = (a: Made): Match => ({ ...a, pins });
  if (!sim.model)
    switch (kind) {
      case "SIN":
        if (parseSpice(v("theta"))) q.say("its damping is left out");
        return mm(volts ? { type: "vsin", params: { offset: v("dc"), amp: v("ampl", "1"), freq: v("f", "1k"), delay: v("td"), phase: v("phase"), ac: ac || "1" } } : { type: "isin", params: { offset: v("dc"), amp: v("ampl", "1m"), freq: v("f", "1k"), ac } });
      case "PULSE": {
        const t = { delay: v("td"), rise: v("tr", "1n"), fall: v("tf", "1n"), width: v("tw", "1"), period: v("per", "2"), ac };
        return mm(volts ? { type: "vpulse", params: { v1: v("y1"), v2: v("y2", "5"), ...t } } : { type: "ipulse", params: { i1: v("y1"), i2: v("y2", "1m"), ...t } });
      }
      case "EXP":
        if (volts) return mm({ type: "vexp", params: { v1: v("y1"), v2: v("y2", "5"), td1: v("td1"), tau1: v("tau1", "1m"), td2: v("td2", "1"), tau2: v("tau2", "1m"), ac } });
        break;
      case "PWL": {
        const nums = (sim.pwl ?? "").split(/[\s,]+/).map(kiNumber);
        if (nums.length > 1 && nums.every((x) => x !== null)) return mm({ type: volts ? "vpwl" : "ipwl", params: { points: nums.join(" "), ac } });
        break;
      }
      case "DC":
      case "": {
        const dc = kiNumber(sim.dc) ?? kiNumber(/^[+-]?\d+V\d+$/i.exec(s.value)?.[0]) ?? kiNumber(/^(?:DC\s*)?([+-]?[\d.,]+\s*[a-zµμ]{0,4})(?:\s*DC)?$/i.exec(s.value)?.[1]) ?? (ac ? "0" : null);
        if (dc !== null) return mm(volts ? { type: "vdc", params: { V: dc, ac } } : { type: "idc", params: { I: dc, ac } });
      }
    }
  if (kind && kind !== "DC") q.say(`its waveform, ${kind}, can't be read here: check it`);
  // SPICE text, as older schematics have it: "dc 0 SIN(0 170 60)"
  const text = sim.model ?? s.field.Spice_Model ?? s.value;
  return mm(source({ ...q, value: text, text }, volts));
}

const KINDS: [RegExp, string][] = [
  [/\bPNP\b/i, "pnp"],
  [/\bNPN\b/i, "npn"],
  [/\bNJFET\b|\bNJF\b|N-(channel )?JFET/i, "njfet"],
  [/\bPJFET\b|\bPJF\b|P-(channel )?JFET/i, "pjfet"],
  [/PMOS|P-?channel|P-?ch\b|P-MOSFET/i, "pmos"],
  [/NMOS|N-?channel|N-?ch\b|N-MOSFET/i, "nmos"],
];

/** Well-known transistors, for symbols that don't say which kind they are. */
const PNP = /^(2N(2905|2907|3702|3906|4402|4403|5401|2955)|MPSA(5[56]|9[23])|MMBT(2907|3906|4403|5401)|BC(1[67]7|177|2[015]7|30[789]|32[78]|55[6-9]|560|807|85[678]|640)|BD(13[68]|140|2[34][02468])|TIP(3[024]|42|12[567]|2955)|S8550|S9012|S9015)/i;
const NPN = /^(2N(2219|2222|3053|3055|3704|3904|4401|5088|5551)|PN2222|MPSA(0[56]|1[34]|4[23])|MMBT(2222|3904|4401|5551)|BC(10[789]|14[17]|18[2-4]|23[789]|33[78]|54[5-9]|550|639|817|84[5-8])|BD(13[579]|2[34][13579])|TIP(3[135]|41|12[012]|3055)|S8050|S901[348]|SS8050)/i;

/** A transistor's name for our models: the first of its names that we know, or its value. */
function transistor(q: Ask): Match | null {
  const { s } = q;
  const bjt = [role(s, "C") ?? named(s, "C"), role(s, "B") ?? named(s, "B"), role(s, "E") ?? named(s, "E")];
  const fet = [role(s, "D") ?? named(s, "D"), role(s, "G") ?? named(s, "G"), role(s, "S") ?? named(s, "S")];
  const pins = bjt.every(Boolean) ? bjt : fet.every(Boolean) ? fet : null;
  if (!pins) return null;
  const said = [s.field["Sim.Device"] ?? "", s.name.replace(/_/g, " "), s.about];
  const allowed = pins === bjt ? ["npn", "pnp"] : ["njfet", "pjfet", "nmos", "pmos"];
  if (PNP.test(`${s.value.replace(/^\D*_/, "")}`)) said.push("PNP");
  else if (NPN.test(s.value.replace(/^\D*_/, ""))) said.push("NPN");
  let type = said.flatMap((t) => KINDS.filter(([re, k]) => allowed.includes(k) && re.test(t)).map(([, k]) => k))[0];
  if (!type) {
    type = allowed.at(-2)!;
    q.say(`KiCad's file doesn't say which polarity it is: ${type.toUpperCase()} is assumed`);
  }
  return { ...model(q, type), pins };
}

/** Our device for a semiconductor, trying its simulation model's name, its value and its symbol's name. */
function model(q: Ask, type: string): Made {
  const { s } = q;
  // DI_1N5818 and BC337-25 are a 1N5818 and a BC337
  const clean = (n: string | undefined) => (n ?? "").trim().replace(/^Q_?(?=[NP](PN|NP|MOS|JFET))/i, "").replace(/^[A-Z]{1,4}_(?=[A-Z]*\d)/i, "").replace(/_.*$/, "").replace(/^[QDMJ](?=\d)/, "").replace(/-\d+$/, "");
  const names = [s.field["Sim.Name"], s.value, s.name].map((n) => (n && !n.includes("$") ? n : ""));
  let first: { made: Made; said: string[]; models: string[] } | null = null;
  for (const n of [...names, ...names.map(clean)]) {
    if (!n) continue;
    const said: string[] = [];
    const models: string[] = [];
    const generic = /^(NPN|PNP|NMOS|PMOS|NJFET|PJFET|D|DIODE)$/i.test(n) || new RegExp(`^${type}$`, "i").test(n);
    const value = generic ? "" : n;
    const make = type === "zener" ? zener : type === "led" ? led : device(type);
    const got = { made: make({ ...q, value, text: "", say: (m) => said.push(m), model: (m) => models.push(m) }), said, models };
    first ??= got;
    if (!said.length && !generic) {
      first = got;
      break;
    }
  }
  first?.said.forEach(q.say);
  first?.models.forEach(q.model);
  if (Object.keys(q.sim).length && first?.models.length) q.say("its own model settings are left out: SPICE's defaults are used");
  return first?.made ?? { type };
}

/** Logic gates of the 74xx and 4000 families, by the number in their name. */
const GATES: Record<string, string> = { "00": "nand", "02": "nor", "04": "not", "08": "and", "14": "schmitt", "32": "or", "86": "xor", "11": "and3", "4075": "or3", "125": "", "4001": "nor", "4011": "nand", "4030": "xor", "4049": "not", "4050": "buffer", "4069": "not", "4070": "xor", "4071": "or", "4073": "and3", "4077": "xnor", "4081": "and", "40106": "schmitt" };
const logicOf = (name: string) => GATES[/^(?:SN)?74[A-Z]*?(\d{2,3})\b/i.exec(name.replace(/_.*/, ""))?.[1] ?? /^(?:CD|HEF|MC1)?(4\d{3,4})/i.exec(name)?.[1] ?? ""];

/** Our part for a symbol, or null when there is none. "skip" is for one that does nothing in a circuit. */
function counterpart(q: Ask): Match | "skip" | null {
  const { s, sim } = q;
  const n = s.name;
  const dev = (s.field["Sim.Device"] || s.field.Spice_Primitive || "").toUpperCase();
  const prim = dev === "SPICE" ? (sim.type ?? "").toUpperCase() : dev;
  const is = (re: RegExp) => re.test(n);
  const pins = s.pins.length;
  const pair = (type: string, params: Record<string, string> = {}): Match => ({ type, params, pins: two(s) });

  if (is(/^(MountingHole|Fiducial|Logo|TestPoint|Heatsink|Housing|NetTie|SolderJumper_\d_Bridged|PWR_FLAG)/i) || !pins) return "skip";
  if (pins === 2 && (prim === "V" || (!prim && is(/^V(SOURCE|DC|SIN|PULSE|PWL|EXP|AC)/i)))) return supply(q, true);
  if (pins === 2 && (prim === "I" || (!prim && is(/^I(SOURCE|DC|SIN|PULSE|PWL|EXP|AC)/i)))) return supply(q, false);
  if (is(/^Battery/i) && pins === 2) return { type: "battery", params: { type: "custom", V: kiNumber(s.value) ?? (q.say("it had no voltage: 9 V is set"), "9") }, pins: [named(s, "+") ?? two(s)[0], named(s, "-") ?? two(s)[1]] };

  if (is(/^(R_)?(Photo|LDR)/i) && pins === 2) return pair("ldr");
  if (is(/^Thermistor/i) && pins === 2) {
    if (is(/PTC/i)) q.say("it is a PTC thermistor in KiCad: MackDin has only the NTC kind, which works the other way round");
    const r25 = kiNumber(s.value);
    return pair("thermistor", r25 && parseSpice(r25) > 0 ? { r25 } : {});
  }
  if (is(/^(Varistor|R_Variable_VDR)/i) && pins === 2) return pair("varistor");
  if (is(/Potentiometer|^R_Trim|^(R_)?POT\b/i) && pins >= 3) return { type: "potentiometer", params: { R: amount(q, "r", "resistance", "10k") }, pins: [find(s, "1"), find(s, "3"), find(s, "2")] };
  if (pins === 2 && (prim === "R" || (!prim && is(/^R(_|\d|$)/)) || (!prim && s.lib === "Device" && is(/^R_/)))) {
    const w = rating(q, "W");
    return pair("resistor", { R: amount(q, "r", "resistance", "1k"), ...(w ? { prated: w } : {}) });
  }
  if (pins === 2 && (prim === "C" || (!prim && is(/^(C|CP|CAP)(_|\d|$)/i)))) {
    const C = amount(q, "c", "capacitance", "1u");
    if (!is(/^CP|Polarized/i)) return pair("capacitor", { C });
    const v = rating(q, "V");
    return { type: "electrolytic", params: { C, ...(v ? { vrated: v } : {}) }, pins: [role(s, "+") ?? named(s, "+") ?? two(s)[0], role(s, "-") ?? named(s, "-") ?? two(s)[1]] };
  }
  if (pins === 2 && (prim === "L" || (!prim && is(/^(L|INDUCTOR)(_|\d|$)/i)))) return pair("inductor", { L: amount(q, "l", "inductance", "1m") });
  if (is(/^(Fuse|Polyfuse)/i) && pins === 2) return pair("fuse", { rating: amount(q, "rating", "rating", "1") });
  if (is(/^(Lamp(?!_Neon)|Heater)/i) && pins === 2) return pair("lamp");
  if (is(/^Crystal/i) && pins >= 2) return { type: "crystal", params: { freq: amount(q, "f", "frequency", "1Meg") }, pins: is(/GND24/) ? [find(s, "1"), find(s, "3")] : two(s) };
  if (is(/^Buzzer/i) && pins === 2) return { type: "buzzer", pins: [named(s, "+") ?? two(s)[0], named(s, "-") ?? two(s)[1]] };
  if (is(/^Speaker/i) && pins === 2) return pair("speaker");
  if (is(/^Motor_DC/i) && pins === 2) return { type: "motor", pins: [named(s, "+") ?? two(s)[0], named(s, "-") ?? two(s)[1]] };
  if (is(/^SW_(Push|MEC)/i) && pins === 2) return pair(is(/Open|_NC/i) ? "button_nc" : "button_no");
  if (is(/^SW_(SPST|DIP_x01|Reed|Slide)/i) && pins === 2) return pair("switch");
  if (is(/^SW_SPDT/i) && pins >= 3) return { type: "spdt", pins: [named(s, "B", "COM") ?? find(s, "2"), named(s, "A") ?? find(s, "1"), named(s, "C") ?? find(s, "3")] };

  // semiconductors
  if (is(/^D_Bridge/i)) {
    const ac = s.pins.filter((p) => p.name === "~");
    return ac.length === 2 && named(s, "+") && named(s, "-") ? { type: "bridge", pins: [ac[0], ac[1], named(s, "+"), named(s, "-")] } : null;
  }
  const diode = [role(s, "A") ?? named(s, "A") ?? find(s, "2"), role(s, "K") ?? named(s, "K") ?? find(s, "1")];
  if (is(/^(LED|LD\d)/i) && pins === 2) {
    const color = /red|green|blue|yellow|white|orange/i.exec(`${s.value} ${n}`)?.[0].toLowerCase();
    return { type: "led", params: { color: color && getDef("led").params[0].options!.some((o) => o.value === color) ? color : "red" }, pins: diode };
  }
  if (is(/^(D_Photo|BPW)/i) && pins === 2) return { type: "photodiode", pins: diode };
  if (pins === 2 && (prim === "D" || is(/^(D|DIODE\w*)(_|$)|^1N\d|^BZX|^BAT|^BZ|^D_/i) || s.lib === "Diode")) {
    if (is(/Zener|^BZ|^1N47|^1N52/i) || /zener/i.test(s.about)) {
      const v = /(?<![\d.,])(\d+)[.,](\d+)\s*V\b/i.exec(s.value) ?? /(\d+)V(\d*)\b/i.exec(s.value) ?? /^(\d+)\.?(\d*)\s*V?$/i.exec(s.value);
      return v && !/^1N/i.test(s.value) ? { type: "zener", params: { bv: `${v[1]}${v[2] ? `.${v[2]}` : ""}` }, pins: diode } : { ...model(q, "zener"), pins: diode };
    }
    if ((is(/Schottky|^DIODESCH/i) || /schottky/i.test(s.about)) && !/1n581/i.test(s.value)) {
      const own = ownModelsFor("schottky", q.extra).find((m) => m.name.toLowerCase() === s.value.toLowerCase());
      if (own) return { type: "schottky", params: { model: own.name }, pins: diode };
      if (/\d/.test(s.value)) q.say(`a 1N5819 (1 A, 40 V) stands in for the ${s.value}`);
      return { type: "schottky", pins: diode };
    }
    return { ...model(q, "diode"), pins: diode };
  }
  if (is(/^Q_SCR|^BT15\d/i)) return { type: "scr", pins: [named(s, "A"), named(s, "K"), named(s, "G")] };
  if (is(/TRIAC|^BT13\d/i)) return { type: "triac", pins: [named(s, "A2", "MT2"), named(s, "A1", "MT1"), named(s, "G")] };
  const q3 = pins >= 3 && pins <= 5 ? transistor(q) : null;
  if (q3) return q3;

  // op-amps and comparators: an input marked −, one marked +, and an output
  const minus = named(s, "-") ?? role(s, "in-");
  const plus = named(s, "+") ?? role(s, "in+");
  const out = s.pins.find((p) => p.kind === "output" || p.kind === "open_collector") ?? named(s, "OUT") ?? role(s, "out") ?? (minus && plus ? s.pins.find((p) => p.name === "~") : undefined);
  if (minus && plus && out) {
    const vp = named(s, "V+", "VCC", "VDD", "VS+", "V_{CC}") ?? role(s, "vcc");
    const vn = named(s, "V-", "VEE", "VSS", "GND", "VS-", "V_{EE}") ?? role(s, "vee");
    const inputs = [minus, plus, out];
    if (/comparator/i.test(`${s.lib} ${s.about}`)) return { type: "comparator", pins: [...inputs, vp, vn] };
    const known = OPAMP_ICS.find(([re]) => re.test(`${s.value} ${n}`))?.[1];
    if (known) return { type: "opamp_ic", params: { model: known }, pins: [...inputs, vp, vn] };
    if (!/op.?amp/i.test(n)) q.say(`MackDin has no ${s.value || n} model: a general op-amp with a gain-bandwidth of 1 MHz stands in`);
    return { type: "opamp5", params: { GBW: "1Meg" }, pins: [...inputs, vp, vn] };
  }

  // regulators, references, timers and other chips
  const vin = named(s, "VI", "IN", "VIN", "INPUT");
  const vout = named(s, "VO", "OUT", "VOUT", "OUTPUT");
  const gnd = named(s, "GND", "ADJ", "GND/ADJ", "ADJ/GND");
  const chip = `${s.value} ${n}`;
  if (vin && vout && gnd) {
    const v78 = /(?:^|\b|[A-Z])78(L|M)?(\d\d)/i.exec(chip);
    const has = (type: string, v: string) => getDef(type).params[0].options!.some((o) => o.value === v);
    if (v78) {
      const m = `78${v78[1]?.toUpperCase() === "L" ? "L" : ""}${v78[2]}`;
      if (has("reg78", m)) return { type: "reg78", params: { model: m }, pins: [vin, vout, gnd] };
    }
    if (/LM[123]17(?!\d)/i.test(chip) && gnd.name.toUpperCase().includes("ADJ")) return { type: "lm317", pins: [vin, vout, gnd] };
    const v = /[-_](\d)[.V]?(\d)/i.exec(n) ?? /[-_ ](\d)[.V](\d)/i.exec(s.value);
    if (v && s.pins.length <= 6) {
      const out = `${v[1]}.${v[2]}`;
      if (has("ldo", out)) {
        if (!/1117/.test(chip)) q.say(`an AMS1117 with the same ${out} V output stands in for the ${s.value || n}`);
        return { type: "ldo", params: { model: out }, pins: [vin, vout, gnd] };
      }
    }
  }
  if (/TL43[12]/i.test(chip)) return { type: "tl431", pins: [named(s, "K"), named(s, "A"), named(s, "REF")] };
  if (/(NE|LM|SE|SA|NA|TLC|LMC|ICM|MC1)7?[45]?555/i.test(chip) && pins === 8) return { type: "ne555", pins: ["1", "2", "3", "4", "5", "6", "7", "8"].map((k) => find(s, k)) };
  if (/^(PC817|LTV-?817|EL817|4N\d\d|CNY17|PC123|TLP\d+)/i.test(n) && pins >= 4 && pins <= 6) {
    const six = pins === 6 || s.pins.some((p) => p.num === "6");
    return { type: "optocoupler", pins: (six ? ["1", "2", "5", "4"] : ["1", "2", "4", "3"]).map((k) => find(s, k)) };
  }
  if (is(/^74\w*595/i)) return { type: HC595, pins: HC595_PADS.map((k) => find(s, k)) };
  if (is(/ESP32.*DevKitC/i) && pins >= 38) return { type: ESP32, pins: BOARD_PADS.map((k) => find(s, k)) };
  if (is(/^Transformer_1P_1S/i)) return { type: "transformer", pins: [named(s, "AA") ?? find(s, "1"), named(s, "AB") ?? find(s, "2"), named(s, "SA") ?? find(s, "4"), named(s, "SB") ?? find(s, "3")] };
  // a symbol from someone's own library, with a reference and a value that say what it is: C5, "CC1206_100NF_50V"
  const letter = /^[RCL](?=\d|$|\?)/.exec(s.ref)?.[0];
  if (pins === 2 && letter) {
    const unit = { R: /^\d[\d.,]*\s*([kKMmR]|OHM)?\d*(OHM)?$/i, C: /^\d[\d.,]*[munpµ]\d*F?$/i, L: /^\d[\d.,]*[munpµ]\d*H?$/i }[letter]!;
    const said = [s.value, ...s.value.split(/[_\s/]+/)].find((x) => unit.test(x));
    const v = kiNumber(said?.replace(/(OHM|F|H)$/i, ""));
    if (v) return letter === "R" ? pair("resistor", { R: v }) : letter === "C" ? pair("capacitor", { C: v }) : pair("inductor", { L: v });
  }
  const gate = logicOf(n);
  if (gate) {
    const ins = s.pins.filter((p) => p.kind === "input");
    const y = s.pins.find((p) => /output|open_collector|tri_state/.test(p.kind));
    // the unit that only has the chip's supply: our gates have none
    if (!y && !ins.length) return "skip";
    if (y && ins.length === getDef(gate).pins.length - 1) return { type: gate, pins: [...ins, y] };
  }
  return null;
}

// ---------- placing ----------

const TURNS = [0, 1, 2, 3].flatMap((rot) => [false, true].map((mirror) => ({ rot: rot as Rot, mirror })));

const AMPS = ["opamp5", "opamp_ic", "comparator"];
/** An amplifier's supply pins matter less than its inputs: they mostly have a label anyway. */
const SUPPLY = 0.3;
const NUDGES = [[0, 0], [10, 0], [-10, 0], [0, 10], [0, -10], [20, 0], [-20, 0], [0, 20], [0, -20]];

/** The place and turn that put our pins nearest to these places on the board, and none of them on a net it isn't part of. */
function fit(type: string, want: (Pt | undefined)[], clash: (pin: number, at: Pt) => boolean): { x: number; y: number; rot: Rot; mirror: boolean } {
  const pins = getDef(type).pins;
  const known = want.flatMap((p, i) => (p ? [i] : []));
  let best = { x: 0, y: 0, rot: 0 as Rot, mirror: false };
  let least = Infinity;
  for (const t of TURNS) {
    const mine = known.map((i) => toWorld(pins[i], { x: 0, y: 0, ...t }));
    const off = known.map((i, k) => ({ x: want[i]!.x - mine[k].x, y: want[i]!.y - mine[k].y }));
    const mean = { x: snap(off.reduce((s, o) => s + o.x, 0) / off.length), y: snap(off.reduce((s, o) => s + o.y, 0) / off.length) };
    const spots = [mean, ...off].flatMap((c) => NUDGES.map(([x, y]) => ({ x: c.x + x, y: c.y + y })));
    for (const c of spots) {
      let cost = off.reduce((s, o, k) => {
        const [dx, dy] = [Math.abs(o.x - c.x), Math.abs(o.y - c.y)];
        return s + (dx + dy + (dx && dy ? 15 : 0)) * (AMPS.includes(type) && known[k] > 2 ? SUPPLY : 1);
      }, t.mirror ? 0.1 : 0);
      if (cost >= least) continue;
      cost += 200 * pins.filter((p, i) => clash(i, toWorld(p, { ...c, ...t }))).length;
      if (cost < least) {
        least = cost;
        best = { ...c, ...t };
      }
    }
  }
  return best;
}

/** Longest wire from KiCad's pin to ours (px); a pin further away gets a label. */
const REACH = 100;

/**
 * Wires from the file's pins to ours that touch nothing they aren't connected to, or null for a pin that
 * needs a label. `nets` says what each place in the file is connected to.
 */
function stubs(links: Link[], c: Circuit, d: Drawing, pt: ToBoard, reach: number): (Pt[] | null)[] {
  const ends = d.wires.flat();
  const ids = connections(d, [...links.map((l) => l.from), ...ends, ...d.flags.map((f) => f.at)]);
  const linkNet = ids.slice(0, links.length);
  // every place that matters on the board, with its net
  const spots: { at: Pt; net: number }[] = [
    ...links.map((l, i) => ({ at: pt(l.from), net: linkNet[i] })),
    ...ends.map((p, i) => ({ at: pt(p), net: ids[links.length + i] })),
    ...d.flags.map((f, i) => ({ at: pt(f.at), net: ids[links.length + ends.length + i] })),
  ];
  const wires = d.wires.map(([a, b], i) => ({ a: pt(a), b: pt(b), net: ids[links.length + 2 * i] }));
  const own = new Map(links.map((l, i) => [`${l.part.id} ${l.pin}`, linkNet[i]]));
  for (const p of c.parts) getDef(p.type).pins.forEach((q, k) => spots.push({ at: toWorld(q, p), net: own.get(`${p.id} ${k}`) ?? -1 }));
  const spotIndex = new PointIndex();
  spots.forEach((s, i) => spotIndex.add(s.at, i));
  const lineIndex = new SegmentIndex();
  // the drawing's wires, and then ours: their corners too
  const segs: { a: Pt; b: Pt; net: number }[] = [];
  const corners: { at: Pt; net: number }[] = [];
  const cornerIndex = new PointIndex();
  const addLine = (line: Pt[], net: number) => line.slice(1).forEach((b, i) => lineIndex.add(line[i], b, segs.push({ a: line[i], b, net }) - 1));
  for (const w of wires) addLine([w.a, w.b], w.net);
  /** does the line touch a place of another net, or does one of its corners lie on another's wire? */
  const touches = (line: Pt[], net: number) => {
    let hit = false;
    for (const p of line) lineIndex.near(p, (i) => (hit ||= segs[i].net !== net && onSegment(p, segs[i].a, segs[i].b)));
    const meets = (index: PointIndex, of: { at: Pt; net: number }[]) => line.slice(1).some((b, i) => index.near(line[i], b).some((k) => of[k].net !== net && onSegment(of[k].at, line[i], b)));
    return hit || meets(spotIndex, spots) || meets(cornerIndex, corners);
  };
  return links.map((l, i) => {
    const from = pt(l.from);
    const to = toWorld(getDef(l.part.type).pins[l.pin], l.part);
    const net = linkNet[i];
    if (eq(from, to)) return [from];
    if (Math.abs(from.x - to.x) + Math.abs(from.y - to.y) > reach) return null;
    const lines = from.x === to.x || from.y === to.y ? [[from, to]] : [[from, { x: to.x, y: from.y }, to], [from, { x: from.x, y: to.y }, to]];
    const good = lines.find((line) => !touches(line, net));
    if (good) {
      addLine(good, net);
      for (const at of good) cornerIndex.add(at, corners.push({ at, net }) - 1);
    }
    return good ?? null;
  });
}

interface Placed {
  type: string;
  name: string;
  params: Record<string, string>;
  /** where the file has each of our pins */
  pins: (Pt | undefined)[];
  /** and those it draws somewhere else, which always get a label */
  far: (Pt | undefined)[];
}

/** The drawing on our board at a scale: `labels` counts the pins that needed one, and `drawn` is false when it has no wires at all. */
function draw(file: Drawing, placed: Placed[], notes: { at: Pt; text: string; bg?: string }[], scale: number): { c: Circuit; labels: number; drawn: boolean } {
  const pt = board(scale);
  const c = emptyCircuit();
  const d: Drawing = { wires: file.wires, flags: [...file.flags] };
  for (const n of notes) {
    const at = pt(n.at);
    c.parts.push({ id: uid("p"), type: "note", name: "", x: at.x, y: n.bg ? at.y : at.y - 10, rot: 0, mirror: false, params: { ...defaultParams(getDef("note")), text: n.text, ...(n.bg ? { bg: n.bg } : {}) } });
  }

  // which net every place is on, so that no pin of ours is put on another's
  const pins = placed.flatMap((p) => p.pins.map((at, i) => at ?? p.far[i]).filter((at): at is Pt => !!at));
  const ends = d.wires.flat();
  const ids = connections(d, [...pins, ...ends, ...d.flags.map((f) => f.at)]);
  const spots = new Map<string, Set<number>>();
  const occupy = (at: Pt, net: number) => spots.set(`${at.x},${at.y}`, (spots.get(`${at.x},${at.y}`) ?? new Set()).add(net));
  [...pins, ...ends, ...d.flags.map((f) => f.at)].forEach((p, i) => occupy(pt(p), ids[i]));
  const wires = d.wires.map(([a, b], i) => ({ a: pt(a), b: pt(b), net: ids[pins.length + 2 * i] }));
  const wireIndex = new SegmentIndex();
  wires.forEach((w, i) => wireIndex.add(w.a, w.b, i));
  const onOther = (at: Pt, net: number) => {
    let hit = false;
    wireIndex.near(at, (i) => (hit ||= wires[i].net !== net && onSegment(at, wires[i].a, wires[i].b)));
    return hit;
  };
  const links: Link[] = [];
  const far = new Set<Link>();
  let k = 0;
  for (const p of placed) {
    const nets = p.pins.map((at, i) => (at ?? p.far[i] ? ids[k++] : -1));
    const clash = (i: number, at: Pt) => [...(spots.get(`${at.x},${at.y}`) ?? [])].some((n) => n !== nets[i]) || onOther(at, nets[i]);
    const part: PartInstance = { id: uid("p"), type: p.type, name: p.name, ...fit(p.type, p.pins.map((at) => at && pt(at)), clash), params: p.params };
    c.parts.push(part);
    getDef(p.type).pins.forEach((q, i) => occupy(toWorld(q, part), nets[i]));
    p.pins.forEach((at, pin) => {
      if (at) links.push({ from: at, part, pin });
      else if (p.far[pin]) {
        const l = { from: p.far[pin]!, part, pin };
        links.push(l);
        far.add(l);
      }
    });
  }

  // wires to our pins, or labels where there is no clean way
  const routes = stubs(links, c, d, pt, REACH * scale);
  const nets = connections(d, [...links.map((l) => l.from), ...d.flags.map((f) => f.at)]);
  const nameOf = new Map<number, string>();
  d.flags.forEach((f, i) => nameOf.has(nets[links.length + i]) || nameOf.set(nets[links.length + i], f.name));
  const used = new Set(d.flags.map((f) => sanitizeNet(f.name).toLowerCase()));
  let count = 0;
  let missed = 0;
  const lines: Pt[][] = wires.map(({ a, b }) => (a.x === b.x || a.y === b.y ? [a, b] : [a, { x: b.x, y: a.y }, b]));
  const labels: PartInstance[] = [];
  const times = new Map<number, number>();
  for (const x of nets) times.set(x, (times.get(x) ?? 0) + 1);
  const alone = (net: number) => times.get(net)! < 2;
  links.forEach((l, i) => {
    const line = far.has(l) ? null : routes[i];
    if (line) {
      if (line.length > 1) lines.push(line);
      return;
    }
    if (alone(nets[i])) return;
    if (!far.has(l)) missed++;
    let net = nameOf.get(nets[i]);
    if (net === undefined) {
      do net = `n${String(++count).padStart(3, "0")}`;
      while (used.has(net));
      nameOf.set(nets[i], net);
      d.flags.push({ at: l.from, name: net });
    }
    labels.push(pinLabel(l.part, l.pin, net === "0" ? "0" : sanitizeNet(net)));
  });
  c.parts.push(...labels);
  const drawn = wireUp(c, d, links, lines, pt);
  return { c, drawn, labels: drawn ? missed : links.length };
}

// ---------- the whole ----------

export interface KicadImport {
  circuit: Circuit;
  /** what was left out or changed, one line each */
  report: string[];
}

const GROUND = /^(0|gnd)$/i;
const GROUND_LIKE = /^(a|d|p|s)?gnd\w*$|^gnd|^earth|^chassis|^vss$/i;
/** The voltage in a supply's name: +5V, -12V, +3V3, 3.3V. */
const voltageOf = (name: string): string | null => {
  const m = /^([+-]?)(\d+)(?:V(\d+)|\.(\d+)V?|V)?(?:$|_|[A-Z]*$)/i.exec(name);
  return m && /V/i.test(name) ? `${m[1] === "-" ? "-" : ""}${m[2]}${m[3] ?? m[4] ? `.${m[3] ?? m[4]}` : ""}` : null;
};
/** Which pins of our parts hold a net at a voltage. */
const FEEDS: Record<string, number[]> = { vdc: [0, 1], battery: [0, 1], vsin: [0, 1], vpulse: [0, 1], vpwl: [0, 1], vexp: [0, 1], reg78: [1], ldo: [1], lm317: [1], bridge: [2, 3] };

/** Read a schematic. Throws a readable error when the text isn't one. */
export function importKicadSch(text: string, title = "KiCad circuit"): KicadImport {
  if (text.length > MAX_SCH) throw new Error("The file is too large for a KiCad schematic.");
  if (/^\s*EESchema Schematic File/.test(text)) throw new Error("This schematic is from KiCad 5 or earlier. Open it in a newer KiCad and save it, then open the .kicad_sch file.");
  if (!isKicadSch(text)) throw new Error("Not a KiCad schematic.");
  const root = parseSexpr(text);
  const report: string[] = [];
  const symbols = readSymbols(root, report);
  const sheets = all(root, "sheet").map((s) => {
    const f = Object.fromEntries(all(s, "property").map((p) => [str(p).replace(/\s/g, "").toLowerCase(), str(p, 2)]));
    return { name: f.sheetname || "Another sheet", file: f.sheetfile ?? "" };
  });
  if (!symbols.some((s) => !s.power)) throw new Error(sheets.length ? `This sheet has no parts, only other sheets. Open one of those: ${[...new Set(sheets.map((s) => s.file || s.name))].slice(0, 5).join(", ")}${sheets.length > 5 ? "…" : ""}.` : "The schematic has no parts.");
  const c: Circuit = { ...emptyCircuit(), title: str(one(one(root, "title_block"), "title")).trim() || title, analysis: defaultAnalysis() };

  const d: Drawing = { wires: [], flags: [] };
  for (const w of all(root, "wire")) {
    const p = all(one(w, "pts"), "xy").map(mm);
    for (let i = 1; i < p.length; i++) if (!eq(p[i - 1], p[i])) d.wires.push([p[i - 1], p[i]]);
  }
  // a dot joins the wires that cross under it
  const dots = all(root, "junction").map((j) => mm(one(j, "at")));
  const dotIndex = new PointIndex();
  dots.forEach((p, i) => dotIndex.add(p, i));
  d.wires = d.wires.flatMap(([a, b]) => {
    const cuts = dotIndex.near(a, b).map((i) => dots[i]).filter((p) => !eq(p, a) && !eq(p, b) && (b.x - a.x) * (p.y - a.y) === (b.y - a.y) * (p.x - a.x) && Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y));
    const far = (p: Pt) => Math.abs(p.x - a.x) + Math.abs(p.y - a.y);
    const on = [a, ...cuts.sort((p, q) => far(p) - far(q)), b];
    return on.slice(1).map((p, i): [Pt, Pt] => [on[i], p]);
  });

  // a net tie joins its pins, and so does a bridged jumper
  for (const s of symbols) if (/^(NetTie|SolderJumper_\d_Bridged)/i.test(s.name)) for (let i = 1; i < s.pins.length; i++) d.wires.push([s.pins[i - 1].at, s.pins[i].at]);

  // names on the nets: labels, and the symbols of supplies and grounds
  const power = symbols.filter((s) => s.power && s.pins.length && !/PWR_FLAG/i.test(s.name));
  const names = power.map((s) => s.value || s.name);
  const spare = names.some((n) => GROUND.test(n)) ? undefined : names.filter((n) => GROUND_LIKE.test(n)).sort((a, b) => names.filter((n) => n === b).length - names.filter((n) => n === a).length)[0];
  if (spare) report.push(`${spare} is taken as 0 V: the schematic has no GND.`);
  power.forEach((s, i) => s.pins.forEach((p) => d.flags.push({ at: p.at, name: GROUND.test(names[i]) || names[i] === spare ? "0" : names[i] })));
  for (const kind of ["label", "global_label", "hierarchical_label"]) for (const l of all(root, kind)) d.flags.push({ at: mm(one(l, "at")), name: GROUND.test(str(l)) || str(l) === spare ? "0" : str(l) });
  // capitals and a bar over the name tell nets apart in KiCad
  const called = netNames(d.flags.map((f) => f.name).filter((n) => n !== "0"), (n) => n, (n) => n.replace(/~\{([^}]*)\}/g, "$1"), report);
  for (const f of d.flags) if (f.name !== "0") f.name = called.get(f.name)!;

  // SPICE directives and notes
  const notes: { at: Pt; text: string; bg?: string }[] = [];
  const lines: string[] = [];
  let control = false;
  for (const t of [...all(root, "text"), ...all(root, "text_box")]) {
    const s = str(t).replace(/\r/g, "").replace(/\n\s*\+/g, " ").trim();
    if (!/^[.*]/.test(s)) {
      if (s) notes.push({ at: mm(one(t, "at")), text: s.slice(0, NOTE_MAX) });
      continue;
    }
    for (const l of s.split("\n").map((x) => x.trim())) {
      if (/^\.control\b/i.test(l)) control = true;
      else if (/^\.endc\b/i.test(l)) {
        control = false;
        report.push("Left out: a .control block, which only ngspice's own command line can run.");
      } else if (!control && /^\./.test(l)) lines.push(l);
    }
  }

  // parts
  const params = paramsOf(lines);
  const models = new Set<string>();
  /** our parts, and where the file has their pins */
  const placed: Placed[] = [];
  const taken = new Set<string>();
  const nameFor = (wanted: string, type: string) => {
    let name = wanted.replace(/\?$/, "").trim() || designator(type);
    const base = name.replace(/\d+$/, "");
    if (!/\d$/.test(name) || taken.has(name.toLowerCase())) for (let i = 1; !/\d$/.test(name) || taken.has(name.toLowerCase()); i++) name = `${base}${i}`;
    taken.add(name.toLowerCase());
    return name;
  };
  const missing = new Map<string, string[]>();
  /** a supply pin of a chip whose symbols are drawn apart: an LM358 has its V+ and V− on a unit of their own */
  const parts = symbols.filter((s) => !s.power);
  const supplies = (ref: string, plus: boolean) => parts.filter((s) => s.ref === ref).map((s) => (plus ? named(s, "V+", "VCC", "VDD", "VS+") : named(s, "V-", "VEE", "VSS", "GND", "VS-"))).find(Boolean);
  for (const s of parts) {
    const said: string[] = [];
    const sim = simParams(s.field["Sim.Params"]);
    const value = s.value.includes("${") ? "" : s.value;
    const q: Ask = { s: { ...s, value }, sim, value, text: value, extra: lines.filter((l) => /^\.model\b/i.test(l)).join("\n"), say: (m) => said.push(m), model: (m) => models.add(m), calc: (t) => calculate(t, params) };
    // the unit that only carries a chip's supply pins
    if (s.unit > 1 && s.pins.length === 2 && s.pins.every((p) => p.kind === "power_in")) continue;
    const got = counterpart(q);
    if (got === "skip") continue;
    if (!got || got.pins.filter(Boolean).length < Math.min(2, got.pins.length)) {
      const what = s.value && s.value !== s.name ? `${s.name} (${s.value})` : s.name;
      missing.set(what, [...(missing.get(what) ?? []), s.ref]);
      if (/^Connector/.test(s.lib)) continue;
      notes.push({ at: s.at, text: `${s.ref} was here: KiCad's ${what} has no counterpart in MackDin`, bg: "#fecaca" });
      continue;
    }
    const name = nameFor(s.ref, got.type);
    for (const m of said) report.push(`${name}: ${m}.`);
    const amp = AMPS.includes(got.type);
    const far = got.pins.map((p, pin) => (p || !amp || pin < 3 ? undefined : supplies(s.ref, pin === 3)?.at));
    if (amp && got.pins.some((p, pin) => !p && !far[pin])) report.push(`${name}: connect its supply pins. The schematic doesn't draw them.`);
    placed.push({ type: got.type, name, params: { ...defaultParams(getDef(got.type)), ...got.params }, pins: got.pins.map((p) => p?.at), far });
  }
  const plain = [...missing].filter(([k]) => /^(Conn|Screw_Terminal|Jack|USB|Barrel)/i.test(k)).flatMap(([, who]) => who);
  if (plain.length) report.push(`Left out: the connector${plain.length > 1 ? "s" : ""} ${plain.join(", ")}. Put a source or a load where ${plain.length > 1 ? "they were" : "it was"}.`);
  for (const [name, who] of missing) if (!who.every((r) => plain.includes(r))) report.push(`${who.join(", ")}: KiCad's ${name} has no counterpart in MackDin. A note marks the place${who.length > 1 ? "s" : ""}.`);

  const extra = directives(c, { directives: lines }, report);
  const inUse = new Set(placed.map((p) => p.params.model?.toLowerCase()).filter(Boolean));
  c.analysis.extra = [...extra.filter((l) => !/^\.model\b/i.test(l) || ownModels(l).some((m) => inUse.has(m.name.toLowerCase()))), ...models].join("\n");

  // supplies the schematic only names
  const pinPlaces = placed.flatMap((p) => p.pins.map((at, i) => ({ at: at ?? p.far[i], feeds: FEEDS[p.type]?.includes(i) }))).filter((p): p is { at: Pt; feeds: boolean } => !!p.at);
  const powerAt = power.flatMap((s, i) => (names[i] === spare || GROUND.test(names[i]) ? [] : [{ name: names[i], at: s.pins[0].at }]));
  const ids = connections(d, [...powerAt.map((p) => p.at), ...pinPlaces.map((p) => p.at)]);
  const on = (net: number) => pinPlaces.filter((_, i) => ids[powerAt.length + i] === net);
  const unfed = [...new Set(powerAt.filter((_, i) => on(ids[i]).length && !on(ids[i]).some((p) => p.feeds)).map((p) => p.name))];

  // a drawing of small symbols, close together, needs more room for ours
  const tries = [1, 2, 3].map((scale) => () => draw(d, placed, notes, scale));
  let best: ReturnType<typeof draw> | undefined;
  for (const t of tries) {
    const got = t();
    if (!best || got.labels < best.labels) best = got;
    if (got.labels <= placed.length / 20) break;
  }
  c.parts = best!.c.parts;
  c.wires = best!.c.wires;
  if (!best!.drawn) report.unshift(LABELS_NOTE);

  const inPlace = c.parts.filter((p) => p.type !== "note");
  let x = Math.min(...inPlace.map((p) => p.x));
  const y = Math.max(...inPlace.map((p) => p.y)) + 120;
  for (const name of unfed) {
    const V = voltageOf(name);
    if (V === null) {
      report.push(`Nothing here supplies ${name}: add a voltage source to it.`);
      continue;
    }
    const v: PartInstance = { id: uid("p"), type: "vdc", name: nameFor("V1", "vdc"), x, y, rot: 0, mirror: false, params: { ...defaultParams(getDef("vdc")), V } };
    c.parts.push(v, pinLabel(v, 0, called.get(name)!), pinLabel(v, 1, "0"));
    report.push(`${v.name}: added to supply ${name}, which the schematic only names.`);
    x += 100;
  }
  if (!c.parts.some((p) => p.type === "ground")) report.push("The schematic has no ground: add one, or nothing can be simulated.");

  if (sheets.length) report.push(`Only this sheet is opened. Left out: ${sheets.map((s) => (s.file ? `${s.name} (${s.file})` : s.name)).join(", ")}. Open those files by themselves.`);

  if (!lines.some((l) => /^\.(tran|ac|dc|op|noise|tf)\b/i.test(l))) {
    // KiCad keeps the analysis in the project, not in the schematic: one that suits the sources
    const periods = c.parts.flatMap((p) => (p.type === "vsin" || p.type === "isin" ? [1 / parseSpice(p.params.freq)] : p.type === "vpulse" || p.type === "ipulse" ? [parseSpice(p.params.period)] : [])).filter((t) => t > 0 && Number.isFinite(t));
    c.analysis.kind = periods.length ? "tran" : "op";
    if (periods.length) {
      const stop = Math.min(Math.max(...periods) * 5, 1000 * Math.min(...periods));
      const short = (t: number) => eng(t).replace("µ", "u").replace(/\s/g, "");
      c.analysis.tran = { start: "0", stop: short(stop), step: short(Math.min(...periods) / 100) };
      report.push("The schematic doesn't say what to simulate: a transient run over a few periods of its sources is set.");
    }
  }

  // one line for all the parts it holds for
  const same = new Map<string, string[]>();
  for (const l of report) {
    const [, who, what] = /^(\S+): (.*)$/s.exec(l) ?? ["", "", l];
    same.set(what, [...(same.get(what) ?? []), ...(who ? [who] : [])]);
  }
  report.splice(0, Infinity, ...[...same].map(([what, who]) => (who.length ? `${who.join(", ")}: ${what}` : what)));

  const head = "Opened from a KiCad schematic.";
  c.notes = (report.length ? `${head} What changed, or needs a look:\n\n${report.map((r) => `• ${r}`).join("\n")}` : head).slice(0, NOTES_MAX);
  return { circuit: c, report };
}

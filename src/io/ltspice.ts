/**
 * Opens LTspice schematics (.asc) as MackDin circuits.
 *
 * The drawing keeps its layout: LTspice's 16-unit grid becomes 20 px here, and a short wire joins each
 * of our pins to the place where LTspice's symbol had it. Afterwards the connections are compared with
 * those worked out from the file. If a drawing can't be followed exactly, net labels replace its wires,
 * so what opens is always wired as it was in LTspice.
 *
 * Whatever has no counterpart is left out and named in the circuit's notes.
 */
import { extractNets, isGroundName, sanitizeNet } from "../model/nets";
import { defaultAnalysis, eq, emptyCircuit, key, NOTES_MAX, onSegment, simplify, snap, toWorld, uid, type Circuit, type PartInstance, type Pt, type Rot, type Wire } from "../model/types";
import { parseSpice } from "../model/units";
import { defaultParams, designator, getDef } from "../parts/library";
import { NOTE_MAX } from "../parts/note";
import { ownModels, ownModelsFor } from "../parts/ownModels";
import { TEMP_ID } from "../sim/sweep";

/** Longest file read, in characters: LTspice's own are far smaller. */
export const MAX_ASC = 2_000_000;
const SCALE = 20 / 16;

export const isLtspice = (text: string) => /^\s*Version\s+4\b/i.test(text) && /^\s*SHEET\b/im.test(text);

/** LTspice writes plain Windows text, or UTF-16 or UTF-8 in newer versions. */
export function decodeAsc(bytes: ArrayBuffer): string {
  const b = new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  if (b.length > 3 && b[1] === 0 && b[3] === 0) return new TextDecoder("utf-16le").decode(b);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("windows-1252").decode(b);
  }
}

// ---------- values ----------

/**
 * A number as LTspice reads it, written so that MackDin reads the same. In LTspice, as in any SPICE,
 * "1M" is a thousandth and "1F" is 1e-15; here "1M" is a million and "1F" one farad.
 * Returns null for what isn't a number ("R", "V(x)*2"). A formula in braces stays as it is.
 */
export function ltNumber(raw: string | undefined): string | null {
  const s = (raw ?? "").trim().replace(/[µμ]/g, "u");
  if (/^\{.*\}$/.test(s)) return s;
  let m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-zΩ°%]*)$/i.exec(s);
  // 4k7, 2R2
  const infix = m ? null : /^([+-]?\d+)(meg|[tgkmunpfr])(\d+)[a-zΩ]*$/i.exec(s);
  if (infix) m = [s, `${infix[1]}.${infix[3]}`, infix[2]] as unknown as RegExpExecArray;
  if (!m) return null;
  const unit = m[2].toLowerCase();
  if (unit.startsWith("meg")) return `${m[1]}Meg`;
  if (unit.startsWith("mil")) return String(parseFloat(m[1]) * 25.4e-6);
  const prefix = /^[tgkmunpf]/.exec(unit)?.[0] ?? "";
  return `${m[1]}${prefix === "t" || prefix === "g" ? prefix.toUpperCase() : prefix}`;
}

/** Split on spaces and commas, but not inside braces or parentheses. */
function words(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let w = "";
  for (const ch of s) {
    if (ch === "{" || ch === "(") depth++;
    if (ch === "}" || ch === ")") depth--;
    if (depth <= 0 && /[\s,]/.test(ch)) {
      if (w) out.push(w);
      w = "";
    } else w += ch;
  }
  if (w) out.push(w);
  return out;
}

/** "Rser=10m Lser = 1n" → { rser: "10m", lser: "1n" } */
function settings(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([a-z_]\w*)\s*=\s*(\{[^}]*\}|[^\s,]+)/gi)) out[m[1].toLowerCase()] = m[2];
  return out;
}

// ---------- the file ----------

interface AscSymbol {
  name: string;
  at: Pt;
  rot: Rot;
  mirror: boolean;
  attr: Record<string, string>;
}

interface Asc {
  wires: [Pt, Pt][];
  flags: { at: Pt; name: string }[];
  symbols: AscSymbol[];
  /** SPICE directives, one statement each */
  directives: string[];
  comments: { at: Pt; text: string }[];
}

function readAsc(text: string): Asc {
  const out: Asc = { wires: [], flags: [], symbols: [], directives: [], comments: [] };
  for (const line of text.split(/\r\n|\r|\n/)) {
    let m: RegExpExecArray | null;
    if ((m = /^WIRE\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)/.exec(line))) {
      const [a, b] = [
        { x: +m[1], y: +m[2] },
        { x: +m[3], y: +m[4] },
      ];
      if (!eq(a, b)) out.wires.push([a, b]);
    } else if ((m = /^FLAG\s+(-?\d+)\s+(-?\d+)\s+(.+)$/.exec(line))) out.flags.push({ at: { x: +m[1], y: +m[2] }, name: m[3].trim() });
    else if ((m = /^SYMBOL\s+(.+?)\s+(-?\d+)\s+(-?\d+)\s+([RM])(0|90|180|270)\s*$/.exec(line)))
      out.symbols.push({ name: m[1], at: { x: +m[2], y: +m[3] }, mirror: m[4] === "M", rot: (+m[5] / 90) as Rot, attr: {} });
    else if ((m = /^SYMATTR\s+(\S+)\s?(.*)$/.exec(line))) {
      const s = out.symbols.at(-1);
      if (s) s.attr[m[1].toLowerCase()] = m[2].trim();
    } else if ((m = /^TEXT\s+(-?\d+)\s+(-?\d+)\s+\S+\s+\S+\s+([!;])(.*)$/.exec(line))) {
      const body = m[4].replace(/\\n/g, "\n");
      if (m[3] === ";") out.comments.push({ at: { x: +m[1], y: +m[2] }, text: body });
      else
        for (const l of body.split("\n")) {
          const t = l.replace(/;.*$/, "").trim();
          if (!t || t.startsWith("*")) continue;
          if (t.startsWith("+") && out.directives.length) out.directives[out.directives.length - 1] += ` ${t.slice(1).trim()}`;
          else out.directives.push(t);
        }
    }
  }
  return out;
}

// ---------- symbols ----------

/** What a symbol becomes. */
interface Made {
  type: string;
  params?: Record<string, string>;
}
interface Maker {
  sym: AscSymbol;
  /** Value, Value2, SpiceLine… in one string */
  text: string;
  value: string;
  extra: string;
  /** adds a line to the report */
  say(msg: string): void;
  /** add a .model to the circuit's directives */
  model(line: string): void;
}

interface Shape {
  /** where LTspice's pins can be, in its own units and pin order; the arrangement that meets the most wires is used */
  pins: [number, number][][];
  /** which of our pins each of them is */
  map: number[];
  /** where our part goes, from the centre of the arrangement's pins 0 and 1 (in px), and how it is turned */
  turn?: { rot: Rot; mirror: boolean };
  make(q: Maker): Made;
  /** corners of the wire from an LTspice pin to ours, in px, where across and then along would meet another */
  via?: Record<number, [number, number][]>;
  /** our part's centre, in px, for an arrangement */
  centre?(pins: Pt[]): Pt;
}

const px = (v: number) => v * SCALE;
const mid = (p: Pt[]): Pt => ({ x: snap((p[0].x + p[1].x) / 2), y: snap((p[0].y + p[1].y) / 2) });

const value = (q: Maker, what: string, fallback: string): string => {
  const v = ltNumber(words(q.value)[0]);
  if (v !== null) return v;
  q.say(q.value && q.value.length > 2 ? `its ${what}, “${q.value.slice(0, 60)}”, can't be used here: ${fallback} is set instead` : `it had no ${what}: ${fallback} is set`);
  return fallback;
};

const TOP_DOWN = { rot: 1 as Rot, mirror: false };
const RES: [number, number][] = [[16, 16], [16, 96]];
const CAP: [number, number][] = [[16, 0], [16, 64]];
const SRC: [number, number][] = [[0, 16], [0, 96]];

const two = (pins: [number, number][][], make: Shape["make"]): Shape => ({ pins, map: [0, 1], turn: TOP_DOWN, make });

function resistor(q: Maker): Made {
  const s = settings(q.text);
  const pwr = ltNumber(s.pwr);
  return { type: "resistor", params: { R: value(q, "resistance", "1k"), ...(pwr ? { prated: pwr } : {}) } };
}

function capacitor(q: Maker, polar = false): Made {
  const s = settings(q.text);
  const C = value(q, "capacitance", "1u");
  const ic = ltNumber(s.ic) ?? "";
  const esr = ltNumber(s.rser);
  if (polar) return { type: "electrolytic", params: { C, ic, ...(esr ? { esr } : {}), ...(ltNumber(s.v) ? { vrated: ltNumber(s.v)! } : {}) } };
  if (esr && parseSpice(esr) !== 0) q.say(`its series resistance (${esr}Ω) is left out: add a resistor if it matters`);
  return { type: "capacitor", params: { C, ic } };
}

function inductor(q: Maker): Made {
  const s = settings(q.text);
  if (s.ic) q.say("its starting current is left out");
  const get = (k: string) => ltNumber(s[k]) ?? "";
  return { type: "inductor", params: { L: value(q, "inductance", "1m"), rser: get("rser"), irated: get("irms"), isat: get("ipk") } };
}

/** A voltage or current source, from its waveform. */
function source(q: Maker, volts: boolean): Made {
  let t = q.text;
  const unit = volts ? "V" : "A";
  // AC <magnitude> [phase]
  let ac = "";
  t = t.replace(/\bAC\b\s*(\{[^}]*\}|[\d.+-][^\s(]*)?(?:\s+([+-]?[\d.]+)(?![\w(]))?/i, (_, mag: string | undefined, phase: string | undefined) => {
    ac = ltNumber(mag ?? "1") ?? "1";
    if (phase && parseFloat(phase)) q.say("its AC phase is left out");
    return " ";
  });
  const s = settings(t.replace(/\(.*\)/, " "));
  if (s.rser && parseSpice(ltNumber(s.rser) ?? "") > 0) q.say(`its series resistance (${ltNumber(s.rser)}Ω) is left out: add a resistor if it matters`);
  if (/\bload\b/i.test(t)) q.say("LTspice's “load” option is left out: it can feed current even when nothing supplies it");
  t = t.replace(/[a-z_]\w*\s*=\s*(\{[^}]*\}|[^\s,]+)/gi, " ");

  const f = /\b(SINE?|PULSE|PWL|EXP|SFFM)\s*\((.*)\)/i.exec(t) ?? /\b(SINE?|PULSE|PWL|EXP|SFFM)\b\s*(.*)$/i.exec(t);
  const a = f ? words(f[2]) : [];
  const n = (i: number, fallback = "0") => ltNumber(a[i]) ?? fallback;
  const num = (i: number) => parseSpice(n(i));
  switch (f?.[1].toUpperCase()) {
    case "SIN":
    case "SINE":
      if (num(4)) q.say("its damping is left out");
      if (num(6)) q.say("it runs without end, not for a set number of cycles");
      if (volts) return { type: "vsin", params: { offset: n(0), amp: n(1), freq: n(2, "1k"), delay: n(3), phase: n(5), ac } };
      if (num(3) || num(5)) q.say("its delay and phase are left out");
      return { type: "isin", params: { offset: n(0), amp: n(1), freq: n(2, "1k"), ac } };
    case "PULSE": {
      // LTspice takes 0 to mean "a sensible edge", and nothing for the width to mean "for ever"
      const once = !(num(5) > 0);
      const width = once ? 1000 : num(5);
      const edge = (i: number) => (num(i) === 0 ? String(once ? 1e-9 : Math.min(num(6) || width, width) / 1000) : n(i));
      if (num(7)) q.say("it repeats without end, not for a set number of cycles");
      const [v1, v2] = volts ? ["v1", "v2"] : ["i1", "i2"];
      return { type: volts ? "vpulse" : "ipulse", params: { [v1]: n(0), [v2]: n(1), delay: n(2), rise: edge(3), fall: edge(4), width: once ? "1k" : n(5), period: num(6) > 0 || /^\{/.test(n(6)) ? n(6) : "2k", ac } };
    }
    case "PWL": {
      if (/file|repeat|wavefile/i.test(f![2]) || /\brepeat\b/i.test(t)) {
        q.say(`its waveform is read from a file or repeated, which can't be used here: it is set to 0 ${unit}`);
        break;
      }
      let at = 0;
      const pts = a.map((w, i) => {
        if (i % 2) return ltNumber(w) ?? "0";
        // "+1m" counts from the point before
        const v = parseSpice(ltNumber(w) ?? "0");
        at = w.startsWith("+") ? at + v : v;
        return String(Number(at.toPrecision(12)));
      });
      return { type: volts ? "vpwl" : "ipwl", params: { points: pts.slice(0, pts.length - (pts.length % 2)).join(" "), ac } };
    }
    case "EXP":
      if (volts) return { type: "vexp", params: { v1: n(0), v2: n(1), td1: n(2), tau1: n(3, "1u"), td2: n(4), tau2: n(5, "1u"), ac } };
      q.say(`its waveform, EXP, isn't available for a current: it is set to ${n(0)} A`);
      return { type: "idc", params: { I: n(0), ac } };
    case "SFFM":
      q.say(`its waveform, SFFM, isn't available: it is set to ${n(0)} ${unit}`);
      break;
  }
  const dc = f ? n(0) : ltNumber(words(t.replace(/\bDC\b/i, " "))[0]);
  if (dc === null && !ac) q.say(`it had no value: 0 ${unit} is set`);
  return volts ? { type: "vdc", params: { V: dc ?? "0", ac } } : { type: "idc", params: { I: dc ?? "0", ac } };
}

/** LTspice's names for devices MackDin has a model of. */
const DEVICES: Record<string, [RegExp, string][]> = {
  diode: [[/^1n(4148|4448|914)/i, "D1N4148"], [/^1n400\d/i, "D1N4001"], [/^1n581[789]/i, "D1N5819"]],
  npn: [[/^2n3904/i, "Q2N3904"], [/^p?2n2222/i, "Q2N2222"]],
  pnp: [[/^2n3906/i, "Q2N3906"]],
  nmos: [[/^2n700[02]/i, "M2N7000"], [/^irlz44/i, "IRLZ44N"], [/^irf540/i, "IRF540N"], [/^ao3400/i, "AO3400A"]],
  pmos: [[/^bs250/i, "MBS250"], [/^irf9540/i, "IRF9540N"], [/^ao3401/i, "AO3401A"]],
  njfet: [[/^2n3819/i, "J2N3819"], [/^2n5457/i, "J2N5457"]],
  pjfet: [[/^2n5460/i, "J2N5460"]],
};
/** The kind of model each part takes, for LTspice's own defaults (a "D", an "NPN"). */
const KIND: Record<string, string> = { diode: "D", npn: "NPN", pnp: "PNP", nmos: "NMOS", pmos: "PMOS", njfet: "NJF", pjfet: "PJF" };
/** What stands in for a device MackDin has no model of. */
const STAND_IN: Record<string, string> = { diode: "D1N4148", npn: "QNPN", pnp: "QPNP", nmos: "MNMOS", pmos: "MPMOS", njfet: "JNJF", pjfet: "JPJF" };

function device(type: string) {
  return (q: Maker): Made => {
    const s = settings(q.text);
    const size: Record<string, string> = type === "nmos" || type === "pmos" ? { W: ltNumber(s.w) ?? "", L: ltNumber(s.l) ?? "" } : {};
    const name = words(q.value)[0] ?? "";
    const own = ownModelsFor(type, q.extra).find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (own) return { type, params: { model: own.name, ...size } };
    const known = DEVICES[type].find(([re]) => re.test(name));
    if (known) return { type, params: { model: known[1], ...size } };
    if (!name || name.toUpperCase() === KIND[type]) {
      // no device was picked in LTspice: SPICE's own default model, which both programs share
      q.model(`.model ${KIND[type]} ${KIND[type]}`);
      return { type, params: { model: KIND[type], ...size } };
    }
    q.say(`MackDin has no model of a ${name}: ${getDef(type).params[0].options!.find((o) => o.value === STAND_IN[type])!.label} stands in. To use the real one, add its .model line under Extra SPICE directives and choose it here`);
    return { type, params: { model: STAND_IN[type], ...size } };
  };
}

/** 1N4728 to 1N4764, one after the other. */
const ZENERS = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100];

function zener(q: Maker): Made {
  const name = words(q.value)[0] ?? "";
  if (ownModelsFor("diode", q.extra).some((m) => m.name.toLowerCase() === name.toLowerCase())) return device("diode")(q);
  const row = /^1n47(\d\d)/i.exec(name);
  // BZX84C6V2, BZX84B12VL…
  const code = /[BC](\d+)V(\d*)/i.exec(name) ?? /[BC](\d+)L?$/i.exec(name);
  const bv = row ? ZENERS[+row[1] - 28] : code ? parseFloat(`${code[1]}.${code[2] || 0}`) : undefined;
  if (bv) return { type: "zener", params: { bv: String(bv) } };
  q.say(`the Zener voltage of ${name ? `a ${name}` : "it"} isn't known: 5.1 V is set`);
  return { type: "zener" };
}

function led(q: Maker): Made {
  const name = words(q.value)[0] ?? "";
  if (ownModelsFor("diode", q.extra).some((m) => m.name.toLowerCase() === name.toLowerCase())) return device("diode")(q);
  const color = /nspw|white/i.test(name) ? "white" : /nspb|blue/i.test(name) ? "blue" : /nspg|green/i.test(name) ? "green" : /yellow/i.test(name) ? "yellow" : "red";
  if (name && name.toUpperCase() !== "D") q.say(`MackDin has no model of a ${name}: a ${color} LED stands in`);
  return { type: "led", params: { color } };
}

/** Upside down: LTspice draws the P types with their drain or collector on top. */
const FLIPPED = { rot: 2 as Rot, mirror: true };

const transistor = (type: string, pins: [number, number][][], map: number[]): Shape => ({
  pins,
  map,
  turn: map[0] === 0 && /^p/.test(type) ? FLIPPED : { rot: 0, mirror: false },
  make: (q) => {
    if (pins[0].length > 3) q.say("its substrate or body pin is tied to its source or emitter");
    return device(type)(q);
  },
  // the outer pins are 10 px right of our centre, and as far apart as LTspice's are from its middle
  centre: (p) => ({ x: p[0].x - 10, y: snap((p[0].y + p[2].y) / 2) }),
});

/** The op-amps MackDin has models of, by LTspice name. */
const OPAMP_ICS: [RegExp, string][] = [[/lm358|lm324/i, "LM358"], [/lm741|ua741/i, "LM741"], [/tl07[124]|tl08[124]/i, "TL072"], [/mcp600[124]/i, "MCP6002"]];

function opamp5(q: Maker): Made {
  const name = `${q.sym.name.split(/[\\/]/).pop()} ${q.value}`;
  const ic = OPAMP_ICS.find(([re]) => re.test(name));
  if (ic) return { type: "opamp_ic", params: { model: ic[1] } };
  const s = settings(q.text);
  const [A, GBW] = [ltNumber(s.avol ?? s.aol), ltNumber(s.gbw)];
  if (!/universal|opamp2?$/i.test(q.sym.name)) q.say(`MackDin has no model of an ${q.sym.name.split(/[\\/]/).pop()}: a general op-amp with a gain-bandwidth of 1 MHz stands in`);
  return { type: "opamp5", params: { A: A ?? "1Meg", GBW: GBW ?? (/universal/i.test(q.sym.name) ? "10Meg" : "1Meg") } };
}

/** In+, In−, V+, V−, out: the older symbols hang below their origin, the newer ones are centred on it. */
export const OPAMP5: Shape = {
  pins: [
    [[-32, 80], [-32, 48], [0, 32], [0, 96], [32, 64]],
    [[-32, 16], [-32, -16], [0, -32], [0, 32], [32, 0]],
  ],
  map: [1, 0, 3, 4, 2],
  make: opamp5,
  centre: (p) => ({ x: p[2].x, y: p[4].y }),
};

function controlled(type: string) {
  return (q: Maker): Made => {
    const gain = ltNumber(words(q.value)[0]);
    if (gain === null) q.say(`its value, “${q.value.slice(0, 60)}”, isn't a plain gain: 1 is set. A formula can go in a Behavioural source`);
    return { type, params: { gain: gain ?? "1" } };
  };
}
const CONTROLLED: Pick<Shape, "map" | "centre"> = { map: [0, 1, 2, 3], centre: (p) => mid(p) };
/** The control pins are the other way up from ours: their wires cross. */
const CROSSED: Shape["via"] = { 2: [[-50, 100], [-50, 60]], 3: [[-40, 40], [-40, 80]] };

function behavioural(q: Maker): Made {
  const m = /^\s*([VI])\s*=\s*(.*)$/i.exec(q.value);
  if (!m) {
    q.say("it had no formula: 0 is set");
    return { type: "bsource", params: { expr: "0" } };
  }
  if (/\b(if|table|idt|sdt|ddt|delay|absdelay|limit|white|random|rand|buf|inv)\s*\(/i.test(m[2])) q.say("its formula uses a function that MackDin's simulator may not know: check it");
  return { type: "bsource", params: { out: m[1].toLowerCase(), expr: m[2] } };
}

function voltageSwitch(q: Maker): Made {
  const name = words(q.value)[0] ?? "";
  const line = q.sym.attr.model ?? new RegExp(`^\\.model\\s+${name.replace(/[^\w]/g, "\\$&")}\\s+V?SW\\s*\\(?(.*?)\\)?\\s*$`, "im").exec(q.extra)?.[1];
  if (!line) {
    q.say(`its model ${name ? `“${name}” ` : ""}isn't in the file: a threshold of 0.5 V is set`);
    return { type: "vswitch", params: { vt: "0.5" } };
  }
  const s = settings(line);
  const get = (k: string, d: string) => ltNumber(s[k]) ?? d;
  // a negative hysteresis is LTspice's smooth change between on and off
  return { type: "vswitch", params: { vt: get("vt", "0"), vh: get("vh", "0").replace(/^-/, ""), ron: get("ron", "1"), roff: get("roff", "1Meg") } };
}

function crystal(q: Maker): Made {
  const s = settings(q.text);
  const [c, l] = [parseSpice(value(q, "capacitance", "10f")), parseSpice(ltNumber(s.lser) ?? "")];
  if (!(l > 0)) {
    q.say("its frequency isn't in the file: 1 MHz is set");
    return { type: "crystal" };
  }
  const freq = 1 / (2 * Math.PI * Math.sqrt(l * c));
  return { type: "crystal", params: { freq: String(Number(freq.toPrecision(9))), cm: String(c), ...(s.rser ? { rm: ltNumber(s.rser) ?? "50" } : {}), ...(s.cpar ? { c0: ltNumber(s.cpar) ?? "4p" } : {}) } };
}

const standIn = (type: string, what: string) => (q: Maker): Made => {
  q.say(`MackDin's own ${what} stands in${q.value ? ` for ${q.value}` : ""}`);
  return { type };
};

const diodeLike = (make: Shape["make"]) => two([CAP], make);
const NPN_PINS: [number, number][] = [[64, 0], [0, 48], [64, 96]];
const MOS_PINS: [number, number][] = [[48, 0], [0, 80], [48, 96]];

/** By the symbol's file name, in lower case and without its folder. */
export const SHAPES: Record<string, Shape> = {
  res: two([RES], resistor),
  res2: two([RES, [[16, 0], [16, 80]]], resistor),
  europeanresistor: two([RES, [[16, 0], [16, 80]], [[0, 16], [0, 96]]], resistor),
  cap: two([CAP], (q) => capacitor(q)),
  europeancap: two([CAP], (q) => capacitor(q)),
  polcap: two([CAP], (q) => capacitor(q, true)),
  europeanpolcap: two([CAP], (q) => capacitor(q, true)),
  ind: two([RES], inductor),
  ind2: two([RES], inductor),
  diode: diodeLike(device("diode")),
  schottky: diodeLike(device("diode")),
  varactor: diodeLike(device("diode")),
  zener: diodeLike(zener),
  led: diodeLike(led),
  xtal: two([CAP], crystal),
  voltage: { pins: [SRC], map: [0, 1], make: (q) => source(q, true) },
  battery: { pins: [SRC], map: [0, 1], make: (q) => source(q, true) },
  signal: { pins: [SRC], map: [0, 1], make: (q) => source(q, true) },
  cell: { pins: [[[0, 0], [0, 64]]], map: [0, 1], make: (q) => source(q, true) },
  // current goes in at LTspice's first pin and comes out at the second; ours comes out at the top
  current: { pins: [[[0, 0], [0, 80]]], map: [1, 0], turn: { rot: 2, mirror: false }, make: (q) => source(q, false) },
  bv: { pins: [SRC], map: [0, 1], make: behavioural },
  bi: { pins: [[[0, 0], [0, 80]]], map: [1, 0], turn: { rot: 2, mirror: false }, make: behavioural },
  bi2: { pins: [[[0, 0], [0, 80]]], map: [0, 1], make: behavioural },
  npn: transistor("npn", [NPN_PINS], [0, 1, 2]),
  npn2: transistor("npn", [NPN_PINS], [0, 1, 2]),
  npn3: transistor("npn", [NPN_PINS], [0, 1, 2]),
  pnp: transistor("pnp", [NPN_PINS], [0, 1, 2]),
  pnp2: transistor("pnp", [NPN_PINS], [0, 1, 2]),
  nmos: transistor("nmos", [MOS_PINS], [0, 1, 2]),
  pmos: transistor("pmos", [MOS_PINS], [0, 1, 2]),
  nmos4: transistor("nmos", [[...MOS_PINS, [48, 48]]], [0, 1, 2]),
  pmos4: transistor("pmos", [[...MOS_PINS, [48, 48]]], [0, 1, 2]),
  njf: transistor("njfet", [[[48, 0], [0, 64], [48, 96]]], [0, 1, 2]),
  pjf: transistor("pjfet", [[[48, 0], [0, 64], [48, 96]], [[48, 0], [0, 32], [48, 96]]], [0, 1, 2]),
  opamp: {
    pins: [[[-32, 48], [-32, 80], [32, 64]]],
    map: [0, 1, 2],
    make: (q) => {
      const s = settings(q.text);
      const A = ltNumber(s.aol ?? s.avol);
      if (s.gbw) q.say(`its gain-bandwidth (${ltNumber(s.gbw)}Hz) is left out: this op-amp is ideal. An op-amp with supply pins has the setting`);
      return { type: "opamp", ...(A ? { params: { A } } : {}) };
    },
    centre: (p) => ({ x: snap((p[0].x + p[2].x) / 2), y: p[2].y }),
  },
  e: { pins: [[...SRC, [-48, 32], [-48, 80]]], ...CONTROLLED, make: controlled("vcvs") },
  e2: { pins: [[...SRC, [-48, 80], [-48, 32]]], ...CONTROLLED, via: CROSSED, make: controlled("vcvs") },
  g: { pins: [[...SRC, [-48, 32], [-48, 80]]], ...CONTROLLED, make: controlled("vccs") },
  g2: { pins: [[...SRC, [-48, 80], [-48, 32]]], ...CONTROLLED, via: CROSSED, make: controlled("vccs") },
  // turned over, so that the control pins are on the left with + at the bottom, as LTspice has them
  sw: { pins: [[...SRC, [-48, 80], [-48, 32]]], map: [1, 0, 2, 3], turn: { rot: 1, mirror: true }, make: voltageSwitch, centre: (p) => mid(p) },
  scr: { pins: [[[16, 0], [-32, 64], [16, 64]]], map: [0, 2, 1], turn: TOP_DOWN, make: standIn("scr", "thyristor"), centre: (p) => mid([p[0], p[2]]) },
  triac: { pins: [[[32, 0], [-16, 64], [32, 64]]], map: [0, 2, 1], make: standIn("triac", "TRIAC"), centre: (p) => mid([p[0], p[2]]) },
};

/** Everything in LTspice's Opamps folder has the same five pins, but for "opamp" itself. */
const shapeOf = (name: string): Shape | undefined => {
  const parts = name.toLowerCase().split(/[\\/]+/);
  return SHAPES[parts.at(-1)!] ?? (parts.includes("opamps") || parts.at(-1) === "opamp2" ? OPAMP5 : undefined);
};

// ---------- connections ----------

/** On the line between a and b, whatever its slope. */
const on = (p: Pt, a: Pt, b: Pt) =>
  (b.x - a.x) * (p.y - a.y) === (b.y - a.y) * (p.x - a.x) && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);

/** The net each of these points is on, from the file alone: a number for each. */
function connections(asc: Asc, points: Pt[]): number[] {
  const parent: number[] = asc.wires.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const add = () => parent.push(parent.length) - 1;
  const at = new Map<string, number>();
  const names = new Map<string, number>();
  const join = (a: number, b: number) => void (parent[find(a)] = find(b));
  const node = (p: Pt) => {
    let n = at.get(key(p));
    if (n === undefined) {
      at.set(key(p), (n = add()));
      asc.wires.forEach(([a, b], w) => on(p, a, b) && join(n!, w));
    }
    return n;
  };
  for (const [a, b] of asc.wires) node(a), node(b);
  const out = points.map(node);
  for (const f of asc.flags) {
    const n = node(f.at);
    const name = f.name === "0" ? "0" : `#${sanitizeNet(f.name).toLowerCase()}`;
    if (names.has(name)) join(n, names.get(name)!);
    else names.set(name, n);
  }
  return out.map(find);
}

/** Do two lists put the same places together? */
function samePartition(a: (number | string)[], b: (number | string)[]): boolean {
  const ab = new Map<number | string, number | string>();
  const ba = new Map<number | string, number | string>();
  return a.every((x, i) => {
    if (!ab.has(x)) ab.set(x, b[i]);
    if (!ba.has(b[i])) ba.set(b[i], x);
    return ab.get(x) === b[i] && ba.get(b[i]) === x;
  });
}

/** Join wires end to end where nothing else meets them, so that each can be moved as one. */
function mergeWires(lines: Pt[][], pins: Set<string>): Wire[] {
  const seen = new Set<string>();
  let list = lines.map((l) => simplify(l)).filter((l) => {
    if (l.length < 2) return false;
    const k = [key(l[0]), key(l.at(-1)!)].sort().join("|") + l.length;
    if (l.length === 2 && seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const ends = new Map<string, number>();
  for (const l of list) for (const p of [l[0], l.at(-1)!]) ends.set(key(p), (ends.get(key(p)) ?? 0) + 1);
  const passes = (p: Pt) => list.some((l) => l.some((q, i) => i > 0 && onSegment(p, l[i - 1], q) && !eq(p, l[0]) && !eq(p, l.at(-1)!)));
  for (const [k, n] of ends) {
    if (n !== 2 || pins.has(k)) continue;
    const [i, j] = list.flatMap((l, i) => (key(l[0]) === k || key(l.at(-1)!) === k ? [i] : []));
    if (j === undefined) continue;
    const [x, y] = k.split(",").map(Number);
    if (passes({ x, y })) continue;
    const a = key(list[i].at(-1)!) === k ? list[i] : [...list[i]].reverse();
    const b = key(list[j][0]) === k ? list[j] : [...list[j]].reverse();
    // a wire that comes back over itself stays as two
    const [p, q, r] = [a.at(-2)!, a.at(-1)!, b[1]];
    if ((p.x === q.x && q.x === r.x && Math.sign(q.y - p.y) !== Math.sign(r.y - q.y)) || (p.y === q.y && q.y === r.y && Math.sign(q.x - p.x) !== Math.sign(r.x - q.x))) continue;
    const joined = simplify([...a, ...b.slice(1)]);
    list = list.filter((_, m) => m !== i && m !== j);
    list.push(joined);
  }
  return list.map((points) => ({ id: uid("w"), points }));
}

// ---------- directives ----------

/** Options that ngspice has too; the others are about LTspice's own files and plots. */
const OPTIONS = /^(reltol|abstol|vntol|chgtol|trtol|gmin|itl\d|method|maxord|pivtol|pivrel|cshunt|gshunt)$/i;

function directives(c: Circuit, asc: Asc, report: string[]) {
  const a = c.analysis;
  const extra: string[] = [];
  const left: string[] = [];
  const steps: string[] = [];
  let kind: Circuit["analysis"]["kind"] | null = null;
  let inSub = false;
  const n = (s: string | undefined, d: string) => ltNumber(s) ?? d;
  for (const l of asc.directives) {
    const [word, ...rest] = words(l);
    const w = word.toLowerCase();
    if (inSub || w === ".subckt") {
      if (w === ".subckt") left.push(l);
      inSub = w !== ".ends";
      continue;
    }
    if (w === ".tran") {
      const nums = rest.filter((r) => ltNumber(r) !== null);
      const words = rest.filter((r) => ltNumber(r) === null).map((r) => r.toLowerCase());
      const [step, stop, start, max] = nums.length === 1 ? ["0", nums[0], "0", undefined] : nums;
      const stopS = parseSpice(n(stop, "10m"));
      const finest = [max, step].map((x) => n(x, "0")).find((x) => parseSpice(x) > 0);
      kind ??= "tran";
      a.tran = { stop: n(stop, "10m"), start: n(start, "0"), step: finest ?? String(Number((stopS / 1000).toPrecision(3))) };
      if (words.includes("startup")) report.push("“startup” is left out: LTspice raises the supplies from 0 at the start of the run, and here they are on from the beginning.");
      if (words.includes("uic")) report.push("“uic” is left out: the run starts from the circuit's resting state. Give a capacitor an initial voltage where it matters.");
    } else if (w === ".ac") {
      kind ??= "ac";
      const sweep = (["dec", "oct", "lin"] as const).find((s) => s === rest[0]?.toLowerCase()) ?? "dec";
      a.ac = { sweep, points: n(rest[1], "50"), fstart: n(rest[2], "1"), fstop: n(rest[3], "1Meg") };
    } else if (w === ".dc" && ltNumber(rest[1]) !== null) {
      kind ??= "dc";
      a.dc = { source: rest[0], start: n(rest[1], "0"), stop: n(rest[2], "5"), step: n(rest[3], "0.05") };
      if (rest.length > 4) report.push(`Only the first source of “${l}” is swept.`);
    } else if (w === ".op") kind ??= "op";
    else if (w === ".noise") {
      const out = /^V\(([^,)]+)(?:,\s*([^)]+))?\)$/i.exec(rest[0] ?? "");
      if (!out) {
        left.push(l);
        continue;
      }
      if (!kind) {
        kind = "ac";
        a.noise = { on: true, out: sanitizeNet(out[1]), source: rest[1] ?? "", ...(out[2] ? { ref: sanitizeNet(out[2]) } : {}) };
        const sweep = (["dec", "oct", "lin"] as const).find((s) => s === rest[2]?.toLowerCase()) ?? "dec";
        a.ac = { sweep, points: n(rest[3], "50"), fstart: n(rest[4], "1"), fstop: n(rest[5], "1Meg") };
      }
    } else if (w === ".temp" && rest.length === 1 && ltNumber(rest[0])) a.temp = ltNumber(rest[0])!;
    else if (w === ".step") steps.push(l);
    else if (w === ".param" || w === ".params") extra.push(`.param ${rest.join(" ")}`);
    else if (w === ".func" || w === ".model" || w === ".nodeset" || w === ".global") extra.push(l);
    else if (w === ".ic" && !/\bI\s*\(/i.test(l)) extra.push(l);
    else if (w === ".options" || w === ".option" || w === ".opt") {
      const kept = l.slice(word.length).split(/\s+/).filter((o) => OPTIONS.test(o.split("=")[0]) && !/=\s*(trap|modified)/i.test(o));
      if (kept.length) extra.push(`.options ${kept.join(" ")}`);
    } else if (/^k/i.test(w)) extra.push(l);
    else if (!/^\.(backanno|end|save|probe|wave|plot)$/.test(w)) left.push(l);
  }
  if (kind) a.kind = kind;

  for (const l of steps) {
    const m = /^\.step\s+(?:(dec|oct|lin)\s+)?(?:param\s+)?(\S+)\s+(.*)$/i.exec(l);
    const name = m?.[2] ?? "";
    const args = words(m?.[3] ?? "");
    const isList = args[0]?.toLowerCase() === "list";
    const nums = (isList ? args.slice(1) : args).map((x) => ltNumber(x) ?? "");
    const [from, to, by] = nums.map(parseSpice);
    const count = isList || m?.[1] ? 0 : Math.floor(Math.abs((to - from) / by) + 1e-6) + 1;
    const values = isList ? nums.join(" ") : m?.[1] && !/lin/i.test(m[1]) ? `log ${nums[0]}..${nums[1]} ${Math.min(12, Math.max(2, Math.round(Math.log(to / from) / Math.log(/dec/i.test(m[1]) ? 10 : 2) * by) + 1))}` : `lin ${nums[0]}..${nums[1]} ${Math.min(12, Math.max(2, count))}`;
    const users = c.parts.flatMap((p) => Object.entries(p.params).flatMap(([k, v]) => (v.toLowerCase() === `{${name.toLowerCase()}}` ? [{ part: p.id, param: k }] : [])));
    const mentions = c.parts.flatMap((p) => Object.values(p.params)).filter((v) => new RegExp(`\\{[^}]*\\b${name.replace(/\W/g, "\\$&")}\\b`, "i").test(v)).length;
    const target = /^temp$/i.test(name) ? { part: TEMP_ID, param: "temp" } : users.length === 1 && mentions === 1 ? users[0] : null;
    if (target && !a.sweep && nums.length && nums.every(Boolean)) {
      a.sweep = { on: true, ...target, values };
      // the sweep sets the part itself, so it needs a value of its own in between
      const part = c.parts.find((p) => p.id === target.part);
      if (part) part.params[target.param] = nums[0];
      if (isList ? nums.length > 12 : count > 12) report.push(`“${l}” has more than 12 steps, the most a sweep here takes.`);
    } else {
      left.push(l);
      if (mentions && nums[0] && !extra.some((e) => new RegExp(`^\\.param\\b.*\\b${name.replace(/\W/g, "\\$&")}\\s*=`, "i").test(e))) extra.push(`.param ${name}=${nums[0]}`);
    }
  }
  for (const l of left) report.push(`Left out: ${l.length > 90 ? `${l.slice(0, 89)}…` : l}`);
  return extra;
}

// ---------- the whole ----------

export interface LtspiceImport {
  circuit: Circuit;
  /** what was left out or changed, one line each */
  report: string[];
}

/** The way a one-pin part (a ground or a label) should face: where no wire leaves and no part is. */
function facing(at: Pt, usual: Rot[], dirs: (r: Rot) => Pt, wires: Pt[][], pins: Set<string>): Rot {
  const taken = (d: Pt) => {
    const probe = { x: at.x + d.x * 10, y: at.y + d.y * 10 };
    return pins.has(key(probe)) || wires.some((l) => l.some((q, i) => i > 0 && onSegment(probe, l[i - 1], q)));
  };
  return usual.find((r) => !taken(dirs(r))) ?? usual[0];
}
const DIR: Pt[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

/** Read a schematic. Throws a readable error when the text isn't one. */
export function importLtspice(text: string, title = "LTspice circuit"): LtspiceImport {
  if (text.length > MAX_ASC) throw new Error("The file is too large for an LTspice schematic.");
  if (!isLtspice(text)) throw new Error("Not an LTspice schematic.");
  const asc = readAsc(text);
  if (!asc.symbols.length) throw new Error("The schematic has no parts.");
  const c: Circuit = { ...emptyCircuit(), title, analysis: defaultAnalysis() };
  const report: string[] = [];
  // where LTspice's things are, on our board
  const pt = (p: Pt): Pt => ({ x: snap(px(p.x)), y: snap(px(p.y)) });
  const ends = new Set([...asc.wires.flat(), ...asc.flags.map((f) => f.at)].map(key));
  const meets = (p: Pt) => ends.has(key(p)) || asc.wires.some(([a, b]) => on(p, a, b));

  const allModels = asc.directives.filter((d) => /^\.model\b/i.test(d));
  const models = new Set<string>();
  /** each connected pin: where it is in the file, and which pin of which part it became */
  const links: { from: Pt; part: PartInstance; pin: number }[] = [];
  const lines: Pt[][] = asc.wires.map(([a, b]) => {
    const [p, q] = [pt(a), pt(b)];
    return p.x === q.x || p.y === q.y ? [p, q] : [p, { x: q.x, y: p.y }, q];
  });
  const taken = new Set<string>();
  const nameFor = (wanted: string | undefined, type: string) => {
    let name = (wanted ?? "").trim() || `${designator(type)}1`;
    const base = name.replace(/\d+$/, "");
    for (let i = 1; taken.has(name.toLowerCase()); i++) name = `${base}${i}`;
    taken.add(name.toLowerCase());
    return name;
  };
  const missing = new Map<string, string[]>();

  for (const sym of asc.symbols) {
    const shape = shapeOf(sym.name);
    const label = sym.attr.instname ?? "";
    if (!shape) {
      missing.set(sym.name, [...(missing.get(sym.name) ?? []), label]);
      const at = pt(sym.at);
      c.parts.push({ id: uid("p"), type: "note", name: "", x: at.x, y: at.y, rot: 0, mirror: false, params: { ...defaultParams(getDef("note")), text: `${label} was here: LTspice's ${sym.name.replace(/\\+/g, "/")}${sym.attr.value ? ` (${sym.attr.value})` : ""} has no counterpart in MackDin`, bg: "#fecaca" } });
      continue;
    }
    // LTspice mirrors first and then turns, as MackDin does
    const place = (p: Pt): Pt => toWorld(p, { x: sym.at.x, y: sym.at.y, rot: sym.rot, mirror: sym.mirror });
    const options = shape.pins.map((pins) => ({ pins, world: pins.map(([x, y]) => place({ x, y })) }));
    const best = options.reduce((a, b) => (b.world.filter(meets).length > a.world.filter(meets).length ? b : a));
    const local = best.pins.map(([x, y]) => ({ x: px(x), y: px(y) }));

    const said: string[] = [];
    const q: Maker = {
      sym,
      value: (sym.attr.value ?? "").trim(),
      text: [sym.attr.value, sym.attr.value2, sym.attr.spiceline, sym.attr.spiceline2].filter(Boolean).join(" "),
      extra: allModels.join("\n"),
      say: (m) => said.push(m),
      model: (m) => models.add(m),
    };
    const made = shape.make(q);
    const def = getDef(made.type);
    const name = nameFor(label, made.type);
    for (const m of said) report.push(`${name}: ${m}.`);

    const turn = shape.turn ?? { rot: 0 as Rot, mirror: false };
    const mine = { ...(shape.centre?.(local) ?? mid(local)), ...turn };
    // our part inside the symbol, then the symbol on the board: M·R(a) = R(−a)·M
    const [ox, oy] = [snap(px(sym.at.x)), snap(px(sym.at.y))];
    const outer = { x: ox, y: oy, rot: sym.rot, mirror: sym.mirror };
    const centre = toWorld(mine, outer);
    const part: PartInstance = {
      id: uid("p"),
      type: made.type,
      name,
      x: centre.x,
      y: centre.y,
      rot: ((sym.rot + (sym.mirror ? 4 - turn.rot : turn.rot)) % 4) as Rot,
      mirror: sym.mirror !== turn.mirror,
      params: { ...defaultParams(def), ...made.params },
    };
    c.parts.push(part);
    shape.map.forEach((pin, i) => {
      links.push({ from: best.world[i], part, pin });
      // a short wire from where LTspice had the pin to ours: straight, or across and then along
      const p = { x: snap(local[i].x), y: snap(local[i].y) };
      const t = toWorld(def.pins[pin], mine);
      const corners = shape.via?.[i]?.map(([x, y]) => ({ x, y })) ?? [{ x: t.x, y: p.y }];
      if (!eq(p, t)) lines.push([p, ...corners, t].map((w) => toWorld(w, outer)));
    });
  }
  for (const [name, who] of missing) report.push(`${who.join(", ")}: LTspice's ${name.replace(/\\+/g, "/")} has no counterpart in MackDin. A note marks ${who.length > 1 ? "the places" : "the place"}.`);

  const extra = directives(c, asc, report);
  // only the models of parts that use them: a switch's became its settings
  const used = new Set(c.parts.map((p) => p.params.model?.toLowerCase()).filter(Boolean));
  const keep = extra.filter((l) => !/^\.model\b/i.test(l) || ownModels(l).some((m) => used.has(m.name.toLowerCase())));
  c.analysis.extra = [...keep, ...models].join("\n");

  // grounds and labels, turned away from the wires
  const pins = new Set(c.parts.flatMap((p) => getDef(p.type).pins.map((q) => key(toWorld(q, p)))));
  const flagPins: { from: Pt; part: PartInstance }[] = [];
  const placed = new Set<string>();
  for (const f of asc.flags) {
    const at = pt(f.at);
    const ground = f.name === "0";
    if (placed.has(`${key(at)} ${f.name}`)) continue;
    placed.add(`${key(at)} ${f.name}`);
    const type = ground ? "ground" : "label";
    const rot = ground ? facing(at, [0, 1, 3, 2], (r) => DIR[(r + 1) % 4], lines, pins) : facing(at, [0, 2, 3, 1], (r) => DIR[r], lines, pins);
    const part: PartInstance = { id: uid("p"), type, name: "", x: at.x, y: at.y, rot, mirror: false, params: ground ? {} : { net: sanitizeNet(f.name) } };
    c.parts.push(part);
    flagPins.push({ from: f.at, part });
  }
  c.wires = mergeWires(lines, new Set([...pins, ...flagPins.map((f) => key(f.part))]));

  // the same connections as in the file?
  const should = connections(asc, [...links.map((l) => l.from), ...flagPins.map((f) => f.from)]);
  const nets = extractNets(c);
  const is = [...links.map((l) => nets.pinNets.get(l.part.id)![l.pin]), ...flagPins.map((f) => nets.pinNets.get(f.part.id)![0])].map((s) => s.toLowerCase());
  if (!samePartition(should, is)) {
    const names = new Map<number, string>();
    asc.flags.forEach((f) => {
      const k = flagPins.findIndex((p) => eq(p.from, f.at));
      if (k >= 0) names.set(should[links.length + k], f.name === "0" ? "0" : sanitizeNet(f.name));
    });
    let count = 0;
    const nameOf = (net: number) => {
      if (!names.has(net)) names.set(net, `n${String(++count).padStart(3, "0")}`);
      return names.get(net)!;
    };
    const flags = new Set(flagPins.map((f) => f.part.id));
    c.parts = c.parts.filter((p) => !flags.has(p.id));
    c.wires = [];
    const alone = (net: number) => should.filter((x) => x === net).length < 2;
    links.forEach((l, i) => {
      if (alone(should[i])) return;
      const net = nameOf(should[i]);
      const at = toWorld(getDef(l.part.type).pins[l.pin], l.part);
      const out = { x: Math.sign(at.x - l.part.x), y: Math.sign(at.y - l.part.y) };
      const r = Math.max(0, DIR.findIndex((d) => (Math.abs(at.x - l.part.x) >= Math.abs(at.y - l.part.y) ? d.x === out.x && d.y === 0 : d.y === out.y && d.x === 0)));
      if (net === "0") c.parts.push({ id: uid("p"), type: "ground", name: "", x: at.x, y: at.y, rot: ((r + 3) % 4) as Rot, mirror: false, params: {} });
      else c.parts.push({ id: uid("p"), type: "label", name: "", x: at.x, y: at.y, rot: r as Rot, mirror: false, params: { net } });
    });
    report.unshift("Net labels stand in for the wires: this drawing's wires couldn't be followed exactly on MackDin's grid. Everything is still connected as it was.");
  }
  if (asc.flags.some((f) => f.name !== "0" && isGroundName(f.name))) report.push("The net called GND isn't 0 V by itself, in LTspice or here: it is a net like any other.");

  for (const t of asc.comments) {
    const at = pt(t.at);
    if (t.text.trim()) c.parts.push({ id: uid("p"), type: "note", name: "", x: at.x, y: at.y - 10, rot: 0, mirror: false, params: { ...defaultParams(getDef("note")), text: t.text.trim().slice(0, NOTE_MAX) } });
  }
  const head = "Opened from an LTspice schematic.";
  c.notes = (report.length ? `${head} What changed, or needs a look:\n\n${report.map((r) => `• ${r}`).join("\n")}` : head).slice(0, NOTES_MAX);
  return { circuit: c, report };
}

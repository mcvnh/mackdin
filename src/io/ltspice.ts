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
import { isGroundName, sanitizeNet } from "../model/nets";
import { defaultAnalysis, eq, emptyCircuit, key, NOTES_MAX, simplify, snap, toWorld, uid, type Circuit, type PartInstance, type Pt, type Rot } from "../model/types";
import { SegmentIndex } from "../model/segments";
import { parseSpice } from "../model/units";
import { defaultParams, designator, getDef } from "../parts/library";
import { NOTE_MAX } from "../parts/note";
import { ownModels, ownModelsFor } from "../parts/ownModels";
import { TEMP_ID } from "../sim/sweep";
import { joinPins, LABELS_NOTE, netNames, on, partNamer, type Drawing, type Link } from "./drawing";
import { calculate, paramsOf } from "./formula";
import { AMP_LAYOUTS, NOT_AMPS } from "./ltspiceAmps";

/** Longest file read, in characters: LTspice's own are far smaller. */
export const MAX_ASC = 2_000_000;
const SCALE = 20 / 16;

export const isLtspice = (text: string) => /^\s*Version\s+4\b/i.test(text) && /^[ \t]*SHEET\b/im.test(text);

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
  for (const m of s.matchAll(/\b([a-z_]\w*)\s*=\s*(\{[^}]*\}|[^\s,]+)/gi)) out[m[1].toLowerCase()] = m[2];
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

interface Asc extends Drawing {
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
    else if (/^SYMBOL\s/.test(line)) {
      // the name may have spaces: what comes last is the place and the turn. LTspice turns a symbol and then
      // mirrors it, and MackDin mirrors first: that is a turn the other way round
      const w = line.trim().split(/\s+/);
      const [x, y] = [Number(w.at(-3)), Number(w.at(-2))];
      m = /^([RM])(0|90|180|270)$/.exec(w.at(-1)!);
      if (m && w.length > 4 && Number.isInteger(x) && Number.isInteger(y)) out.symbols.push({ name: w.slice(1, -3).join(" "), at: { x, y }, mirror: m[1] === "M", rot: ((m[1] === "M" ? 360 - +m[2] : +m[2]) / 90 % 4) as Rot, attr: {} });
    }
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
export interface Made {
  type: string;
  params?: Record<string, string>;
}
export interface Maker {
  /** Value, Value2, SpiceLine… in one string */
  text: string;
  value: string;
  extra: string;
  /** adds a line to the report */
  say(msg: string): void;
  /** add a .model to the circuit's directives */
  model(line: string): void;
  /** what a number or a formula in braces comes to with the file's .param values, or NaN */
  calc(text: string): number;
}

interface AscMaker extends Maker {
  sym: AscSymbol;
}

interface Shape {
  /** where LTspice's pins can be, in its own units and pin order; the arrangement that meets the most wires is used */
  pins: [number, number][][];
  /** which of our pins each of them is */
  map: number[];
  /** where our part goes, from the centre of the arrangement's pins 0 and 1 (in px), and how it is turned */
  turn?: { rot: Rot; mirror: boolean };
  make(q: AscMaker): Made;
  /** corners of the wire from an LTspice pin to ours, in px, where across and then along would meet another */
  via?: Record<number, [number, number][]>;
  /** our part's centre, in px, for an arrangement */
  centre?(pins: Pt[]): Pt;
}

const px = (v: number) => v * SCALE;
const mid = (p: Pt[]): Pt => ({ x: snap((p[0].x + p[1].x) / 2), y: snap((p[0].y + p[1].y) / 2) });

/** Says that some devices in parallel or in series are only one here. */
const several = (q: Maker, s: Record<string, string>) => {
  for (const [k, how] of [["m", "in parallel"], ["n", "in series"]]) if (s[k] && q.calc(ltNumber(s[k]) ?? "") !== 1) q.say(`“${k}=${s[k]}”, for ${s[k]} of them ${how}, is left out: this is only one`);
};

const value = (q: Maker, what: string, fallback: string): string => {
  const { m } = settings(q.text);
  if (m) several(q, { m });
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

/** What LTspice has across a part, inside it. */
function across(q: Maker, s: Record<string, string>) {
  const lost = [["rpar", "Ω", "resistor"], ["cpar", "F", "capacitor"]].flatMap(([k, unit, what]) => {
    const v = ltNumber(s[k]);
    return v && parseSpice(v) !== 0 ? [`${v}${unit}: add a ${what} across it`] : [];
  });
  if (lost.length) q.say(`what it has in parallel inside is left out (${lost.join(", ")} if it matters)`);
}

function capacitor(q: Maker, polar = false): Made {
  const s = settings(q.text);
  across(q, s);
  const C = value(q, "capacitance", "1u");
  const ic = ltNumber(s.ic) ?? "";
  const esr = ltNumber(s.rser);
  if (polar) return { type: "electrolytic", params: { C, ic, ...(esr ? { esr } : {}), ...(ltNumber(s.v) ? { vrated: ltNumber(s.v)! } : {}) } };
  return { type: "capacitor", params: { C, ic, ...(esr && parseSpice(esr) !== 0 ? { esr } : {}) } };
}

function inductor(q: Maker): Made {
  const s = settings(q.text);
  across(q, s);
  if (s.ic) q.say("its starting current is left out");
  const get = (k: string) => ltNumber(s[k]) ?? "";
  return { type: "inductor", params: { L: value(q, "inductance", "1m"), rser: get("rser"), irated: get("irms"), isat: get("ipk") } };
}

/** A voltage or current source, with the series resistance that LTspice's voltage sources can have. */
export function source(q: Maker, volts: boolean): Made {
  const made = waveform(q, volts);
  const s = settings(q.text.replace(/\(.*\)/, " "));
  across(q, s);
  const rser = ltNumber(s.rser);
  return volts && rser && parseSpice(rser) !== 0 ? { ...made, params: { ...made.params, rser } } : made;
}

/** The source by itself, from its waveform. */
function waveform(q: Maker, volts: boolean): Made {
  let t = q.text;
  const unit = volts ? "V" : "A";
  // AC <magnitude> [phase]
  let ac = "";
  t = t.replace(/\bAC\b\s*(\{[^}]*\}|[\d.+-][^\s(]*)?(?:\s+([+-]?[\d.]+)(?![\w(]))?/i, (_, mag: string | undefined, phase: string | undefined) => {
    ac = ltNumber(mag ?? "1") ?? "1";
    if (phase && parseFloat(phase)) q.say("its AC phase is left out");
    return " ";
  });
  if (/\bload\b/i.test(t)) q.say("LTspice's “load” option is left out: it can feed current even when nothing supplies it");
  t = t.replace(/\b[a-z_]\w*\s*=\s*(\{[^}]*\}|[^\s,]+)/gi, " ");

  const f = /\b(SINE?|PULSE|PWL|EXP|SFFM)\s*\((.*)\)/i.exec(t) ?? /\b(SINE?|PULSE|PWL|EXP|SFFM)\b\s*(.*)$/i.exec(t);
  const a = f ? words(f[2]) : [];
  const n = (i: number, fallback = "0") => ltNumber(a[i]) ?? fallback;
  const num = (i: number) => q.calc(n(i));
  switch (f?.[1].toUpperCase()) {
    case "SIN":
    case "SINE":
      if (num(4)) q.say("its damping is left out");
      if (num(6)) q.say("it runs without end, not for a set number of cycles");
      if (volts) return { type: "vsin", params: { offset: n(0), amp: n(1), freq: n(2, "1k"), delay: n(3), phase: n(5), ac } };
      if (num(3) || num(5)) q.say("its delay and phase are left out");
      return { type: "isin", params: { offset: n(0), amp: n(1), freq: n(2, "1k"), ac } };
    case "PULSE": {
      // LTspice takes 0 to mean "a sensible edge", and no width at all to mean "for ever"
      // a formula that can't be worked out here stays: ngspice may know more
      const once = a[5] === undefined;
      // a width of 0 makes a triangle; ngspice would take it to mean for ever
      const none = num(5) <= 0;
      const width = once ? 1000 : none ? 0 : num(5);
      const edge = (i: number) => (num(i) === 0 ? String(once || !(width > 0) ? 1e-9 : Math.min(num(6) || width, width) / 1000) : n(i));
      if (num(7)) q.say("it repeats without end, not for a set number of cycles");
      const [v1, v2] = volts ? ["v1", "v2"] : ["i1", "i2"];
      return { type: volts ? "vpulse" : "ipulse", params: { [v1]: n(0), [v2]: n(1), delay: n(2), rise: edge(3), fall: edge(4), width: once ? "1k" : none ? String(Number(((num(6) || 1) / 1e6).toPrecision(6))) : n(5), period: num(6) > 0 || /^\{/.test(n(6)) ? n(6) : "2k", ac } };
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
        const v = q.calc(ltNumber(w) ?? "0");
        at = w.startsWith("+") ? at + v : v;
        return String(Number(at.toPrecision(12)));
      });
      if (Number.isNaN(at)) {
        q.say(`the times of its waveform can't be worked out: it is set to 0 ${unit}`);
        break;
      }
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
  diode: [[/^1n(4148|4448|914)/i, "D1N4148"], [/^1n4001/i, "D1N4001"], [/^1n400[2-7]/i, "D1N4007"], [/^1n581[789]/i, "D1N5819"]],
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
const SCHOTTKY = /^(mbr|bat\d|cmdsh|b\d{3}|ss\d|sk\d|sb\d|sbr|1n58[12]\d|pmeg|rb\d|ups\d|dfls|stps|pds\d|zhcs|zlls|cms\d|hsms)/i;
/** Makers' names of power MOSFETs: a logic-level one is nearer to them than SPICE's small default. */
const POWER_MOS = /^(si[a-z]*\d|sq|su[mdp]\d|fd|irf|irl|bs[cz]\d|ip[abdpw]\d|iau|rjk|hat|ao|nt[a-z]+\d|st[bdpflw]\d|csd|buk|psmn|ph\w*\d|dm[npt]|epc|gs\d|fq|fc)/i;
const STAND_IN: Record<string, string> = { diode: "D1N4148", npn: "QNPN", pnp: "QPNP", nmos: "MNMOS", pmos: "MPMOS", njfet: "JNJF", pjfet: "JPJF" };

const standInFor = (type: string, name: string, schottky: boolean) =>
  type === "diode" && (schottky || SCHOTTKY.test(name)) ? "D1N5819" : type === "nmos" && POWER_MOS.test(name) ? "IRLZ44N" : type === "pmos" && POWER_MOS.test(name) ? "AO3401A" : STAND_IN[type];

export function device(type: string, schottky = false) {
  return (q: Maker): Made => {
    const s = settings(q.text);
    const size: Record<string, string> = type === "nmos" || type === "pmos" ? { W: ltNumber(s.w) ?? "", L: ltNumber(s.l) ?? "" } : {};
    // some channels side by side are one that is wider
    const m = ltNumber(s.m);
    if (size.W && m) size.W = [size.W, m].some((x) => x.startsWith("{")) ? `{(${size.W.replace(/[{}]/g, "")})*(${m.replace(/[{}]/g, "")})}` : String(Number((parseSpice(size.W) * parseSpice(m)).toPrecision(12)));
    else several(q, type === "diode" ? { m: s.m, n: s.n } : { m: s.m });
    const name = words(q.value)[0] ?? "";
    const own = ownModelsFor(type, q.extra).find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (own) return { type, params: { model: own.name, ...size } };
    const known = DEVICES[type].find(([re]) => re.test(name));
    if (known) {
      const label = getDef(type).params[0].options!.find((o) => o.value === known[1])!.label.split(" ")[0];
      if (/^1n(400|581)\d/i.test(name) && !name.toUpperCase().startsWith(label)) q.say(`a ${label} of the same family stands in for the ${name}: it differs in the reverse voltage it blocks`);
      return { type, params: { model: known[1], ...size } };
    }
    if (!name || name.toUpperCase() === KIND[type]) {
      // no device was picked in LTspice: SPICE's own default model, which both programs share
      q.model(`.model ${KIND[type]} ${KIND[type]}`);
      return { type, params: { model: KIND[type], ...size } };
    }
    const stand = standInFor(type, name, schottky);
    q.say(`MackDin has no ${name} model: ${getDef(type).params[0].options!.find((o) => o.value === stand)!.label} stands in. To use the real one, add its .model line under Extra SPICE directives and choose it here`);
    return { type, params: { model: stand, ...size } };
  };
}

/** 1N4728 to 1N4764, one after the other. */
const ZENERS = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100];

export function zener(q: Maker): Made {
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

export function led(q: Maker): Made {
  const name = words(q.value)[0] ?? "";
  if (ownModelsFor("diode", q.extra).some((m) => m.name.toLowerCase() === name.toLowerCase())) return device("diode")(q);
  const color = /nspw|white|^aot|^lxhl-?[bpn]w|^lxk\w*-?[pw]w/i.test(name) ? "white" : /nspb|blue/i.test(name) ? "blue" : /nspg|green/i.test(name) ? "green" : /yellow/i.test(name) ? "yellow" : "red";
  if (name && name.toUpperCase() !== "D") q.say(`MackDin has no ${name} model: a ${color} LED stands in`);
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
export const OPAMP_ICS: [RegExp, string][] = [[/lm358|lm324/i, "LM358"], [/lm741|ua741/i, "LM741"], [/tl07[124]|tl08[124]/i, "TL072"], [/mcp600[124]/i, "MCP6002"]];

function opamp5(q: AscMaker): Made {
  const name = `${q.sym.name.split(/[\\/]/).pop()} ${q.value}`;
  const ic = OPAMP_ICS.find(([re]) => re.test(name));
  if (ic) return { type: "opamp_ic", params: { model: ic[1] } };
  const s = settings(q.text);
  const [A, GBW] = [ltNumber(s.avol ?? s.aol), ltNumber(s.gbw)];
  if (!/universal|opamp2?$/i.test(q.sym.name)) q.say(`MackDin has no ${q.sym.name.split(/[\\/]/).pop()} model: a general op-amp with a gain-bandwidth of 1 MHz stands in`);
  return { type: "opamp5", params: { A: A ?? "1Meg", GBW: GBW ?? (/universal/i.test(q.sym.name) ? "10Meg" : "1Meg") } };
}

/** In+, In−, V+, V−, out: the older symbols hang below their origin, the newer ones are centred on it. */
export const OPAMP5: Shape = {
  pins: [AMP_LAYOUTS[0][0], AMP_LAYOUTS[1][0]],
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
/** LTspice's G has its first pin at the bottom: its current comes out at the top. Ours goes in at out+. */
const CURRENT: Pick<Shape, "map" | "centre" | "turn"> = { map: [1, 0, 2, 3], centre: (p) => mid(p), turn: { rot: 2, mirror: true } };

/**
 * A formula of LTspice's as ngspice writes it: if(a,b,c) is a ? b : c, a table of numbers is pwl(…), and "&" and "|"
 * are doubled. A bare voltage counts as true above 0.5 there, and here when it isn't 0. The rest stays as it is.
 */
export function fromLtFormula(text: string): string {
  const choose = (s: string, depth = 0): string => {
    const m = /\bif\s*\(/i.exec(s);
    if (!m || depth > 50) return s;
    const args = [""];
    let level = 1;
    let i = m.index + m[0].length;
    for (; level && i < s.length; i++) {
      if (s[i] === "(") level++;
      else if (s[i] === ")") level--;
      if (s[i] === "," && level === 1) args.push("");
      else if (level) args[args.length - 1] += s[i];
    }
    if (level || args.length !== 3) return s;
    const [a, b, c] = args.map((t) => choose(t.trim(), depth + 1));
    return `${s.slice(0, m.index)}((${/[<>]|==/.test(a) ? a : `(${a}) > 0.5`}) ? (${b}) : (${c}))${choose(s.slice(i), depth + 1)}`;
  };
  const truth = text
    .replace(/(?<![<>=*/+\-^]\s*)(\bV\([^()]*\))(?=\s*[&|])/gi, "($1>0.5)")
    .replace(/([&|]\s*)(V\([^()]*\))(?!\s*[<>=*/+\-^])/gi, "$1($2>0.5)");
  return choose(truth.replace(/&+/g, "&&").replace(/\|+/g, "||")).replace(/\btable\s*\(((?:[^()]|\([^()]*\))*)\)/gi, (all, inner: string) => {
    const [x, ...points] = splitTop(inner);
    const values = points.map((t) => ltNumber(t));
    return x && values.length >= 4 && values.length % 2 === 0 && values.every((v) => v !== null) ? `pwl(${[x, ...values].join(",")})` : all;
  });
}

/** split at the commas that aren't inside parentheses */
function splitTop(s: string): string[] {
  const out = [""];
  let level = 0;
  for (const ch of s) {
    if (ch === "(") level++;
    else if (ch === ")") level--;
    if (ch === "," && !level) out.push("");
    else out[out.length - 1] += ch;
  }
  return out.map((t) => t.trim());
}

function behavioural(q: Maker): Made {
  const m = /^\s*([VI])\s*=\s*(.*)$/i.exec(q.value);
  if (!m) {
    q.say("it had no formula: 0 is set");
    return { type: "bsource", params: { expr: "0" } };
  }
  const expr = fromLtFormula(m[2]);
  if (/\b(if|table|idt|sdt|ddt|delay|absdelay|limit|white|random|rand|buf|inv)\s*\(/i.test(expr)) q.say("its formula uses a function that MackDin's simulator may not know: check it");
  return { type: "bsource", params: { out: m[1].toLowerCase(), expr } };
}

function voltageSwitch(q: AscMaker): Made {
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

function line(q: Maker): Made {
  const s = settings(q.text);
  const [f, nl] = [parseSpice(ltNumber(s.f) ?? ""), parseSpice(ltNumber(s.nl) ?? "0.25")];
  // its length can also be given in wavelengths at a frequency
  const Td = ltNumber(s.td) ?? (f > 0 ? String(Number((nl / f).toPrecision(9))) : null);
  if (!Td) q.say("its delay isn't in the file: 50 ns is set");
  return { type: "tline", params: { Z0: ltNumber(s.z0) ?? "50", Td: Td ?? "50n" } };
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
  res2: two([CAP], resistor),
  europeanresistor: two([RES], resistor),
  cap: two([CAP], (q) => capacitor(q)),
  europeancap: two([CAP], (q) => capacitor(q)),
  polcap: two([CAP], (q) => capacitor(q, true)),
  europeanpolcap: two([CAP], (q) => capacitor(q, true)),
  ind: two([RES], inductor),
  ind2: two([RES], inductor),
  fixedind: two([RES], inductor),
  diode: diodeLike(device("diode")),
  schottky: diodeLike(device("diode", true)),
  varactor: diodeLike(device("diode")),
  zener: diodeLike(zener),
  led: diodeLike(led),
  tline: { pins: [[[-48, -16], [-48, 16], [48, -16], [48, 16]]], map: [0, 1, 2, 3], make: line, centre: (p) => mid(p) },
  xtal: two([CAP], crystal),
  voltage: { pins: [SRC], map: [0, 1], make: (q) => source(q, true) },
  battery: { pins: [SRC], map: [0, 1], make: (q) => source(q, true) },
  signal: { pins: [SRC], map: [0, 1], make: (q) => source(q, true) },
  cell: { pins: [[[0, 0], [0, 64]]], map: [0, 1], make: (q) => source(q, true) },
  // current goes in at LTspice's first pin and comes out at the second; ours comes out at the top
  current: { pins: [[[0, 0], [0, 80]]], map: [1, 0], turn: { rot: 2, mirror: false }, make: (q) => source(q, false) },
  load: { pins: [CAP], map: [1, 0], turn: { rot: 2, mirror: false }, make: (q) => source(q, false) },
  load2: { pins: [[[0, 0], [0, 80]]], map: [1, 0], turn: { rot: 2, mirror: false }, make: (q) => source(q, false) },
  bv: { pins: [SRC], map: [0, 1], make: behavioural },
  bi: { pins: [[[0, 0], [0, 80]]], map: [1, 0], turn: { rot: 2, mirror: false }, make: behavioural },
  bi2: { pins: [[[0, 0], [0, 80]]], map: [0, 1], make: behavioural },
  npn: transistor("npn", [NPN_PINS], [0, 1, 2]),
  npn2: transistor("npn", [NPN_PINS], [0, 1, 2]),
  npn3: transistor("npn", [NPN_PINS], [0, 1, 2]),
  pnp: transistor("pnp", [NPN_PINS], [0, 1, 2]),
  pnp2: transistor("pnp", [NPN_PINS], [0, 1, 2]),
  npn4: transistor("npn", [[...NPN_PINS, [64, 48]]], [0, 1, 2]),
  pnp4: transistor("pnp", [[...NPN_PINS, [64, 48]]], [0, 1, 2]),
  lpnp: transistor("pnp", [[...NPN_PINS, [64, 48]]], [0, 1, 2]),
  nmos: transistor("nmos", [MOS_PINS], [0, 1, 2]),
  pmos: transistor("pmos", [MOS_PINS], [0, 1, 2]),
  nmos4: transistor("nmos", [[...MOS_PINS, [48, 48]]], [0, 1, 2]),
  pmos4: transistor("pmos", [[...MOS_PINS, [48, 48]]], [0, 1, 2]),
  njf: transistor("njfet", [[[48, 0], [0, 64], [48, 96]]], [0, 1, 2]),
  pjf: transistor("pjfet", [[[48, 0], [0, 64], [48, 96]]], [0, 1, 2]),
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
  g: { pins: [[...SRC, [-48, 32], [-48, 80]]], ...CURRENT, via: { 2: [[-40, 40], [-40, 80]], 3: [[-50, 100], [-50, 60]] }, make: controlled("vccs") },
  g2: { pins: [[...SRC, [-48, 80], [-48, 32]]], ...CURRENT, make: controlled("vccs") },
  // turned over, so that the control pins are on the left with + at the bottom, as LTspice has them
  sw: { pins: [[...SRC, [-48, 80], [-48, 32]]], map: [1, 0, 2, 3], turn: { rot: 1, mirror: true }, make: voltageSwitch, centre: (p) => mid(p) },
  scr: { pins: [[[16, 0], [-32, 64], [16, 64]]], map: [0, 2, 1], turn: TOP_DOWN, make: standIn("scr", "thyristor"), centre: (p) => mid([p[0], p[2]]) },
  ne555: {
    pins: [[[-112, -96], [-112, -32], [-112, 32], [-112, 96], [112, 96], [112, 32], [112, -32], [112, -96]]],
    map: [0, 1, 2, 3, 4, 5, 6, 7],
    make: standIn("ne555", "555"),
    centre: () => ({ x: 0, y: 0 }),
    // its pins are on other sides than ours: round the outside, crossing but never touching
    via: {
      0: [[-110, -120], [-110, 80], [0, 80]],
      1: [[-90, -40], [-90, 20]],
      2: [[-100, 40], [-100, 100], [90, 100], [90, -20]],
      3: [[-130, 120], [-130, -90], [10, -90]],
      4: [[120, 120], [120, 20]],
      5: [[110, 40], [110, -80], [-80, -80], [-80, 0]],
      6: [[100, -40], [100, -70], [-70, -70], [-70, -20]],
      7: [[-10, -120]],
    },
  },
  triac: { pins: [[[32, 0], [-16, 64], [32, 64]]], map: [0, 2, 1], make: standIn("triac", "TRIAC"), centre: (p) => mid([p[0], p[2]]) },
};

const optocoupler = (pins: [number, number][], y: number): Shape => ({ pins: [pins], map: [0, 1, 2, 3], make: standIn("optocoupler", "optocoupler"), centre: () => ({ x: 0, y }) });
/** With and without a pin for the base. */
const OPTO4 = optocoupler([[-96, -48], [-96, 48], [96, -48], [96, 48]], 0);
const OPTO5 = optocoupler([[-96, -64], [-96, 32], [96, -64], [96, 0]], -30);

const AMPS = new Map(AMP_LAYOUTS.flatMap(([pins, names]) => names.split(" ").map((n) => [n, pins] as const)));
const NO_AMPS = new Set(NOT_AMPS.split(" "));

/** LTspice's logic gates: five inputs, of which the open ones don't count, an output and its inverse. */
const GATES: Record<string, { inputs: [number, number][]; q: [number, number] | null; nq: [number, number] | null; ours: Record<string, string> }> = (() => {
  const five = (x: number) => [32, 48, 64, 80, 96].map((y): [number, number] => [x, y]);
  const one: [number, number][] = [[0, 64]];
  return {
    and: { inputs: five(-32), q: [32, 48], nq: [32, 80], ours: { "2q": "and", "2nq": "nand", "3q": "and3" } },
    or: { inputs: five(-32), q: [32, 48], nq: [32, 80], ours: { "2q": "or", "2nq": "nor", "3q": "or3" } },
    xor: { inputs: five(-48), q: [16, 48], nq: [32, 80], ours: { "2q": "xor", "2nq": "xnor" } },
    inv: { inputs: one, q: null, nq: [64, 64], ours: { "1nq": "not" } },
    schmtinv: { inputs: one, q: null, nq: [64, 64], ours: { "1nq": "schmitt" } },
    buf1: { inputs: one, q: [64, 64], nq: null, ours: { "1q": "buffer" } },
    buf: { inputs: one, q: [64, 48], nq: [64, 80], ours: { "1q": "buffer", "1nq": "not" } },
    schmitt: { inputs: one, q: [64, 48], nq: [64, 80], ours: { "1nq": "schmitt" } },
  };
})();

/** The gate of ours for one of LTspice's, by which of its pins are connected. */
function gateShape(file: string, met: (p: [number, number]) => boolean): Shape | undefined {
  const g = Object.hasOwn(GATES, file) ? GATES[file] : undefined;
  if (!g) return undefined;
  const inputs = g.inputs.filter(met);
  const [q, nq] = [g.q && met(g.q) ? g.q : null, g.nq && met(g.nq) ? g.nq : null];
  const key = `${inputs.length}${q ? "q" : ""}${nq ? "nq" : ""}`;
  const type = Object.hasOwn(g.ours, key) ? g.ours[key] : undefined;
  if (!type) return undefined;
  return {
    pins: [[...inputs, (q ?? nq)!]],
    map: [...inputs.map((_, i) => i), inputs.length],
    make: (a) => {
      const s = settings(a.text);
      if (parseSpice(ltNumber(s.vlow) ?? "0")) a.say("its low output isn't 0 V in LTspice: here it is");
      return { type, params: { vdd: ltNumber(s.vhigh) ?? "1" } };
    },
    centre: (p) => ({ x: snap((p[0].x + p[inputs.length].x) / 2), y: snap(p.slice(0, inputs.length).reduce((t, a) => t + a.y, 0) / inputs.length) }),
  };
}

/** What we have for a symbol. `met` says whether a place in it has a wire or a label. */
const shapeOf = (name: string, met: (p: [number, number]) => boolean): Shape | undefined => {
  const parts = name.toLowerCase().split(/[\\/]+/);
  const file = parts.at(-1)!;
  if (Object.hasOwn(SHAPES, file)) return SHAPES[file];
  if (/^pc817/.test(file)) return OPTO4;
  if (/^(4n2[5-8]|cny17|moc20)/.test(file)) return OPTO5;
  if (parts.includes("digital")) return gateShape(file, met);
  if (NO_AMPS.has(file)) return undefined;
  if (OPAMP_ICS.some(([re]) => re.test(file))) return OPAMP5;
  const amp = AMPS.get(file);
  if (amp) return { ...OPAMP5, pins: [amp] };
  if (!parts.includes("opamps") && file !== "opamp2") return undefined;
  // a newer one, or the user's own: only when its inputs and output are where most have them
  return file === "opamp2" || OPAMP5.pins.some((p) => [0, 1, 4].every((i) => met(p[i]))) ? OPAMP5 : undefined;
};

// ---------- directives ----------

/** Options about LTspice's own files and plots, which change nothing here. */
const PLOT_OPTIONS = /^(plotwinsize|numdgt|measdgt|meascplxfmt|fastaccess|nomarch|plot\w*|list|nopage|acct|baudrate|delim|flagloads|temp)$/i;
/** Options that ngspice has too. */
const OPTIONS = /^(reltol|abstol|vntol|chgtol|trtol|gmin|itl\d|method|maxord|pivtol|pivrel|cshunt|gshunt)$/i;

/** LTspice has diodes made of straight lines (Ron, Vfwd, Vrev…), which ngspice doesn't know: the nearest real one. */
function idealDiode(line: string, names: Map<string, string>, report: string[]): string {
  const name = words(line)[1];
  const s = settings(line.replace(/[()]/g, " "));
  const v = (k: string, d: number) => {
    const x = s[k] === undefined ? d : calculate(ltNumber(s[k]) ?? "", names);
    return Number.isNaN(x) ? d : x;
  };
  // 1 A flows at Vfwd, before what Ron adds
  const n = Math.max(0.05, v("vfwd", 0) / (0.02585 * Math.log(1e12)));
  report.push(`${name}, an ideal diode in LTspice (${Object.entries(s).filter(([k]) => /^(ron|roff|vfwd|vrev|rrev)$/.test(k)).map(([k, x]) => `${k}=${x}`).join(" ")}), is a near-ideal one here, without its Roff and limits.`);
  return `.model ${name} D(Is=1e-12 N=${Number(n.toPrecision(4))} Rs=${v("ron", 1)}${s.vrev ? ` Bv=${v("vrev", 1000)} Ibv=1u` : ""})`;
}

export function directives(c: Circuit, asc: Pick<Asc, "directives">, report: string[]) {
  const a = c.analysis;
  const extra: string[] = [];
  const left: string[] = [];
  const steps: string[] = [];
  let kind: Circuit["analysis"]["kind"] | null = null;
  let inSub = false;
  const names = paramsOf(asc.directives);
  /** a number, also from a formula: the settings of a run take no formulas */
  const n = (s: string | undefined, d: string) => {
    const v = ltNumber(s);
    if (!v?.startsWith("{")) return v ?? d;
    const x = calculate(v, names);
    if (Number.isNaN(x)) report.push(`${v} can't be worked out in a setting of the run: ${d} is set.`);
    else report.push(`${v} is set to ${Number(x.toPrecision(6))} in the settings of the run, which take no formulas.`);
    return Number.isNaN(x) ? d : String(Number(x.toPrecision(12)));
  };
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
    } else if (w === ".ac" && rest[0]?.toLowerCase() === "list") {
      kind ??= "ac";
      const f = rest.slice(1).map((x) => calculate(ltNumber(x) ?? "", names)).filter((x) => x > 0);
      if (f.length) a.ac = { sweep: "dec", points: "50", fstart: String(Math.min(...f)), fstop: String(f.length > 1 ? Math.max(...f) : Math.max(...f) * 10) };
      report.push(`“${l.slice(0, 80)}” is a list of frequencies: a sweep over their range is set instead.`);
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
    } else if (w === ".temp" && rest.length === 1 && ltNumber(rest[0])) a.temp = n(rest[0], "27");
    else if (w === ".step") steps.push(l);
    else if (w === ".param" || w === ".params") extra.push(`.param ${rest.join(" ")}`);
    else if (w === ".model" && /\b(ron|roff|vfwd|vrev|rrev)\s*=/i.test(l) && /^\.model\s+\S+\s+D\b/i.test(l)) extra.push(idealDiode(l, names, report));
    else if (w === ".func" || w === ".model" || w === ".nodeset" || w === ".global") extra.push(l);
    else if (w === ".ic" && !/\bI\s*\(/i.test(l)) extra.push(l);
    else if (w === ".options" || w === ".option" || w === ".opt") {
      const kept = l.slice(word.length).split(/\s+/).filter((o) => OPTIONS.test(o.split("=")[0]) && !/=\s*(trap|modified)/i.test(o));
      if (kept.length) extra.push(`.options ${kept.join(" ")}`);
      const temp = ltNumber(settings(l).temp);
      if (temp) a.temp = n(temp, "27");
      const rest = l.slice(word.length).replace(/\s*=\s*/g, "=").split(/\s+/).filter((o) => o && !kept.includes(o) && !PLOT_OPTIONS.test(o.split("=")[0]) && !/=(trap|modified)/i.test(o));
      if (rest.length) left.push(`.options ${rest.join(" ")}`);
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
    const log = !!m?.[1] && !/lin/i.test(m[1]);
    const count = isList ? 0 : log ? Math.round((Math.log(to / from) / Math.log(/dec/i.test(m![1]) ? 10 : 2)) * by) + 1 : Math.floor(Math.abs((to - from) / by) + 1e-6) + 1;
    const values = isList ? nums.join(" ") : log ? `log ${nums[0]}..${nums[1]} ${Math.min(12, Math.max(2, count))}` : `lin ${nums[0]}..${nums[1]} ${Math.min(12, Math.max(2, count))}`;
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

/** Read a schematic. Throws a readable error when the text isn't one. */
export function importLtspice(text: string, title = "LTspice circuit"): LtspiceImport {
  if (text.length > MAX_ASC) throw new Error("The file is too large for an LTspice schematic.");
  if (!isLtspice(text)) throw new Error("Not an LTspice schematic.");
  const asc = readAsc(text);
  if (!asc.symbols.length) throw new Error("The schematic has no parts.");
  // a jumper joins its two ends
  asc.symbols = asc.symbols.filter((s) => {
    if (!/(^|[\\/])jumper$/i.test(s.name)) return true;
    asc.wires.push([toWorld({ x: -32, y: 64 }, { ...s.at, rot: s.rot, mirror: s.mirror }), toWorld({ x: 32, y: 64 }, { ...s.at, rot: s.rot, mirror: s.mirror })]);
    return false;
  });
  const params = paramsOf(asc.directives);
  const c: Circuit = { ...emptyCircuit(), title, analysis: defaultAnalysis() };
  const report: string[] = [];
  // where LTspice's things are, on our board
  const pt = (p: Pt): Pt => ({ x: snap(px(p.x)), y: snap(px(p.y)) });
  const ends = new Set([...asc.wires.flat(), ...asc.flags.map((f) => f.at)].map(key));
  const index = new SegmentIndex();
  asc.wires.forEach(([a, b], i) => index.add(a, b, i));
  const meets = (p: Pt) => {
    let hit = ends.has(key(p));
    index.near(p, (i) => (hit ||= on(p, ...asc.wires[i])));
    return hit;
  };
  // GND is LTspice's other name for node 0, and capitals don't matter there
  const called = netNames(asc.flags.map((f) => f.name).filter((n) => !isGroundName(n)), (n) => n.toLowerCase(), (n) => n, report);
  for (const f of asc.flags) f.name = isGroundName(f.name) ? "0" : called.get(f.name.toLowerCase())!;

  const allModels = asc.directives.filter((d) => /^\.model\b/i.test(d));
  const models = new Set<string>();
  /** each connected pin: where it is in the file, and which pin of which part it became */
  const links: Link[] = [];
  /** the wire each of them gets, unless it would touch another */
  const usual: Pt[][] = [];
  const lines: Pt[][] = asc.wires.map(([a, b]) => {
    const [p, q] = [pt(a), pt(b)];
    return p.x === q.x || p.y === q.y ? [p, q] : [p, { x: q.x, y: p.y }, q];
  });
  const nameFor = partNamer(report);
  const missing = new Map<string, string[]>();

  for (const sym of asc.symbols) {
    const place = (p: Pt): Pt => toWorld(p, { x: sym.at.x, y: sym.at.y, rot: sym.rot, mirror: sym.mirror });
    const shape = shapeOf(sym.name, ([x, y]) => meets(place({ x, y })));
    const label = sym.attr.instname ?? "";
    if (!shape) {
      missing.set(sym.name, [...(missing.get(sym.name) ?? []), label]);
      const at = pt(sym.at);
      c.parts.push({ id: uid("p"), type: "note", name: "", x: at.x, y: at.y, rot: 0, mirror: false, params: { ...defaultParams(getDef("note")), text: `${label} was here: LTspice's ${sym.name.replace(/\\+/g, "/")}${sym.attr.value ? ` (${sym.attr.value})` : ""} has no counterpart in MackDin`, bg: "#fecaca" } });
      continue;
    }
    const options = shape.pins.map((pins) => ({ pins, world: pins.map(([x, y]) => place({ x, y })) }));
    const best = options.reduce((a, b) => (b.world.filter(meets).length > a.world.filter(meets).length ? b : a));
    const local = best.pins.map(([x, y]) => ({ x: px(x), y: px(y) }));

    const said: string[] = [];
    const q: AscMaker = {
      sym,
      value: (sym.attr.value ?? "").trim(),
      text: [sym.attr.value, sym.attr.value2, sym.attr.spiceline, sym.attr.spiceline2].filter(Boolean).join(" "),
      extra: allModels.join("\n"),
      say: (m) => said.push(m),
      model: (m) => models.add(m),
      calc: (t) => calculate(t, params),
    };
    const made = shape.make(q);
    const def = getDef(made.type);
    const name = nameFor(label.trim() || `${designator(made.type)}1`, made.type);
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
      usual.push(simplify([p, ...corners, t].map((w) => toWorld(w, outer))));
    });
  }
  for (const [name, who] of missing) report.push(`${who.join(", ")}: LTspice's ${name.replace(/\\+/g, "/")} has no counterpart in MackDin. A note marks ${who.length > 1 ? "the places" : "the place"}.`);

  const extra = directives(c, asc, report);
  // only the models of parts that use them: a switch's became its settings
  const used = new Set(c.parts.map((p) => p.params.model?.toLowerCase()).filter(Boolean));
  const keep = extra.filter((l) => !/^\.model\b/i.test(l) || ownModels(l).some((m) => used.has(m.name.toLowerCase())));
  // two names LTspice knows by itself, and ngspice doesn't: it would stop answering
  const formulas = [...c.parts.flatMap((p) => (p.type === "note" ? [] : Object.values(p.params))), ...keep, ...models].join("\n");
  const known: string[] = [];
  if (/(?<![\w.])pi(?!\w|\s*[(=])/i.test(formulas) && !/(?<![\w.])pi\s*=/i.test(formulas)) known.push(".param pi=3.14159265358979");
  if (/(?<![\w.])u\s*\(/i.test(formulas) && !/^\.func\s+u\s*\(/im.test(formulas)) known.push(".func u(x) {x>0?1:0}");
  c.analysis.extra = [...known, ...keep, ...models].join("\n");

  if (!joinPins(c, asc, links, lines, pt, 0, undefined, usual).drawn) report.unshift(LABELS_NOTE);

  for (const t of asc.comments) {
    const at = pt(t.at);
    if (t.text.trim()) c.parts.push({ id: uid("p"), type: "note", name: "", x: at.x, y: at.y - 10, rot: 0, mirror: false, params: { ...defaultParams(getDef("note")), text: t.text.trim().slice(0, NOTE_MAX) } });
  }
  const head = "Opened from an LTspice schematic.";
  c.notes = (report.length ? `${head} What changed, or needs a look:\n\n${report.map((r) => `• ${r}`).join("\n")}` : head).slice(0, NOTES_MAX);
  return { circuit: c, report };
}

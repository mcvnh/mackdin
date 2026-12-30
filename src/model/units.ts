const SUFFIX: [RegExp, number][] = [
  [/^meg/i, 1e6],
  [/^mil/i, 25.4e-6],
  [/^t/i, 1e12],
  [/^g/i, 1e9],
  [/^k/i, 1e3],
  [/^M(?![a-z])/, 1e6], // friendly: uppercase M alone means mega
  [/^m/i, 1e-3],
  [/^[uµμ]/i, 1e-6],
  [/^n/i, 1e-9],
  [/^p/i, 1e-12],
  [/^f/i, 1e-15],
];

/** Schematic notation, where the prefix (or R, V) stands for the decimal point: 4k7, 2R2, 3V3, 4n7. */
const INFIX = /^([+-]?\d+)(meg|[tgkmunpfµμrv])(\d+)/i;

/** "4k7" -> "4.7k", "2R2" -> "2.2"; anything else comes back as it was. */
const expandInfix = (s: string) => s.replace(INFIX, (_, a, p, b) => `${a}.${b}${/^[rv]$/i.test(p) ? "" : p}`);

/**
 * Parse a SPICE-style number like "4.7k", "4k7", "1Meg", "10uF", "2.2e-3", or a simple ratio of two
 * of them ("12/230" for a turns ratio). Returns NaN unless all of it is understood: reading only the
 * start of "4,7k" would quietly give 4.
 */
export function parseSpice(input: string): number {
  const ratio = /^([^/]+)\/([^/]+)$/.exec(input.trim());
  if (ratio) {
    const a = parseSpice(ratio[1]);
    const b = parseSpice(ratio[2]);
    return b ? a / b : NaN;
  }
  const s = expandInfix(input.trim().replace(/\s*(Ω|ohms?)$/i, ""));
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(.*)$/i.exec(s);
  if (!m) return NaN;
  let v = parseFloat(m[1]);
  // what follows is a prefix and a unit: letters only ("k", " uF", "Vrms", "%")
  const rest = m[2].trim();
  if (!/^[a-zµμΩ°%]*$/i.test(rest)) return NaN;
  for (const [re, mul] of SUFFIX) {
    if (re.test(rest)) {
      v *= mul;
      break;
    }
  }
  return v;
}

/** Make a user-typed value safe to paste into a SPICE line. */
export function spiceValue(input: string, unit?: string): string {
  // on one line: a line break would start a statement of its own
  const raw = (input ?? "").trim().replace(/\s+/g, " ").replace(/[µμ]/g, "u");
  // not a number as typed ("10k 5"): closing the gap could turn it into one, so leave it for SPICE to refuse
  if (/^[+-]?(\d|\.\d)/.test(raw) && Number.isNaN(parseSpice(raw))) return `{${raw}}`;
  let s = expandInfix(raw.replace(/Ω/g, "").replace(/\s+/g, ""));
  if (!s) return "0";
  if (unit && unit !== "%") {
    // strip a trailing unit symbol ("10uF" -> "10u"; "5V" -> "5"), but keep "1f" (femto)
    const u = unit.replace("Ω", "");
    if (u && s.length > u.length && s.endsWith(u) && /[\d.a-zA-Z]$/.test(s.slice(0, -u.length))) {
      const t = s.slice(0, -u.length);
      if (!Number.isNaN(parseSpice(t))) s = t;
    }
  }
  // a ratio ("12/230") goes to SPICE as its value
  if (s.includes("/") && !s.startsWith("{") && !Number.isNaN(parseSpice(s))) return String(parseSpice(s));
  if (/^[+-]?(\d|\.\d)/.test(s) && !Number.isNaN(parseSpice(s))) {
    // SPICE reads "M" as milli; users almost always mean mega
    return s.replace(/^([^a-zA-Z]*)M(?![a-zA-Z])/, "$1Meg").replace(/MEG/i, "Meg");
  }
  return s.startsWith("{") ? s : `{${s}}`;
}

const PREFIXES: [number, string][] = [
  [1e12, "T"],
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
  [1, ""],
  [1e-3, "m"],
  [1e-6, "µ"],
  [1e-9, "n"],
  [1e-12, "p"],
  [1e-15, "f"],
  [1e-18, "a"],
];

/** Units that are logarithms or angles: a prefix on them is meaningless ("-6 kdB"). */
const NO_PREFIX = new Set(["dB", "°", "%"]);

/** Format a number with an engineering prefix: 0.0047 -> "4.7m". Decibels, degrees and percentages get none. */
export function eng(v: number, unit = "", digits = 3): string {
  if (NO_PREFIX.has(unit)) {
    // a zero magnitude is -∞ dB (magDb floors it at 1e-300, i.e. -6000 dB)
    if (unit === "dB" && (v === -Infinity || v <= -1000)) return "−∞ dB";
    if (!Number.isFinite(v)) return `${v > 0 ? "∞" : "−∞"} ${unit}`;
    const n = Math.abs(v) >= 10 ** digits ? v.toFixed(0) : trimNum(v, digits);
    return unit === "°" ? `${n}°` : `${n} ${unit}`;
  }
  if (!Number.isFinite(v)) return String(v);
  // below atto there is nothing physical to show: never print raw exponents like "9.79e-21 W"
  if (v === 0 || Math.abs(v) < 1e-18) return `0 ${unit}`.trim();
  const a = Math.abs(v);
  for (const [mul, p] of PREFIXES) {
    if (a >= mul * 0.9995) {
      const n = v / mul;
      return `${trimNum(n, digits)} ${p}${unit}`.trim();
    }
  }
  return `${v.toExponential(2)} ${unit}`.trim();
}

function trimNum(n: number, digits: number) {
  const s = n.toPrecision(digits);
  // three digits to show and two that count: 320, not 3.2e+2
  return Math.abs(n) < 1e6 || !s.includes("e") ? String(parseFloat(s)) : s;
}

/**
 * Below these, a live operating-point value is the solver's leakage (gmin, junction saturation
 * currents), not something in the circuit: "4.04 nV" on an undriven wire reads as a real signal.
 */
const LIVE_FLOOR: Record<string, number> = { V: 1e-6, A: 1e-9, W: 1e-9 };

/** Format a live schematic reading: like eng, but leakage-level values show as 0. */
export function liveEng(v: number, unit: string, digits = 3): string {
  const floor = LIVE_FLOOR[unit];
  return eng(floor !== undefined && Math.abs(v) < floor ? 0 : v, unit, digits);
}

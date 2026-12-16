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

/** Parse a SPICE-style number like "4.7k", "1Meg", "10uF", "2.2e-3". Returns NaN if invalid. */
export function parseSpice(input: string): number {
  const s = input.trim().replace(/Ω|ohms?$/i, "");
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(.*)$/i.exec(s);
  if (!m) return NaN;
  let v = parseFloat(m[1]);
  const rest = m[2];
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
  let s = (input ?? "").trim().replace(/[µμ]/g, "u").replace(/Ω/g, "").replace(/\s+/g, "");
  if (!s) return "0";
  if (unit && unit !== "%") {
    // strip a trailing unit symbol ("10uF" -> "10u"; "5V" -> "5"), but keep "1f" (femto)
    const u = unit.replace("Ω", "");
    if (u && s.length > u.length && s.endsWith(u) && /[\d.a-zA-Z]$/.test(s.slice(0, -u.length))) {
      const t = s.slice(0, -u.length);
      if (!Number.isNaN(parseSpice(t))) s = t;
    }
  }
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
];

/** Format a number with an engineering prefix: 0.0047 -> "4.7m". */
export function eng(v: number, unit = "", digits = 3): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return `0 ${unit}`.trim();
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
  return s.includes("e") ? s : String(parseFloat(s));
}

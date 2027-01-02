/**
 * The harmonics of a waveform and its total harmonic distortion: what the Spectrum view shows as numbers,
 * and what SPICE's .four works out. Read over whole cycles at the end of a transient run, once the signal
 * repeats itself.
 */
import type { Circuit } from "../model/types";
import { fft, frequency, valueAt } from "../model/measure";
import { parseSpice } from "../model/units";

export interface Harmonics {
  /** the fundamental's frequency (Hz) */
  f0: number;
  dc: number;
  /** peak amplitude of each harmonic: amp[0] is the fundamental, amp[1] the second */
  amp: number[];
  /** all harmonics above the fundamental, together, as a fraction of it */
  thd: number;
  /** how many whole periods of the signal were read */
  cycles: number;
  /** false while one period still differs visibly from the one before */
  settled: boolean;
  /** too few points in a cycle for small harmonics to be trusted */
  coarse: boolean;
}

/** Why there are none to show. */
export type NoHarmonics = { why: string };

/** The highest harmonic counted. */
export const MAX_HARMONIC = 50;

const REPEATING: Record<string, [param: string, initial: string, isPeriod?: boolean]> = {
  vsin: ["freq", "1k"],
  isin: ["freq", "1k"],
  mains: ["freq", "50"],
  vpulse: ["period", "1m", true],
};

/** The periods of the circuit's repeating sources, longest first. */
export function sourcePeriods(c: Circuit): number[] {
  const out = c.parts.flatMap((p) => {
    const of = REPEATING[p.type];
    if (!of) return [];
    const v = parseSpice(p.params[of[0]] ?? of[1]);
    return v > 0 ? [of[2] ? v : 1 / v] : [];
  });
  return [...new Set(out)].sort((a, b) => b - a);
}

/** n evenly spaced values of the period that starts at `from`. */
function sample(t: number[], y: number[], from: number, T: number, n: number): Float64Array {
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) out[k] = valueAt(t, y, from + (k * T) / n);
  return out;
}

const meanOf = (v: Float64Array) => v.reduce((s, q) => s + q, 0) / v.length;

/** The signal read as one that repeats every T, or why it can't be. */
function over(t: number[], y: number[], T: number): Harmonics | NoHarmonics {
  const start = t[0];
  const end = t[t.length - 1];
  const periods = Math.floor((end - start) / T + 1e-6);
  if (periods < 2) return { why: "the run is shorter than two cycles: make the stop time longer" };
  let raw = 0;
  for (let k = t.length - 1; k >= 0 && t[k] > end - T; k--) raw++;
  let n = 4096;
  while (n < 8 * raw && n < 65536) n *= 2;

  const last = sample(t, y, end - T, T, n);
  const before = sample(t, y, end - 2 * T, T, n);
  const dc = meanOf(last);
  // a level still creeping (a coupling capacitor charging) is taken off, not counted as harmonics
  const drift = dc - meanOf(before);
  let ac = 0;
  let diff = 0;
  for (let k = 0; k < n; k++) {
    ac += (last[k] - dc) ** 2;
    diff += (last[k] - before[k] - drift) ** 2;
  }
  ac = Math.sqrt(ac / n);
  // microvolts on a 5 V rail are the solver's noise, not a waveform
  if (!(ac > Math.max(1e-9, 1e-5 * Math.abs(dc)))) return { why: "it doesn't vary" };
  const change = Math.sqrt(diff / n) / ac;
  if (change > 0.05) return { why: "it doesn't repeat yet: make the run longer" };

  // the last half of the run, up to ten periods, folded onto one: start-up is left out
  const cycles = Math.max(1, Math.min(10, Math.floor(periods / 2), periods - 1));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let c = 0; c < cycles; c++) {
    const one = sample(t, y, end - (c + 1) * T, T, n);
    for (let k = 0; k < n; k++) re[k] += (one[k] - drift * (k / n - 0.5 - c)) / cycles;
  }
  const level = meanOf(re);
  fft(re, im);
  const bins = n / 4;
  const amp = Array.from({ length: bins + 1 }, (_, k) => (k ? (2 * Math.hypot(re[k], im[k])) / n : 0));
  // the fundamental is the lowest line of any size: a rectifier's ripple is at twice the mains
  const biggest = Math.max(...amp);
  const m = amp.findIndex((a) => a >= 0.1 * biggest);
  if (m < 1 || !(biggest > 0)) return { why: "no repeating wave was found" };
  const count = Math.min(MAX_HARMONIC, Math.floor(bins / m));
  const lines = Array.from({ length: count }, (_, h) => amp[(h + 1) * m]);
  const thd = Math.sqrt(lines.slice(1).reduce((s, a) => s + a * a, 0)) / lines[0];
  return { f0: m / T, dc: level, amp: lines, thd, cycles: cycles * m, settled: change < 0.01 && Math.abs(drift) < 0.01 * ac, coarse: raw / m < 100 };
}

/**
 * A waveform's harmonics. `periods` are those of the circuit's sources; without one that fits (an
 * oscillator, a swept frequency) the signal's own is measured.
 */
export function harmonicsOf(t: number[], y: number[], periods: number[]): Harmonics | NoHarmonics {
  if (t.length < 8 || y.length < t.length) return { why: "the run is too short" };
  if (y.some((v) => !Number.isFinite(v))) return { why: "it has no value at some moments" };
  const end = t[t.length - 1];
  // flat over the last half of the run: no period to look for
  let [lo, hi] = [Infinity, -Infinity];
  for (let k = t.length - 1; k >= 0 && t[k] >= (t[0] + end) / 2; k--) [lo, hi] = [Math.min(lo, y[k]), Math.max(hi, y[k])];
  if (hi - lo <= Math.max(1e-9, 1e-5 * Math.max(Math.abs(lo), Math.abs(hi)))) return { why: "it doesn't vary" };
  const own = frequency(t, y, (t[0] + end) / 2, end) ?? frequency(t, y, t[0], end);
  let why: NoHarmonics | undefined;
  for (const T of [...periods, ...(own ? [1 / own] : [])]) {
    const out = over(t, y, T);
    if (!("why" in out)) return out;
    why = out;
  }
  return why ?? { why: "no repeating wave was found" };
}

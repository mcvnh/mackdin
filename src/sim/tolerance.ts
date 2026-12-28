/**
 * Tolerance (Monte Carlo) runs: every resistor, capacitor, inductor and DC source drawn at random
 * within its tolerance, all at once, over and over. Unlike a sweep's corners this says how often a
 * design works, and which part to tighten.
 */
import type { Circuit } from "../model/types";
import { parseSpice } from "../model/units";
import type { SimResult, Vector } from "./engine";
import { batteryVR } from "../parts/library";
import type { NumberOf } from "../results/numbers";
import type { CursorPair } from "../results/cursors";
import { spiceNum } from "./sweep";

export interface ToleranceSettings {
  on: boolean;
  /** ± per cent, as typed; empty or 0 holds that kind of part at its value */
  R: string;
  C: string;
  L: string;
  V: string;
  runs: string;
  /** every value in the range as likely, or a bell curve with the tolerance at 3 σ, cut off there */
  spread: "uniform" | "normal";
}

export const DEFAULT_TOLERANCE: ToleranceSettings = { on: false, R: "5", C: "10", L: "20", V: "0", runs: "100", spread: "uniform" };
export const MAX_TOL_RUNS = 1000;
/** Most numbers kept for a set of runs (8 bytes each): longer waveforms are thinned to fit. */
const BUDGET = 1e7;

const KIND: Record<string, { key: string; kind: "R" | "C" | "L" | "V" }> = {
  resistor: { key: "R", kind: "R" },
  capacitor: { key: "C", kind: "C" },
  electrolytic: { key: "C", kind: "C" },
  inductor: { key: "L", kind: "L" },
  vdc: { key: "V", kind: "V" },
  battery: { key: "V", kind: "V" },
  vsplit: { key: "V", kind: "V" },
};

export interface TolerancePart {
  id: string;
  name: string;
  key: string;
  nominal: number;
  /** ±, as a fraction */
  tol: number;
  /** further settings its varied copies need */
  also?: Record<string, string>;
}

export interface ToleranceRun {
  /** how far each part is from its value, −1 to 1 of its tolerance, in the order of `parts` */
  dev: number[];
  x?: number[];
  vectors: Vector[];
  /** a waveform too long to keep whole: what was measured on it before it was thinned for the plot */
  numbers?: Record<string, NumberOf[]>;
}

export interface ToleranceResult {
  parts: TolerancePart[];
  runs: ToleranceRun[];
  /** runs asked for, and those that gave no result (the simulator found none) */
  total: number;
  failed: number;
  done: boolean;
  /** where the cursors were when `numbers` were measured */
  cursors: CursorPair;
}

const percent = (s: string) => {
  const v = parseFloat(s);
  return Number.isFinite(v) && v > 0 ? Math.min(v, 90) / 100 : 0;
};
export const toleranceRuns = (s: ToleranceSettings) => Math.min(MAX_TOL_RUNS, Math.max(2, Math.round(parseSpice(s.runs)) || 100));

/** The parts that vary. One whose value is a formula ("{R}") has no value of its own to vary. */
export function toleranceParts(c: Circuit, s: ToleranceSettings): TolerancePart[] {
  return c.parts.flatMap((p) => {
    const k = KIND[p.type];
    const tol = k ? percent(s[k.kind]) : 0;
    // a 9 V block's voltage comes with its type: set off its value, it is a custom battery like it
    const cell = p.type === "battery" ? batteryVR(p.params) : null;
    const nominal = !tol ? NaN : cell ? cell.v : parseSpice(p.params[k.key] ?? "");
    return Number.isFinite(nominal) && nominal !== 0 ? [{ id: p.id, name: p.name, key: k.key, nominal, tol, ...(cell ? { also: { type: "custom", rint: String(cell.r) } } : {}) }] : [];
  });
}

/** Seeded (mulberry32), so the same settings give the same runs and a change can be compared. */
export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** One draw for each part, −1 to 1 of its tolerance. */
export function draw(n: number, spread: ToleranceSettings["spread"], rnd: () => number): number[] {
  return Array.from({ length: n }, () => {
    if (spread === "uniform") return 2 * rnd() - 1;
    for (;;) {
      const z = Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
      if (Math.abs(z) <= 3) return z / 3;
    }
  });
}

/** The circuit with its parts that far off their values. */
export function offValue(c: Circuit, parts: TolerancePart[], dev: number[]): Circuit {
  const to = new Map(parts.map((p, k) => [p.id, { ...p.also, [p.key]: spiceNum(p.nominal * (1 + p.tol * dev[k]), 9) }]));
  return { ...c, parts: c.parts.map((p) => (to.has(p.id) ? { ...p, params: { ...p.params, ...to.get(p.id) } } : p)) };
}

/**
 * What is kept of a run: the signals looked at. If all the runs together would take too much memory,
 * only what the plot's band needs, the lowest and highest of every stretch, and the measurements,
 * taken first: ngspice puts its samples at the edges, and leaving some out changes an RMS or a rise time.
 */
export function keepOf(r: SimResult, keep: ReadonlySet<string>, runs: number, measure: (v: Vector, x: number[]) => NumberOf[]): Pick<ToleranceRun, "x" | "vectors" | "numbers"> {
  const vectors = r.vectors.filter((v) => keep.has(v.name));
  const x = r.x?.re;
  if (!x) return { vectors };
  const width = 1 + vectors.reduce((n, v) => n + (v.im ? 2 : 1), 0);
  const step = Math.ceil((x.length * width * runs) / BUDGET);
  if (step <= 1) return { x, vectors };
  const numbers = Object.fromEntries(vectors.map((v) => [v.name, measure(v, x)]));
  const at = new Set([0, x.length - 1]);
  const stretch = step * 2 * Math.max(1, vectors.length);
  for (const { re } of vectors)
    for (let k = 0; k < re.length; k += stretch) {
      let [lo, hi] = [k, k];
      for (let i = k + 1; i < Math.min(re.length, k + stretch); i++) {
        if (re[i] < re[lo]) lo = i;
        if (re[i] > re[hi]) hi = i;
      }
      at.add(lo).add(hi);
    }
  const thin = (ys: number[]) => ys.filter((_, k) => at.has(k));
  return { numbers, x: thin(x), vectors: vectors.map((v) => ({ ...v, re: thin(v.re), ...(v.im ? { im: thin(v.im) } : {}) })) };
}

/** `ys` over `xs`, read at every point of `grid` (both ascending). */
export function onGrid(xs: number[], ys: number[], grid: number[]): number[] {
  let k = 1;
  return grid.map((x) => {
    while (k < xs.length - 1 && xs[k] < x) k++;
    const [x0, x1] = [xs[k - 1], xs[k]];
    if (xs.length < 2 || x <= x0) return ys[k - 1];
    if (x >= x1) return ys[k];
    return ys[k - 1] + ((ys[k] - ys[k - 1]) * (x - x0)) / (x1 - x0);
  });
}

/** The lowest and highest of the runs at every point. */
export function band(curves: { x: number[]; y: number[] }[], grid: number[]): { lo: number[]; hi: number[] } | null {
  if (!curves.length) return null;
  const lo = new Array<number>(grid.length).fill(Infinity);
  const hi = new Array<number>(grid.length).fill(-Infinity);
  for (const c of curves)
    onGrid(c.x, c.y, grid).forEach((y, k) => {
      if (y < lo[k]) lo[k] = y;
      if (y > hi[k]) hi[k] = y;
    });
  return { lo, hi };
}

export interface Spread {
  n: number;
  mean: number;
  sigma: number;
  min: number;
  max: number;
  /** runs inside the limits, of all the runs; one with no value (no corner to find) isn't inside */
  pass: number;
}

export function spreadOf(values: number[], limits: { min?: number; max?: number } = {}): Spread {
  const ok = values.filter(Number.isFinite);
  const n = ok.length;
  const mean = ok.reduce((s, v) => s + v, 0) / n;
  const sigma = n > 1 ? Math.sqrt(ok.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0;
  const pass = ok.filter((v) => v >= (limits.min ?? -Infinity) && v <= (limits.max ?? Infinity)).length;
  return { n, mean, sigma, min: ok.reduce((a, b) => Math.min(a, b), Infinity), max: ok.reduce((a, b) => Math.max(a, b), -Infinity), pass };
}

/**
 * How much of the spread each part causes: the share of the variance its deviation explains (r²),
 * the largest first. Parts that chance alone could put there (3 σ of r for this many runs) are left out.
 */
export function influences(parts: TolerancePart[], runs: ToleranceRun[], values: number[]): { name: string; share: number; up: boolean }[] {
  const use = runs.map((r, k) => ({ dev: r.dev, v: values[k] })).filter((q) => Number.isFinite(q.v));
  const n = use.length;
  if (n < 10) return [];
  const mv = use.reduce((s, q) => s + q.v, 0) / n;
  const vv = use.reduce((s, q) => s + (q.v - mv) ** 2, 0);
  if (!(vv > 0)) return [];
  return parts
    .map((p, k) => {
      const md = use.reduce((s, q) => s + q.dev[k], 0) / n;
      let dd = 0;
      let dv = 0;
      for (const q of use) {
        dd += (q.dev[k] - md) ** 2;
        dv += (q.dev[k] - md) * (q.v - mv);
      }
      return { name: p.name, share: dd > 0 ? dv ** 2 / (dd * vv) : 0, up: dv > 0 };
    })
    .filter((p) => p.share > 9 / n)
    .sort((a, b) => b.share - a.share);
}

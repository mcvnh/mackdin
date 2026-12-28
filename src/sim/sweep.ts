/**
 * Parameter sweep: run the same analysis once per value of one part parameter and overlay the
 * results. Each run's vectors are renamed `name @ R1=2k`, so they plot as separate traces.
 */
import { produce } from "immer";
import type { Circuit, PartInstance } from "../model/types";
import type { ParamDef } from "../parts/types";
import { getDef } from "../parts/library";
import { eng, parseSpice } from "../model/units";
import type { SimResult, Vector } from "./engine";
import { interp } from "../results/data";

export const MAX_SWEEP = 12;
export const SWEEP_SEP = " @ ";

/** The ambient temperature, which belongs to no part, offered in a sweep as if it were one. */
export const TEMP_ID = "@temp";
export const TEMP_PART: PartInstance = { id: TEMP_ID, type: TEMP_ID, name: "Temperature", x: 0, y: 0, rot: 0, mirror: false, params: {} };
const TEMP_PARAM: ParamDef = { key: "temp", label: "Ambient", default: "27", unit: "°C" };

/** Parameters worth sweeping: numbers with a unit, and sliders (pot position, light level…). */
export const sweepableParams = (part: PartInstance): ParamDef[] => part.id === TEMP_ID ? [TEMP_PARAM] : getDef(part.type).params.filter((q) => !(part.type === "battery" && /^(V|rint)$/.test(q.key) && part.params.type !== "custom") && q.kind !== "select" && (q.kind === "range" || !!q.unit) && q.unit !== "°");

/** A SPICE-style number: 2200 -> "2.2k", 1e6 -> "1Meg", 1e-6 -> "1u". */
export const spiceNum = (v: number, digits = 3) => eng(v, "", digits).replace(/\s+/g, "").replace(/[µμ]/g, "u").replace(/M$/, "Meg");

/** Digits for computed sweep values: 2k ±0.1% must stay 1.998k and 2.002k, not three runs at 2k. */
const EXACT = 6;

/** Preferred values (E6), the ones a designer reaches for first. */
const E6 = [1, 1.5, 2.2, 3.3, 4.7, 6.8];

/** The E6 value nearest to v (on a log scale). */
export function nearestE6(v: number): number {
  const dec = 10 ** Math.floor(Math.log10(v));
  const cands = [...E6.map((m) => m * dec), 10 * dec];
  return cands.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
}

/** A small seeded random generator, so a Monte-Carlo sweep gives the same values every run. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/**
 * The values to try ("1k 2k, 4.7k"), at most MAX_SWEEP. Also understood:
 * - `log 10n..100n 5`: 5 values spaced evenly on a log scale; `lin 1k..10k 4` on a linear one
 * - `10k ±5%` (or `+-5%`): the nominal value and both tolerance limits
 * - `10k ±5% mc 8`: 8 values drawn at random within the tolerance (a Monte-Carlo run)
 * Bad numbers are dropped. `salt` tells two parts of the same value apart, so they don't draw alike.
 */
export function sweepValues(text: string, salt = 0): string[] {
  const t = text.trim();
  const range = /^(log|lin)\s+(\S+?)\s*\.\.\s*(\S+)\s+(\d+)$/i.exec(t);
  if (range) {
    const [a, b, n] = [parseSpice(range[2]), parseSpice(range[3]), Math.min(MAX_SWEEP, parseInt(range[4], 10))];
    if (!Number.isFinite(a) || !Number.isFinite(b) || !(n >= 2)) return [];
    const log = range[1].toLowerCase() === "log";
    if (log && !(a > 0 && b > 0)) return [];
    const at = (k: number) => (log ? a * (b / a) ** (k / (n - 1)) : a + ((b - a) * k) / (n - 1));
    const list = (digits: number) => Array.from({ length: n }, (_, k) => spiceNum(at(k), digits));
    // points on a log scale are arbitrary, so round ones read better, unless a narrow range would merge them
    const short = list(3);
    return log && new Set(short).size === n ? short : list(EXACT);
  }
  const tol = /^(\S+)\s*(?:±|\+-|\+\/-)\s*([\d.]+)\s*%(?:\s+mc\s+(\d+))?$/i.exec(t);
  if (tol) {
    const [v, pct] = [parseSpice(tol[1]), parseFloat(tol[2]) / 100];
    if (!Number.isFinite(v) || !(pct >= 0)) return [];
    if (tol[3]) {
      const n = Math.min(MAX_SWEEP, parseInt(tol[3], 10));
      const r = rng(Math.round(v * 1e15) ^ n ^ Math.imul(salt, 0x9e3779b1));
      return Array.from({ length: n }, () => spiceNum(v * (1 + pct * (2 * r() - 1)), EXACT));
    }
    return [spiceNum(v * (1 - pct), EXACT), tol[1], spiceNum(v * (1 + pct), EXACT)];
  }
  return t
    .split(/[\s,;]+/)
    .map((v) => v.trim())
    .filter((v) => v && !Number.isNaN(parseSpice(v)))
    .slice(0, MAX_SWEEP);
}

/** Most runs a sweep of several variables makes (every combination of their values). */
export const MAX_RUNS = 100;
/** Most variables one sweep combines: a difference amplifier's four resistors, and one more. */
export const MAX_DIMS = 5;

export interface SweepDim {
  part: PartInstance;
  param: ParamDef;
  values: string[];
  /** drawn at random: such variables are drawn together, one draw of each per run */
  random?: boolean;
}

/** "10k ±5% mc 8" */
export const isRandom = (values: string) => /%\s+mc\s+\d+\s*$/i.test(values);

function dimOf(c: Circuit, s: { part: string; param: string; values: string }, k = 0): SweepDim | null {
  const part = s.part === TEMP_ID ? TEMP_PART : c.parts.find((p) => p.id === s.part);
  const param = part && sweepableParams(part).find((q) => q.key === s.param);
  const values = sweepValues(s.values, k);
  if (!part || !param || values.length < 1) return null;
  return { part, param, values, ...(isRandom(s.values) ? { random: true } : {}) };
}

/**
 * What the circuit's sweep settings point at, or null when the sweep is off or incomplete. The
 * first variable is `part`/`param`/`values`; `dims` holds it and every further complete one.
 */
export function sweepTarget(c: Circuit): (SweepDim & { dims: SweepDim[] }) | null {
  const s = c.analysis.sweep;
  if (!s?.on || c.analysis.kind === "op") return null;
  const first = dimOf(c, s);
  if (!first) return null;
  const more = (s.more ?? []).map((m, k) => dimOf(c, m, k + 1)).filter((d): d is SweepDim => !!d && !(d.part.id === first.part.id && d.param.key === first.param.key));
  return { ...first, dims: [first, ...more] };
}

/**
 * Every combination of the variables' values, first variable slowest, at most MAX_RUNS: each is
 * the value per variable, in the same order as dims. Random variables don't combine with each other:
 * each run is one draw of all of them, as each board built has one of every part.
 */
export function sweepCombos(dims: SweepDim[]): string[][] {
  let out: string[][] = [[]];
  for (const axis of axesOf(dims))
    out = out.flatMap((pre) =>
      Array.from({ length: axis.length }, (_, k) => {
        const next = [...pre];
        for (const i of axis.dims) next[i] = dims[i].values[k % dims[i].values.length];
        return next;
      }),
    );
  return out.slice(0, MAX_RUNS);
}

/** What the runs step through: each variable by itself, and the random ones as one. */
function axesOf(dims: Pick<SweepDim, "values" | "random">[]): { dims: number[]; length: number }[] {
  const drawn = dims.flatMap((d, i) => (d.random ? [i] : []));
  return dims.flatMap((d, i) => {
    if (!d.random) return [{ dims: [i], length: d.values.length }];
    return i === drawn[0] ? [{ dims: drawn, length: Math.max(...drawn.map((k) => dims[k].values.length)) }] : [];
  });
}

/** How many runs the sweep settings make (before the MAX_RUNS cap). */
export const runCount = (dims: Pick<SweepDim, "values" | "random">[]) => axesOf(dims).reduce((n, a) => n * a.length, 1);

/** The circuit with the swept parameter set to one value. */
export const withValue = (c: Circuit, partId: string, key: string, value: string) =>
  produce(c, (d) => {
    if (partId === TEMP_ID) d.analysis.temp = value;
    const p = d.parts.find((q) => q.id === partId);
    if (p) p.params[key] = value;
  });

/** "R1=2.2kΩ", or "V1.amplitude=2V" when it isn't the part's main value. */
export const sweepLabel = (part: PartInstance, param: ParamDef, value: string) => {
  const unit = param.unit ?? "";
  if (part.id === TEMP_ID) return `T=${value}°C`;
  const shown = unit && !value.endsWith(unit) ? `${value}${unit}` : value;
  return `${part.name}${param.key === getDef(part.type).params[0]?.key ? "" : `.${param.label.toLowerCase()}`}=${shown}`;
};

/** Split a swept vector name into its base vector and the run label. */
export function splitSwept(name: string): { base: string; run?: string } {
  const k = name.indexOf(SWEEP_SEP);
  return k < 0 ? { base: name } : { base: name.slice(0, k), run: name.slice(k + SWEEP_SEP.length) };
}

/**
 * One result holding every run. All runs share the first run's x axis: AC and DC sweeps already
 * do; transient runs (whose time steps differ) are interpolated onto it.
 */
export function mergeRuns(runs: { label: string; r: SimResult }[]): SimResult {
  const first = runs[0].r;
  const x = first.x?.re ?? [];
  const vectors: Vector[] = [];
  for (const { label, r } of runs) {
    const rx = r.x?.re ?? [];
    const same = rx.length === x.length && rx.every((v, i) => v === x[i]);
    for (const v of r.vectors) {
      const resample = (ys: number[]) => (same ? ys : x.map((t) => interp(rx, ys, t)));
      vectors.push({ name: `${v.name}${SWEEP_SEP}${label}`, type: v.type, re: resample(v.re), ...(v.im ? { im: resample(v.im) } : {}) });
    }
  }
  return {
    ...first,
    plotName: `${first.plotName} · sweep of ${runs.length}`,
    vectors,
    warnings: [...new Set(runs.flatMap((q) => q.r.warnings))],
    ms: runs.reduce((t, q) => t + q.r.ms, 0),
    convergence: runs.map((q) => q.r.convergence && `${q.label}: ${q.r.convergence}`).find(Boolean),
  };
}

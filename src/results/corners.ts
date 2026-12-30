/** The worst case of a sweep: the lowest and the highest of each signal, and of any measurement, over its runs. */
import type { SimResult } from "../sim/engine";
import { splitSwept } from "../sim/sweep";
import { windowSlice, type CursorPair } from "./cursors";
import { numbersOf } from "./numbers";

/**
 * The worst case of each plotted signal across a sweep's runs (a corner sweep's answer): its lowest
 * and highest value, and the swing, each with the run it came from. Between the cursors when both
 * are placed. A frequency response gives its peak gain instead.
 */
export function cornerRows(
  r: SimResult,
  names: string[],
  window: [number, number] | null,
  db?: (n: string) => number[] | undefined,
): { base: string; runs: number; cols: { what: string; value: number; run: string }[] }[] {
  const x = r.x?.re ?? [];
  const [i0, i1] = windowSlice(x, window);
  const groups = new Map<string, { run: string; ys: number[] }[]>();
  for (const n of names) {
    const { base, run } = splitSwept(n);
    if (!run) continue;
    const v = r.vectors.find((q) => q.name === n);
    if (!v) continue;
    const ys = (r.complex ? (db?.(n) ?? []) : v.re).slice(i0, i1);
    groups.set(base, [...(groups.get(base) ?? []), { run, ys }]);
  }
  return [...groups].map(([base, rs]) => {
    const pick = (f: (ys: number[]) => number, better: (a: number, b: number) => boolean, what: string) => {
      let best = { what, value: NaN, run: "" };
      for (const { run, ys } of rs) {
        const val = f(ys);
        if (Number.isFinite(val) && (!Number.isFinite(best.value) || better(val, best.value))) best = { what, value: val, run };
      }
      return best;
    };
    const lo = (ys: number[]) => ys.reduce((a, b) => Math.min(a, b), Infinity);
    const hi = (ys: number[]) => ys.reduce((a, b) => Math.max(a, b), -Infinity);
    const cols = r.complex
      ? [pick(hi, (a, b) => a < b, "Lowest peak gain"), pick(hi, (a, b) => a > b, "Highest peak gain")]
      : [pick(lo, (a, b) => a < b, "Lowest"), pick(hi, (a, b) => a > b, "Highest"), pick((ys) => hi(ys) - lo(ys), (a, b) => a > b, "Widest swing")];
    return { base, runs: rs.length, cols };
  });
}

export interface Extremes {
  lo: { value: number; run: string };
  hi: { value: number; run: string };
  unit: string;
  /** runs that have this measurement at all: a filter may have no corner in some */
  runs: number;
}

/** Every measurement of each plotted signal, by its name, with the runs where it is lowest and highest. */
export function cornerNumbers(r: SimResult, names: string[], cursors: CursorPair): Map<string, Map<string, Extremes>> {
  const out = new Map<string, Map<string, Extremes>>();
  for (const n of names) {
    const { base, run } = splitSwept(n);
    const v = run && r.vectors.find((q) => q.name === n);
    if (!run || !v) continue;
    const all = out.get(base) ?? new Map<string, Extremes>();
    out.set(base, all);
    for (const { label, value, unit } of numbersOf(r.kind, v, r.x?.re, cursors)) {
      if (!Number.isFinite(value)) continue;
      const was = all.get(label);
      const here = { value, run };
      all.set(label, !was ? { lo: here, hi: here, unit, runs: 1 } : { lo: value < was.lo.value ? here : was.lo, hi: value > was.hi.value ? here : was.hi, unit, runs: was.runs + 1 });
    }
  }
  return out;
}

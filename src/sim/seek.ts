/** Finding the value of a part that brings a measurement to a target: the search itself, and the values one can buy. */

/** Factors within a decade: E12 for capacitors and inductors, E24 for resistors. */
const E24 = [1, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
const E12 = E24.filter((_, k) => k % 2 === 0);

/** The standard values on either side of v (one, when v is a standard value itself). */
export function standardValues(v: number, unit: string): number[] {
  const series = unit === "Ω" ? E24 : unit === "F" || unit === "H" ? E12 : null;
  if (!series || !(v > 0)) return [];
  const dec = 10 ** Math.floor(Math.log10(v) + 1e-9);
  const all = [series[series.length - 1] / 10, ...series, 10].map((m) => Number((m * dec).toPrecision(3)));
  const same = all.find((s) => Math.abs(s / v - 1) < 1e-3);
  return same ? [same] : [all.filter((s) => s < v).at(-1)!, all.find((s) => s > v)!];
}

/** Where to search: on a log scale around a value that can be any size, or straight between two limits. */
export interface Range {
  start: number;
  lo: number;
  hi: number;
  log: boolean;
}

/** A thousand times either way from the value now, or a slider's whole travel. Null for a value of 0 or a formula. */
export function rangeFor(now: number, limits: { kind?: string; min?: number; max?: number; unit?: string }): Range | null {
  if (limits.kind === "range" || limits.unit === "°C") {
    const [lo, hi] = limits.unit === "°C" ? [-55, 150] : [limits.min ?? 0, limits.max ?? 100];
    return { start: Number.isFinite(now) ? Math.min(hi, Math.max(lo, now)) : (lo + hi) / 2, lo, hi, log: false };
  }
  if (!Number.isFinite(now) || now === 0) return null;
  // a negative supply stays one
  const s = Math.sign(now);
  return { start: now, lo: s * Math.max(Math.abs(now) / 1000, limits.min ?? 0), hi: s * Math.min(Math.abs(now) * 1000, limits.max ?? Infinity), log: true };
}

export type Sought =
  | { found: true; value: number; got: number }
  /** `why`: no value reaches it; it jumps past it at `value`; it doesn't depend on the part; it was never there to measure */
  | { found: false; why: "never" | "jumps" | "same" | "none"; value: number; got: number };

/** Steps outward from the value now, each way. */
const STEPS = 12;

/**
 * The value nearest to the present one at which `measure` gives `want`: steps outward both ways until
 * two neighbours have it between them, then closes in on it. A value that can't be measured (NaN: no
 * corner in the range, no solution) parts its neighbours. `measure` may throw to stop the search.
 */
export async function seek(measure: (v: number) => Promise<number>, want: number, r: Range): Promise<Sought> {
  // the search runs along u, 0 at the value now
  const at = (u: number) => (r.log ? r.start * Math.exp(u) : r.start + u);
  const uOf = (v: number) => (r.log ? Math.log(v / r.start) : v - r.start);
  const seen: { u: number; y: number }[] = [];
  const read = async (u: number) => {
    const p = { u, y: await measure(at(u)) };
    if (Number.isFinite(p.y)) seen.push(p);
    return p;
  };
  const nearest = () => seen.reduce((a, b) => (Math.abs(b.y - want) < Math.abs(a.y - want) ? b : a));
  type P = { u: number; y: number };
  const between = (a: P, b: P) => Number.isFinite(a.y) && Number.isFinite(b.y) && (a.y - want) * (b.y - want) <= 0;

  const first = await read(0);
  let pair: [P, P] | null = null;
  const ends = [uOf(r.lo), uOf(r.hi)];
  const last = [first, first];
  for (let k = 1; k <= STEPS && !pair; k++)
    for (const s of [1, 0]) {
      const u = (ends[s] * k) / STEPS;
      if (Math.abs(u - last[s].u) < 1e-9) continue;
      const p = await read(u);
      if (between(last[s], p)) {
        pair = [last[s], p];
        break;
      }
      last[s] = p;
    }
  if (!seen.length) return { found: false, why: "none", value: r.start, got: NaN };
  const ys = seen.map((p) => p.y);
  const spread = Math.max(...ys) - Math.min(...ys);
  if (!pair) {
    const p = nearest();
    const same = seen.length > 2 && spread <= 1e-6 * Math.max(...ys.map(Math.abs), 1e-12);
    return { found: false, why: same ? "same" : "never", value: at(p.u), got: p.y };
  }

  let [a, b] = pair;
  const step = Math.abs(b.y - a.y);
  // near to the target itself: a step from microamperes to amperes says nothing about 10 µA
  const close = 1e-5 * (Math.abs(want) || step);
  const curve = (y: number) => Math.log(Math.abs(y));
  const fine = 1e-6 * (r.log ? 1 : r.hi - r.lo);
  for (let k = 0; k < 60 && Math.abs(b.u - a.u) > fine && Math.abs(nearest().y - want) > close; k++) {
    // where a straight line crosses it, kept off the ends; every third time the middle, which always gains
    // (on a log scale when they are decades apart, as a junction's currents are)
    const steep = a.y * b.y > 0 && a.y * want > 0 && Math.abs(curve(b.y) - curve(a.y)) > 2;
    const line = steep ? (curve(want) - curve(a.y)) / (curve(b.y) - curve(a.y)) : (want - a.y) / (b.y - a.y);
    const t = k % 3 === 2 ? 0.5 : Math.min(0.95, Math.max(0.05, line));
    const p = await read(a.u + t * (b.u - a.u));
    if (!Number.isFinite(p.y)) return { found: false, why: "never", value: at(nearest().u), got: nearest().y };
    if (between(a, p)) b = p;
    else a = p;
  }
  // the last two are the closest around it, though at a step an earlier one can read the same
  const p = Math.abs(a.y - want) < Math.abs(b.y - want) ? a : b;
  // the value has settled, but the measurement is still well off on both sides: a step
  if (Math.abs(p.y - want) > 0.01 * (Math.abs(want) || 2 * step) && Math.abs(b.y - a.y) > 0.05 * step) return { found: false, why: "jumps", value: at(p.u), got: p.y };
  return { found: true, value: at(p.u), got: p.y };
}

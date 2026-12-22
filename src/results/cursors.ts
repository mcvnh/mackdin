/** The plot cursors as a measuring window, and which of them still make sense for a new result. */
import type { SimResult } from "../sim/engine";

export interface CursorPair {
  a?: number;
  b?: number;
}

/** The window between both cursors, or null when it isn't one: a cursor missing, both at one place, or none of the run in it. */
export function cursorWindow(x: number[], c: CursorPair | undefined): [number, number] | null {
  if (c?.a == null || c.b == null || c.a === c.b || !x.length) return null;
  const [t0, t1] = [Math.min(c.a, c.b), Math.max(c.a, c.b)];
  const [x0, x1] = [Math.min(x[0], x[x.length - 1]), Math.max(x[0], x[x.length - 1])];
  return t0 < x1 && t1 > x0 ? [t0, t1] : null;
}

/** The samples in the window, as slice() bounds: at least two, or the whole run without a window. */
export function windowSlice(x: number[], w: [number, number] | null): [number, number] {
  if (!w) return [0, x.length];
  const first = x.findIndex((t) => t >= w[0]);
  const i0 = Math.max(0, first < 0 ? x.length - 2 : first);
  const k = x.findIndex((t) => t > w[1]);
  return [i0, k < 0 ? x.length : Math.max(i0 + 2, k)];
}

/**
 * The cursors to keep when a new result replaces the last one: none when the axis is another
 * quantity (5 V on a DC sweep is not 5 s), else those that lie in the new run.
 */
export function keepCursors(c: CursorPair, before: SimResult | null, now: SimResult): CursorPair {
  if (c.a == null && c.b == null) return c;
  const x = now.x?.re;
  if (!x?.length || (before && (before.kind !== now.kind || before.x?.name !== now.x?.name))) return {};
  // a cursor set from the run's end can be a rounding step past it
  const [lo, hi] = [Math.min(x[0], x[x.length - 1]), Math.max(x[0], x[x.length - 1])];
  const slack = 1e-6 * (hi - lo);
  const ok = (v?: number) => v != null && v >= lo - slack && v <= hi + slack;
  if (ok(c.a) === (c.a != null) && ok(c.b) === (c.b != null)) return c;
  return { ...(ok(c.a) ? { a: c.a } : {}), ...(ok(c.b) ? { b: c.b } : {}) };
}

/**
 * A run held to compare later ones with: its signals are drawn dashed behind the new ones, and its
 * measurements shown as "was". Signals are matched by the name they are shown by, because an edit
 * renumbers the nets.
 */
import type { SimResult, Vector } from "../sim/engine";
import { onGrid } from "../sim/tolerance";
import { alongPlot } from "./measured";

export interface HeldRun {
  kind: SimResult["kind"];
  /** what the x axis is: a DC sweep of another source isn't comparable */
  xName: string;
  x: number[];
  signals: Record<string, Vector>;
  /** measured on the bench, not simulated: the file it came from (measured.ts) */
  measured?: string;
  /** measured signals that came without a phase */
  noPhase?: string[];
  /** how far it was moved in time to lie on the run (s) */
  moved?: number;
}

export function hold(r: SimResult, labels: Record<string, string>): HeldRun | null {
  if (!r.x || r.x.re.length < 2) return null;
  const signals: Record<string, Vector> = {};
  for (const v of r.vectors) if (labels[v.name]) signals[labels[v.name]] = v;
  return { kind: r.kind, xName: r.x.name, x: r.x.re, signals };
}

/** The held signal of that name, when the result is the same kind of run. */
export const heldSignal = (h: HeldRun | null, r: SimResult, label: string): Vector | null => (h && h.kind === r.kind && h.xName === r.x?.name ? (h.signals[label] ?? null) : null);

/** Values of the held run at the new run's points; NaN where it didn't reach. */
export function heldOn(h: HeldRun, ys: number[], grid: number[]): number[] {
  const [lo, hi] = [h.x[0], h.x[h.x.length - 1]];
  const slack = 1e-6 * Math.abs(hi - lo);
  const down = hi < lo;
  const xs = down ? [...h.x].reverse() : h.x;
  const vals = down ? [...ys].reverse() : ys;
  const up = grid.length > 1 && grid[grid.length - 1] < grid[0] ? [...grid].reverse() : grid;
  // over frequency a line between two points is one on a log scale
  const log = (h.kind === "ac" || h.kind === "noise") && xs[0] > 0 && up[0] > 0;
  const out = onGrid(alongPlot(xs, log), vals, alongPlot(up, log));
  const placed = up === grid ? out : out.reverse();
  return placed.map((y, k) => (grid[k] >= Math.min(lo, hi) - slack && grid[k] <= Math.max(lo, hi) + slack ? y : NaN));
}

/** A phase moved by whole turns to be nearest the new one, taken together: 179.8° against −179.3° is 0.9° apart. */
export function sameTurn(held: number[], now: number[] | undefined): number[] {
  const off = (now ?? []).flatMap((v, k) => (Number.isFinite(v - held[k]) ? [v - held[k]] : [])).sort((a, b) => a - b);
  const turns = off.length ? Math.round(off[off.length >> 1] / 360) : 0;
  return turns ? held.map((v) => v + 360 * turns) : held;
}

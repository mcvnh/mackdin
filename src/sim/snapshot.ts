/**
 * Transient playback: the schematic shows a transient run's values at one moment, as live
 * simulation shows the operating point. Lamps glow, motors turn and current dots flow as they did
 * at that time, so a run can be watched instead of only read off the plot.
 */
import type { LiveOp } from "../store/store";
import type { NetlistResult } from "../model/netlist";
import type { Circuit } from "../model/types";
import { getDef } from "../parts/library";
import type { SimResult } from "./engine";

/**
 * Live values for a circuit from a lookup of result vectors by name (the operating point's one
 * value, or a transient run's value at some time).
 */
export function opFromValues(nl: NetlistResult, circuit: Circuit, names: string[], val: (name: string) => number | undefined): LiveOp {
  const nodeV: Record<string, number> = {};
  for (const n of names) {
    const m = /^v\((.+)\)$/.exec(n);
    const v = m ? val(n) : undefined;
    if (m && v !== undefined) nodeV[m[1]] = v;
  }
  const partI: Record<string, number> = {};
  for (const [id, vec] of nl.currents) {
    const v = val(vec);
    if (v !== undefined) partI[id] = v;
  }
  let pinI: Record<string, number[]> | undefined;
  if (nl.pinVectors.size) {
    pinI = {};
    for (const [id, vecs] of nl.pinVectors) pinI[id] = vecs.map((v) => (v ? (val(v) ?? NaN) : 0));
  }
  const partCh: Record<string, number[]> = {};
  for (const [id, vecs] of nl.channelVectors) partCh[id] = vecs.map((v) => val(v) ?? NaN);
  return { nodeV, partI, pinI, partCh, circuit, ok: true };
}

/** Index of the last sample at or before t (x ascending). */
function sampleAt(x: number[], t: number): number {
  let lo = 0;
  let hi = x.length - 1;
  if (t <= x[0]) return 0;
  if (t >= x[hi]) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (x[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * A transient run's values at time t, linearly interpolated between samples. Pin currents for the
 * current-flow view come from the run's pin sense sources when it has them; otherwise a two-pin
 * part's current gives both of its pins (in at one, out at the other).
 */
export function snapshotAt(r: SimResult, nl: NetlistResult, circuit: Circuit, t: number): LiveOp {
  const x = r.x?.re ?? [];
  const i = sampleAt(x, t);
  const j = Math.min(i + 1, x.length - 1);
  const f = j > i && x[j] > x[i] ? Math.min(1, Math.max(0, (t - x[i]) / (x[j] - x[i]))) : 0;
  const byName = new Map(r.vectors.map((v) => [v.name, v.re]));
  const val = (name: string) => {
    const v = byName.get(name);
    return v ? v[i] + (v[j] - v[i]) * f : undefined;
  };
  const op = opFromValues(nl, circuit, [...byName.keys()], val);
  // a run may measure only some parts' pins (a transient measures the heat-limited ones)
  const pinI: Record<string, number[]> = op.pinI ?? {};
  for (const p of circuit.parts) {
    const cur = op.partI[p.id];
    if (!pinI[p.id] && cur !== undefined && getDef(p.type).pins.length === 2) pinI[p.id] = [cur, -cur];
  }
  op.pinI = pinI;
  return op;
}

/** What a running simulation's samples say: averages for the schematic, waveforms for the scope, a stretch as a result. */
import type { NetlistResult } from "../model/netlist";
import type { LiveOp } from "../store/store";
import type { SimResult } from "./engine";
import type { Chunk, LiveRun } from "./liveRun";
import { opFromValues } from "./snapshot";

/** The chunks from t0 to t1 that belong to the circuit running at t1 (an edit starts a new one), oldest first. */
function stretch(run: LiveRun, t0: number, t1: number): Chunk[] {
  const out: Chunk[] = [];
  let nl: NetlistResult | null = null;
  for (let i = run.chunks.length - 1; i >= 0; i--) {
    const c = run.chunks[i];
    if (c.t[0] > t1) continue;
    nl ??= c.nl;
    if (c.nl !== nl || c.t[c.t.length - 1] < t0) break;
    out.unshift(c);
  }
  return out;
}

/**
 * Average value of every vector from t0 to t1, and the RMS value of those in `rms`. What the eye does with a
 * fast signal: a dimmed LED looks dim. Between two samples it is the value at t1.
 */
export function averages(run: LiveRun, t0: number, t1: number, rms: ReadonlySet<string> = new Set()): { values: Map<string, number>; chunk: Chunk } | null {
  const at = run.find(t1);
  if (!at) return null;
  const parts: { c: Chunk; from: number; w: number[] }[] = [];
  let total = 0;
  for (const c of stretch(run, t0, t1)) {
    let from = 0;
    while (from < c.t.length && c.t[from] <= t0) from++;
    const w: number[] = [];
    for (let k = from; k < c.t.length && c.t[k] <= t1; k++) {
      // each sample stands for the step that led to it
      const dt = c.t[k] - Math.max(t0, k > 0 ? c.t[k - 1] : t0);
      w.push(dt);
      total += dt;
    }
    if (w.length) parts.push({ c, from, w });
  }
  const values = new Map<string, number>();
  const { c, k } = at;
  if (!(total > 0)) {
    const n = Math.min(k + 1, c.t.length - 1);
    const f = n > k ? Math.min(1, Math.max(0, (t1 - c.t[k]) / (c.t[n] - c.t[k]))) : 0;
    for (const [name, i] of c.index) {
      const v = c.data[i][k] + f * (c.data[i][n] - c.data[i][k]);
      values.set(name, rms.has(name) ? Math.abs(v) : v);
    }
    return { values, chunk: c };
  }
  for (const [name, i] of c.index) {
    const sq = rms.has(name);
    let s = 0;
    for (const p of parts) {
      const d = p.c.index === c.index ? p.c.data[i] : p.c.data[p.c.index.get(name) ?? -1];
      if (!d) continue;
      for (let j = 0; j < p.w.length; j++) s += p.w[j] * (sq ? d[p.from + j] ** 2 : d[p.from + j]);
    }
    values.set(name, sq ? Math.sqrt(s / total) : s / total);
  }
  return { values, chunk: c };
}

/** Live values from t0 to t1, for the schematic. A lamp's current is its RMS value there: that is what lights it. */
export function liveValues(run: LiveRun, t0: number, t1: number, lamps = true): LiveOp | null {
  const at = run.find(t1);
  if (!at) return null;
  const rms = new Set<string>();
  if (lamps) for (const p of at.c.circuit.parts) if (p.type === "lamp") rms.add(at.c.nl.currents.get(p.id) ?? "");
  const a = averages(run, t0, t1, rms);
  return a && opFromValues(a.chunk.nl, a.chunk.circuit, [...a.values.keys()], (n) => a.values.get(n));
}

/** A stretch of the run in the form of a transient result, for the code that measures those. */
export function asResult(run: LiveRun, t0: number, t1: number, maxSamples = 8000): SimResult | null {
  let cs = stretch(run, t0, t1);
  if (!cs.length) return null;
  // the latest samples, when there are too many
  let n = 0;
  for (let i = cs.length - 1; i >= 0; i--) {
    n += cs[i].t.length;
    if (n > maxSamples && i > 0) {
      cs = cs.slice(i);
      break;
    }
  }
  const last = cs[cs.length - 1];
  const ranges = cs.map((c) => {
    let a = 0;
    while (a < c.t.length && c.t[a] < t0) a++;
    let b = c.t.length;
    while (b > a && c.t[b - 1] > t1) b--;
    return [a, b];
  });
  const join = (pick: (c: Chunk) => Float64Array | undefined) => {
    const out: number[] = [];
    cs.forEach((c, i) => {
      const d = pick(c);
      for (let k = ranges[i][0]; k < ranges[i][1]; k++) out.push(d ? d[k] : NaN);
    });
    return out;
  };
  const x = join((c) => c.t);
  if (x.length < 2) return null;
  return {
    ok: true,
    kind: "tran",
    plotName: "Running",
    complex: false,
    points: x.length,
    errors: [],
    warnings: [],
    ms: 0,
    x: { name: "time", type: "time", re: x },
    vectors: [...last.index.keys()].map((name) => ({ name, type: /^i\(/.test(name) ? "current" : "voltage", re: join((c) => c.data[c.index.get(name) ?? -1]) })),
  } as SimResult;
}

/** The name a vector had before an edit: automatic net names are given out afresh, so go by the pins on the net. */
function formerName(name: string, now: NetlistResult, was: NetlistResult): string | null {
  if (now === was) return name;
  const net = /^v\((n\d+)\)$/i.exec(name)?.[1].toLowerCase();
  if (!net) return name;
  for (const [id, nets] of now.nets.pinNets)
    for (let k = 0; k < nets.length; k++) {
      if (nets[k].toLowerCase() !== net) continue;
      const old = was.nets.pinNets.get(id)?.[k];
      if (old) return `v(${old.toLowerCase()})`;
    }
  return null;
}

/**
 * Waveforms from t0 to t1 for the scope, on one time axis. Where there are more samples than pixels, each
 * column gets its lowest and highest value, so a narrow spike never disappears.
 */
export function waveforms(run: LiveRun, names: string[], t0: number, t1: number, columns = 900): [number[], ...(number | null)[][]] {
  const cs = run.chunks.filter((c) => c.t[c.t.length - 1] >= t0 && c.t[0] <= t1);
  const now = cs.at(-1)?.nl;
  const x: number[] = [];
  const ys: (number | null)[][] = names.map(() => []);
  if (!now) return [x, ...ys];
  let total = 0;
  for (const c of cs) total += c.t.length;
  const thin = total > columns * 2;
  const width = (t1 - t0) / columns;
  // columns stay where they are as time moves on, or the trace would shimmer
  let col = -1;
  const lo = names.map(() => Infinity);
  const hi = names.map(() => -Infinity);
  // the lowest and highest in the order they came, so a slope stays a slope
  const loFirst = names.map(() => true);
  const flush = () => {
    if (col < 0) return;
    x.push((col + 0.25) * width, (col + 0.75) * width);
    names.forEach((_, j) => {
      const ok = lo[j] <= hi[j];
      const [p, q] = loFirst[j] ? [lo[j], hi[j]] : [hi[j], lo[j]];
      ys[j].push(ok ? p : null, ok ? q : null);
      lo[j] = Infinity;
      hi[j] = -Infinity;
    });
  };
  for (const c of cs) {
    const data = names.map((n) => {
      const f = formerName(n, now, c.nl);
      return f === null ? undefined : c.data[c.index.get(f) ?? -1];
    });
    for (let k = 0; k < c.t.length; k++) {
      const t = c.t[k];
      if (t < t0 || t > t1) continue;
      if (!thin) {
        x.push(t);
        data.forEach((d, j) => ys[j].push(d ? d[k] : null));
        continue;
      }
      const at = Math.floor(t / width);
      if (at !== col) {
        flush();
        col = at;
      }
      data.forEach((d, j) => {
        if (!d) return;
        if (d[k] < lo[j]) {
          lo[j] = d[k];
          loFirst[j] = false;
        }
        if (d[k] > hi[j]) {
          hi[j] = d[k];
          loFirst[j] = true;
        }
      });
    }
  }
  if (thin) flush();
  return [x, ...ys];
}

/**
 * Data measured on the bench, read from the CSV an oscilloscope or a network analyser saves, and made
 * into a held run (held.ts) to compare the simulation with. Read in the browser and kept in memory only.
 */
import type { SimResult, Vector } from "../sim/engine";
import { onGrid } from "../sim/tolerance";
import type { HeldRun } from "./held";

export interface Column {
  head: string;
  /** what the heading says the numbers are in, without its prefix: s, Hz, V, A, dB, °; "" when it doesn't */
  unit: string;
  /** what makes them that unit: 0.001 for a column in ms */
  scale: number;
  values: number[];
}

/** How a column is read: a plain value (a gain as a ratio, in AC), decibels, degrees. */
export type Reading = "value" | "dB" | "deg";

/** Which signal a column was measured on, and how to read it. */
export interface Use {
  col: number;
  signal: string;
  as: Reading;
  /** besides the column's own scale: 10 for a ×10 probe the instrument wasn't told about */
  times: number;
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
/** Points kept: far more than a plot shows, and still quick to measure. */
export const MOST_POINTS = 50_000;

function cells(line: string, by: string): string[] {
  if (by === " ") return line.trim().split(/\s+/);
  if (!line.includes('"')) return line.split(by).map((c) => c.trim());
  const out: string[] = [""];
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') out[out.length - 1] += line[i++];
      else quoted = !quoted;
    } else if (ch === by && !quoted) out.push("");
    else out[out.length - 1] += ch;
  }
  return out.map((c) => c.trim());
}

const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, "μ": 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };

/** The unit a heading names: "Time (ms)", "Channel A [mV]", "Second", "CH1 Volt", "Phase (deg)". */
export function headUnit(head: string): { unit: string; scale: number } {
  const named = [...head.matchAll(/[([]([^()[\]]*)[)\]]/g)].map((m) => m[1].trim());
  for (const u of [...named.reverse(), head.trim().split(/\s+/).at(-1) ?? ""]) {
    if (/^db[a-z]*$/i.test(u)) return { unit: "dB", scale: 1 };
    if (/^(deg|degrees?|°)$/i.test(u)) return { unit: "°", scale: 1 };
    if (/^rad(ians?)?$/i.test(u)) return { unit: "°", scale: 180 / Math.PI };
    const m = /^([pnuµμmkKMG]?)(s|sec|Hz|hz|HZ|V|A)$/.exec(u);
    if (m) return { unit: /^s/.test(m[2]) ? "s" : /^h/i.test(m[2]) ? "Hz" : m[2], scale: PREFIX[m[1]] ?? 1 };
    const word = /^(seconds?|volts?|amps?|amperes?|hertz)$/i.exec(u)?.[1][0].toLowerCase();
    if (word) return { unit: { s: "s", v: "V", a: "A", h: "Hz" }[word]!, scale: 1 };
  }
  return { unit: "", scale: 1 };
}

/** The table in a file, whatever stands before it, or what is wrong with the file. */
export function readTable(text: string): Column[] | string {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/).filter((l) => l.trim());
  let best: { by: string; comma: boolean; cols: number[]; rows: number } | null = null;
  // a semicolon or a tab parts the cells wherever there is one: the commas are then decimal ones
  for (const by of [";", "\t", ",", " "]) {
    const comma = by !== "," && lines.some((l) => cells(l, by).some((c) => /^[+-]?\d*,\d+(e[+-]?\d+)?$/i.test(c)));
    const count: number[] = [];
    for (const l of lines) cells(l, by).forEach((c, k) => NUMBER.test(comma ? c.replace(",", ".") : c) && (count[k] = (count[k] ?? 0) + 1));
    const most = count.reduce((a, b) => Math.max(a, b ?? 0), 0);
    // a column of settings beside the data has a few numbers only
    const cols = count.flatMap((c, k) => (c >= 0.5 * most && c >= 2 ? [k] : []));
    if (cols.length >= 2 && (!best || most > best.rows)) best = { by, comma, cols, rows: most };
  }
  if (!best) return "There is no table of numbers in this file: it needs a column of times or frequencies, and one of readings beside it.";
  const { by, comma, cols } = best;
  const read = (c: string | undefined) => {
    const s = comma ? (c ?? "").replace(",", ".") : (c ?? "");
    return NUMBER.test(s) ? Number(s) : NaN;
  };
  const split = lines.map((l) => cells(l, by));
  const isData = split.map((r) => cols.filter((c) => Number.isFinite(read(r[c]))).length >= 2 && Number.isFinite(read(r[cols[0]])));
  const first = isData.indexOf(true);
  const rows = split.filter((_, k) => isData[k]);
  // a heading can take two lines: the channel, then its unit
  const above = split.slice(0, first);
  const heads = above.filter((r, k) => k === above.length - 1 || !r[0].startsWith("#")).slice(-2);
  // Rigol: the first column counts the samples, and two more headings say when they start and how far apart they are
  const counts = split.slice(0, first).findIndex((r) => r.some((c) => /^start$/i.test(c)) && r.some((c) => /^increment$/i.test(c)));
  let clock: { start: number; step: number } | null = null;
  if (counts >= 0) {
    const under = split[counts + 1] ?? [];
    const at = (name: RegExp) => read(under[split[counts].findIndex((c) => name.test(c))]);
    const [start, step] = [at(/^start$/i), at(/^increment$/i)];
    if (Number.isFinite(start) && step > 0) clock = { start, step };
  }
  return cols.map((c, k) => {
    const head = heads.map((r) => (r[c] ?? "").replace(/^#\s*/, "")).filter((h) => h && !Number.isFinite(read(h))).join(" ");
    const values = rows.map((r) => read(r[c]));
    if (k === 0 && clock) return { head: "Time", unit: "s", scale: 1, values: values.map((v) => clock.start + v * clock.step) };
    return { head, ...headUnit(head), values };
  });
}

/** The column that is the x axis of such a run. */
export function guessX(cols: Column[], kind: SimResult["kind"]): number {
  const unit = kind === "tran" ? "s" : kind === "ac" || kind === "noise" ? "Hz" : "";
  const k = unit ? cols.findIndex((c) => c.unit === unit || (unit === "s" ? /^time\b/i : /^freq/i).test(c.head)) : 0;
  return Math.max(0, k);
}

/** Which signals the other columns most likely are: by name, else in the order both are listed. */
export function guessUses(cols: Column[], x: number, kind: SimResult["kind"], signals: string[]): Use[] {
  const ac = kind === "ac";
  const rest = cols.map((_, k) => k).filter((k) => k !== x);
  const as = (c: Column): Reading | null =>
    !ac ? (c.unit === "dB" || c.unit === "°" ? null : "value") : /\b(real|imag)/i.test(c.head) ? null : c.unit === "°" || /phase/i.test(c.head) ? "deg" : c.unit === "dB" ? "dB" : "value";
  const named = (c: Column) => {
    const h = c.head.toLowerCase();
    return [...signals].sort((a, b) => b.length - a.length).find((s) => h === s.toLowerCase() || [" ", "(", "["].some((e) => h.startsWith(s.toLowerCase() + e)) || h.includes(`(${s.toLowerCase()})`));
  };
  const taken = new Set<string>();
  // a file that names our signals is matched by the names alone: its other columns are other nets
  const byName = rest.some((k) => as(cols[k]) && named(cols[k]));
  let last = "";
  return rest.flatMap((col) => {
    const how = as(cols[col]);
    if (!how) return [];
    const signal = byName ? (named(cols[col]) ?? "") : how === "deg" ? last : (signals.find((s) => !taken.has(s)) ?? "");
    if (!signal || (how !== "deg" && taken.has(signal))) return [];
    if (how !== "deg") taken.add((last = signal));
    return [{ col, signal, as: how, times: 1 }];
  });
}

/** The measured columns as a held run of this kind, or what stands in the way. */
export function heldFrom(cols: Column[], x: number, uses: Use[], r: SimResult, labels: Record<string, string>, shift: number, file: string): HeldRun | string {
  if (!r.x) return "Run an analysis first.";
  const values = uses.filter((u) => u.as !== "deg");
  if (!values.length) return uses.length ? "A phase needs the gain it belongs to: choose that column too." : "Choose the signal that a column was measured on.";
  if (new Set(values.map((u) => u.signal)).size < values.length) return "Two columns are for the same signal.";
  const used = [cols[x], ...uses.map((u) => cols[u.col])];
  const xs = cols[x].values.map((v) => v * cols[x].scale + shift);
  let rows = xs.map((_, k) => k).filter((k) => used.every((c) => Number.isFinite(c.values[k])) && (r.kind !== "ac" || xs[k] > 0));
  rows.sort((a, b) => xs[a] - xs[b]);
  rows = rows.filter((k, i) => i === 0 || xs[k] > xs[rows[i - 1]]);
  if (rows.length < 2) return "That column doesn't go up from row to row, so it can't be the x axis.";
  const every = Math.ceil(rows.length / MOST_POINTS);
  if (every > 1) rows = rows.filter((_, i) => i % every === 0);
  const signals: Record<string, Vector> = {};
  const noPhase: string[] = [];
  for (const u of values) {
    const like = r.vectors.find((v) => labels[v.name] === u.signal);
    if (!like) return `This run has no ${u.signal}.`;
    const c = cols[u.col];
    const own = rows.map((k) => (u.as === "dB" ? u.times * 10 ** (c.values[k] / 20) : c.values[k] * c.scale * u.times));
    if (!r.complex) {
      signals[u.signal] = { name: like.name, type: like.type, re: own };
      continue;
    }
    const p = uses.find((q) => q.as === "deg" && q.signal === u.signal);
    if (!p) noPhase.push(u.signal);
    const turn = rows.map((k) => (p ? (cols[p.col].values[k] * cols[p.col].scale * Math.PI) / 180 : 0));
    signals[u.signal] = { name: like.name, type: like.type, re: own.map((m, i) => m * Math.cos(turn[i])), im: own.map((m, i) => m * Math.sin(turn[i])) };
  }
  return { kind: r.kind, xName: r.x.name, x: rows.map((k) => xs[k]), signals, measured: file, noPhase };
}

/**
 * How far to move a measured wave in time so that it lies on the simulated one: an oscilloscope counts
 * from its trigger, a run from 0. Compares their shapes, so another offset or gain doesn't matter.
 * Null when one of them has no shape to go by.
 */
export function lineUp(t: number[], y: number[], simT: number[], simY: number[]): number | null {
  const [a0, a1, b0, b1] = [t[0], t[t.length - 1], simT[0], simT[simT.length - 1]];
  const [spanA, spanB] = [a1 - a0, b1 - b0];
  if (!(spanA > 0) || !(spanB > 0)) return null;
  const least = 0.5 * Math.min(spanA, spanB);
  const alike = (shift: number, points = 600): number => {
    const from = Math.max(a0 + shift, b0);
    const to = Math.min(a1 + shift, b1);
    if (to - from < least * (1 - 1e-9)) return -Infinity;
    const grid = Array.from({ length: points }, (_, k) => from + ((to - from) * (k + 0.5)) / points);
    const p = onGrid(t, y, grid.map((v) => v - shift));
    const q = onGrid(simT, simY, grid);
    const mean = (v: number[]) => v.reduce((s, w) => s + w, 0) / points;
    const [mp, mq] = [mean(p), mean(q)];
    let [pq, pp, qq] = [0, 0, 0];
    for (let k = 0; k < points; k++) {
      pq += (p[k] - mp) * (q[k] - mq);
      pp += (p[k] - mp) ** 2;
      qq += (q[k] - mq) ** 2;
    }
    return pp > 0 && qq > 0 ? pq / Math.sqrt(pp * qq) : -Infinity;
  };
  const lo = b0 + least - a1;
  const hi = b1 - least - a0;
  const n = 1500;
  const step = (hi - lo) / n;
  const c = Array.from({ length: n + 1 }, (_, k) => alike(lo + k * step));
  const top = c.reduce((p, q) => Math.max(p, q), -Infinity);
  if (!(top > 0.3)) return null;
  // a repeating wave fits a whole cycle on as well as here: of the peaks that are as good, the one that moves it least
  const peaks = c.flatMap((v, k) => (v >= top - 0.01 && v >= (c[k - 1] ?? -Infinity) && v >= (c[k + 1] ?? -Infinity) ? [lo + k * step] : []));
  // … counted from the two starting together, unless they already share a stretch
  const now = Math.min(a1, b1) - Math.max(a0, b0) >= least ? 0 : b0 - a0;
  let at = peaks.reduce((p, q) => (Math.abs(q - now) < Math.abs(p - now) ? q : p));
  for (let d = step / 2; d > step / 500; d /= 2) at = [at, at - d, at + d].map((s) => [alike(s, 2000), s]).reduce((p, q) => (q[0] > p[0] ? q : p))[1];
  return at;
}

/** How far the simulation is from the measurement: the RMS of the difference, or the most decibels and where. */
export function apart(x: number[], sim: number[], h: { x: number[]; y: number[] }, db: boolean): { value: number; at?: number } | null {
  const ks = x.map((_, k) => k).filter((k) => x[k] >= h.x[0] && x[k] <= h.x[h.x.length - 1] && Number.isFinite(sim[k]));
  if (ks.length < 2) return null;
  const y = onGrid(h.x, h.y, ks.map((k) => x[k]));
  const d = ks.map((k, i) => sim[k] - y[i]);
  if (db) {
    const i = d.reduce((m, v, j) => (Math.abs(v) > Math.abs(d[m]) ? j : m), 0);
    return { value: d[i], at: x[ks[i]] };
  }
  let sum = 0;
  for (let i = 1; i < ks.length; i++) sum += ((d[i] ** 2 + d[i - 1] ** 2) / 2) * (x[ks[i]] - x[ks[i - 1]]);
  return { value: Math.sqrt(sum / (x[ks[ks.length - 1]] - x[ks[0]])) };
}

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

/** A file's table: its columns, and what was made of the rows. */
export interface Table {
  cols: Column[];
  /** rows among the data that couldn't be read, and are left out */
  skipped: number;
  /** the runs of a stepped export, by the rows they are in; one for an ordinary file */
  runs: { name: string; from: number; to: number }[];
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
/** What instruments write where they have no reading. */
const NOTHING = /^([+-]?(nan|inf(inity)?|1\.#(inf|ind|qnan)\d*|∞)|-+|\*+|n\/?a|null)?$/i;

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

const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, "μ": 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, pico: 1e-12, nano: 1e-9, micro: 1e-6, milli: 1e-3, kilo: 1e3, mega: 1e6, giga: 1e9 };

/** One unit, as headings write it, or null. */
function unitNamed(u: string): { unit: string; scale: number } | null {
  if (/^db[a-zµ]*$/i.test(u)) return { unit: "dB", scale: 1 };
  if (/^(deg|degrees?|°)$/i.test(u)) return { unit: "°", scale: 1 };
  if (/^rad(ians?)?$/i.test(u)) return { unit: "°", scale: 180 / Math.PI };
  // a noise density: nV/√Hz, nV/rtHz, V/sqrt(Hz), V/Hz^0.5
  const d = /^([pnuµμmk]?)([VA])\s*\/\s*(√\s*\(?hz\)?|rt\s*\(?hz\)?|sqrt\s*\(?hz\)?|hz\^\(?(0?\.5|1\/2)\)?)$/i.exec(u);
  if (d) return { unit: `${d[2].toUpperCase()}/√Hz`, scale: PREFIX[d[1]] ?? 1 };
  const m = /^([pnuµμmkKMG]?)(s|sec|Hz|hz|HZ|V|A)(rms|pp|pk|p-p|dc|ac)?$/.exec(u);
  if (m && !(m[3] && /^(s|sec|hz)$/i.test(m[2]))) return { unit: /^s/.test(m[2]) ? "s" : /^h/i.test(m[2]) ? "Hz" : m[2], scale: PREFIX[m[1]] ?? 1 };
  const w = /^(pico|nano|micro|milli|kilo|mega|giga)?(seconds?|volts?|amps?|amperes?|hertz)$/i.exec(u);
  if (w) return { unit: { s: "s", v: "V", a: "A", h: "Hz" }[w[2][0].toLowerCase()]!, scale: PREFIX[w[1]?.toLowerCase()] ?? 1 };
  return null;
}

/** The unit a heading names: "Time (ms)", "Channel A [mV]", "U/mV", "Time_ms", "Second", "CH1 Volt", "Phase (deg)". */
export function headUnit(head: string): { unit: string; scale: number } {
  const h = head.trim();
  // sqrt(Hz) has brackets of its own
  const named = [...h.matchAll(/[([]((?:[^()[\]]|\([^()]*\))*)[)\]]/g)].map((m) => m[1].trim()).reverse();
  for (const u of [...named, h.split(/\s+/).at(-1) ?? "", h, /\/\s*([^/]+)$/.exec(h)?.[1] ?? "", /_([^_]+)$/.exec(h)?.[1] ?? ""]) {
    const got = unitNamed(u);
    if (got) return got;
  }
  return { unit: "", scale: 1 };
}

/** LTspice writes a gain and its phase in one cell: "(-3.01e+00dB,-4.5e+01°)", or a complex number "1.0e+00,-2.0e-01". */
function partPairs(lines: string[]): string[] {
  const R = String.raw`[+-]?\d+(?:\.\d*)?(?:e[+-]?\d+)?`;
  const polar = new RegExp(String.raw`\(\s*(${R})\s*dB\s*,\s*(${R})[^\d,()\t]*\)`, "gi");
  const plain = new RegExp(String.raw`\t(${R}),(${R})(?=\t|$)`, "gi");
  const at = lines.findIndex((l) => l.includes("\t") && (l.search(polar) >= 0 || /^freq/i.test(lines[0] ?? "") && l.search(plain) >= 0));
  if (at < 1) return lines;
  const deg = (re: number, im: number) => (Math.atan2(im, re) * 180) / Math.PI;
  return lines.map((l, k) =>
    k === at - 1 || (k < at && /^freq/i.test(l))
      ? l.split("\t").flatMap((h, c) => (c ? [`${h.trim()} (dB)`, `${h.trim()} phase (deg)`] : [h])).join("\t")
      : l.replace(polar, "$1\t$2").replace(plain, (_, re: string, im: string) => `\t${20 * Math.log10(Math.hypot(+re, +im) || 1e-30)}\t${deg(+re, +im)}`),
  );
}

const THOUSANDS = /^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/;

/** The table in a file, whatever stands before it, or what is wrong with the file. */
export function readTable(text: string): Table | string {
  const lines = partPairs(text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/).filter((l) => l.trim()));
  // readings only, with the clock in the heading: "CH1V,CH2V,t0 =-6.0e-04, tInc =1.0e-06"
  const says = (name: string) => Number(new RegExp(String.raw`\b${name}\s*=\s*([+-]?[\d.]+(?:e[+-]?\d+)?)`, "i").exec(lines.slice(0, 5).join("\n"))?.[1] ?? NaN);
  const told = says("tInc") > 0 && Number.isFinite(says("t0")) ? { start: says("t0"), step: says("tInc") } : null;
  const least = told ? 1 : 2;
  let best: { by: string; comma: boolean; cols: number[]; rows: number } | null = null;
  // a semicolon or a tab parts the cells wherever there is one: the commas are then decimal ones
  for (const by of told ? [",", ";", "\t"] : [";", "\t", ",", " "]) {
    const all = lines.flatMap((l) => cells(l, by));
    // … unless the points are, and the commas part thousands
    const comma = by !== "," && all.some((c) => /^[+-]?\d*,\d+(e[+-]?\d+)?$/i.test(c)) && !all.some((c) => /^[+-]?\d*\.\d+(e[+-]?\d+)?$/i.test(c));
    const count: number[] = [];
    for (const l of lines) cells(l, by).forEach((c, k) => NUMBER.test(comma ? c.replace(",", ".") : THOUSANDS.test(c) ? c.replaceAll(",", "") : c) && (count[k] = (count[k] ?? 0) + 1));
    const most = count.reduce((a, b) => Math.max(a, b ?? 0), 0);
    // a column of settings beside the data has a few numbers only
    const cols = count.flatMap((c, k) => (c >= 0.5 * most && c >= 2 ? [k] : []));
    if (cols.length >= least && (!best || most > best.rows)) best = { by, comma, cols, rows: most };
  }
  if (!best) return "There is no table of numbers in this file: it needs a column of times or frequencies, and one of readings beside it.";
  const { by, comma, cols } = best;
  const read = (c: string | undefined) => {
    const s = comma ? (c ?? "").replace(",", ".") : THOUSANDS.test(c ?? "") ? c!.replaceAll(",", "") : (c ?? "");
    return NUMBER.test(s) ? Number(s) : NaN;
  };
  const split = lines.map((l) => cells(l, by));
  const whole = split.map((r) => cols.filter((c) => Number.isFinite(read(r[c]))).length >= least && Number.isFinite(read(r[cols[0]])));
  const first = whole.indexOf(true);
  const last = whole.lastIndexOf(true);
  const rows: string[][] = [];
  const steps: { name: string; from: number }[] = [];
  let skipped = 0;
  for (let k = first; k <= last; k++) {
    const r = split[k];
    const step = /^step information:?\s*(.*?)\s*(\([^()]*\))?$/i.exec(lines[k].trim());
    if (step) steps.push({ name: step[1], from: rows.length });
    // a moment without a reading is a gap in the data, not a row that can't be read
    else if (whole[k] || (r.length > cols[0] && Number.isFinite(read(r[cols[0]])) && cols.every((c) => Number.isFinite(read(r[c])) || NOTHING.test(r[c] ?? "")))) rows.push(r);
    else skipped++;
  }
  const before = lines.slice(0, first).reduce((at, l, k) => (/^step information/i.test(l) ? k : at), -1);
  if (before >= 0) steps.unshift({ name: /^step information:?\s*(.*?)\s*(\([^()]*\))?$/i.exec(lines[before].trim())![1], from: 0 });
  // a heading can take two lines: the channel, then its unit
  const above = split.slice(0, first).filter((_, k) => k !== before);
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
  const out: Column[] = cols.map((c, k) => {
    const head = heads.map((r) => (r[c] ?? "").replace(/^#\s*(?=\S)/, "")).filter((h) => h && !Number.isFinite(read(h))).join(" ");
    const values = rows.map((r) => read(r[c]));
    if (k === 0 && clock) return { head: "Time", unit: "s", scale: 1, values: values.map((v) => clock.start + v * clock.step) };
    return { head, ...headUnit(head), values };
  });
  if (told && !out.some((c) => c.unit === "s")) out.unshift({ head: "Time", unit: "s", scale: 1, values: rows.map((_, k) => told.start + k * told.step) });
  const runs = (steps.length > 1 ? steps : [{ name: "", from: 0 }]).map((q, k, all) => ({ ...q, to: all[k + 1]?.from ?? rows.length })).filter((q) => q.to - q.from > 1);
  return { cols: out, skipped, runs };
}

/** One run's rows of the columns. */
export const rowsOf = (cols: Column[], run: { from: number; to: number }): Column[] => (run.from === 0 && run.to === cols[0].values.length ? cols : cols.map((c) => ({ ...c, values: c.values.slice(run.from, run.to) })));

/** A column that only counts the rows. */
const isCount = (c: Column) => /^(#|no\.?|n|nr\.?|index|samples?|points?|sequence)$/i.test(c.head.trim()) || (!c.unit && c.values.length > 2 && (c.values[0] === 0 || c.values[0] === 1) && c.values.every((v, k) => k === 0 || v === c.values[k - 1] + 1));

/** The column that is the x axis of such a run. */
export function guessX(cols: Column[], kind: SimResult["kind"]): number {
  const unit = kind === "tran" ? "s" : kind === "ac" || kind === "noise" ? "Hz" : "";
  const k = unit ? cols.findIndex((c) => c.unit === unit || (unit === "s" ? /^(time|zeit|t)\b/i : /^freq/i).test(c.head)) : 0;
  if (k >= 0) return k;
  // unnamed: the first one that keeps going one way, and isn't the row's number
  const runs = (c: Column) => c.values.length > 1 && c.values.every((v, i) => i === 0 || v > c.values[i - 1]);
  const other = cols.findIndex((c) => runs(c) && !isCount(c));
  return other >= 0 ? other : 0;
}

/** Which signals the other columns most likely are: by name, else in the order both are listed. */
export function guessUses(cols: Column[], x: number, kind: SimResult["kind"], signals: string[]): Use[] {
  const ac = kind === "ac";
  const as = (c: Column): Reading | null =>
    !ac ? (c.unit === "dB" || c.unit === "°" ? null : "value") : /\b(real|imag)/i.test(c.head) ? null : c.unit === "°" || /phase/i.test(c.head) ? "deg" : c.unit === "dB" ? "dB" : "value";
  let rest = cols.map((_, k) => k).filter((k) => k !== x && as(cols[k]) && !isCount(cols[k]));
  const named = (c: Column) => {
    const h = c.head.toLowerCase();
    return [...signals].sort((a, b) => b.length - a.length).find((s) => h === s.toLowerCase() || [" ", "(", "["].some((e) => h.startsWith(s.toLowerCase() + e)) || h.includes(`(${s.toLowerCase()})`));
  };
  const taken = new Set<string>();
  // a file that names our signals is matched by the names alone: its other columns are other nets
  const byName = rest.some((k) => named(cols[k]));
  // beside a gain in dB, a plain column is what the generator was set to
  if (ac && !byName && rest.some((k) => as(cols[k]) === "dB")) rest = rest.filter((k) => as(cols[k]) !== "value");
  const gains = rest.filter((k) => as(cols[k]) !== "deg");
  const isOut = (s: string) => /\bv?out/i.test(s);
  const isIn = (s: string) => /^v?in\b/i.test(s);
  const flat = (c: Column) => ac && c.unit === "dB" && c.values.every((v) => !(Math.abs(v) > 0.5));
  // an analyser's reference channel: 0 dB all along, beside a channel that isn't
  const refs = new Set(gains.length > 1 && gains.some((k) => !flat(cols[k])) ? gains.filter((k) => flat(cols[k])) : []);
  // one trace alone is the output's
  const list = gains.length - refs.size === 1 || refs.size ? [...signals].sort((a, b) => Number(isOut(b)) - Number(isOut(a)) || Number(isIn(a)) - Number(isIn(b))) : signals;
  let last = "";
  return rest.flatMap((col) => {
    const how = as(cols[col])!;
    const free = (s: string) => !taken.has(s);
    const signal = byName ? (named(cols[col]) ?? "") : how === "deg" ? last : ((refs.has(col) ? signals.find((s) => isIn(s) && free(s)) : list.find(free)) ?? "");
    if (how !== "deg") last = signal && !taken.has(signal) ? signal : "";
    if (!signal || (how !== "deg" && taken.has(signal))) return [];
    if (how !== "deg") taken.add(signal);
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
  const overFrequency = r.kind === "ac" || r.kind === "noise";
  const known = xs.map((_, k) => k).filter((k) => Number.isFinite(xs[k]) && (!overFrequency || xs[k] > 0));
  // sorting would make an x axis of anything, a voltage that goes up and down too
  let [up, down] = [0, 0];
  known.forEach((k, i) => i && (xs[k] > xs[known[i - 1]] ? up++ : xs[k] < xs[known[i - 1]] && down++));
  if (known.length >= 10 && Math.min(up, down) > 0.2 * known.length) return `${cols[x].head || `Column ${x + 1}`} goes up and down, so it can't be the x axis. If the file has no column of ${overFrequency ? "frequencies" : "times"}, save it with one.`;
  const complete = (k: number) => used.every((c) => Number.isFinite(c.values[k]));
  let rows = known.filter(complete);
  rows.sort((a, b) => xs[a] - xs[b]);
  rows = rows.filter((k, i) => i === 0 || xs[k] > xs[rows[i - 1]]);
  if (rows.length < 2) return "That column doesn't go up from row to row, so it can't be the x axis.";
  // a stretch without readings stays a gap: a line across it would be compared as if it were measured
  if (!overFrequency) {
    const [from, to] = [xs[rows[0]], xs[rows[rows.length - 1]]];
    const holes: number[] = [];
    let run: number[] = [];
    for (const k of [...known, -1]) {
      if (k >= 0 && !complete(k)) {
        run.push(k);
        continue;
      }
      if (run.length > 2) holes.push(...[run[0], run[run.length - 1]].filter((q) => xs[q] > from && xs[q] < to));
      run = [];
    }
    if (holes.length) rows = [...rows, ...holes].sort((a, b) => xs[a] - xs[b]).filter((k, i, all) => i === 0 || xs[k] > xs[all[i - 1]]);
  }
  const signals: Record<string, Vector> = {};
  const noPhase: string[] = [];
  for (const u of values) {
    const like = r.vectors.find((v) => labels[v.name] === u.signal);
    if (!like) return `This run has no ${u.signal}.`;
    const c = cols[u.col];
    const own = rows.map((k) => (!complete(k) ? NaN : u.as === "dB" ? u.times * 10 ** (c.values[k] / 20) : c.values[k] * c.scale * u.times));
    if (!r.complex) {
      signals[u.signal] = { name: like.name, type: like.type, re: own };
      continue;
    }
    const p = uses.find((q) => q.as === "deg" && q.signal === u.signal);
    if (!p) noPhase.push(u.signal);
    const turn = rows.map((k) => (p ? (cols[p.col].values[k] * cols[p.col].scale * Math.PI) / 180 : 0));
    signals[u.signal] = { name: like.name, type: like.type, re: own.map((m, i) => m * Math.cos(turn[i])), im: own.map((m, i) => m * Math.sin(turn[i])) };
  }
  return { kind: r.kind, xName: r.x.name, x: rows.map((k) => xs[k]), signals, measured: file, noPhase, ...(shift ? { moved: shift } : {}) };
}

/** The mean of a wave between two moments, whatever its samples' spacing; NaN over a gap. */
function meanOf(t: number[], y: number[]): (from: number, to: number) => number {
  const area = new Float64Array(t.length);
  const known = new Float64Array(t.length);
  for (let k = 1; k < t.length; k++) {
    const dt = t[k] - t[k - 1];
    const a = ((y[k] + y[k - 1]) / 2) * dt;
    const ok = Number.isFinite(a);
    area[k] = area[k - 1] + (ok ? a : 0);
    known[k] = known[k - 1] + (ok ? dt : 0);
  }
  const at = (x: number): [number, number] => {
    let [lo, hi] = [0, t.length - 1];
    if (x <= t[0]) return [0, 0];
    if (x >= t[hi]) return [area[hi], known[hi]];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (t[mid] <= x) lo = mid;
      else hi = mid;
    }
    const d = x - t[lo];
    const a = y[lo] * d + ((y[hi] - y[lo]) * d * d) / (2 * (t[hi] - t[lo]));
    return Number.isFinite(a) ? [area[lo] + a, known[lo] + d] : [area[lo], known[lo]];
  };
  return (from, to) => {
    const [[a0, k0], [a1, k1]] = [at(from), at(to)];
    return k1 - k0 >= 0.5 * (to - from) ? (a1 - a0) / (k1 - k0) : NaN;
  };
}

/** −1 to 1: how alike two waves are, whatever their offset and size. */
function likeness(n: number, p: (k: number) => number, q: (k: number) => number): number {
  let [m, sp, sq, spp, sqq, spq] = [0, 0, 0, 0, 0, 0];
  for (let k = 0; k < n; k++) {
    const [a, b] = [p(k), q(k)];
    if (!(Number.isFinite(a) && Number.isFinite(b))) continue;
    m++;
    sp += a;
    sq += b;
    spp += a * a;
    sqq += b * b;
    spq += a * b;
  }
  const [pp, qq] = [spp - (sp * sp) / m, sqq - (sq * sq) / m];
  // rounding leaves a flat line a little spread
  return m > n / 2 && pp > 1e-12 * spp && qq > 1e-12 * sqq ? (spq - (sp * sq) / m) / Math.sqrt(pp * qq) : 0;
}

/**
 * How far to move a measured wave in time so that it lies on the simulated one: an oscilloscope counts
 * from its trigger, a run from 0. Compares their shapes, so another offset or gain doesn't matter.
 * Null when one of them has no shape to go by, or they aren't alike; `upsideDown` when they are only so
 * with one of them turned over.
 */
export function lineUp(t: number[], y: number[], simT: number[], simY: number[]): { shift: number; upsideDown: boolean } | null {
  const [a0, a1, b0, b1] = [t[0], t[t.length - 1], simT[0], simT[simT.length - 1]];
  const [spanA, spanB] = [a1 - a0, b1 - b0];
  if (!(spanA > 0) || !(spanB > 0)) return null;
  const [short, long] = [Math.min(spanA, spanB), Math.max(spanA, spanB)];
  const least = 0.5 * short;
  const [mean, simMean] = [meanOf(t, y), meanOf(simT, simY)];
  // steps small beside the shorter of the two, however long the other is. The means of each step, so a
  // pulse narrower than one still counts
  const per = Math.min(1500, Math.max(100, Math.floor(Math.sqrt((1e8 * short) / long))));
  const dt = short / per;
  const row = (f: (from: number, to: number) => number, from: number, span: number) => Float64Array.from({ length: Math.round(span / dt) }, (_, k) => f(from + k * dt, from + (k + 1) * dt));
  const [A, B] = [row(mean, a0, spanA), row(simMean, b0, spanB)];
  const need = Math.floor(least / dt);
  const m0 = need - A.length;
  const c = Array.from({ length: B.length - need - m0 + 1 }, (_, i) => {
    const m = m0 + i;
    const from = Math.max(0, -m);
    return likeness(Math.min(A.length, B.length - m) - from, (k) => A[from + k], (k) => B[from + k + m]);
  });
  const fine = (shift: number, turned: number) => {
    const from = Math.max(a0 + shift, b0);
    const to = Math.min(a1 + shift, b1);
    if (to - from < least * (1 - 1e-9)) return -Infinity;
    const [n, h] = [4000, (to - from) / 4000];
    return turned * likeness(n, (k) => mean(from + k * h - shift, from + (k + 1) * h - shift), (k) => simMean(from + k * h, from + (k + 1) * h));
  };
  // a repeating wave fits a whole cycle on as well as here: of the places that are as good, the one that moves it
  // least, counted from the two starting together unless they already share a stretch
  const now = Math.min(a1, b1) - Math.max(a0, b0) >= least ? 0 : b0 - a0;
  const find = (turned: number) => {
    const v = (k: number) => turned * (c[k] ?? -Infinity);
    let top = -Infinity;
    for (let k = 0; k < c.length; k++) top = Math.max(top, v(k));
    if (!(top > 0.3)) return null;
    const peaks = c.flatMap((_, k) => (v(k) >= top - 0.05 && v(k) >= v(k - 1) && v(k) >= v(k + 1) ? [{ at: b0 - a0 + (m0 + k) * dt, v: v(k) }] : []));
    const near = peaks.sort((p, q) => Math.abs(p.at - now) - Math.abs(q.at - now)).slice(0, 8);
    const best = peaks.reduce((p, q) => (q.v > p.v ? q : p));
    const tried = [...new Set([...near, best])].map(({ at }) => {
      let [s, w] = [at, fine(at, turned)];
      for (let d = dt / 2; d > dt / 500; d /= 2) for (const q of [s - d, s + d]) {
        const f = fine(q, turned);
        if (f > w) [s, w] = [q, f];
      }
      return { shift: s, fit: w };
    });
    const most = Math.max(...tried.map((q) => q.fit));
    return tried.filter((q) => q.fit >= most - 0.01).reduce((p, q) => (Math.abs(q.shift - now) < Math.abs(p.shift - now) ? q : p));
  };
  const [as, turned] = [find(1), find(-1)];
  if (turned && turned.fit > 0.6 && turned.fit > (as?.fit ?? 0) + 0.05) return { shift: turned.shift, upsideDown: true };
  return as && { shift: as.shift, upsideDown: false };
}

/** Straight lines between points are straight on the plot: over frequency that is on a log scale. */
export const alongPlot = (x: number[], log: boolean) => (log && x.every((v) => v > 0) ? x.map(Math.log) : x);

/**
 * How far the simulation is from the measurement: the RMS of the difference, or over frequency the most
 * decibels and where. That one is read at the measured points: between two of them nothing is known.
 */
export function apart(x: number[], sim: number[], h: { x: number[]; y: number[] }, db: boolean): { value: number; at?: number } | null {
  if (db) {
    const ks = h.x.map((_, k) => k).filter((k) => h.x[k] >= x[0] * (1 - 1e-9) && h.x[k] <= x[x.length - 1] * (1 + 1e-9) && Number.isFinite(h.y[k]));
    if (!ks.length) return null;
    const log = x[0] > 0 && h.x[0] > 0;
    const s = onGrid(alongPlot(x, log), sim, alongPlot(ks.map((k) => h.x[k]), log));
    const i = s.reduce((m, v, j) => (Math.abs(v - h.y[ks[j]]) > Math.abs(s[m] - h.y[ks[m]]) ? j : m), 0);
    return Number.isFinite(s[i]) ? { value: s[i] - h.y[ks[i]], at: h.x[ks[i]] } : null;
  }
  const inside = x.map((_, k) => k).filter((k) => x[k] >= h.x[0] && x[k] <= h.x[h.x.length - 1] && Number.isFinite(sim[k]));
  if (inside.length < 2) return null;
  const d = onGrid(h.x, h.y, inside.map((k) => x[k])).map((v, i) => sim[inside[i]] - v);
  let [sum, over] = [0, 0];
  for (let i = 1; i < inside.length; i++) {
    const two = (d[i] ** 2 + d[i - 1] ** 2) / 2;
    const dt = x[inside[i]] - x[inside[i - 1]];
    // not over a gap in the data
    if (Number.isFinite(two)) [sum, over] = [sum + two * dt, over + dt];
  }
  return over > 0 ? { value: Math.sqrt(sum / over) } : null;
}

/**
 * A measured curve at the plot's points, with a spike between two of them put on the nearer one:
 * left out, the plot would show less than was measured.
 */
export function withSpikes(h: { x: number[]; y: number[] }, grid: number[], at: number[]): number[] {
  if (grid.length < 3 || h.x.length < grid.length || grid[1] < grid[0]) return at;
  let [lo, hi] = [Infinity, -Infinity];
  for (const v of h.y) if (Number.isFinite(v)) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
  const out = [...at];
  const off = new Float64Array(grid.length).fill(0.05 * (hi - lo));
  let k = 0;
  for (let i = 0; i < h.x.length; i++) {
    const x = h.x[i];
    while (k < grid.length - 2 && grid[k + 1] < x) k++;
    if (!(x > grid[k] && x < grid[k + 1])) continue;
    const u = (x - grid[k]) / (grid[k + 1] - grid[k]);
    const d = Math.abs(h.y[i] - (at[k] + u * (at[k + 1] - at[k])));
    const to = u < 0.5 ? k : k + 1;
    if (d > off[to]) [off[to], out[to]] = [d, h.y[i]];
  }
  return out;
}

/**
 * Measuring instruments: what a voltmeter, ammeter or wattmeter on the schematic reads.
 *
 * Live simulation gives one steady value per node, so a meter shows that. A transient run gives
 * waveforms: a meter then reads them as a real one would, over whole cycles of the circuit's AC
 * sources (RMS, average, peak, peak-to-peak, frequency and distortion, and for a wattmeter the
 * real power, apparent power and power factor). Without an AC source there are no cycles to
 * average over, so a meter reads the value at that moment, like a DC meter.
 */
import type { Circuit, PartInstance } from "./types";
import type { NetlistResult } from "./netlist";
import type { SimResult } from "../sim/engine";
import type { LiveOp } from "../store/store";
import { eng, parseSpice } from "./units";
import { logicLevel, ohmsFrom } from "../parts/library";

export const METER_TYPES = new Set(["voltmeter", "ammeter", "wattmeter", "ohmmeter", "logicprobe"]);
const SINE_SOURCES: Record<string, string> = { vsin: "1k", isin: "1k", mains: "50" };

/** Value of y at time tt, linearly interpolated (x ascending). */
export function valueAt(x: number[], y: number[], tt: number): number {
  const n = x.length;
  if (!n) return NaN;
  if (tt <= x[0]) return y[0];
  if (tt >= x[n - 1]) return y[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (x[mid] <= tt) lo = mid;
    else hi = mid;
  }
  const f = x[hi] > x[lo] ? (tt - x[lo]) / (x[hi] - x[lo]) : 0;
  return y[lo] + (y[hi] - y[lo]) * f;
}

/** The samples of each series between t0 and t1, with the end points interpolated in. */
export function clip(x: number[], ys: number[][], t0: number, t1: number): { t: number[]; ys: number[][] } {
  const t = [t0];
  const out = ys.map((y) => [valueAt(x, y, t0)]);
  for (let k = 0; k < x.length; k++)
    if (x[k] > t0 && x[k] < t1) {
      t.push(x[k]);
      ys.forEach((y, j) => out[j].push(y[k]));
    }
  if (t1 > t0) {
    t.push(t1);
    ys.forEach((y, j) => out[j].push(valueAt(x, y, t1)));
  }
  return { t, ys: out };
}

/** Time average of y over its samples (trapezoid rule). */
function mean(t: number[], y: number[]): number {
  const d = t[t.length - 1] - t[0];
  if (!(d > 0)) return y[0];
  let s = 0;
  for (let k = 1; k < t.length; k++) s += (y[k] + y[k - 1]) * (t[k] - t[k - 1]);
  return s / (2 * d);
}

/** Amplitude and phase of each harmonic of period T over a whole-period window (y ≈ Σ A·sin(hωt + φ)). */
function harmonics(t: number[], y: number[], T: number, count = 15): { amp: number; phase: number }[] {
  const d = t[t.length - 1] - t[0];
  const out: { amp: number; phase: number }[] = [];
  for (let h = 1; h <= count; h++) {
    const w = (2 * Math.PI * h) / T;
    let a = 0;
    let b = 0;
    for (let k = 1; k < t.length; k++) {
      const dt = t[k] - t[k - 1];
      a += ((y[k] * Math.cos(w * t[k]) + y[k - 1] * Math.cos(w * t[k - 1])) * dt) / 2;
      b += ((y[k] * Math.sin(w * t[k]) + y[k - 1] * Math.sin(w * t[k - 1])) * dt) / 2;
    }
    a *= 2 / d;
    b *= 2 / d;
    out.push({ amp: Math.hypot(a, b), phase: Math.atan2(a, b) });
  }
  return out;
}

/**
 * Frequency from the times y rises through the middle of its range (with some hysteresis, so
 * noise doesn't count), using the last ten cycles before t1: it follows a frequency that changes.
 */
export function frequency(x: number[], y: number[], t0: number, t1: number): number | undefined {
  const { t, ys } = clip(x, [y], t0, t1);
  const v = ys[0];
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of v) {
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
  }
  const pp = hi - lo;
  if (!(pp > 1e-9 * Math.max(1, Math.abs(hi), Math.abs(lo)))) return undefined;
  const mid = (hi + lo) / 2;
  const hyst = 0.1 * pp;
  const ups: number[] = [];
  let armed = false;
  for (let k = 1; k < v.length; k++) {
    if (v[k - 1] < mid - hyst) armed = true;
    if (armed && v[k - 1] < mid && v[k] >= mid) {
      ups.push(t[k - 1] + ((mid - v[k - 1]) / (v[k] - v[k - 1])) * (t[k] - t[k - 1]));
      armed = false;
    }
  }
  const last = ups.slice(-11);
  return last.length >= 2 ? (last.length - 1) / (last[last.length - 1] - last[0]) : undefined;
}

/** Where a transient run is measured: whole cycles of its AC sources ending at tEnd, or the moment tEnd. */
export interface Window {
  t0: number;
  t1: number;
  /** the window is whole cycles of period T */
  T?: number;
}

/** Period of the slowest sine source in the circuit (mains, sine voltage or current), if any. */
export function acPeriod(c: Circuit): number | undefined {
  const fs = c.parts.filter((p) => p.type in SINE_SOURCES).map((p) => parseSpice(p.params.freq ?? SINE_SOURCES[p.type]));
  const f = fs.filter((v) => v > 0);
  return f.length ? 1 / Math.min(...f) : undefined;
}

/** Up to ten whole cycles ending at tEnd (meters settle on the latest cycles, after start-up surges). */
export function measureWindow(x: number[], c: Circuit, tEnd?: number | null): Window {
  const x0 = x[0];
  const xn = x[x.length - 1];
  const end = Math.min(xn, Math.max(x0, tEnd ?? xn));
  const T = acPeriod(c);
  if (T && end - x0 >= T * (1 - 1e-6)) {
    const k = Math.min(10, Math.floor((end - x0) / T + 1e-6));
    return { t0: end - k * T, t1: end, T };
  }
  return { t0: end, t1: end };
}

export interface SignalStats {
  /** average (what a DC meter reads); the value at the moment when there are no cycles to average */
  avg: number;
  /** true RMS (AC + DC) */
  rms: number;
  min: number;
  max: number;
  /** largest magnitude */
  peak: number;
  pp: number;
  freq?: number;
  /** total harmonic distortion, as a fraction of the fundamental (whole-cycle windows only) */
  thd?: number;
  /** fundamental amplitude and phase (rad), for power factor */
  h1?: { amp: number; phase: number };
}

/**
 * A signal's readings over the window. Without cycles to average over, avg and RMS are the value
 * at the moment, and min/max/peak hold the extremes since the run started.
 */
export function signalStats(x: number[], y: number[], w: Window): SignalStats {
  const range = (t: number[], v: number[]) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of v) {
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    return { min: lo, max: hi, peak: Math.max(Math.abs(lo), Math.abs(hi)), pp: hi - lo, t };
  };
  const freq = frequency(x, y, x[0], w.t1);
  if (!w.T) {
    const v = valueAt(x, y, w.t1);
    const hist = clip(x, [y], x[0], w.t1);
    const { min, max, peak, pp } = range(hist.t, hist.ys[0]);
    return { avg: v, rms: Math.abs(v), min, max, peak, pp, freq };
  }
  const { t, ys } = clip(x, [y], w.t0, w.t1);
  const v = ys[0];
  const avg = mean(t, v);
  const rms = Math.sqrt(Math.max(0, mean(t, v.map((s) => s * s))));
  const { min, max, peak, pp } = range(t, v);
  const h = harmonics(t, v, w.T);
  const h1 = h[0];
  const rest = Math.sqrt(h.slice(1).reduce((s, q) => s + q.amp * q.amp, 0));
  // distortion only means something for a real AC signal, not a DC level with a little ripple
  const thd = h1.amp > 1e-12 && h1.amp / Math.SQRT2 > 0.05 * rms ? rest / h1.amp : undefined;
  return { avg, rms, min, max, peak, pp, freq: freq ?? (thd !== undefined ? 1 / w.T : undefined), thd, h1 };
}

export interface PowerStats {
  /** real power, flowing from the meter's input to its output (W) */
  P: number;
  /** apparent power Vrms × Irms (VA) */
  S?: number;
  /** reactive power (var), positive when the current lags (inductive load) */
  Q?: number;
  pf?: number;
  /** "lag" for inductive loads, "lead" for capacitive ones */
  pfKind?: "lag" | "lead";
}

/** Real, apparent and reactive power from voltage and current waveforms over the window. */
export function powerStats(x: number[], v: number[], i: number[], w: Window): PowerStats {
  if (!w.T) return { P: valueAt(x, v, w.t1) * valueAt(x, i, w.t1) };
  const { t, ys } = clip(x, [v, i], w.t0, w.t1);
  const P = mean(t, ys[0].map((s, k) => s * ys[1][k]));
  const vr = Math.sqrt(mean(t, ys[0].map((s) => s * s)));
  const ir = Math.sqrt(mean(t, ys[1].map((s) => s * s)));
  const S = vr * ir;
  if (!(S > 1e-15)) return { P, S };
  const pf = Math.min(1, Math.abs(P) / S);
  const [hv] = harmonics(t, ys[0], w.T, 1);
  const [hi] = harmonics(t, ys[1], w.T, 1);
  // phase of the voltage minus that of the current: positive when the current lags
  let phi = hv.phase - hi.phase;
  while (phi > Math.PI) phi -= 2 * Math.PI;
  while (phi < -Math.PI) phi += 2 * Math.PI;
  const lagging = Math.sin(phi) * Math.sign(P || 1) > 0;
  const Q = (lagging ? 1 : -1) * Math.sqrt(Math.max(0, S * S - P * P));
  return { P, S, Q, pf, pfKind: pf > 0.999 ? undefined : lagging ? "lag" : "lead" };
}

/* ----------------------------- meter readings ----------------------------- */

export type MeterMode = "auto" | "dc" | "rms" | "peak" | "pp";

export interface MeterReading {
  /** lines on the meter's display */
  display: string[];
  /** label/value rows for the hover card */
  rows: [string, string][];
  /** a sentence about what the reading means, when it needs one */
  note?: string;
}

/** Where the meters' values come from: a transient run (at a moment, or its end) or the live operating point. */
export type MeterSource =
  | { kind: "tran"; r: SimResult; nl: NetlistResult; circuit: Circuit; t: number | null; /** the latest stretch of a running simulation */ running?: boolean }
  | { kind: "live"; op: LiveOp; circuit: Circuit; pinNets: Map<string, string[]> };

const fmt = (v: number, unit: string) => eng(Math.abs(v) < 1e-15 ? 0 : v, unit);
const pct = (f: number) => `${(f * 100).toFixed(f < 0.1 ? 1 : 0)}%`;

/** The circuit has an AC source, so live values (which use its RMS value as a steady one) are only V·I. */
export const hasAc = (c: Circuit) => c.parts.some((p) => p.type in SINE_SOURCES);

function modeOf(p: PartInstance): MeterMode {
  const m = p.params.reading;
  return m === "dc" || m === "rms" || m === "peak" || m === "pp" ? m : "auto";
}

/** The main display line for a voltage or current, in the meter's chosen mode. */
function mainLine(s: SignalStats, mode: MeterMode, unit: string, cycles: boolean): string {
  switch (mode) {
    case "dc":
      return `${fmt(s.avg, unit)} ${cycles ? "avg" : "DC"}`;
    case "rms":
      return `${fmt(s.rms, unit)} rms`;
    case "peak":
      return `${fmt(s.peak, unit)} pk`;
    case "pp":
      return `${fmt(s.pp, unit)} p-p`;
    default:
      return cycles ? `${fmt(s.rms, unit)} rms` : fmt(s.avg, unit);
  }
}

function signalRows(s: SignalStats, unit: string, cycles: boolean): [string, string][] {
  const rows: [string, string][] = cycles
    ? [
        ["RMS", fmt(s.rms, unit)],
        ["Average", fmt(s.avg, unit)],
      ]
    : [["Now", fmt(s.avg, unit)]];
  rows.push(["Peak", fmt(s.peak, unit)], ["Min / max", `${fmt(s.min, unit)} / ${fmt(s.max, unit)}`], ["Peak-to-peak", fmt(s.pp, unit)]);
  if (s.freq) rows.push(["Frequency", eng(s.freq, "Hz")]);
  if (s.thd !== undefined) rows.push(["THD", pct(s.thd)]);
  return rows;
}

function windowNote(w: Window, running?: boolean): string {
  if (!w.T) return `No AC source: the reading is the value at this moment (min/max ${running ? "over the latest stretch" : "since the start"}).`;
  const n = Math.round((w.t1 - w.t0) / w.T);
  return `Measured over the last ${n} cycle${n === 1 ? "" : "s"} (${eng(w.t0, "s")} to ${eng(w.t1, "s")}).`;
}

function powerReading(ps: PowerStats, w: Window | null): MeterReading {
  const display = [fmt(ps.P, "W")];
  const rows: [string, string][] = [["Real power", fmt(ps.P, "W")]];
  if (ps.S !== undefined && w?.T) {
    rows.push(["Apparent power", fmt(ps.S, "VA")]);
    if (ps.Q !== undefined) rows.push(["Reactive power", fmt(ps.Q, "var")]);
    if (ps.pf !== undefined) {
      const pf = `pf ${ps.pf.toFixed(2)}${ps.pfKind ? ` ${ps.pfKind}` : ""}`;
      display.push(pf);
      rows.push(["Power factor", pf.slice(3)]);
    }
  }
  return { display, rows };
}

/** Readings of every meter in the circuit. */
export function meterReadings(src: MeterSource): Map<string, MeterReading> {
  const out = new Map<string, MeterReading>();
  const meters = src.circuit.parts.filter((p) => METER_TYPES.has(p.type));
  if (!meters.length) return out;

  if (src.kind === "live") {
    const ac = hasAc(src.circuit);
    for (const p of meters) {
      const r = liveReading(p, src.op, src.pinNets.get(p.id), ac);
      if (r) out.set(p.id, r);
    }
    return out;
  }

  const { r, nl, t } = src;
  const x = r.x?.re;
  if (!x || x.length < 2) return out;
  const byName = new Map(r.vectors.map((v) => [v.name, v.re]));
  const zeros = x.map(() => 0);
  const volt = (net: string | undefined) => (net === undefined ? undefined : net === "0" ? zeros : byName.get(`v(${net.toLowerCase()})`));
  const w = measureWindow(x, src.circuit, t);
  const cycles = !!w.T;
  for (const p of meters) {
    const pins = nl.nets.pinNets.get(p.id);
    if (!pins) continue;
    if (p.type === "ohmmeter") {
      const iv = byName.get(nl.currents.get(p.id) ?? "");
      if (!iv) continue;
      out.set(p.id, ohmReading(valueAt(x, iv, w.t1)));
    } else if (p.type === "logicprobe") {
      const a = volt(pins[0]);
      if (!a) continue;
      out.set(p.id, logicReading(p, valueAt(x, a, w.t1)));
    } else if (p.type === "voltmeter") {
      const a = volt(pins[0]);
      const b = volt(pins[1]);
      if (!a || !b) continue;
      const s = signalStats(x, a.map((v, k) => v - b[k]), w);
      out.set(p.id, { display: [mainLine(s, modeOf(p), "V", cycles)], rows: signalRows(s, "V", cycles), note: windowNote(w, src.running) });
    } else if (p.type === "ammeter") {
      const iv = byName.get(nl.currents.get(p.id) ?? "");
      if (!iv) continue;
      const s = signalStats(x, iv, w);
      out.set(p.id, { display: [mainLine(s, modeOf(p), "A", cycles)], rows: signalRows(s, "A", cycles), note: windowNote(w, src.running) });
    } else {
      // wattmeter: current from L in to L out, voltage from L to N
      const iv = byName.get(nl.currents.get(p.id) ?? "");
      const a = volt(pins[0]);
      const n = volt(pins[2]);
      if (!iv || !a || !n) continue;
      const v = a.map((s, k) => s - n[k]);
      const ps = powerStats(x, v, iv, w);
      const vs = signalStats(x, v, w);
      const is = signalStats(x, iv, w);
      const rd = powerReading(ps, w);
      rd.rows.push([cycles ? "Voltage (rms)" : "Voltage", fmt(cycles ? vs.rms : vs.avg, "V")], [cycles ? "Current (rms)" : "Current", fmt(cycles ? is.rms : is.avg, "A")]);
      out.set(p.id, { ...rd, note: windowNote(w, src.running) });
    }
  }
  return out;
}

/** An ohmmeter's display from its source current. */
function ohmReading(i: number): MeterReading {
  const r = ohmsFrom(i);
  if (!Number.isFinite(r)) return { display: ["OL"], rows: [["Resistance", "over 100 MΩ (open)"]] };
  return { display: [fmt(r, "Ω")], rows: [["Resistance", fmt(r, "Ω")]], note: "Measured with a 0.5 V test voltage: switch the circuit's own sources off for a true reading." };
}

/** A logic probe's display from the voltage on its tip. */
function logicReading(p: PartInstance, v: number): MeterReading {
  const lv = logicLevel(p.params, v) ?? "?";
  return {
    display: [lv],
    rows: [
      ["Level", lv === "1" ? "high" : lv === "0" ? "low" : "undecided"],
      ["Voltage", fmt(v, "V")],
    ],
    ...(lv === "?" ? { note: "Between 30 % and 70 % of logic high: neither a clean 0 nor a clean 1." } : {}),
  };
}

const LIVE_AC_NOTE =
  "Live simulation runs the AC sources at their RMS value as a steady voltage, so this is V × I: the apparent power. Run a transient for real power and power factor.";

function liveReading(p: PartInstance, op: LiveOp, pins: string[] | undefined, ac: boolean): MeterReading | null {
  const volt = (net: string | undefined) => (net === undefined ? undefined : net === "0" ? 0 : op.nodeV[net.toLowerCase()]);
  const mode = modeOf(p);
  // a steady value: average, RMS and peak are all the value (on AC circuits that value is already the RMS)
  const steady = (v: number, unit: string): MeterReading | null => {
    if (ac && (mode === "peak" || mode === "pp"))
      return { display: ["—"], rows: [["RMS", fmt(v, unit)]], note: "Peak values need the waveform: run a transient." };
    const main = mode === "pp" ? fmt(0, unit) : mode === "peak" || mode === "rms" ? fmt(Math.abs(v), unit) : fmt(v, unit);
    return { display: [ac && mode !== "dc" ? `${main} rms` : main], rows: [[ac ? "RMS" : "Value", fmt(v, unit)]], ...(ac ? { note: "Live simulation uses the AC sources' RMS value." } : {}) };
  };
  if (p.type === "voltmeter") {
    const a = volt(pins?.[0]);
    const b = volt(pins?.[1]);
    return a === undefined || b === undefined ? null : steady(a - b, "V");
  }
  if (p.type === "logicprobe") {
    const a = volt(pins?.[0]);
    return a === undefined ? null : logicReading(p, a);
  }
  const i = op.partI[p.id];
  if (i === undefined) return null;
  if (p.type === "ohmmeter") return ohmReading(i);
  if (p.type === "ammeter") return steady(i, "A");
  const a = volt(pins?.[0]);
  const n = volt(pins?.[2]);
  if (a === undefined || n === undefined) return null;
  const vi = (a - n) * i;
  const rows: [string, string][] = [
    [ac ? "V × I" : "Power", fmt(vi, ac ? "VA" : "W")],
    ["Voltage", fmt(a - n, "V")],
    ["Current", fmt(i, "A")],
  ];
  return ac ? { display: [fmt(vi, "VA")], rows, note: LIVE_AC_NOTE } : { display: [fmt(vi, "W")], rows };
}

/* ----------------------------- spectrum ----------------------------- */

export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k);
        const s = Math.sin(a * k);
        const p = i + k;
        const q = p + len / 2;
        const tr = re[q] * c - im[q] * s;
        const ti = re[q] * s + im[q] * c;
        re[q] = re[p] - tr;
        im[q] = im[p] - ti;
        re[p] += tr;
        im[p] += ti;
      }
  }
}

/** The span of a run a spectrum is taken over: as many whole cycles as fit, ending at the run's end, or the whole run. */
export function spectrumSpan(x: number[], T?: number): { t0: number; t1: number; periodic: boolean } {
  const x0 = x[0];
  const xn = x[x.length - 1];
  if (T && xn - x0 >= 2 * T * (1 - 1e-6)) {
    const k = Math.floor((xn - x0) / T + 1e-6);
    return { t0: xn - k * T, t1: xn, periodic: true };
  }
  return { t0: x0, t1: xn, periodic: false };
}

/**
 * Amplitude spectrum (peak amplitude of each frequency, so a 10 V sine shows a 10 V line). Over
 * whole cycles the harmonics fall exactly on bins; otherwise a Hann window keeps leakage down.
 */
export function spectrum(x: number[], y: number[], span: { t0: number; t1: number; periodic: boolean }, n = 4096): { f: number[]; amp: number[] } {
  const d = span.t1 - span.t0;
  if (!(d > 0)) return { f: [], amp: [] };
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let gain = 0;
  for (let k = 0; k < n; k++) {
    const w = span.periodic ? 1 : 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / n);
    re[k] = valueAt(x, y, span.t0 + (k * d) / n) * w;
    gain += w;
  }
  fft(re, im);
  const f: number[] = [];
  const amp: number[] = [];
  for (let k = 0; k <= n / 2; k++) {
    f.push(k / d);
    amp.push(((k === 0 ? 1 : 2) * Math.hypot(re[k], im[k])) / gain);
  }
  return { f, amp };
}

import { csvText } from "../model/csv";
import { eng } from "../model/units";
import type { SimResult, Vector } from "../sim/engine";

export interface Series {
  key: string;
  label: string;
  unit: string;
  values: number[];
}

/** A motor's speed node (`v(<motor>_w)`, see motorNode) holds rad/s, not volts. */
const isMotorSpeed = (name: string) => /^v\(r[^()]*_w\)$/i.test(name);
const isPower = (name: string) => /^v\(v[^()]*_pw\)$/i.test(name);

export const unitOf = (v: Vector) =>
  // a computed trace in a unit no simulated signal has, such as V/s or a charge: the type carries it
  v.type.startsWith("unit:") ? v.type.slice(5) : v.type === "current" ? "A" : v.type === "current-density" ? "A/√Hz" : v.type === "power" ? "W" : v.type === "resistance" ? "Ω" : v.type === "conductance" ? "S" : isMotorSpeed(v.name) ? "rad/s" : isPower(v.name) ? "W" : v.type === "voltage" ? "V" : v.name.includes("noise") ? "V/√Hz" : "";

/** An impedance or an admittance: read in its own unit, since decibels of an ohm mean nothing to anyone. */
export const isOhmic = (v: Vector) => ["Ω", "S"].includes(unitOf(v));
export const magnitude = (v: Vector) => v.re.map((re, i) => Math.hypot(re, v.im?.[i] ?? 0));

/** Floor for magnitudes in dB: a net with no AC on it (a supply rail) would otherwise be −∞ dB and wreck the axis. */
export const DB_FLOOR = -200;
export const magDb = (v: Vector) => v.re.map((re, i) => Math.max(DB_FLOOR, 20 * Math.log10(Math.hypot(re, v.im?.[i] ?? 0) || 1e-300)));
/** A frequency-response vector that is (almost) zero everywhere: a DC rail, ground through a source. */
export const isAcZero = (v: Vector) => v.re.every((re, i) => Math.hypot(re, v.im?.[i] ?? 0) < 1e-9);

export function phaseDeg(v: Vector): number[] {
  // unwrap to avoid ±180° jumps
  const out: number[] = [];
  let off = 0;
  let prev = 0;
  v.re.forEach((re, i) => {
    let p = (Math.atan2(v.im?.[i] ?? 0, re) * 180) / Math.PI;
    if (i > 0) {
      const d = p + off - prev;
      if (d > 180) off -= 360;
      else if (d < -180) off += 360;
    }
    p += off;
    out.push(p);
    prev = p;
  });
  return out;
}

export function xInfo(r: SimResult): { label: string; unit: string; log: boolean } {
  switch (r.kind) {
    case "tran":
      return { label: "Time", unit: "s", log: false };
    case "ac":
    case "noise":
      return { label: "Frequency", unit: "Hz", log: true };
    case "dc":
      return { label: r.x?.name.replace(/^v\((.*)-sweep\)$/, "$1 sweep") ?? "Sweep", unit: r.x?.type === "current" ? "A" : "V", log: false };
    default:
      return { label: "x", unit: "", log: false };
  }
}

/** Linear interpolation of ys at x (xs ascending). */
export function interp(xs: number[], ys: number[], x: number): number {
  if (!xs.length) return NaN;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return ys[lo] + t * (ys[hi] - ys[lo]);
}

export function toCSV(r: SimResult, labels: Record<string, string>, only?: Set<string>): string {
  const vecs = r.vectors.filter((v) => !only || only.has(v.name));
  const name = (v: Vector) => (labels[v.name] ? `${labels[v.name]} [${v.name}]` : v.name);
  const cols: { head: string; vals: number[] }[] = [];
  if (r.x) cols.push({ head: `${xInfo(r).label} (${xInfo(r).unit})`, vals: r.x.re });
  for (const v of vecs) {
    if (r.complex) {
      cols.push({ head: `${name(v)} magnitude (dB)`, vals: magDb(v) });
      cols.push({ head: `${name(v)} phase (deg)`, vals: phaseDeg(v) });
      cols.push({ head: `${name(v)} real`, vals: v.re });
      cols.push({ head: `${name(v)} imag`, vals: v.im ?? [] });
    } else cols.push({ head: `${name(v)} (${unitOf(v)})`, vals: v.re });
  }
  const n = Math.max(0, ...cols.map((c) => c.vals.length));
  const lines = [cols.map((c) => csvText(c.head)).join(",")];
  for (let i = 0; i < n; i++) lines.push(cols.map((c) => (c.vals[i] ?? "").toString()).join(","));
  return lines.join("\n");
}

export function download(name: string, text: string, type = "text/plain") {
  downloadBlob(name, new Blob([text], { type }));
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Labels for an axis's ticks, with enough digits to tell neighbouring ones apart: ripple on a large
 * DC level reads 11.765 V, 11.77 V… rather than 11.8 V on every line.
 */
export function tickLabels(ticks: (number | null)[], unit: string): string[] {
  const vals = ticks.filter((v): v is number => v != null);
  const step = vals.slice(1).reduce((m, v, i) => (v !== vals[i] ? Math.min(m, Math.abs(v - vals[i])) : m), Infinity);
  if (!Number.isFinite(step)) return ticks.map((v) => (v == null ? "" : eng(v, unit, 3)));
  // digits in the step itself (0.025 has two)
  let own = 1;
  while (own < 4 && Math.abs(Number(step.toPrecision(own)) - step) > 1e-3 * step) own++;
  const exp = (v: number) => Math.floor(Math.log10(Math.abs(v)) + 1e-9);
  return ticks.map((v) => {
    if (v == null) return "";
    // a tick that should be zero can come out as 1e-17
    if (Math.abs(v) < step * 1e-6) return eng(0, unit);
    return eng(v, unit, Math.min(9, Math.max(3, exp(v) - exp(step) + own)));
  });
}

/** Labels for a logarithmic axis's ticks: the decades, and 2 and 5 too when it covers few of them. */
export function logLabels(ticks: (number | null)[], unit: string): string[] {
  const vals = ticks.filter((v): v is number => v != null && v > 0);
  const few = vals.length > 0 && Math.max(...vals) / Math.min(...vals) < 300;
  return ticks.map((v) => {
    if (v == null || !(v > 0)) return "";
    const lead = Math.round(Number(v.toExponential(3).split("e")[0]) * 100) / 100;
    return lead === 1 || (few && (lead === 2 || lead === 5)) ? eng(v, unit, 3) : "";
  });
}

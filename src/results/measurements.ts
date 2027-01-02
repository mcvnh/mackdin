/**
 * The numbers an engineer reads off a plot by hand with the cursors: for a frequency response the
 * passband gain, −3 dB corner(s), peak and roll-off; for a waveform its swing, average, RMS,
 * frequency, duty cycle, rise and fall time,
 * overshoot and settling time.
 */
import { eng } from "../model/units";

/** A measurement as it is shown and, where it is a single number, that number and its unit. */
export type Measure = [label: string, value: string, raw?: number, unit?: string];

/** x where y crosses level between samples i-1 and i (log-x interpolated on a log axis). */
function cross(x: number[], y: number[], i: number, level: number, log: boolean) {
  const t = (level - y[i - 1]) / (y[i] - y[i - 1] || 1);
  if (!log) return x[i - 1] + t * (x[i] - x[i - 1]);
  return Math.exp(Math.log(x[i - 1]) + t * (Math.log(x[i]) - Math.log(x[i - 1])));
}

/** Frequency response, from the magnitude in dB over a log frequency axis. */
export function acMeasures(f: number[], db: number[]): Measure[] {
  const n = Math.min(f.length, db.length);
  if (n < 3 || db.every((v) => v <= -200)) return [];
  const out: Measure[] = [];
  let pk = 0;
  for (let i = 1; i < n; i++) if (db[i] > db[pk]) pk = i;
  // the reference: the flat part at the low end (low-pass) or at the high end (high-pass);
  // for a band-pass, the peak itself
  const lo = db[0];
  const hi = db[n - 1];
  const end = lo >= hi ? 0 : n - 1;
  // which side of the end the rest of the response is on, and where it is last at a level on its way out
  const out1 = end === 0 ? 1 : -1;
  const reach = (from: number, step: 1 | -1, level: number) => {
    for (let i = from + step; i >= 0 && i < n; i += step) if (db[i] < level) return step > 0 ? cross(f, db, i, level, true) : cross(f, db, i + 1, level, true);
    return null;
  };
  // A low- or high-pass may rise above its passband before it rolls off: its corner is still 3 dB under
  // the passband, which is flat where the response ends. What rises has to be a resonance: a narrow hump
  // (a second-order one is at most 2.4 : 1 wide at half its height) that the roll-off follows at once.
  // A wide one is the passband itself, above a gain of 1 or a feedthrough, and its ends are the corners.
  const octave = lo >= hi ? f.findIndex((v) => v >= 2 * f[0]) : f.findIndex((v) => v >= f[n - 1] / 2);
  const flatEnd = octave > 0 && Math.abs(db[octave] - db[end]) < 0.5;
  const hump = db[pk] - db[end];
  const resonance = () => {
    const level = db[pk] - Math.min(1, hump / 2);
    const [a, b] = [reach(pk, -1, level), reach(pk, 1, level)];
    const edge = reach(pk, out1, db[end] - 3);
    return a !== null && b !== null && b / a < 4 && edge !== null && Math.max(edge / f[pk], f[pk] / edge) < 3.5;
  };
  const passes = Math.abs(lo - hi) > 6 && (hump <= 0.5 || (flatEnd && resonance()));
  const ref = passes || hump <= 0.5 ? db[end] : db[pk];
  out.push(["Gain", `${(lo >= hi ? lo : hi).toFixed(2)} dB @ ${eng(lo >= hi ? f[0] : f[n - 1], "Hz", 3)}`, lo >= hi ? lo : hi, "dB"]);
  if (db[pk] > ref + 0.1 || (pk > 0 && pk < n - 1 && db[pk] > Math.max(lo, hi) + 0.1))
    out.push(["Peak", `${db[pk].toFixed(2)} dB @ ${eng(f[pk], "Hz", 4)}`, db[pk], "dB"]);
  // a low- or high-pass that rises above its passband before rolling off: how much, and the Q a
  // second-order section needs for that peak (Mp = 1 / (2ζ√(1−ζ²)), Q = 1/(2ζ))
  const flat = lo >= hi ? lo : hi;
  const rise = db[pk] - flat;
  if (passes && pk > 0 && pk < n - 1 && rise > 0.05) {
    const mp = 10 ** (rise / 20);
    const zeta = Math.sqrt((1 - Math.sqrt(1 - 1 / (mp * mp))) / 2);
    out.push(["Peaking", `${rise.toFixed(2)} dB (Q ≈ ${(1 / (2 * zeta)).toPrecision(3)} if 2nd-order)`]);
  }
  const level = ref - 3;
  const corners: number[] = [];
  let besides: number[] = [];
  for (let i = 1; i < n; i++) if ((db[i - 1] - level) * (db[i] - level) < 0) corners.push(cross(f, db, i, level, true));
  // the edge of the passband is one corner; a notch or ripple may cross the level besides
  if (passes && corners.length > 1) {
    const edge = corners.splice(lo >= hi ? corners.length - 1 : 0, 1)[0];
    besides = corners.splice(0, corners.length, edge);
  }
  if (corners.length) out.push([corners.length > 1 ? "−3 dB" : "−3 dB corner", corners.slice(0, 3).map((c) => eng(c, "Hz", 4)).join(", "), corners[0], "Hz"]);
  if (besides.length) out.push(["Also crosses −3 dB at", besides.slice(0, 4).map((c) => eng(c, "Hz", 4)).join(", ")]);
  // a tall resonance's own width, under its peak: another quantity than the corner, by another name
  if (passes && hump > 3) {
    const [a, b] = [reach(pk, -1, db[pk] - 3), reach(pk, 1, db[pk] - 3)];
    if (a !== null && b !== null) out.push(["Resonance width", eng(b - a, "Hz", 3), b - a, "Hz"]);
  }
  if (corners.length >= 2) {
    const bw = corners[1] - corners[0];
    out.push(["Bandwidth", eng(bw, "Hz", 3), bw, "Hz"]);
    // a band-pass's quality factor: its centre over its bandwidth. An amplifier's wide band has none to speak of
    if (pk > 0 && pk < n - 1 && corners[1] / corners[0] < 10) out.push(["Q", (Math.sqrt(corners[0] * corners[1]) / bw).toPrecision(3), Math.sqrt(corners[0] * corners[1]) / bw, ""]);
  }
  // roll-off just past the corner, 2× to 20× fc (or fc/2 to fc/20 for a high-pass): the filter's own
  // slope, not the far end, where op-amp output impedance or feedthrough can make it rise again
  const fc = corners.length ? (lo >= hi ? corners[corners.length - 1] : corners[0]) : undefined;
  const slopeOver = (fa: number, fb: number) => {
    const a = f.findIndex((v) => v >= fa);
    let b = f.findIndex((v) => v >= fb);
    if (b < 0) b = n - 1;
    return a >= 0 && b > a ? (db[b] - db[a]) / Math.log10(f[b] / f[a]) : undefined;
  };
  if (fc !== undefined && corners.length === 1) {
    const sl = lo >= hi ? slopeOver(2 * fc, 20 * fc) : slopeOver(fc / 20, fc / 2);
    if (sl !== undefined && Math.abs(sl) > 3) out.push([lo >= hi ? "Roll-off 2–20× fc" : "Roll-off fc/20–fc/2", `${sl.toFixed(1)} dB/dec`]);
  } else {
    const j = f.findIndex((v) => v >= f[n - 1] / 10);
    if (j >= 0 && j < n - 1) {
      const slope = (db[n - 1] - db[j]) / Math.log10(f[n - 1] / f[j]);
      if (Math.abs(slope) > 3) out.push(["Slope (last decade)", `${slope.toFixed(1)} dB/dec`]);
    }
  }
  // the deepest the response goes, and where: a filter's real stopband floor (feedthrough)
  let dip = 0;
  for (let i = 1; i < n; i++) if (db[i] < db[dip]) dip = i;
  if (fc !== undefined && dip > 0 && dip < n - 1 && db[n - 1] > db[dip] + 6) out.push(["Floor", `${db[dip].toFixed(1)} dB @ ${eng(f[dip], "Hz", 3)}, rises after`]);
  return out;
}

/** An impedance (or an admittance) over frequency, from its magnitude: where it is lowest and highest. */
export function impedanceMeasures(f: number[], z: number[], unit: string): Measure[] {
  const n = Math.min(f.length, z.length);
  if (n < 3) return [];
  let lo = 0;
  let hi = 0;
  for (let i = 1; i < n; i++) {
    if (z[i] < z[lo]) lo = i;
    if (z[i] > z[hi]) hi = i;
  }
  return [
    ["Lowest", `${eng(z[lo], unit, 4)} @ ${eng(f[lo], "Hz", 4)}`, z[lo], unit],
    ["Highest", `${eng(z[hi], unit, 4)} @ ${eng(f[hi], "Hz", 4)}`, z[hi], unit],
  ];
}

/** What a phase margin means for the closed loop, in words. */
const verdict = (pm: number) => (pm <= 0 ? "unstable: it oscillates" : pm < 30 ? "barely stable: rings for a long time" : pm < 45 ? "stable, but rings" : pm < 60 ? "stable, overshoots a little" : "stable, well damped");

/**
 * A loop gain's stability figures, from its magnitude in dB and its phase in degrees (0° at DC for
 * negative feedback): the crossover frequency, the phase margin there and the gain margin where the
 * phase reaches −180°. With several crossovers, the one with the least margin counts.
 */
export function loopMeasures(f: number[], db: number[], phase: number[]): Measure[] {
  const n = Math.min(f.length, db.length, phase.length);
  if (n < 3 || db.every((v) => v <= -200)) return [];
  // a loop with two integrators starts near −180°, which can come out as +180°
  const shift = phase[0] > 135 ? -360 : 0;
  const ph = phase.slice(0, n).map((p) => p + shift);
  const between = (y: number[], i: number, x: number) => y[i - 1] + ((y[i] - y[i - 1]) * Math.log(x / f[i - 1])) / Math.log(f[i] / f[i - 1]);
  const out: Measure[] = [["Low-frequency loop gain", `${db[0].toFixed(1)} dB @ ${eng(f[0], "Hz", 3)}`]];
  let worst: { f: number; pm: number } | null = null;
  for (let i = 1; i < n; i++) {
    if (!(db[i - 1] >= 0 && db[i] < 0) && !(db[i - 1] < 0 && db[i] >= 0)) continue;
    const fc = cross(f, db, i, 0, true);
    const pm = 180 + between(ph, i, fc);
    if (!worst || pm < worst.pm) worst = { f: fc, pm };
  }
  if (!worst) {
    out.push(["Crossover", db[0] < 0 ? "none: the loop gain stays below 0 dB, so the loop can't oscillate" : `not reached by ${eng(f[n - 1], "Hz", 3)}: raise the stop frequency`]);
    return out;
  }
  out.push(["Crossover", eng(worst.f, "Hz", 4), worst.f, "Hz"], ["Phase margin", `${worst.pm.toFixed(1)}° (${verdict(worst.pm)})`, worst.pm, "°"]);
  let gm: { f: number; db: number } | null = null;
  for (let i = 1; i < n; i++) {
    if ((ph[i - 1] + 180) * (ph[i] + 180) > 0 || ph[i - 1] === ph[i]) continue;
    const at = cross(f, ph, i, -180, true);
    const m = -between(db, i, at);
    if (!gm || Math.abs(m) < Math.abs(gm.db)) gm = { f: at, db: m };
  }
  out.push(["Gain margin", gm ? `${gm.db.toFixed(1)} dB @ ${eng(gm.f, "Hz", 4)}` : `none needed: the phase stays above −180° up to ${eng(f[n - 1], "Hz", 3)}`, gm?.db, "dB"]);
  return out;
}

/** A swing this small beside the signal's level is the solver's noise (microvolts on a 5 V rail), not a waveform. */
const NOISE = 1e-5;
/** ngspice's relative tolerance: the shape of a swing smaller than this isn't to be trusted, only its size. */
const RELTOL = 1e-3;

/** A waveform over time. */
export function tranMeasures(t: number[], y: number[], unit: string, afterGap?: Set<number>): Measure[] {
  // a calculation may have no value at a moment: V/I is 0/0 while nothing flows
  const known = y.map((v, k) => (Number.isFinite(v) ? k : -1)).filter((k) => k >= 0 && k < t.length);
  if (known.length < Math.min(t.length, y.length)) return tranMeasures(known.map((k) => t[k]), known.map((k) => y[k]), unit, new Set(known.flatMap((k, i) => (i && k - known[i - 1] > 1 ? [i] : []))));
  const n = Math.min(t.length, y.length);
  if (n < 3) return [];
  let min = Infinity;
  let max = -Infinity;
  let area = 0;
  let sq = 0;
  let over = 0;
  for (let i = 0; i < n; i++) {
    min = Math.min(min, y[i]);
    max = Math.max(max, y[i]);
    // where there is no value, there is nothing to average
    if (i && !afterGap?.has(i)) {
      const dt = t[i] - t[i - 1];
      over += dt;
      area += ((y[i] + y[i - 1]) / 2) * dt;
      sq += ((y[i] * y[i] + y[i - 1] * y[i - 1]) / 2) * dt;
    }
  }
  const span = t[n - 1] - t[0] || 1;
  const out: Measure[] = [
    ["Min / max", `${eng(min, unit, 4)} / ${eng(max, unit, 4)}`],
    ["Peak-to-peak", eng(max - min, unit, 4)],
    ["Average", eng(area / (over || 1), unit, 4)],
    ["RMS", eng(Math.sqrt(sq / (over || 1)), unit, 4)],
  ];
  const pp = max - min;
  const level = Math.max(Math.abs(min), Math.abs(max));
  if (pp <= Math.max(1e-9, NOISE * level)) return out.slice(0, 1);
  const mid = (max + min) / 2;
  // rising and falling crossings of the midpoint (with a little hysteresis against noise)
  const rises: number[] = [];
  const falls: number[] = [];
  let state = y[0] > mid;
  const hyst = 0.05 * pp;
  for (let i = 1; i < n; i++) {
    if (!state && y[i] > mid + hyst) {
      state = true;
      let k = i;
      while (k > 1 && y[k - 1] > mid) k--;
      rises.push(cross(t, y, k, mid, false));
    } else if (state && y[i] < mid - hyst) {
      state = false;
      let k = i;
      while (k > 1 && y[k - 1] < mid) k--;
      falls.push(cross(t, y, k, mid, false));
    }
  }
  // a frequency needs cycles that repeat: at least two alike (rise to rise, or fall to fall). A single
  // pulse, or a switching event that crosses the midpoint a few times, has none. Nor has the ringing
  // after one, however regular: the cycles have to fill a fair part of the run.
  const gaps = [rises, falls].flatMap((e) => e.slice(1).map((v, i) => v - e[i])).sort((a, b) => a - b);
  const typical = gaps[Math.floor(gaps.length / 2)];
  const alike = gaps.filter((g) => Math.abs(g - typical) <= 0.2 * typical);
  const periodic = gaps.length >= 2 && alike.length >= 0.7 * gaps.length && alike.reduce((a, b) => a + b, 0) >= 0.5 * span;
  if (rises.length >= 2 && periodic) {
    const per = (rises[rises.length - 1] - rises[0]) / (rises.length - 1);
    out.push(["Frequency", `${eng(1 / per, "Hz", 4)} (T ${eng(per, "s", 3)})`, 1 / per, "Hz"]);
    const r0 = rises[rises.length - 2];
    const f0 = falls.find((x) => x > r0);
    // of the last whole cycle, by its own length: cycles can differ a little
    const last = rises[rises.length - 1];
    if (f0 !== undefined && f0 < last) out.push(["Duty", `${((100 * (f0 - r0)) / (last - r0)).toFixed(1)} %`, (100 * (f0 - r0)) / (last - r0), "%"]);
  }
  // the first rising edge: 10–90 % time, and how far it overshoots the level it settles at
  if (pp <= RELTOL * level) return out;
  const lo = min + 0.1 * pp;
  const hi = min + 0.9 * pp;
  const i10 = y.findIndex((v, i) => i > 0 && y[i - 1] < lo && v >= lo);
  if (i10 > 0) {
    const i90 = y.findIndex((v, i) => i >= i10 && v >= hi);
    if (i90 > 0) {
      out.push(["Rise 10–90 %", eng(cross(t, y, i90, hi, false) - cross(t, y, i10, lo, false), "s", 3), cross(t, y, i90, hi, false) - cross(t, y, i10, lo, false), "s"]);
      // the high phase the edge leads into: until the signal goes low again, less that falling edge.
      // Ringing can dip under the midpoint and come back
      let end = i90;
      for (let i = i90; i < n && y[i] >= lo; i++) if (y[i] > mid) end = i;
      const ht = t.slice(i90, end + 1);
      const hy = y.slice(i90, end + 1);
      if (end + 1 < n && y[end + 1] <= mid) {
        ht.push(cross(t, y, end + 1, mid, false));
        hy.push(mid);
      }
      const o = overshoot(ht, hy);
      const ov = o ? (100 * (o.peak - o.settled)) / Math.max(1e-12, o.settled - min) : 0;
      // overshoot is a step response's: the output starts low and rises once, or does so every cycle.
      // A drain that is clamped as a coil turns off starts high, and its peak is not an overshoot.
      if (ov > 0.5 && (periodic || (rises.length === 1 && y[0] < mid))) out.push(["Overshoot", `${ov.toFixed(1)} %`, ov, "%"]);
    }
  }
  const fall = fallTime(t, y, lo, hi);
  if (fall !== null) out.push(["Fall 90–10 %", eng(fall, "s", 3), fall, "s"]);
  const settle = periodic ? null : settlingTime(t, y, pp);
  if (settle !== null) out.push(["Settling to 2 %", eng(settle, "s", 3), settle, "s"]);
  return out;
}

/** The first falling edge: from the last time at `hi` before the signal gets down to `lo`. */
function fallTime(t: number[], y: number[], lo: number, hi: number): number | null {
  let from = -1;
  let floor = 0;
  for (let i = 0; i < y.length; i++) {
    // ringing on the top dips under `hi` and comes back: the edge starts after the last of it
    if (y[i] >= hi) [from, floor] = [i, y[i]];
    // one that turns back on the way down is no edge: a wave on a drifting level gets to `lo` cycles later
    else if (y[i] > floor + (hi - lo) / 8) from = -1;
    else if (from >= 0 && y[i] <= lo) return cross(t, y, i, lo, false) - cross(t, y, from + 1, hi, false);
    else floor = Math.min(floor, y[i]);
  }
  return null;
}

/**
 * A step's settling time: from when the signal leaves its starting level (by 0.5 % of the step) to
 * when it stays within 2 % of the step from its final value. Null unless it starts at one level and
 * ends at another, without going back, and is flat for the last fifth of the time: a signal still on its way has no final
 * value to measure from.
 */
function settlingTime(t: number[], y: number[], pp: number): number | null {
  const n = Math.min(t.length, y.length);
  const end = y[n - 1];
  const step = Math.abs(end - y[0]);
  // a pulse or an AC wave comes back to where it began: that is no step
  if (!(step >= 0.4 * pp)) return null;
  // nor is it one step when it goes back to where it began after getting half way: a pulse, then something else
  const half = y.findIndex((v) => Math.abs(v - y[0]) > step / 2);
  if (y.some((v, i) => i > half && Math.abs(v - y[0]) <= 0.02 * step)) return null;
  const tail = t[n - 1] - (t[n - 1] - t[0]) / 5;
  const k = t.findIndex((v) => v >= tail);
  if (k < 1) return null;
  let min = y[k - 1] + ((y[k] - y[k - 1]) * (tail - t[k - 1])) / (t[k] - t[k - 1] || 1);
  let max = min;
  for (let i = k; i < n; i++) [min, max] = [Math.min(min, y[i]), Math.max(max, y[i])];
  if (max - min > 0.004 * step) return null;
  // where the signal is `band` away from a level, between two samples on either side of that
  const at = (i: number, level: number, band: number) => cross(t, y, i, level + (Math.max(y[i], y[i - 1]) > level + band ? band : -band), false);
  const first = y.findIndex((v) => Math.abs(v - y[0]) > 0.005 * step);
  let last = n - 1;
  while (last > 0 && Math.abs(y[last] - end) <= 0.02 * step) last--;
  return at(last + 1, end, 0.02 * step) - at(first, y[0], 0.005 * step);
}

/**
 * The peak of a high phase and the level it settles at after it, or null when it doesn't settle: a
 * signal still rising at the end, a sine or a ripple has a peak but no overshoot. Settled means that
 * the peak comes in the first half, and that for most of the second half of the time after it the
 * signal is much nearer to one level than the peak is. Weighted by time, since the simulator puts
 * most of its samples at the edges.
 */
function overshoot(t: number[], y: number[]): { peak: number; settled: number } | null {
  let k = 0;
  for (let i = 1; i < y.length; i++) if (y[i] > y[k]) k = i;
  const steps = y.slice(k + 1).map((v, i) => ({ v: (v + y[k + i]) / 2, dt: t[k + 1 + i] - t[k + i] }));
  const total = steps.reduce((s, q) => s + q.dt, 0);
  if (!(total > 0) || total < (t[t.length - 1] - t[0]) / 2) return null;
  let sum = 0;
  const settled = [...steps].sort((a, b) => a.v - b.v).find((q) => (sum += q.dt) >= total / 2)!.v;
  const near = (y[k] - settled) / 2;
  // the time each straight piece between samples spends in the second half, and within `near` of the level
  const half = t[k] + total / 2;
  let span = 0;
  let close = 0;
  for (let i = k + 1; i < t.length; i++) {
    const from = Math.max(half, t[i - 1]);
    if (t[i] <= from) continue;
    const v0 = y[i - 1] + ((y[i] - y[i - 1]) * (from - t[i - 1])) / (t[i] - t[i - 1]);
    const [lo, hi] = [Math.min(v0, y[i]), Math.max(v0, y[i])];
    const dt = t[i] - from;
    const inside = Math.min(hi, settled + near) - Math.max(lo, settled - near);
    span += dt;
    close += hi > lo ? (dt * Math.max(0, inside)) / (hi - lo) : inside >= 0 ? dt : 0;
  }
  return near > 0 && close >= 0.8 * span ? { peak: y[k], settled } : null;
}

/** A waveform's frequency and the share of the time it is high, from its upward crossings of its middle; NaN without two. */
function cycle(t: number[], y: number[], from: number): { hz: number; high: number } {
  const k0 = Math.max(0, t.findIndex((v) => v >= from));
  let [min, max] = [Infinity, -Infinity];
  for (let k = k0; k < y.length; k++) [min, max] = [Math.min(min, y[k]), Math.max(max, y[k])];
  const mid = (min + max) / 2;
  const [ups, downs]: number[][] = [[], []];
  // it counts again only after a real swing below, so ripple on the edge isn't a cycle
  let armed = false;
  let high = false;
  let up = 0;
  let down = 0;
  for (let k = k0 + 1; k < y.length; k++) {
    if (y[k] < mid - 0.1 * (max - min)) armed = true;
    if (y[k] > mid + 0.1 * (max - min)) high = true;
    if (high && y[k - 1] > mid && y[k] <= mid) {
      downs.push(cross(t, y, k, mid, false));
      high = false;
    }
    if (armed && y[k - 1] < mid && y[k] >= mid) {
      ups.push(cross(t, y, k, mid, false));
      armed = false;
    }
  }
  // a window of two cycles that starts on an edge can hold two falling ones and one rising
  const edges = ups.length >= 2 ? ups : downs;
  if (edges.length < 2) return { hz: NaN, high: NaN };
  for (let k = k0 + 1; k < y.length; k++) {
    if (t[k] <= edges[0] || t[k] > edges[edges.length - 1]) continue;
    if ((y[k] + y[k - 1]) / 2 >= mid) up += t[k] - t[k - 1];
    else down += t[k] - t[k - 1];
  }
  return { hz: (edges.length - 1) / (edges[edges.length - 1] - edges[0]), high: up / (up + down) };
}

/**
 * How far a waveform is behind (or ahead of) a reference of the same frequency: the angle between
 * their fundamentals, over whole cycles in the last half of the window, where a start-up has mostly
 * died away. `delay` is null when they aren't high for the same share of the time: their edges are
 * then not all as far apart. Null when they don't keep in step, or there are too few cycles.
 */
export function phaseAgainst(t: number[], y: number[], ref: number[]): { deg: number; delay: number | null } | null {
  // a gap in what was measured
  if (y.some((v) => !Number.isFinite(v)) || ref.some((v) => !Number.isFinite(v))) return null;
  const end = t[t.length - 1];
  const half = (t[0] + end) / 2;
  // a cycle or two in the last half may not have two crossings: look at the whole window then
  const at = (ys: number[]) => {
    const c = cycle(t, ys, half);
    return c.hz > 0 ? { ...c, over: end - half } : { ...cycle(t, ys, t[0]), over: end - t[0] };
  };
  const [a, b] = [at(ref), at(y)];
  // more than a twentieth of a cycle apart by the end: two frequencies, however close
  if (!(a.hz > 0) || !(b.hz > 0) || Math.abs(a.hz - b.hz) * Math.max(a.over, b.over) > 0.05) return null;
  const T = 1 / a.hz;
  const cycles = Math.max(1, Math.floor((end - half) / T + 1e-6));
  const angle = (ys: number[], from: number, to: number) => {
    const last = t.findIndex((v) => v >= to - 1e-9 * T);
    const [tt, yy] = last > 0 ? [t.slice(0, last + 1), ys.slice(0, last + 1)] : [t, ys];
    const mean = area(tt, yy, from, () => 1) / (tt[tt.length - 1] - from);
    const flat = yy.map((v) => v - mean);
    return Math.atan2(-area(tt, flat, from, (x) => Math.sin(2 * Math.PI * a.hz * x)), area(tt, flat, from, (x) => Math.cos(2 * Math.PI * a.hz * x)));
  };
  const turn = (rad: number) => {
    const deg = (rad * 180) / Math.PI;
    return deg - 360 * Math.round(deg / 360);
  };
  const between = (from: number, to: number) => turn(angle(y, from, to) - angle(ref, from, to));
  const from = end - cycles * T;
  if (from < t[0]) return null;
  const deg = between(from, end);
  // still moving: it has not settled, or the two drift
  if (cycles >= 2 && Math.abs(turn(((between(from, from + T) - between(end - T, end)) * Math.PI) / 180)) > 10) return null;
  return { deg, delay: Math.abs(a.high - b.high) < 0.03 ? (-deg / 360) * T : null };
}

/** The area under y(t)·w(t) from `from` to the end: y straight between its samples, cut finely enough for w. */
function area(t: number[], y: number[], from: number, w: (t: number) => number): number {
  let sum = 0;
  const step = (t[t.length - 1] - from) / 2000;
  for (let i = 1; i < t.length; i++) {
    if (t[i] <= from) continue;
    const [t0, t1] = [Math.max(from, t[i - 1]), t[i]];
    const at = (x: number) => y[i - 1] + ((y[i] - y[i - 1]) * (x - t[i - 1])) / (t[i] - t[i - 1] || 1);
    const n = Math.max(1, Math.ceil((t1 - t0) / step));
    const h = (t1 - t0) / n;
    // Simpson on each piece
    for (let k = 0; k < n; k++) {
      const a = t0 + k * h;
      sum += (h / 6) * (at(a) * w(a) + 4 * at(a + h / 2) * w(a + h / 2) + at(a + h) * w(a + h));
    }
  }
  return sum;
}

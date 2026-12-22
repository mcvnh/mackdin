/**
 * What each part goes through over a transient run: average and peak power, RMS and peak current,
 * and the highest and lowest voltage across it. Ratings are checked against these, not against the
 * t = 0 operating point: a supply's steady state, or a switch's on-state, *is* the design.
 */
import type { Circuit, PartInstance } from "../model/types";
import type { NetlistResult } from "../model/netlist";
import type { SimResult } from "./engine";
import { acPeriod } from "../model/measure";
import { isRegulator, mergeOverloads, overloadOf, powered, ratedByAverage, ratingOf, stressesOf, stressOverload, type Overload, type StressRange } from "../model/power";
import { eng, parseSpice } from "../model/units";
import { getDef, isUserType } from "../parts/library";
import { cursorWindow } from "../results/cursors";
import { splitSwept } from "./sweep";

export interface PartStats {
  /** average power over the window (W, ≥ 0): what heats a resistor or a package */
  pAvg?: number;
  /** highest instantaneous power (W) */
  pPeak?: number;
  /** RMS current (A) */
  iRms?: number;
  /** highest |current| (A) */
  iPeak?: number;
  /** average current, without its sign (A): what a diode is rated for */
  iAvg?: number;
  /** a component of the user's: the current at each pin (A) */
  pins?: { rms: number; peak: number }[];
  /** highest and lowest voltage from the first pin to the second */
  vMax?: number;
  vMin?: number;
  /** a linear regulator's efficiency, output power over input power (needs measured pin currents) */
  efficiency?: number;
  /** a transformer's secondary voltage, RMS (pins 3 and 4) */
  vSecRms?: number;
  /** the range of each of the part's stress voltages (stressesOf), e.g. a diode's reverse voltage */
  stress?: StressRange[];
}

export interface TranStats {
  t0: number;
  t1: number;
  /** "settled" when the app chose the window (after start-up), "cursors" when the user did */
  basis: "settled" | "cursors";
  parts: Map<string, PartStats>;
  /** a sweep: how many runs the figures are the worst of */
  runs?: number;
}

const PULSE_SOURCES = new Set(["vpulse", "ipulse"]);

/**
 * The period to average over: the slowest source that repeats within `room`, or the shortest time in
 * which every one of them completes whole cycles when that fits too. Pulse sources count here, unlike
 * for the meters and the spectrum (acPeriod): a switching circuit's averages need whole cycles just
 * as much. A pulse with a long period is a single step, and one that hasn't started by then no use.
 */
function cyclePeriod(c: Circuit, room: number, t1: number): number | undefined {
  const fits = (T: number) => T > 0 && T <= room * (1 + 1e-6);
  const periods = c.parts
    .filter((p) => PULSE_SOURCES.has(p.type) && !((parseSpice(p.params.delay ?? "0") || 0) > t1 - room))
    .map((p) => parseSpice(p.params.period ?? "1m"))
    .concat(acPeriod(c) ?? [])
    .filter(fits);
  if (!periods.length) return undefined;
  const slowest = Math.max(...periods);
  const whole = (T: number) => periods.every((q) => Math.abs(T / q - Math.round(T / q)) < 1e-3);
  for (let k = 1; k <= 100 && fits(k * slowest); k++) if (whole(k * slowest)) return k * slowest;
  return slowest;
}

/**
 * The part of a run where the circuit has settled: the second half, trimmed to whole cycles of the
 * AC and pulse sources when there are any (so the average of a rectifier's ripple isn't biased).
 */
export function settledWindow(x: number[], c: Circuit): [number, number] {
  const t1 = x[x.length - 1];
  const span = t1 - x[0];
  const half = span / 2;
  const T = cyclePeriod(c, half, t1);
  if (T && half >= T * (1 - 1e-6)) return [t1 - Math.floor(half / T + 1e-6) * T, t1];
  return [t1 - half, t1];
}

/**
 * Statistics for every part, over [t0, t1] (cursor window) or the settled window. For a sweep, each
 * part's worst figures over all its runs (highest power and current, widest voltage swing).
 */
export function tranStats(r: SimResult, nl: NetlistResult, c: Circuit, win?: { a?: number; b?: number }): TranStats | null {
  const labels = [...new Set(r.vectors.map((v) => splitSwept(v.name).run).filter((x): x is string => !!x))];
  if (!labels.length) return runStats(r, nl, c, win);
  let out: TranStats | null = null;
  for (const label of labels) {
    const vectors = r.vectors.filter((v) => splitSwept(v.name).run === label).map((v) => ({ ...v, name: splitSwept(v.name).base }));
    const one = runStats({ ...r, vectors }, nl, c, win);
    if (!one) continue;
    if (!out) {
      out = { ...one, runs: labels.length };
      continue;
    }
    for (const [id, st] of one.parts) {
      const prev = out.parts.get(id) ?? {};
      const mx = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));
      const mn = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.min(a, b));
      const stress = (st.stress ?? []).map((r, k) => {
        const q = prev.stress?.[k];
        if (!q) return r;
        return { ...(r.min < q.min ? r : q), max: Math.max(r.max, q.max), ...(r.lowFor !== undefined ? { lowFor: Math.max(r.lowFor, q.lowFor ?? 0) } : {}) };
      });
      out.parts.set(id, { pAvg: mx(prev.pAvg, st.pAvg), pPeak: mx(prev.pPeak, st.pPeak), iRms: mx(prev.iRms, st.iRms), iPeak: mx(prev.iPeak, st.iPeak), iAvg: mx(prev.iAvg, st.iAvg), pins: st.pins?.map((q, k) => ({ rms: Math.max(q.rms, prev.pins?.[k]?.rms ?? 0), peak: Math.max(q.peak, prev.pins?.[k]?.peak ?? 0) })), vMax: mx(prev.vMax, st.vMax), vMin: mn(prev.vMin, st.vMin), vSecRms: mx(prev.vSecRms, st.vSecRms), efficiency: mn(prev.efficiency, st.efficiency), stress });
    }
  }
  return out;
}

/** The resistance that turns a coil's or a capacitor's current into heat (Ω), or undefined for other parts. */
function seriesResistance(p: PartInstance): number | undefined {
  if (p.type === "capacitor") return 0;
  const key = p.type === "inductor" ? "rser" : p.type === "electrolytic" ? "esr" : null;
  if (!key) return undefined;
  const text = p.params[key]?.trim();
  if (!text) return 0;
  const r = parseSpice(text);
  return Number.isNaN(r) ? undefined : Math.max(0, r);
}

function runStats(r: SimResult, nl: NetlistResult, c: Circuit, win?: { a?: number; b?: number }): TranStats | null {
  const x = r.x?.re;
  if (r.kind !== "tran" || !x || x.length < 2) return null;
  // cursors left over from a longer run would leave one sample to judge by
  const cursors = cursorWindow(x, win);
  const [t0, t1] = cursors ?? settledWindow(x, c);
  // a sample at the window's start can be a rounding error before it
  let i0 = x.findIndex((t) => t >= t0 - 1e-9 * (x[x.length - 1] - x[0]));
  if (i0 < 0) i0 = x.length - 1;
  let i1 = x.length - 1;
  while (i1 > i0 && x[i1] > t1) i1--;
  if (i1 <= i0) i0 = Math.max(0, i1 - 1);
  const byName = new Map(r.vectors.map((v) => [v.name, v.re]));
  const node = (n: string): number[] | null => (n === "0" ? null : (byName.get(`v(${n.toLowerCase()})`) ?? null));
  const zero: (k: number) => number = () => 0;
  const at = (arr: number[] | null) => (arr ? (k: number) => arr[k] : zero);

  const parts = new Map<string, PartStats>();
  for (const p of c.parts) {
    const pins = nl.nets.pinNets.get(p.id);
    // parts without pins (notes) have nothing to measure
    if (!pins?.length) continue;
    const def = getDef(p.type);
    const iv = nl.currents.get(p.id);
    const iArr = iv ? byName.get(iv) : undefined;
    const pinVecs = nl.pinVectors.get(p.id)?.map((v) => byName.get(v));
    const twoPin = pins.length === 2 && def.pins.length === 2;
    const va = at(node(pins[0]));
    const vb = pins.length > 1 ? at(node(pins[1])) : zero;
    // instantaneous power: two-pin V·I, or Σ V·I over the pins when their currents were measured. Its
    // sign counts in the average: energy a coil or a capacitor gives back was never lost
    let power: ((k: number) => number) | null = null;
    if (twoPin && iArr) power = (k) => (va(k) - vb(k)) * iArr[k];
    else if (pinVecs && pinVecs.every(Boolean)) {
      const vs = pins.map((n) => at(node(n)));
      power = (k) => vs.reduce((s, v, j) => s + v(k) * pinVecs[j]![k], 0);
    }
    const s: PartStats = {};
    let pInt = 0;
    let iSq = 0;
    let iInt = 0;
    let pPk = 0;
    let iPk = 0;
    let vMax = -Infinity;
    let vMin = Infinity;
    for (let k = i0; k <= i1; k++) {
      if (pins.length >= 2) {
        const v = va(k) - vb(k);
        if (v > vMax) vMax = v;
        if (v < vMin) vMin = v;
      }
      if (power) pPk = Math.max(pPk, Math.abs(power(k)));
      if (iArr) iPk = Math.max(iPk, Math.abs(iArr[k]));
      if (k > i0) {
        const dt = x[k] - x[k - 1];
        if (power) pInt += ((power(k) + power(k - 1)) / 2) * dt;
        if (iArr) iInt += ((iArr[k] + iArr[k - 1]) / 2) * dt;
        if (iArr) iSq += ((iArr[k] ** 2 + iArr[k - 1] ** 2) / 2) * dt;
      }
    }
    const stresses = stressesOf(p);
    if (stresses.length) {
      const vs = pins.map((n) => at(node(n)));
      s.stress = stresses.map((st) => {
        let mx = -Infinity;
        let mn = Infinity;
        let kLow = i0;
        let low = 0;
        for (let k = i0; k <= i1; k++) {
          if (st.role && !powered(p, (j) => vs[j]?.(k))) continue;
          const d = vs[st.pins[0]](k) - vs[st.pins[1]](k);
          if (d > mx) mx = d;
          if (d < mn) {
            mn = d;
            kLow = k;
          }
          if (st.min !== undefined && d < st.min && k > i0) low += x[k] - x[k - 1];
        }
        if (st.role !== "output") return { max: mx, min: mn };
        return { max: mx, min: mn, other: vs[0](kLow) - vs[1](kLow), lowFor: low / (x[i1] - x[i0] || 1) };
      });
    }
    const dur = x[i1] - x[i0] || 1;
    if (isRegulator(p) && pinVecs?.every(Boolean)) {
      // pins IN, OUT, GND/ADJ; a pin current is positive flowing into the part
      const [vi, vo, vg] = pins.map((n) => at(node(n)));
      const [ii, io] = [pinVecs[0]!, pinVecs[1]!];
      let pin = 0;
      let pout = 0;
      for (let k = i0 + 1; k <= i1; k++) {
        const dt = x[k] - x[k - 1];
        const pi = (j: number) => (vi(j) - vg(j)) * ii[j];
        const po = (j: number) => (vo(j) - vg(j)) * -io[j];
        pin += ((pi(k) + pi(k - 1)) / 2) * dt;
        pout += ((po(k) + po(k - 1)) / 2) * dt;
      }
      if (pin > 0) s.efficiency = Math.max(0, pout / pin);
    }
    if (p.type === "transformer" && pins.length >= 4) {
      const [a, b] = [at(node(pins[2])), at(node(pins[3]))];
      let sq = 0;
      for (let k = i0 + 1; k <= i1; k++) sq += (((a(k) - b(k)) ** 2 + (a(k - 1) - b(k - 1)) ** 2) / 2) * (x[k] - x[k - 1]);
      s.vSecRms = Math.sqrt(sq / dur);
    }
    if (power) {
      // what a coil or a capacitor heats up by is its series resistance's loss: V·I also holds the
      // energy still being stored, which doesn't cancel until the circuit has settled
      const rs = seriesResistance(p);
      s.pAvg = rs !== undefined && iArr ? (iSq / dur) * rs : Math.abs(pInt / dur);
      s.pPeak = pPk;
    }
    if (iArr) {
      s.iRms = Math.sqrt(iSq / dur);
      s.iPeak = iPk;
      s.iAvg = Math.abs(iInt / dur);
    }
    if (isUserType(p.type) && pinVecs?.every(Boolean))
      s.pins = pinVecs.map((arr) => {
        let sq = 0;
        let peak = Math.abs(arr![i0]);
        for (let k = i0 + 1; k <= i1; k++) {
          sq += ((arr![k] ** 2 + arr![k - 1] ** 2) / 2) * (x[k] - x[k - 1]);
          peak = Math.max(peak, Math.abs(arr![k]));
        }
        return { rms: Math.sqrt(sq / dur), peak };
      });
    if (pins.length >= 2 && Number.isFinite(vMax)) {
      s.vMax = vMax;
      s.vMin = vMin;
    }
    parts.set(p.id, s);
  }
  return { t0: x[i0], t1: x[i1], basis: cursors ? "cursors" : "settled", parts };
}

/** "over 150 ms–300 ms of the run" */
export const windowText = (s: TranStats) =>
  `${s.basis === "cursors" ? "between the cursors" : "once settled"}, ${eng(s.t0, "s", 3)}–${eng(s.t1, "s", 3)}${s.runs ? `, worst of ${s.runs} sweep runs` : ""}`;

/**
 * Parts over their rating during the run: average power against a power rating (heat), RMS current
 * against a current rating (a diode's average current), and the extremes of the voltage against a capacitor's rating.
 */
export function tranOverloads(c: Circuit, s: TranStats | null): Map<string, Overload> {
  const out = new Map<string, Overload>();
  if (!s) return out;
  for (const p of c.parts) {
    const st = s.parts.get(p.id);
    if (!st) continue;
    // a capacitor: reverse bias is worse than over-voltage, so check the lowest voltage first
    const v = st.vMin !== undefined && st.vMin < -1 ? st.vMin : st.vMax;
    const o = mergeOverloads(ratingOf(p) ? overloadOf(p, st.pAvg, ratedByAverage(p) ? st.iAvg : st.iRms, v) : null, st.stress ? stressOverload(p, st.stress) : null);
    if (o) out.set(p.id, { ...o, message: `${o.message} (Transient run, ${windowText(s)}.)` });
  }
  return out;
}

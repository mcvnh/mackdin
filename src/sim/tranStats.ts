/**
 * What each part goes through over a transient run: average and peak power, RMS and peak current,
 * and the highest and lowest voltage across it. Ratings are checked against these, not against the
 * t = 0 operating point: a supply's steady state, or a switch's on-state, *is* the design.
 */
import type { Circuit } from "../model/types";
import type { NetlistResult } from "../model/netlist";
import type { SimResult } from "./engine";
import { acPeriod } from "../model/measure";
import { mergeOverloads, overloadOf, powered, ratedByAverage, ratingOf, stressesOf, stressOverload, type Overload } from "../model/power";
import { eng } from "../model/units";
import { getDef, isUserType } from "../parts/library";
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
  stress?: { max: number; min: number }[];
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

/**
 * The part of a run where the circuit has settled: the second half, trimmed to whole cycles of the
 * AC sources when there are any (so the average of a rectifier's ripple isn't biased).
 */
export function settledWindow(x: number[], c: Circuit): [number, number] {
  const t1 = x[x.length - 1];
  const span = t1 - x[0];
  const half = span / 2;
  const T = acPeriod(c);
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
      const stress = (st.stress ?? []).map((r, k) => ({ max: Math.max(r.max, prev.stress?.[k]?.max ?? -Infinity), min: Math.min(r.min, prev.stress?.[k]?.min ?? Infinity) }));
      out.parts.set(id, { pAvg: mx(prev.pAvg, st.pAvg), pPeak: mx(prev.pPeak, st.pPeak), iRms: mx(prev.iRms, st.iRms), iPeak: mx(prev.iPeak, st.iPeak), iAvg: mx(prev.iAvg, st.iAvg), pins: st.pins?.map((q, k) => ({ rms: Math.max(q.rms, prev.pins?.[k]?.rms ?? 0), peak: Math.max(q.peak, prev.pins?.[k]?.peak ?? 0) })), vMax: mx(prev.vMax, st.vMax), vMin: mn(prev.vMin, st.vMin), vSecRms: mx(prev.vSecRms, st.vSecRms), efficiency: mn(prev.efficiency, st.efficiency), stress });
    }
  }
  return out;
}

function runStats(r: SimResult, nl: NetlistResult, c: Circuit, win?: { a?: number; b?: number }): TranStats | null {
  const x = r.x?.re;
  if (r.kind !== "tran" || !x || x.length < 2) return null;
  const cursors = win?.a != null && win?.b != null && win.a !== win.b;
  const [t0, t1] = cursors ? [Math.min(win.a!, win.b!), Math.max(win.a!, win.b!)] : settledWindow(x, c);
  let i0 = x.findIndex((t) => t >= t0);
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
    // instantaneous power: two-pin V·I, or Σ V·I over the pins when their currents were measured
    let power: ((k: number) => number) | null = null;
    if (twoPin && iArr) power = (k) => Math.abs((va(k) - vb(k)) * iArr[k]);
    else if (pinVecs && pinVecs.every(Boolean)) {
      const vs = pins.map((n) => at(node(n)));
      power = (k) => Math.abs(vs.reduce((s, v, j) => s + v(k) * pinVecs[j]![k], 0));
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
      if (power) pPk = Math.max(pPk, power(k));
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
        for (let k = i0; k <= i1; k++) {
          if (st.min !== undefined && !powered(p, (j) => vs[j]?.(k))) continue;
          const d = vs[st.pins[0]](k) - vs[st.pins[1]](k);
          if (d > mx) mx = d;
          if (d < mn) mn = d;
        }
        return { max: mx, min: mn };
      });
    }
    const dur = x[i1] - x[i0] || 1;
    if ((p.type === "reg78" || p.type === "ldo" || p.type === "lm317") && pinVecs?.every(Boolean)) {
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
      s.pAvg = pInt / dur;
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

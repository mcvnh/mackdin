/**
 * What each part goes through over a transient run: average and peak power, RMS and peak current,
 * and the highest and lowest voltage across it. Ratings are checked against these, not against the
 * t = 0 operating point: a supply's steady state, or a switch's on-state, *is* the design.
 */
import { driverOf, HBRIDGE } from "../parts/hbridge";
import { TL431, TL431_MAX_A } from "../parts/tl431";
import { CT } from "../parts/centreTap";
import { HC595 } from "../parts/shiftRegister";
import type { Circuit, PartInstance } from "../model/types";
import type { NetlistResult } from "../model/netlist";
import type { SimResult } from "./engine";
import { acPeriod } from "../model/measure";
import { boardOverload, isRegulator, mergeOverloads, overloadOf, powered, ratedByAverage, ratingOf, saturationOf, stressesOf, stressOverload, surgeOverload, type Overload, type StressRange } from "../model/power";
import { BOARD_PINS, ESP32, PIN_MAX_A } from "../parts/esp32";
import { eng, parseSpice } from "../model/units";
import { getDef } from "../parts/library";
import { cursorWindow } from "../results/cursors";
import { splitSwept } from "./sweep";

export interface PartStats {
  /** average power over the window (W, ≥ 0): what heats a resistor or a package */
  pAvg?: number;
  /** the same with its sign: negative for a part that supplies the circuit */
  pNet?: number;
  /** a transistor that switches: where its power goes */
  loss?: SwitchLoss;
  /** highest instantaneous power (W) */
  pPeak?: number;
  /** RMS current (A) */
  iRms?: number;
  /** highest |current| (A) */
  iPeak?: number;
  /** an inductor with a saturation current: the highest |current| of the whole run, start-up included, and when (A, s) */
  iMost?: { i: number; t: number };
  /** a varistor: the energy it takes in over the whole run, and the highest voltage and current of it (J, V, A).
   * `lasting` is the average power that goes on: both halves of the window have it, and a single surge doesn't (W) */
  surge?: { joules: number; v: number; i: number; lasting: number };
  /** average current, without its sign (A): what a diode is rated for */
  iAvg?: number;
  /** the current at each pin, in pin order, for parts whose pins were all measured (A); `avg` without its sign */
  pins?: { rms: number; peak: number; avg: number }[];
  /** a board: the current in each pin (A), or more when it was over the limit for longer than a brief spike */
  boardPins?: number[];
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

/** Average power in a switching transistor (W), by what it is doing at the time. */
export interface SwitchLoss {
  /** fully on: its on-resistance or saturation voltage (or its body diode) */
  on: number;
  /** on its way between on and off */
  switching: number;
  /** into the gate or base */
  drive: number;
}

const SWITCHING = new Set(["nmos", "pmos", "npn", "pnp"]);

/**
 * Split a transistor's loss by its state: on while the voltage across it is under a tenth of what it
 * blocks when off, off while its current is under a tenth of what it carries when on, and switching
 * in between: the 10 % points datasheets time their switching energy with. Null unless it does
 * switch: an amplifier or a series regulator spends its time in between.
 */
export function switchLoss(t: number[], v: (k: number) => number, i: (k: number) => number, drive: (k: number) => number, i0: number, i1: number): SwitchLoss | null {
  const mid = (f: (k: number) => number, k: number) => Math.abs(f(k) + f(k - 1)) / 2;
  let vRef = 0;
  let iRef = 0;
  for (let k = i0 + 1; k <= i1; k++) {
    vRef = Math.max(vRef, mid(v, k));
    iRef = Math.max(iRef, mid(i, k));
  }
  let out: SwitchLoss | null = null;
  // the peaks can be a spike's (ringing, reverse recovery): the second pass goes by the usual levels
  for (let pass = 0; pass < 2; pass++) {
    if (!(vRef > 0) || !(iRef > 0)) return null;
    const time = { on: 0, off: 0, between: 0 };
    const energy = { on: 0, off: 0, between: 0, drive: 0 };
    let iOn = 0;
    let vOff = 0;
    for (let k = i0 + 1; k <= i1; k++) {
      const dt = t[k] - t[k - 1];
      const state = mid(v, k) <= 0.1 * vRef ? "on" : mid(i, k) <= 0.1 * iRef ? "off" : "between";
      time[state] += dt;
      energy[state] += ((v(k) * i(k) + v(k - 1) * i(k - 1)) / 2) * dt;
      energy.drive += ((drive(k) + drive(k - 1)) / 2) * dt;
      if (state === "on") iOn += mid(i, k) * dt;
      if (state === "off") vOff += mid(v, k) * dt;
    }
    const all = time.on + time.off + time.between;
    if (time.on < 0.01 * all || time.off < 0.01 * all || time.between > 0.4 * all) return null;
    vRef = vOff / time.off;
    iRef = iOn / time.on;
    // the output capacitance charges as the transistor turns off: that belongs to the edge
    out = { on: energy.on / all, switching: (energy.between + energy.off) / all, drive: energy.drive / all };
  }
  return out;
}

export interface TranStats {
  t0: number;
  t1: number;
  /** "settled" when the app chose the window (after start-up), "cursors" when the user did */
  basis: "settled" | "cursors" | "running";
  parts: Map<string, PartStats>;
  /** a sweep: how many runs the figures are the worst of */
  runs?: number;
}

const PULSE_SOURCES = new Set(["vpulse", "ipulse"]);

/** Every source that repeats, with when it starts. */
const repeating = (c: Circuit) =>
  c.parts
    .filter((p) => PULSE_SOURCES.has(p.type))
    .map((p) => ({ T: parseSpice(p.params.period ?? "1m"), from: parseSpice(p.params.delay ?? "0") || 0 }))
    .concat({ T: acPeriod(c) ?? 0, from: 0 })
    .filter((s) => s.T > 0);

/** The longest of these periods, or the shortest time in which all of them complete whole cycles when that fits in `room` too. */
function commonPeriod(periods: number[], room: number): number {
  const slowest = Math.max(...periods);
  const whole = (T: number) => periods.every((q) => Math.abs(T / q - Math.round(T / q)) < 1e-3);
  for (let k = 1; k <= 100 && k * slowest <= room * (1 + 1e-6); k++) if (whole(k * slowest)) return k * slowest;
  return slowest;
}

/**
 * The part of a run where the circuit has settled: the second half, trimmed to whole cycles of the
 * AC and pulse sources when there are any (so the average of a rectifier's ripple isn't biased).
 * When the slowest source completes a cycle in the run but not in half of it, that is the last whole
 * cycle: half of one could be all "on" or all "off".
 *
 * Pulse sources count here, unlike for the meters and the spectrum (acPeriod): a switching circuit's
 * averages need whole cycles just as much. A pulse with a period longer than the run is a single step.
 */
export function settledWindow(x: number[], c: Circuit): [number, number] {
  const t1 = x[x.length - 1];
  const span = t1 - x[0];
  const half = span / 2;
  const tol = 1 + 1e-6;
  const sources = repeating(c);

  const cycled = sources.filter((s) => s.T <= span * tol && s.from + s.T <= t1 * tol);
  if (cycled.some((s) => s.T > half * tol)) {
    // all of them must have started by the window's start
    const room = Math.min(span, t1 - Math.max(...cycled.map((s) => s.from)));
    return [Math.max(x[0], t1 - commonPeriod(cycled.map((s) => s.T), room)), t1];
  }

  // one that starts within the last half is no use for averages over it
  const periods = sources.filter((s) => s.T <= half * tol && s.from <= t1 - half).map((s) => s.T);
  if (!periods.length) return [t1 - half, t1];
  const T = commonPeriod(periods, half);
  return [t1 - Math.floor(half / T + 1e-6) * T, t1];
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
        return { ...(r.min < q.min ? r : q), max: Math.max(r.max, q.max), ...(r.lowFor !== undefined ? { lowFor: Math.max(r.lowFor, q.lowFor ?? 0) } : {}), ...(r.highFor !== undefined ? { highFor: Math.max(r.highFor, q.highFor ?? 0) } : {}) };
      });
      out.parts.set(id, { pAvg: mx(prev.pAvg, st.pAvg), pPeak: mx(prev.pPeak, st.pPeak), iRms: mx(prev.iRms, st.iRms), iPeak: mx(prev.iPeak, st.iPeak), ...(st.iMost ? { iMost: prev.iMost && prev.iMost.i >= st.iMost.i ? prev.iMost : st.iMost } : {}), ...(st.surge ? { surge: { joules: Math.max(st.surge.joules, prev.surge?.joules ?? 0), v: Math.max(st.surge.v, prev.surge?.v ?? 0), i: Math.max(st.surge.i, prev.surge?.i ?? 0), lasting: Math.max(st.surge.lasting, prev.surge?.lasting ?? 0) } } : {}), iAvg: mx(prev.iAvg, st.iAvg), boardPins: st.boardPins?.map((q, k) => (Math.abs(q) > Math.abs(prev.boardPins?.[k] ?? 0) ? q : prev.boardPins![k])), pins: st.pins?.map((q, k) => ({ rms: Math.max(q.rms, prev.pins?.[k]?.rms ?? 0), peak: Math.max(q.peak, prev.pins?.[k]?.peak ?? 0), avg: Math.max(q.avg, prev.pins?.[k]?.avg ?? 0) })), vMax: mx(prev.vMax, st.vMax), vMin: mn(prev.vMin, st.vMin), vSecRms: mx(prev.vSecRms, st.vSecRms), efficiency: mn(prev.efficiency, st.efficiency), stress });
    }
  }
  return out;
}

const meanOf = (x: ArrayLike<number>, i: ArrayLike<number>, i0: number, i1: number) => {
  let sum = 0;
  for (let k = i0 + 1; k <= i1; k++) sum += ((i[k] + i[k - 1]) / 2) * (x[k] - x[k - 1]);
  return sum / (x[i1] - x[i0] || 1);
};

/** Charging a MOSFET's gate takes a pin over its limit for a moment, which does no harm: only what lasts counts (s). */
const SPIKE = 20e-6;

/** RMS current, or the average of a stretch over the limit when one lasts longer than a spike. */
export function heldCurrent(x: ArrayLike<number>, i: ArrayLike<number>, i0: number, i1: number, max = PIN_MAX_A): number {
  let sq = 0;
  let worst = 0;
  let from = -1;
  for (let k = i0; k <= i1; k++) {
    if (k > i0) sq += ((i[k] ** 2 + i[k - 1] ** 2) / 2) * (x[k] - x[k - 1]);
    const over = Math.abs(i[k]) > max;
    if (over && from < 0) from = k;
    if (from >= 0 && (!over || k === i1)) {
      const to = over ? k : k - 1;
      if (x[to] - x[from] > SPIKE) worst = Math.max(worst, Math.abs(meanOf(x, i, from, to)));
      from = -1;
    }
  }
  return Math.max(worst, Math.sqrt(sq / (x[i1] - x[i0] || 1)));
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

function rmsOf(x: ArrayLike<number>, i: ArrayLike<number>, i0: number, i1: number): number {
  let sq = 0;
  for (let k = i0 + 1; k <= i1; k++) sq += ((i[k] ** 2 + i[k - 1] ** 2) / 2) * (x[k] - x[k - 1]);
  return Math.sqrt(sq / (x[i1] - x[i0] || 1));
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
    // a pin with nothing on it ("") carries nothing
    const pinVecs = nl.pinVectors.get(p.id)?.map((v) => (v ? byName.get(v) : x.map(() => 0)));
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
        let high = 0;
        for (let k = i0; k <= i1; k++) {
          if (st.role && st.role !== "supply" && !powered(p, (j) => vs[j]?.(k))) continue;
          const one = vs[st.pins[0]](k) - vs[st.pins[1]](k);
          const d = st.also ? Math.min(one, vs[st.also[0]](k) - vs[st.also[1]](k)) : one;
          if (d > mx) mx = d;
          if (d < mn) {
            mn = d;
            kLow = k;
          }
          if (st.min !== undefined && d < st.min && k > i0) low += x[k] - x[k - 1];
          if (st.max !== undefined && d > st.max && k > i0) high += x[k] - x[k - 1];
        }
        if (st.role === "inputs") return { max: mx, min: mn, highFor: high / (x[i1] - x[i0] || 1) };
        if (st.role !== "output") return { max: mx, min: mn };
        return { max: mx, min: mn, other: vs[0](kLow) - vs[1](kLow), lowFor: low / (x[i1] - x[i0] || 1) };
      });
    }
    const dur = x[i1] - x[i0] || 1;
    if (p.type === ESP32 && pinVecs?.every(Boolean)) s.boardPins = pinVecs.map((i, k) => (BOARD_PINS[k].gpio === undefined ? meanOf(x, i!, i0, i1) : heldCurrent(x, i!, i0, i1)));
    if ((p.type === HC595 || p.type === HBRIDGE || p.type === TL431) && pinVecs?.every(Boolean)) {
      const max = p.type === TL431 ? TL431_MAX_A : p.type === HBRIDGE ? driverOf(p.params).amps : PIN_MAX_A;
      s.boardPins = pinVecs.map((i) => heldCurrent(x, i!, i0, i1, max));
    }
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
      s.pNet = rs !== undefined && iArr ? s.pAvg : pInt / dur;
      s.pPeak = pPk;
    }
    if (SWITCHING.has(p.type) && pinVecs?.every(Boolean)) {
      const [vd, vg, vs] = pins.map((n) => at(node(n)));
      const loss = switchLoss(x, (k) => vd(k) - vs(k), (k) => pinVecs[0]![k], (k) => (vg(k) - vs(k)) * pinVecs[1]![k], i0, i1);
      if (loss) s.loss = loss;
    }
    // a core saturates in the first surge as well as later: the settled part of the run isn't enough
    if (iArr && saturationOf(p)) {
      const [from, to] = cursors ? [i0, i1] : [0, x.length - 1];
      let most = from;
      for (let k = from; k <= to; k++) if (Math.abs(iArr[k]) > Math.abs(iArr[most])) most = k;
      s.iMost = { i: Math.abs(iArr[most]), t: x[most] };
    }
    // a surge is over long before the run has settled
    if (iArr && p.type === "varistor") {
      const [from, to] = cursors ? [i0, i1] : [0, x.length - 1];
      s.surge = { joules: 0, v: 0, i: 0, lasting: 0 };
      const halves = [0, 0];
      for (let k = from; k <= to; k++) {
        const v = va(k) - vb(k);
        s.surge.v = Math.max(s.surge.v, Math.abs(v));
        s.surge.i = Math.max(s.surge.i, Math.abs(iArr[k]));
        if (k === from) continue;
        const e = ((v * iArr[k] + (va(k - 1) - vb(k - 1)) * iArr[k - 1]) / 2) * (x[k] - x[k - 1]);
        s.surge.joules += e;
        if (k > i0 && k <= i1) halves[x[k] <= (x[i0] + x[i1]) / 2 ? 0 : 1] += e;
      }
      s.surge.lasting = (2 * Math.min(...halves)) / dur;
    }
    if (iArr) {
      s.iRms = Math.sqrt(iSq / dur);
      // the half of a centre-tapped winding that carries more: S1 is pin 2 and S2 pin 4
      if (p.type === CT && pinVecs?.every(Boolean)) s.iRms = Math.max(...[2, 4].map((k) => rmsOf(x, pinVecs[k]!, i0, i1)));
      s.iPeak = iPk;
      s.iAvg = Math.abs(iInt / dur);
    }
    if (pinVecs?.length === def.pins.length && pinVecs.every(Boolean))
      s.pins = pinVecs.map((arr) => {
        let sq = 0;
        let sum = 0;
        let peak = Math.abs(arr![i0]);
        for (let k = i0 + 1; k <= i1; k++) {
          sq += ((arr![k] ** 2 + arr![k - 1] ** 2) / 2) * (x[k] - x[k - 1]);
          sum += ((arr![k] + arr![k - 1]) / 2) * (x[k] - x[k - 1]);
          peak = Math.max(peak, Math.abs(arr![k]));
        }
        return { rms: Math.sqrt(sq / dur), peak, avg: Math.abs(sum / dur) };
      });
    if (pins.length >= 2 && Number.isFinite(vMax)) {
      s.vMax = vMax;
      s.vMin = vMin;
    }
    parts.set(p.id, s);
  }
  return { t0: x[i0], t1: x[i1], basis: cursors ? "cursors" : "settled", parts };
}

/** "once settled, 150 ms–300 ms". A run of a single period is judged whole, start-up included. */
export const windowText = (s: TranStats) =>
  s.basis === "running" ? `over the last ${eng(s.t1 - s.t0, "s", 2)}` : `${s.basis === "cursors" ? "between the cursors" : s.t0 === 0 ? "over the whole run" : "once settled"}, ${eng(s.t0, "s", 3)}–${eng(s.t1, "s", 3)}${s.runs ? `, worst of ${s.runs} sweep runs` : ""}`;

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
    const o = mergeOverloads(ratingOf(p) || saturationOf(p) ? overloadOf(p, st.surge ? st.surge.lasting : st.pAvg, ratedByAverage(p) ? st.iAvg : st.iRms, v, st.iMost?.i ?? st.iPeak) : null, mergeOverloads(st.stress ? stressOverload(p, st.stress) : null, mergeOverloads(boardOverload(p, st.boardPins), surgeOverload(p, st.surge?.joules))));
    const surge = st.iMost && (st.iMost.t < s.t0 || st.iMost.t > s.t1) && st.iMost.i > (saturationOf(p) ?? Infinity) ? ` The peak is at ${eng(st.iMost.t, "s", 3)}.` : "";
    if (o) out.set(p.id, { ...o, message: `${o.message}${surge} (${s.basis === "running" ? "Running" : "Transient run"}, ${windowText(s)}.)` });
  }
  return out;
}

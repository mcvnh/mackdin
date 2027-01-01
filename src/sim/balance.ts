/**
 * Oscillators that don't start. A run begins at the operating point, and for an oscillator or a
 * flip-flop that is the point where it is exactly balanced, like a pencil on its tip. On a bench noise
 * upsets it at once. Here nothing does: the plot is a flat line, and the circuit looks wrong.
 *
 * So when a run leaves an amplifier, a gate or a transistor still, and working between its limits, the
 * run is done again with a short push at those inputs. A circuit that is stable goes back to where it
 * was, and its first run stands. One that doesn't was only balanced, and the second run is the true one.
 */
import { generateNetlist, type NetlistOptions, type NetlistResult } from "../model/netlist";
import type { Circuit, PartInstance } from "../model/types";
import { parseSpice } from "../model/units";
import type { SimResult } from "./engine";

/** A short voltage in series with one pin of a part. */
export interface Push {
  /** part id → pin, and how far its voltage goes up */
  pins: Map<string, { pin: number; volts: number; steps: number }>;
  /** when it begins, and how long one of its steps lasts (s) */
  at: number;
  step: number;
}

/** How long a push lasts, in steps of the run: a transistor that was fully on needs a while to turn off. */
const [QUICK, SLOW] = [1, 6];

/** One signal of a run, by its name in the results ("v(n001)"), or undefined. */
export type Signal = (name: string) => ArrayLike<number> | undefined;

const LOGIC: Record<string, number> = { not: 1, buffer: 1, and: 2, nand: 2, or: 2, nor: 2, xor: 2, xnor: 2, and3: 3, or3: 3, nand3: 3, nor3: 3 };
const AMPS = new Set(["opamp5", "opamp_ic", "comparator"]);
const BIPOLAR: Record<string, number> = { npn: 1, pnp: -1 };
const FETS: Record<string, number> = { nmos: 1, pmos: -1 };

const isActive = (p: PartInstance) => p.type in LOGIC || AMPS.has(p.type) || p.type in BIPOLAR || p.type in FETS;
/** the pin whose voltage shows what the part does */
const outputPin = (p: PartInstance) => (AMPS.has(p.type) ? 2 : (LOGIC[p.type] ?? 0));

const range = (y: ArrayLike<number>, from = 0, to = y.length): [number, number] => {
  let [lo, hi] = [Infinity, -Infinity];
  for (let k = from; k < to; k++) {
    if (y[k] < lo) lo = y[k];
    if (y[k] > hi) hi = y[k];
  }
  return [lo, hi];
};

const signalOf = (at: Signal) => (net: string) => (net === "0" ? [0] : at(`v(${net.toLowerCase()})`));

/** What to push: every part that stayed still while it was neither fully on nor fully off. */
export function balancedParts(c: Circuit, nl: NetlistResult, at: Signal): Push["pins"] {
  const out: Push["pins"] = new Map();
  const parts = c.parts.filter(isActive);
  if (!parts.length) return out;
  const signal = signalOf(at);
  // two transistors with a capacitor from each one's collector to the other's base: an astable. Both fully on is
  // a resting point too, which the rising supply keeps a real one from. Any other one fully on is just a switch
  const caps = new Set(c.parts.filter((p) => /^(capacitor|electrolytic)$/.test(p.type)).flatMap((p) => (([a, b]) => [`${a} ${b}`, `${b} ${a}`])(nl.nets.pinNets.get(p.id)!)));
  const bases = parts.filter((p) => p.type in BIPOLAR).map((p) => nl.nets.pinNets.get(p.id)!);
  const crossed = ([col, base]: string[]) => bases.some((o) => o[1] !== base && caps.has(`${col} ${o[1]}`) && caps.has(`${o[0]} ${base}`));
  let most = 1;
  for (const net of nl.nets.netPoints.keys()) most = Math.max(most, Math.abs(signal(net)?.[0] ?? 0));
  for (const p of parts) {
    const nets = nl.nets.pinNets.get(p.id) ?? [];
    const y = signal(nets[outputPin(p)]);
    if (!y?.length || nets[outputPin(p)] === "0") continue;
    const [lo, hi] = range(y);
    if (!(hi - lo < 1e-3)) continue;
    const v = nets.map((n) => signal(n)?.[0] ?? 0);
    // no two the same: two equal halves that are pushed alike stay balanced
    const size = 1 + 0.37 * (out.size % 5);
    if (AMPS.has(p.type)) {
      if (v[3] - v[4] > 1 && Math.abs(v[1] - v[0]) < 0.02) out.set(p.id, { pin: 1, volts: 2 * most * size, steps: QUICK });
    } else if (p.type in LOGIC) {
      const vdd = parseSpice(p.params.vdd) || 5;
      const pin = v.slice(0, LOGIC[p.type]).findIndex((x) => x > 0.35 * vdd && x < 0.65 * vdd);
      if (pin >= 0) out.set(p.id, { pin, volts: vdd * size, steps: QUICK });
    } else if (p.type in BIPOLAR) {
      // pins C, B, E: turned off for a moment, which can't draw a large current
      const s = BIPOLAR[p.type];
      if (s * (v[1] - v[2]) > 0.4 && (s * (v[0] - v[2]) > 0.1 || crossed(nets))) out.set(p.id, { pin: 1, volts: -s * size, steps: SLOW });
    } else {
      const s = FETS[p.type];
      const vgs = s * (v[1] - v[2]);
      if (vgs > 0.3 && s * (v[0] - v[2]) > 0.1) out.set(p.id, { pin: 1, volts: -s * Math.max(1, vgs) * size, steps: SLOW });
    }
  }
  return out;
}

/** How the signal failed to come back to where it rested: it swings about it, or it grows or stays away. */
function departed(rest: number, y: ArrayLike<number>, x: ArrayLike<number>): "swings" | "away" | null {
  const end = x[x.length - 1];
  const start = x[0];
  const idx = (f: number) => {
    let k = 0;
    while (k < x.length - 1 && x[k] < start + f * (end - start)) k++;
    return k;
  };
  const far = ([lo, hi]: [number, number]) => Math.max(hi - rest, rest - lo);
  const early = range(y, idx(0.25), idx(0.5) + 1);
  const late = range(y, idx(0.75), y.length);
  const [a, b] = [far(early), far(late)];
  const swings = Math.min(early[0], late[0]) < rest - 0.1 * b && Math.max(early[1], late[1]) > rest + 0.1 * b;
  const how = swings ? "swings" : "away";
  if (b > 1e-3 && b > 1.5 * a) return how;
  if (b < Math.max(0.02, 0.01 * Math.abs(rest))) return null;
  return b >= (swings ? 0.5 : 0.98) * a ? how : null;
}

/** Those of the pushed parts that did not come back, and how. */
export function departedParts(c: Circuit, nl: NetlistResult, pins: Push["pins"], before: Signal, after: Signal, x: ArrayLike<number>): Map<string, "swings" | "away"> {
  const [was, is] = [signalOf(before), signalOf(after)];
  const out = new Map<string, "swings" | "away">();
  for (const p of c.parts) {
    if (!pins.has(p.id)) continue;
    const net = nl.nets.pinNets.get(p.id)![outputPin(p)];
    const y = is(net);
    const how = y && departed(was(net)![0], y, x);
    if (how) out.set(p.id, how);
  }
  return out;
}

/** An op-amp with a capacitor from its output straight back to its − input. */
const integrates = (c: Circuit, nl: NetlistResult, id: string) => {
  const nets = nl.nets.pinNets.get(id)!;
  return (
    AMPS.has(c.parts.find((p) => p.id === id)!.type) &&
    c.parts.some((p) => {
      const q = nl.nets.pinNets.get(p.id)!;
      return p.type === "capacitor" && q.includes(nets[0]) && q.includes(nets[2]) && nets[0] !== nets[2];
    })
  );
};

/** What the run is done with: a run of this netlist, and its signals. */
export interface Run<R> {
  result: R;
  x: ArrayLike<number>;
  at: Signal;
}

/**
 * Push a balanced circuit, and say which parts that started, or null when it was at rest after all.
 * `run` simulates with a push. A part that only followed what another did (a buffer, pushed along with
 * an oscillator) is left alone in the run that counts: its push could have tripped something else.
 *
 * A part that stays away without swinging has flipped, or has only charged a capacitor through a diode that
 * lets nothing back (a peak detector). What was balanced falls over to either side, so a push the other way
 * tells them apart. A transistor isn't asked: that push would be a large current into its base.
 */
export async function upset<R>(c: Circuit, nl: NetlistResult, first: Signal, when: Omit<Push, "pins">, run: (p: Push) => Promise<Run<R> | null>): Promise<{ result: R; started: string[] } | null> {
  const all = balancedParts(c, nl, first);
  // an integrator follows the part that drives it. Pushed itself it would only jump, which shows in its ramp
  const quiet = new Map([...all].filter(([id]) => !integrates(c, nl, id)));
  let pins = quiet.size ? quiet : all;
  const active = new Map(c.parts.map((p) => [p.id, p]));
  const LAST = 3;
  for (let round = 0; pins.size && round <= LAST; round++) {
    const r = await run({ pins, ...when });
    if (!r || r.x.length < 8) return null;
    const ids = departedParts(c, nl, pins, first, r.at, r.x);
    if (!ids.size) {
      if (pins !== quiet || quiet.size === all.size) return null;
      pins = all;
      continue;
    }
    if (ids.size < pins.size && round < LAST) {
      pins = new Map([...pins].filter(([id]) => ids.has(id)));
      continue;
    }
    const names = (kept: Map<string, unknown>) => c.parts.filter((p) => kept.has(p.id)).map((p) => p.name);
    const unsure = [...ids].filter(([id, how]) => how === "away" && !(active.get(id)!.type in BIPOLAR || active.get(id)!.type in FETS)).map(([id]) => id);
    if (!unsure.length) return { result: r.result, started: names(ids) };
    const other = await run({ pins: new Map([...pins].map(([id, v]) => [id, unsure.includes(id) ? { ...v, volts: -v.volts } : v])), ...when });
    if (!other || other.x.length < 8) return null;
    const too = departedParts(c, nl, pins, first, other.at, other.x);
    // (this run as good as the other one, and it is the last: the live values go on from it)
    if (unsure.every((id) => too.has(id))) return { result: other.result, started: names(too) };
    pins = new Map([...pins].filter(([id]) => !unsure.includes(id) || too.has(id)));
  }
  return null;
}

/** A signal that is only there because of a push (see generateNetlist). */
export const isPush = (vector: string) => vector.includes("oc_push_");

/** The netlist with a push in it, or null when it can't be made. */
export function pushedNetlist(c: Circuit, options: NetlistOptions, push: Push): string | null {
  const nl = generateNetlist(c, { ...options, push });
  return nl.errors.length ? null : nl.text;
}

/** What to tell the reader about it. */
export const startedMessage = (names: string[]) =>
  `${names.length > 3 ? `${names.slice(0, 3).join(", ")} and others` : names.join(names.length === 2 ? " and " : ", ")} started exactly balanced, and would have stayed so for ever. On a real board noise upsets that at once, so the run began with a short push.`;

/** A finished transient run, or the run with a push that replaces it when the circuit only stood balanced. */
export async function withStart(r: SimResult, nl: NetlistResult, c: Circuit, options: NetlistOptions, simulate: (netlist: string) => Promise<SimResult>): Promise<SimResult> {
  if (!r.ok || r.kind !== "tran" || r.stoppedAt !== undefined || !r.x) return r;
  const signals = (q: SimResult): Signal => {
    const at = new Map(q.vectors.map((v) => [v.name, v.re]));
    return (name) => at.get(name);
  };
  let ms = r.ms;
  const u = await upset(c, nl, signals(r), { at: 0, step: parseSpice(c.analysis.tran.step) }, async (push) => {
    const text = pushedNetlist(c, options, push);
    const q = text === null ? null : await simulate(text);
    if (q) ms += q.ms;
    return q?.ok && q.x && q.stoppedAt === undefined ? { result: q, x: q.x.re, at: signals(q) } : null;
  });
  if (!u) return r;
  return { ...u.result, vectors: u.result.vectors.filter((v) => !isPush(v.name)), ms, started: startedMessage(u.started) };
}

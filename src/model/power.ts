/**
 * Power in each part, and parts driven past their rating (a resistor or a regulator getting too hot,
 * an LED with too much current, a lamp on too high a voltage).
 */
import type { Circuit, PartInstance } from "./types";
import { extractNets } from "./nets";
import { eng, parseSpice } from "./units";
import { transformerModel } from "../parts/library";
import { POWER_MOS } from "../parts/models";

/** Power taken by a two-pin part, from its live pin voltages and current (W, always ≥ 0). */
export function partPower(pinNets: string[] | undefined, nodeV: Record<string, number> | undefined, i: number | undefined): number | undefined {
  if (!pinNets || pinNets.length !== 2 || !nodeV || i === undefined) return undefined;
  const v = (n: string) => (n === "0" ? 0 : nodeV[n.toLowerCase()]);
  const a = v(pinNets[0]);
  const b = v(pinNets[1]);
  if (a === undefined || b === undefined) return undefined;
  return Math.abs((a - b) * i);
}

/**
 * Power dissipated in any part from its pin voltages and the current into each pin: Σ V·I over the
 * pins. The pin currents sum to zero, so the reference doesn't matter. Used for transistors,
 * regulators and ICs, whose power two-pin V·I can't give.
 */
export function pinPower(pinNets: string[] | undefined, nodeV: Record<string, number> | undefined, pinI: number[] | undefined): number | undefined {
  if (!pinNets || !nodeV || !pinI || pinI.length !== pinNets.length) return undefined;
  let p = 0;
  for (let k = 0; k < pinNets.length; k++) {
    const v = pinNets[k] === "0" ? 0 : nodeV[pinNets[k].toLowerCase()];
    if (v === undefined || !Number.isFinite(pinI[k])) return undefined;
    p += v * pinI[k];
  }
  return Math.abs(p);
}

/** Power in a part: two-pin V·I, or Σ V·I over its pins when pin currents were measured. */
export function dissipation(pinNets: string[] | undefined, nodeV: Record<string, number> | undefined, i: number | undefined, pinI: number[] | undefined): number | undefined {
  if (pinNets?.length === 2) return partPower(pinNets, nodeV, i);
  return pinPower(pinNets, nodeV, pinI);
}

/**
 * Parts that are limited by heat in their package: what the usual package sheds in free air with no
 * heatsink, at 25 °C ambient and Tj(max) 125–150 °C. Model names pick a power package.
 */
const mosPackage = (p: PartInstance) => {
  const pkg = POWER_MOS[p.params.model ?? ""]?.pkg;
  // the AO34xx SOT-23s: 1 W at the datasheet's 125 °C/W, on a board with some copper
  if (pkg === "SOT-23") return { pkg, max: 1, thetaJa: 125 };
  return pkg ? { pkg, max: 2 } : { pkg: "TO-92", max: 0.4 };
};

const PACKAGES: Record<string, (p: PartInstance) => { pkg: string; max: number; thetaJa?: number }> = {
  npn: (p) => (/TIP|BD1|2N3055|D44/i.test(p.params.model ?? "") ? { pkg: "TO-220", max: 2 } : { pkg: "TO-92", max: 0.625 }),
  pnp: (p) => (/TIP|BD1|MJ2955|D45/i.test(p.params.model ?? "") ? { pkg: "TO-220", max: 2 } : { pkg: "TO-92", max: 0.625 }),
  nmos: mosPackage,
  pmos: mosPackage,
  reg78: () => ({ pkg: "TO-220", max: 2 }),
  lm317: () => ({ pkg: "TO-220", max: 2 }),
  ldo: () => ({ pkg: "SOT-223", max: 1 }),
  opamp_ic: () => ({ pkg: "DIP-8", max: 0.8 }),
  ne555: () => ({ pkg: "DIP-8", max: 0.8 }),
  comparator: () => ({ pkg: "DIP-8", max: 0.8 }),
};

/** The package a heat-limited part comes in, and the power it sheds without a heatsink. */
export function packageOf(p: PartInstance): { pkg: string; max: number; thetaJa?: number } | null {
  return PACKAGES[p.type]?.(p) ?? null;
}

export interface Overload {
  /** what is over its limit, e.g. "0.81 W" */
  actual: string;
  /** the limit, e.g. "0.25 W rating" */
  limit: string;
  /** a sentence for warnings */
  message: string;
}

/**
 * Average forward current of the built-in diodes, from their datasheets (the 1N4148's differs by
 * maker, 150 to 200 mA: the lower one).
 */
export const DIODE_IAV: Record<string, number> = { D1N4148: 0.15, D1N4001: 1, D1N5819: 1 };

/** Diodes are rated for their average current: a rectifier's RMS is far higher, and fine. */
export const ratedByAverage = (p: PartInstance) => p.type === "diode" || p.type === "schottky";

/** The part's limit, when it has one: max power (resistor, lamp, Zener) or max current (LED, diode, inductor). */
export function ratingOf(p: PartInstance): { kind: "power" | "current" | "voltage"; max: number } | null {
  if (p.type === "resistor") return { kind: "power", max: parseSpice(p.params.prated ?? "250m") || 0.25 };
  // a lamp tolerates a little over-voltage; 20% over its wattage shortens its life a lot
  if (p.type === "lamp") return { kind: "power", max: 1.2 * (parseSpice(p.params.P ?? "5") || 5) };
  if (p.type === "zener") return { kind: "power", max: parseSpice(p.params.prated ?? "500m") || 0.5 };
  if (ratedByAverage(p)) {
    const i = DIODE_IAV[p.params.model ?? ""];
    return i ? { kind: "current", max: i } : null;
  }
  if (p.type === "inductor") {
    const i = parseSpice(p.params.irated ?? "");
    return i > 0 ? { kind: "current", max: i } : null;
  }
  if (p.type === "led") return { kind: "current", max: parseSpice(p.params.imax ?? "30m") || 0.03 };
  if (p.type === "optocoupler") return { kind: "current", max: parseSpice(p.params.ifmax ?? "50m") || 0.05 };
  if (p.type === "speaker") return { kind: "power", max: parseSpice(p.params.prated ?? "1") || 1 };
  if (p.type === "electrolytic") return { kind: "voltage", max: parseSpice(p.params.vrated ?? "25") || 25 };
  // a transformer: the secondary's rated RMS current, VA / Vs (only when it's given by its rating)
  if (p.type === "transformer") {
    const m = transformerModel(p.params);
    return m.isRated ? { kind: "current", max: m.iSecRated } : null;
  }
  const pk = packageOf(p);
  if (pk) return { kind: "power", max: pk.max };
  return null;
}

/**
 * A voltage a part must keep within: V(pins[0]) − V(pins[1]) at most max (a diode's reverse voltage,
 * a regulator's input), or at least min (a regulator's headroom above its dropout).
 */
export interface Stress {
  pins: [number, number];
  max?: number;
  min?: number;
  /** what the voltage is, for messages: "reverse voltage" */
  what: string;
  /** what to do about it */
  advice: string;
}

/** Repetitive peak reverse voltage (VRRM) of the built-in diode models. */
export const VRRM: Record<string, number> = { D1N4148: 100, D1N4001: 50, D1N5819: 40 };

/** The small-signal MOSFETs' limits (the power ones are with their models). */
const SMALL_MOS: Record<string, { vds: number; vgs: number }> = { M2N7000: { vds: 60, vgs: 20 }, MBS250: { vds: 45, vgs: 20 } };

const REG_DROPOUT: Record<string, number> = { reg78: 2, lm317: 1.5 };

/** The voltages a part must stay within. */
export function stressesOf(p: PartInstance): Stress[] {
  const model = p.params.model ?? "";
  const vrrm = VRRM[model];
  if ((p.type === "diode" || p.type === "schottky") && vrrm)
    return [{ pins: [1, 0], max: vrrm, what: "reverse voltage", advice: `a ${model.replace(/^D/, "")} is rated for ${vrrm} V: use a higher-voltage diode (a 1N4004 takes 400 V).` }];
  const mos = POWER_MOS[model] ?? SMALL_MOS[model];
  if ((p.type === "nmos" || p.type === "pmos") && mos) {
    // pins D, G, S; a P-channel's voltages are the other way round
    const [a, b] = p.type === "nmos" ? [0, 2] : [2, 0];
    const name = model.replace(/^M(?=2N|BS)/, "");
    const gate = { max: mos.vgs, what: "between its gate and source", advice: `the ${name}'s gate takes ±${mos.vgs} V: clamp it with a Zener, or drive it with less.` };
    return [
      { pins: [a, b], max: mos.vds, what: "between its drain and source", advice: `the ${name} is rated for ${mos.vds} V: clamp the voltage, or use a higher-voltage MOSFET.` },
      { pins: [1, 2], ...gate },
      { pins: [2, 1], ...gate },
    ];
  }
  if (p.type === "bridge" && vrrm)
    return [{ pins: [2, 3], max: vrrm, what: "reverse voltage on its diodes", advice: `its ${model.replace(/^D/, "")} diodes are rated for ${vrrm} V: use a higher-voltage bridge.` }];
  if (p.type === "reg78" || p.type === "ldo") {
    const vinMax = p.type === "ldo" ? 15 : 35;
    const drop = p.type === "ldo" ? parseSpice(p.params.dropout ?? "1.1") || 1.1 : REG_DROPOUT.reg78;
    return [
      { pins: [0, 2], max: vinMax, what: "on its input", advice: `the input is rated for ${vinMax} V at most.` },
      { pins: [0, 1], min: drop, what: "of headroom from IN to OUT", advice: `it needs ${drop} V to regulate: use a bigger reservoir capacitor or a higher input voltage.` },
    ];
  }
  if (p.type === "lm317")
    return [
      { pins: [0, 1], max: 40, what: "from IN to OUT", advice: "the LM317 takes 40 V across it at most." },
      { pins: [0, 1], min: REG_DROPOUT.lm317, what: "of headroom from IN to OUT", advice: "it needs 1.5 V to regulate: use a bigger reservoir capacitor or a higher input voltage." },
    ];
  return [];
}

/** The first stress a part is outside of, from the highest and lowest value of each stress voltage. */
export function stressOverload(p: PartInstance, range: { max: number; min: number }[]): Overload | null {
  const ss = stressesOf(p);
  for (let k = 0; k < ss.length; k++) {
    const st = ss[k];
    const r = range[k];
    if (!r) continue;
    if (st.max !== undefined && r.max > st.max)
      return { actual: eng(r.max, "V"), limit: `${eng(st.max, "V")} rating`, message: `${p.name} has ${eng(r.max, "V", 3)} ${st.what}, over ${eng(st.max, "V")}: ${st.advice}` };
    if (st.min !== undefined && r.min < st.min && r.max > -1e9)
      return {
        actual: eng(r.min, "V"),
        limit: `${eng(st.min, "V")} minimum`,
        message: `${p.name} drops out of regulation: only ${eng(r.min, "V", 3)} ${st.what} at its lowest, and ${st.advice}`,
      };
  }
  return null;
}

/** Each stress voltage of a part at one moment (live operating point). */
export function stressValues(p: PartInstance, pinNets: string[] | undefined, nodeV: Record<string, number> | undefined): { max: number; min: number }[] {
  if (!pinNets || !nodeV) return [];
  const v = (k: number) => (pinNets[k] === "0" ? 0 : nodeV[pinNets[k]?.toLowerCase()]);
  return stressesOf(p).map((st) => {
    const a = v(st.pins[0]);
    const b = v(st.pins[1]);
    const d = a === undefined || b === undefined ? NaN : a - b;
    if (!Number.isFinite(d) || (st.min !== undefined && !powered(p, v))) return { max: -Infinity, min: Infinity };
    return { max: d, min: d };
  });
}

/**
 * A regulator only "drops out" when its input is on: with IN within a volt of its ground (or ADJ)
 * pin, there's nothing to regulate yet (a supply at t = 0, an unpowered board).
 */
export function powered(p: PartInstance, v: (k: number) => number | undefined): boolean {
  if (p.type !== "reg78" && p.type !== "ldo" && p.type !== "lm317") return true;
  const vin = v(0);
  const ref = v(2);
  return vin !== undefined && ref !== undefined && vin - ref > 1;
}

/** Voltage from a part's first pin to its second, from live node voltages. */
export function partVoltage(pinNets: string[] | undefined, nodeV: Record<string, number> | undefined): number | undefined {
  if (!pinNets || pinNets.length < 2 || !nodeV) return undefined;
  const v = (n: string) => (n === "0" ? 0 : nodeV[n.toLowerCase()]);
  const a = v(pinNets[0]);
  const b = v(pinNets[1]);
  return a === undefined || b === undefined ? undefined : a - b;
}

/** an electrolytic tolerates about a volt of reverse bias before its oxide layer breaks down */
const REVERSE_OK = 1;

export function overloadOf(p: PartInstance, power: number | undefined, i: number | undefined, v?: number): Overload | null {
  const r = ratingOf(p);
  if (!r) return null;
  if (r.kind === "voltage") {
    if (v === undefined) return null;
    if (v < -REVERSE_OK)
      return { actual: `${eng(v, "V")}`, limit: "reverse bias", message: `${p.name} is reverse biased (${eng(v, "V")} on its + lead): an electrolytic capacitor can heat up and burst. Turn it round.` };
    if (v > r.max) return { actual: eng(v, "V"), limit: `${eng(r.max, "V")} rating`, message: `${p.name} has ${eng(v, "V")} across it, over its ${eng(r.max, "V")} rating: use a higher-voltage capacitor.` };
    return null;
  }
  if (r.kind === "power") {
    if (power === undefined || !(power > r.max)) return null;
    const pk = packageOf(p);
    if (pk) {
      const limit = `the ~${eng(pk.max, "W")} a ${pk.pkg} sheds without a heatsink`;
      return { actual: eng(power, "W"), limit, message: `${p.name} dissipates ${eng(power, "W")}, over ${limit}: it would overheat. Add a heatsink, or drop less voltage across it.` };
    }
    if (p.type === "zener")
      return { actual: eng(power, "W"), limit: `${eng(r.max, "W")} rating`, message: `${p.name} dissipates ${eng(power, "W")}, over its ${eng(r.max, "W")} rating: it would overheat. Use a bigger Zener, or put less current through it.` };
    const rated = p.type === "lamp" ? `${eng(r.max / 1.2, "W")} lamp` : `${eng(r.max, "W")} rating`;
    return { actual: eng(power, "W"), limit: rated, message: `${p.name} takes ${eng(power, "W")}, over its ${rated}: it would overheat${p.type === "lamp" ? " and burn out" : ""}.` };
  }
  if (i === undefined || !(Math.abs(i) > r.max)) return null;
  if (p.type === "transformer")
    return {
      actual: eng(Math.abs(i), "A"),
      limit: `${eng(r.max, "A")} rated secondary current`,
      message: `${p.name}'s secondary carries ${eng(Math.abs(i), "A")} RMS, over the ${eng(r.max, "A")} its ${eng(transformerModel(p.params).va, "VA")} rating allows: it would overheat. Use a bigger transformer, or draw less current.`,
    };
  if (ratedByAverage(p))
    return { actual: eng(Math.abs(i), "A"), limit: `${eng(r.max, "A")} average rating`, message: `${p.name} carries ${eng(Math.abs(i), "A")} on average, over the ${eng(r.max, "A")} a ${(p.params.model ?? "").replace(/^D/, "")} is rated for: use a bigger diode.` };
  if (p.type === "inductor")
    return { actual: eng(Math.abs(i), "A"), limit: `${eng(r.max, "A")} rating`, message: `${p.name} carries ${eng(Math.abs(i), "A")}, over its ${eng(r.max, "A")} rating: it would overheat, or saturate and lose inductance. Use a bigger one.` };
  return { actual: eng(Math.abs(i), "A"), limit: `${eng(r.max, "A")} maximum`, message: `${p.name} carries ${eng(Math.abs(i), "A")}, over its ${eng(r.max, "A")} maximum: add or increase its series resistor.` };
}

/** Every part over its rating, from live operating-point values. */
export function overloads(
  c: Circuit,
  live: { nodeV: Record<string, number>; partI: Record<string, number>; pinI?: Record<string, number[]> } | null | undefined,
): Map<string, Overload> {
  const out = new Map<string, Overload>();
  if (!live) return out;
  const rated = c.parts.filter((p) => ratingOf(p) || stressesOf(p).length);
  if (!rated.length) return out;
  const nets = extractNets(c);
  for (const p of rated) {
    const i = live.partI[p.id];
    const pins = nets.pinNets.get(p.id);
    const o = overloadOf(p, dissipation(pins, live.nodeV, i, live.pinI?.[p.id]), i, partVoltage(pins, live.nodeV));
    // a regulator with no input yet isn't "dropping out": only judge headroom once IN is powered
    const st = stressOverload(p, stressValues(p, pins, live.nodeV));
    const merged = mergeOverloads(o, st);
    if (merged) out.set(p.id, merged);
  }
  return out;
}

/** Two findings on one part, as one. */
export function mergeOverloads(a: Overload | null, b: Overload | null): Overload | null {
  if (!a || !b) return a ?? b;
  return { actual: `${a.actual}, ${b.actual}`, limit: `${a.limit}; ${b.limit}`, message: `${a.message} ${b.message}` };
}

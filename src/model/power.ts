/**
 * Power in each part, and parts driven past their rating (a resistor or a regulator getting too hot,
 * an LED with too much current, a lamp on too high a voltage).
 */
import type { Circuit, PartInstance } from "./types";
import { extractNets } from "./nets";
import { eng, parseSpice } from "./units";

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
const PACKAGES: Record<string, (p: PartInstance) => { pkg: string; max: number }> = {
  npn: (p) => (/TIP|BD1|2N3055|D44/i.test(p.params.model ?? "") ? { pkg: "TO-220", max: 2 } : { pkg: "TO-92", max: 0.625 }),
  pnp: (p) => (/TIP|BD1|MJ2955|D45/i.test(p.params.model ?? "") ? { pkg: "TO-220", max: 2 } : { pkg: "TO-92", max: 0.625 }),
  nmos: (p) => (/IRF|IRL|STP|FQP/i.test(p.params.model ?? "") ? { pkg: "TO-220", max: 2 } : { pkg: "TO-92", max: 0.4 }),
  pmos: (p) => (/IRF|IRL|STP|FQP/i.test(p.params.model ?? "") ? { pkg: "TO-220", max: 2 } : { pkg: "TO-92", max: 0.4 }),
  reg78: () => ({ pkg: "TO-220", max: 2 }),
  lm317: () => ({ pkg: "TO-220", max: 2 }),
  ldo: () => ({ pkg: "SOT-223", max: 1 }),
  opamp_ic: () => ({ pkg: "DIP-8", max: 0.8 }),
  ne555: () => ({ pkg: "DIP-8", max: 0.8 }),
  comparator: () => ({ pkg: "DIP-8", max: 0.8 }),
};

/** The package a heat-limited part comes in, and the power it sheds without a heatsink. */
export function packageOf(p: PartInstance): { pkg: string; max: number } | null {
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

/** The part's limit, when it has one: max power (resistor, lamp) or max current (LED). */
export function ratingOf(p: PartInstance): { kind: "power" | "current" | "voltage"; max: number } | null {
  if (p.type === "resistor") return { kind: "power", max: parseSpice(p.params.prated ?? "250m") || 0.25 };
  // a lamp tolerates a little over-voltage; 20% over its wattage shortens its life a lot
  if (p.type === "lamp") return { kind: "power", max: 1.2 * (parseSpice(p.params.P ?? "5") || 5) };
  if (p.type === "led") return { kind: "current", max: parseSpice(p.params.imax ?? "30m") || 0.03 };
  if (p.type === "optocoupler") return { kind: "current", max: parseSpice(p.params.ifmax ?? "50m") || 0.05 };
  if (p.type === "speaker") return { kind: "power", max: parseSpice(p.params.prated ?? "1") || 1 };
  if (p.type === "electrolytic") return { kind: "voltage", max: parseSpice(p.params.vrated ?? "25") || 25 };
  const pk = packageOf(p);
  if (pk) return { kind: "power", max: pk.max };
  return null;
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
    const rated = p.type === "lamp" ? `${eng(r.max / 1.2, "W")} lamp` : `${eng(r.max, "W")} rating`;
    return { actual: eng(power, "W"), limit: rated, message: `${p.name} takes ${eng(power, "W")}, over its ${rated}: it would overheat${p.type === "lamp" ? " and burn out" : ""}.` };
  }
  if (i === undefined || !(Math.abs(i) > r.max)) return null;
  return { actual: eng(Math.abs(i), "A"), limit: `${eng(r.max, "A")} maximum`, message: `${p.name} carries ${eng(Math.abs(i), "A")}, over its ${eng(r.max, "A")} maximum: add or increase its series resistor.` };
}

/** Every part over its rating, from live operating-point values. */
export function overloads(
  c: Circuit,
  live: { nodeV: Record<string, number>; partI: Record<string, number>; pinI?: Record<string, number[]> } | null | undefined,
): Map<string, Overload> {
  const out = new Map<string, Overload>();
  if (!live) return out;
  const rated = c.parts.filter((p) => ratingOf(p));
  if (!rated.length) return out;
  const nets = extractNets(c);
  for (const p of rated) {
    const i = live.partI[p.id];
    const pins = nets.pinNets.get(p.id);
    const o = overloadOf(p, dissipation(pins, live.nodeV, i, live.pinI?.[p.id]), i, partVoltage(pins, live.nodeV));
    if (o) out.set(p.id, o);
  }
  return out;
}

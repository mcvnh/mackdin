/**
 * Power in each two-pin part, and parts driven past their rating (a resistor getting too hot,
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

export interface Overload {
  /** what is over its limit, e.g. "0.81 W" */
  actual: string;
  /** the limit, e.g. "0.25 W rating" */
  limit: string;
  /** a sentence for warnings */
  message: string;
}

/** The part's limit, when it has one: max power (resistor, lamp) or max current (LED). */
export function ratingOf(p: PartInstance): { kind: "power" | "current"; max: number } | null {
  if (p.type === "resistor") return { kind: "power", max: parseSpice(p.params.prated ?? "250m") || 0.25 };
  // a lamp tolerates a little over-voltage; 20% over its wattage shortens its life a lot
  if (p.type === "lamp") return { kind: "power", max: 1.2 * (parseSpice(p.params.P ?? "5") || 5) };
  if (p.type === "led") return { kind: "current", max: parseSpice(p.params.imax ?? "30m") || 0.03 };
  return null;
}

export function overloadOf(p: PartInstance, power: number | undefined, i: number | undefined): Overload | null {
  const r = ratingOf(p);
  if (!r) return null;
  if (r.kind === "power") {
    if (power === undefined || !(power > r.max)) return null;
    const rated = p.type === "lamp" ? `${eng(r.max / 1.2, "W")} lamp` : `${eng(r.max, "W")} rating`;
    return { actual: eng(power, "W"), limit: rated, message: `${p.name} takes ${eng(power, "W")}, over its ${rated}: it would overheat${p.type === "lamp" ? " and burn out" : ""}.` };
  }
  if (i === undefined || !(Math.abs(i) > r.max)) return null;
  return { actual: eng(Math.abs(i), "A"), limit: `${eng(r.max, "A")} maximum`, message: `${p.name} carries ${eng(Math.abs(i), "A")}, over its ${eng(r.max, "A")} maximum: add or increase its series resistor.` };
}

/** Every part over its rating, from live operating-point values. */
export function overloads(c: Circuit, live: { nodeV: Record<string, number>; partI: Record<string, number> } | null | undefined): Map<string, Overload> {
  const out = new Map<string, Overload>();
  if (!live) return out;
  const rated = c.parts.filter((p) => ratingOf(p));
  if (!rated.length) return out;
  const nets = extractNets(c);
  for (const p of rated) {
    const i = live.partI[p.id];
    const o = overloadOf(p, partPower(nets.pinNets.get(p.id), live.nodeV, i), i);
    if (o) out.set(p.id, o);
  }
  return out;
}

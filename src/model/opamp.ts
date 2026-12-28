/** Op-amps used outside what they are made for: their supply, their inputs, and an output that is stuck. */
import type { Circuit, PartInstance } from "./types";
import { extractNets } from "./nets";
import type { Stress, StressRange } from "./power";
import { eng } from "./units";
import { OPAMPS } from "../parts/library";

/** An op-amp's supply, and how near its rails its inputs may come. Pins −, +, out, V+, V−. */
export function opampStresses(p: PartInstance): Stress[] {
  const name = p.params.model in OPAMPS ? p.params.model : "LM358";
  const { supply, cm } = OPAMPS[name];
  const an = /^(LM|NE|MCP|OPA|AD)/.test(name) ? "an" : "a";
  const near = (v: number, rail: string, inside: string, outside: string) => (v === 0 ? rail : `${eng(Math.abs(v), "V")} ${v < 0 ? inside : outside} ${rail}`);
  const range = `from ${near(cm[0], "V−", "above", "below")} to ${near(cm[1], "V+", "below", "above")}`;
  const inputs = (rail: string, side: string) => (r: StressRange) => ({
    limit: `inputs ${range}`,
    message: `${p.name}'s inputs are ${r.max < 0 ? `within ${eng(-r.max, "V", 3)} of` : `${eng(r.max, "V", 3)} ${side}`} ${rail}, outside the range ${an} ${name} is guaranteed to work in (${range}). A real one's output can be wrong there${r.max > 0.5 ? ", and it may be damaged" : ""}: change the supply, divide the inputs down, or use an op-amp with a wider input range.`,
  });
  return [
    { pins: [3, 4], max: supply[1], what: "between its supply pins", advice: `${an} ${name} takes ${eng(supply[1], "V")} at most.` },
    {
      pins: [3, 4],
      role: "supply",
      min: supply[0],
      what: "between its supply pins",
      advice: "",
      say: (r) => ({ limit: `${eng(supply[0], "V")} minimum supply`, message: `${p.name} has a supply of only ${eng(r.max, "V", 3)}: ${an} ${name} needs at least ${eng(supply[0], "V")} to work as its datasheet says.` }),
    },
    { pins: [0, 3], also: [1, 3], role: "inputs", max: cm[1], what: "", advice: "", say: inputs("V+", "above") },
    { pins: [4, 0], also: [4, 1], role: "inputs", max: cm[0], what: "", advice: "", say: inputs("V−", "below") },
  ];
}

/** Inputs further apart than this aren't held together by feedback (offset voltages are a few mV). */
const APART = 10e-3;

/**
 * Op-amps that don't amplify at the operating point: an AC or noise analysis works out small signals
 * around it, so a stuck output gives a response that means nothing.
 */
export function stuckOpamps(c: Circuit, nodeV: Record<string, number> | undefined): string[] {
  const amps = c.parts.filter((p) => p.type === "opamp_ic" || p.type === "opamp5");
  if (!amps.length || !nodeV) return [];
  const nets = extractNets(c);
  return amps.flatMap((p) => {
    const [inn, inp, out] = (nets.pinNets.get(p.id) ?? []).map((n) => (n === "0" ? 0 : nodeV[n.toLowerCase()]));
    if (inn === undefined || inp === undefined || out === undefined || Math.abs(inp - inn) < APART) return [];
    return [`${p.name}'s output is stuck at ${eng(out, "V", 3)}: at DC its inputs are ${eng(Math.abs(inp - inn), "V", 3)} apart, so it doesn't amplify, and this response isn't the amplifier's. Check its feedback, and that its input signal has a DC level it can work at.`];
  });
}

import { getDef } from "../parts/library";
import type { NetResult } from "./nets";
import type { Circuit } from "./types";

/** Parts whose pins name a net best: the active part a designer reasons about, then passives, sources last. */
const NAME_RANK: Record<string, number> = { Semiconductors: 0, ICs: 0, Amplifiers: 0, Logic: 1, Passive: 2, Sources: 4 };
/**
 * Pins that name what a net *is*: an output, a collector or drain, a regulator's OUT. An op-amp
 * follower's output net touches both "out" and "−", and is its output, not its input.
 */
const OUTPUT_PIN = /^(out|q|q̄|c|d|vout|y)$/i;

/**
 * An automatic net name (N001) means nothing to the reader: name it after a pin it touches,
 * "Q1.C", preferring a transistor's or IC's pin over a resistor's. Named nets keep their name.
 */
export function pinNetName(net: string, nl: { nets: NetResult }, circuit: Circuit): string | null {
  if (!/^n\d+$/i.test(net)) return null;
  let best = null as { rank: number; name: string } | null;
  for (const p of circuit.parts) {
    const nets = nl.nets.pinNets.get(p.id);
    if (!nets) continue;
    const def = getDef(p.type);
    if (def.category === "Probes & wiring" || p.type === "ground" || p.type === "label") continue;
    for (let k = 0; k < nets.length; k++) {
      if (nets[k] !== net || !def.pins[k]) continue;
      // on a multi-pin part, an output pin names the net better than an input on the same net
      const rank = (NAME_RANK[def.category] ?? 3) - (def.pins.length > 2 && OUTPUT_PIN.test(def.pins[k].name) ? 0.5 : 0);
      if (!best || rank < best.rank) best = { rank, name: `${p.name}.${def.pins.length > 2 || !/^\d+$/.test(def.pins[k].name) ? def.pins[k].name : k + 1}` };
    }
  }
  return best?.name ?? null;
}

/** Truth tables: every combination of the board's logic inputs, simulated, and the shortest formula for each output. */
import { generateNetlist } from "../model/netlist";
import type { Circuit, PartInstance } from "../model/types";
import { extractNets } from "../model/nets";
import { parseSpice } from "../model/units";
import { getDef, logicLevel } from "../parts/library";
import { CD4511, holdsDigit } from "../parts/logicChips";
import { componentOf } from "../parts/user";
import type { SimResult } from "./engine";

/** 64 rows: more is a long read, and a long wait in a slow browser. */
export const MAX_TRUTH_INPUTS = 6;

export type Level = "1" | "0" | "?";

export interface TruthTable {
  inputs: { id: string; name: string }[];
  outputs: { id: string; name: string }[];
  /** counting up in binary, the first input the highest bit */
  rows: { in: ("0" | "1")[]; out: Level[] }[];
}

/** Parts that remember: their outputs aren't a function of the inputs alone. */
const MEMORY = new Set(["dff", "jkff", "tff", "srlatch", "counter4", "cd4017", "hc595", "ne555"]);
export function remembering(c: Circuit): string[] {
  const nets = extractNets(c);
  const parts = c.parts.filter((p) => {
    const inside = componentOf(p.type)?.circuit;
    return MEMORY.has(p.type) || (p.type === CD4511 && holdsDigit(nets.pinNets.get(p.id), (net) => nets.dangling.has(net))) || (inside && remembering(inside).length > 0);
  });
  const loops = loopedGates(c);
  return c.parts.filter((p) => parts.includes(p) || loops.has(p.id)).map((p) => p.name);
}

/** Gates whose output comes back to one of their inputs, straight or through other gates: a latch, however it is drawn. */
function loopedGates(c: Circuit): Set<string> {
  const { pinNets } = extractNets(c);
  const gates = c.parts.flatMap((p) => {
    const pins = getDef(p.type).pins;
    const out = pins.findIndex((q) => q.name === "out");
    if (getDef(p.type).category !== "Logic" || out < 0 || pins.length < 2) return [];
    const nets = pinNets.get(p.id)!;
    return [{ id: p.id, out: nets[out], ins: nets.filter((n, k) => k !== out && n !== "0") }];
  });
  const looped = new Set<string>();
  for (const g of gates) {
    const seen = new Set([g.out]);
    for (const net of seen) for (const next of gates) if (next.ins.includes(net)) seen.add(next.out);
    // `seen` starts with the gate's own output, so ask whether something it drives feeds it
    if (g.ins.some((n) => seen.has(n))) looped.add(g.id);
  }
  return looped;
}

const byName = (a: PartInstance, b: PartInstance) => a.name.localeCompare(b.name, undefined, { numeric: true });

export const truthInputs = (c: Circuit) => c.parts.filter((p) => p.type === "logicin").sort(byName);
export const truthOutputs = (c: Circuit) => c.parts.filter((p) => p.type === "logicprobe").sort(byName);

/** The circuit with its logic inputs set. */
export const withInputs = (c: Circuit, ids: string[], bits: string[]): Circuit => ({
  ...c,
  parts: c.parts.map((p) => (ids.includes(p.id) ? { ...p, params: { ...p.params, state: bits[ids.indexOf(p.id)] } } : p)),
});

/** What a table depends on: the circuit as it is simulated, whichever way its inputs are flipped. */
export function truthKey(c: Circuit): string {
  const ins = truthInputs(c);
  const zero = withInputs(c, ins.map((p) => p.id), ins.map(() => "0"));
  const nl = generateNetlist(zero, { analysis: "op" });
  return [nl.text.slice(nl.text.indexOf("\n")), ...ins.map((p) => p.name), ...truthOutputs(c).map((p) => `${p.name} ${p.params.vdd} ${nl.nets.pinNets.get(p.id)?.[0]}`)].join("\n");
}

/**
 * The ways to nudge the outputs, one digit each: all up and all down, then up and down by turns, so
 * that any two outputs are also nudged apart (a latch's Q and Q̅).
 */
export function nudges(n: number): boolean[][] {
  const out: boolean[][] = [];
  for (let bit = 0; bit === 0 || 1 << (bit - 1) < n; bit++)
    for (const flip of [false, true]) out.push(Array.from({ length: n }, (_, k) => (bit === 0 ? !flip : !!((k >> (bit - 1)) & 1) !== flip)));
  return out;
}

/** The deck with 10 MΩ from each output to a level, where the solver also starts it: a driven output doesn't notice. */
function nudged(deck: string, nets: string[], volts: number[]): string {
  const lines = nets.flatMap((net, k) => (net === "0" ? [] : [`Voc_tt${k} oc_tt${k} 0 ${volts[k]}`, `Roc_tt${k} oc_tt${k} ${net} 10Meg`, `.nodeset v(${net})=${volts[k]}`]));
  return deck.replace(/\n\.end\s*$/, `\n${lines.join("\n")}\n.end`);
}

/** Run every combination, each from several starts: an output that follows the nudge has no level of its own. Throws with a readable message when the circuit can't be simulated. */
export async function truthTable(c: Circuit, simulate: (text: string) => Promise<SimResult>): Promise<TruthTable> {
  const ins = truthInputs(c);
  const outs = truthOutputs(c);
  const rows: TruthTable["rows"] = [];
  for (let k = 0; k < 2 ** ins.length; k++) {
    const bits = ins.map((_, i) => ((k >> (ins.length - 1 - i)) & 1 ? "1" : "0") as "0" | "1");
    const nl = generateNetlist(withInputs(c, ins.map((p) => p.id), bits), { analysis: "op" });
    if (nl.errors.length) throw new Error(nl.errors[0]);
    const nets = outs.map((p) => nl.nets.pinNets.get(p.id)![0]);
    const seen: Level[][] = [];
    for (const up of nudges(outs.length)) {
      const r = await simulate(nudged(nl.text, nets, outs.map((p, i) => (up[i] ? parseSpice(p.params.vdd ?? "") || 5 : 0))));
      const volts = (net: string) => (net === "0" ? 0 : r.vectors.find((v) => v.name === `v(${net.toLowerCase()})`)?.re[0]);
      seen.push(outs.map((p, i) => (r.ok ? (logicLevel(p.params, volts(nets[i])) ?? "?") : "?")));
      if (seen.at(-1)!.every((v) => v === "?")) break;
    }
    rows.push({ in: bits, out: outs.map((_, i) => (seen.every((s) => s[i] === seen[0][i]) ? seen[0][i] : "?")) });
  }
  const named = (p: PartInstance) => ({ id: p.id, name: p.name });
  return { inputs: ins.map(named), outputs: outs.map(named), rows };
}

/** A product of inputs: `care` has a bit for each input in it, and `value` that bit when it isn't inverted. */
interface Term {
  value: number;
  care: number;
}

/**
 * The shortest sum of products for one output (Quine–McCluskey): "A·B + C̅". Null when the output
 * isn't 0 or 1 in every row.
 */
export function formula(t: TruthTable, output: number): string | null {
  const col = t.rows.map((r) => r.out[output]);
  if (col.some((v) => v === "?")) return null;
  const ones = col.flatMap((v, k) => (v === "1" ? [k] : []));
  if (!ones.length) return "0";
  if (ones.length === col.length) return "1";
  const n = t.inputs.length;
  // merge terms that differ in one input until none do: what is left are the prime terms
  let level: Term[] = ones.map((value) => ({ value, care: 2 ** n - 1 }));
  const prime: Term[] = [];
  while (level.length) {
    const next = new Map<string, Term>();
    const used = new Set<Term>();
    for (const a of level)
      for (const b of level) {
        const diff = a.value ^ b.value;
        if (a.care !== b.care || !diff || diff & (diff - 1)) continue;
        used.add(a).add(b);
        const m = { value: a.value & ~diff, care: a.care & ~diff };
        next.set(`${m.value},${m.care}`, m);
      }
    prime.push(...level.filter((q) => !used.has(q)));
    level = [...next.values()];
  }
  const covers = (q: Term, k: number) => (k & q.care) === q.value;
  const size = (q: Term) => q.care.toString(2).replace(/0/g, "").length;
  // the fewest terms that cover every 1, then the fewest letters: tried in full, as there are few
  let best: Term[] | null = null;
  const cost = (s: Term[]) => s.length * 100 + s.reduce((sum, q) => sum + size(q), 0);
  let tries = 0;
  const search = (chosen: Term[], left: number[]) => {
    if (best && cost(chosen) >= cost(best)) return;
    if (!left.length) return void (best = chosen);
    if (best && ++tries > 20000) return;
    // the 1 with the fewest terms to choose from
    const options = left.map((k) => prime.filter((q) => covers(q, k))).reduce((a, b) => (b.length < a.length ? b : a));
    for (const q of [...options].sort((a, b) => size(a) - size(b))) search([...chosen, q], left.filter((k) => !covers(q, k)));
  };
  search([], ones);
  const bar = (name: string) => [...name].map((ch) => `${ch}\u0305`).join("");
  const long = t.inputs.some((i) => i.name.length > 1);
  const text = (q: Term) => t.inputs.flatMap((i, k) => { const bit = 1 << (n - 1 - k); return q.care & bit ? [q.value & bit ? i.name : bar(i.name)] : []; }).join(long ? " · " : "·");
  return best!.sort((a: Term, b: Term) => b.value - a.value).map(text).join(" + ");
}

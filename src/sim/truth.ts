/** Truth tables: every combination of the board's logic inputs, simulated, and the shortest formula for each output. */
import { generateNetlist } from "../model/netlist";
import type { Circuit, PartInstance } from "../model/types";
import { logicLevel } from "../parts/library";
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
const MEMORY = new Set(["dff", "jkff", "tff", "srlatch", "counter4", "cd4017", "ne555"]);
export const remembering = (c: Circuit): string[] =>
  c.parts.flatMap((p) => {
    const inside = componentOf(p.type)?.circuit;
    return MEMORY.has(p.type) || (inside && remembering(inside).length) ? [p.name] : [];
  });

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

/** Run every combination. Throws with a readable message when the circuit can't be simulated. */
export async function truthTable(c: Circuit, simulate: (text: string) => Promise<SimResult>): Promise<TruthTable> {
  const ins = truthInputs(c);
  const outs = truthOutputs(c);
  const rows: TruthTable["rows"] = [];
  for (let k = 0; k < 2 ** ins.length; k++) {
    const bits = ins.map((_, i) => ((k >> (ins.length - 1 - i)) & 1 ? "1" : "0") as "0" | "1");
    const nl = generateNetlist(withInputs(c, ins.map((p) => p.id), bits), { analysis: "op" });
    if (nl.errors.length) throw new Error(nl.errors[0]);
    const r = await simulate(nl.text);
    const volts = (p: PartInstance) => {
      const net = nl.nets.pinNets.get(p.id)![0];
      return net === "0" ? 0 : r.vectors.find((v) => v.name === `v(${net.toLowerCase()})`)?.re[0];
    };
    rows.push({ in: bits, out: outs.map((p) => (r.ok ? (logicLevel(p.params, volts(p)) ?? "?") : "?")) });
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

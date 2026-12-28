/**
 * The expressions the user added, worked out again for every run. They are kept as text and join each
 * result as vectors, so cursors, measurements and CSV export treat them like any other signal.
 */
import { getDef } from "../parts/library";
import type { NetlistResult } from "../model/netlist";
import type { Circuit } from "../model/types";
import type { SimResult } from "../sim/engine";
import { splitSwept } from "../sim/sweep";
import { evalExpr, EXPR_PREFIX } from "./expr";

export const isExpr = (name: string) => name.startsWith(EXPR_PREFIX);

/** "v(r1.1)" and "v(q1.c)" to the vector of the net that pin is on, whichever pin the net is shown by. */
function pinAliases(nl: NetlistResult | null, c: Circuit): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of nl ? c.parts : [])
    nl!.nets.pinNets.get(p.id)?.forEach((net, k) => {
      const pin = getDef(p.type).pins[k];
      if (!pin || net === "0") return;
      for (const n of [pin.name, String(k + 1)]) out.set(`v(${p.name}.${n})`.toLowerCase().replace(/\s+/g, ""), `v(${net.toLowerCase()})`);
    });
  return out;
}

/** An expression with numbered nets, which an edit renumbers, written with the names they are shown by. */
export const namedNets = (src: string, labels: Record<string, string>) => src.replace(/v\(\s*(n\d+)\s*\)/gi, (m, n: string) => labels[`v(${n.toLowerCase()})`] ?? m);

/**
 * The result with these expressions as its last vectors, in place of any it had, and why each one
 * that couldn't be worked out has no value in this run.
 */
export function withExprs(r: SimResult, exprs: readonly string[], nl: NetlistResult | null, c: Circuit, labels: Record<string, string>): { result: SimResult; errors: Record<string, string> } {
  const own = r.vectors.filter((v) => !isExpr(v.name));
  const errors: Record<string, string> = {};
  if (!exprs.length || !r.x) return { result: own.length === r.vectors.length ? r : { ...r, vectors: own }, errors };
  const base: SimResult = { ...r, vectors: own };
  const swept = Object.fromEntries(
    own.map((v) => {
      const { base: b, run } = splitSwept(v.name);
      const l = labels[b] ?? b;
      return [v.name, run ? `${l} @ ${run}` : l];
    }),
  );
  const runs = [...new Set(own.map((v) => splitSwept(v.name).run).filter((x): x is string => !!x))];
  const aliases = pinAliases(nl, c);
  const vectors = [...own];
  for (const src of exprs)
    try {
      vectors.push(...evalExpr(src, base, swept, runs, aliases));
    } catch (e) {
      errors[src] = (e as Error).message;
    }
  return { result: { ...r, vectors }, errors };
}

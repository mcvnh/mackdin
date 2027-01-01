/** Finds parts and named nets on the board, by what someone remembers of them: a name, a value, a model or a kind. */
import { designator, getDef, isNetLabel } from "../parts/library";
import type { Circuit, PartInstance } from "./types";
import { parseSpice } from "./units";

export interface Found {
  key: string;
  /** what to select: one part, or every label of a net */
  ids: string[];
  name: string;
  /** the value, or how often a net's name is there */
  value: string;
  kind: string;
  type: string;
  params: Record<string, string>;
}

const byName = (a: Found, b: Found) => a.name.localeCompare(b.name, undefined, { numeric: true });
const clean = (s: string) => s.toLowerCase().replace(/[µμ]/g, "u").replace(/[Ωω\s]/g, "");

function partEntry(p: PartInstance): Found {
  const def = getDef(p.type);
  const value = p.type === "note" ? (p.params.text ?? "").split("\n")[0].slice(0, 60) : (def.summary?.(p.params) ?? "");
  return { key: p.id, ids: [p.id], name: p.name || def.title, value, kind: def.title, type: p.type, params: p.params };
}

function netEntries(c: Circuit): Found[] {
  const nets = new Map<string, PartInstance[]>();
  for (const p of c.parts) if (isNetLabel(p.type) && p.params.net) nets.set(p.params.net, [...(nets.get(p.params.net) ?? []), p]);
  return [...nets].map(([net, ps]) => ({ key: `net:${net}`, ids: ps.map((p) => p.id), name: net, value: ps.length > 1 ? `${ps.length} places` : "", kind: "Net", type: ps[0].type, params: ps[0].params }));
}

/** 4: the name; 3: how it begins; 2: a value or a model; 1: a word of its kind; 0: no */
function score(f: Found, q: string, n: number): number {
  const name = clean(f.name);
  if (name === q) return 4;
  if (name.startsWith(q)) return 3;
  const numbers = f.kind === "Net" ? [] : Object.values(f.params).filter((v) => /^[\d.]/.test(v) && v.length < 20);
  // 4k7 finds 4.7k
  if (Number.isFinite(n) && numbers.some((v) => Math.abs(parseSpice(v) - n) <= 1e-9 * Math.abs(n))) return 2;
  if (clean(f.value).startsWith(q) || (f.params.model && clean(f.params.model).includes(q))) return 2;
  if (f.type === "note" && clean(f.params.text ?? "").includes(q)) return 2;
  const words = [f.kind, ...(getDef(f.type).keywords ?? [])].flatMap((t) => [t, ...t.split(/[^\p{L}\p{N}]+/u)]);
  return f.kind !== "Net" && q.length > 1 && words.some((w) => clean(w).startsWith(q)) ? 1 : 0;
}

/** Everything that fits, the best first; the whole board, by name, when nothing is typed. */
export function findOnBoard(c: Circuit, query: string): Found[] {
  const all = [...c.parts.filter((p) => p.type !== "ground" && !isNetLabel(p.type)).map(partEntry), ...netEntries(c)];
  const q = clean(query);
  if (!q) return all.sort((a, b) => designator(a.type).localeCompare(designator(b.type)) || byName(a, b));
  const n = /^[\d.]/.test(q) ? parseSpice(query.trim().replace(/Ω$/, "")) : NaN;
  return all
    .map((f) => [f, score(f, q, n)] as const)
    .filter(([, s]) => s > 0)
    .sort(([a, s], [b, t]) => t - s || byName(a, b))
    .map(([f]) => f);
}

/** Finds the parts that a message is about, so that it can lead to them. */
import type { PartInstance } from "../model/types";

export interface Piece {
  text: string;
  /** the part that this piece names */
  part?: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A message, split at the names of parts. ngspice has its own name for some parts (a lamp LA1 is RLA1), and
 * writes them in small letters. A name without a digit, such as OUT, can be an ordinary word or a net:
 * it counts only where a message starts with it, or puts it between quotes.
 */
export function linkParts(msg: string, parts: Pick<PartInstance, "id" | "name">[], spiceNames?: Map<string, string>): Piece[] {
  const ids = new Map<string, string | null>();
  const add = (name: string | undefined, id: string) => {
    const key = name?.trim().toLowerCase();
    // two parts with one name: no telling which is meant
    if (key) ids.set(key, ids.has(key) && ids.get(key) !== id ? null : id);
  };
  for (const p of parts) add(p.name, p.id);
  for (const p of parts) {
    const own = spiceNames?.get(p.id)?.toLowerCase();
    if (own && !ids.has(own)) add(own, p.id);
  }
  const names = [...ids].filter(([, id]) => id).map(([n]) => n);
  if (!names.length) return [{ text: msg }];
  const any = new RegExp(`(?<![\\p{L}\\p{N}_.])(?:${names.sort((a, b) => b.length - a.length).map(esc).join("|")})(?![\\p{L}\\p{N}_]|\\.\\p{N})`, "giu");
  const out: Piece[] = [];
  let from = 0;
  for (const m of msg.matchAll(any)) {
    const at = m.index;
    const end = at + m[0].length;
    const starts = at === 0 || msg[at - 1] === "\n";
    const quoted = msg[at - 1] === "“" && msg[end] === "”";
    if (!/\d/.test(m[0]) && !starts && !quoted) continue;
    // V(R1) and I(R1): the first is a net that happens to have the part's name
    if (/v\($/i.test(msg.slice(0, at))) continue;
    if (at > from) out.push({ text: msg.slice(from, at) });
    out.push({ text: m[0], part: ids.get(m[0].toLowerCase())! });
    from = end;
  }
  if (from < msg.length || !out.length) out.push({ text: msg.slice(from) });
  return out;
}

import type { PartInstance } from "./types";
import { parseSpice } from "./units";

/** Intact fuses whose operating-point current exceeds their rating. */
export function fusesToBlow(parts: PartInstance[], partI: Record<string, number>): { id: string; name: string; current: number; rating: number }[] {
  const out: { id: string; name: string; current: number; rating: number }[] = [];
  for (const p of parts) {
    if (p.type !== "fuse" || p.params.state === "blown") continue;
    const rating = parseSpice(p.params.rating);
    const i = partI[p.id];
    if (i === undefined || !(rating > 0)) continue;
    if (Math.abs(i) > rating) out.push({ id: p.id, name: p.name, current: Math.abs(i), rating });
  }
  return out;
}

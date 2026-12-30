/**
 * Design checks for a varistor: one that conducts on the supply's own peaks, or that sits where no
 * fuse can cut it off when it wears out and fails short.
 */
import { varistorModel } from "../parts/library";
import type { NetResult } from "./nets";
import type { Circuit } from "./types";
import { eng, parseSpice } from "./units";

/** The mains may run this much above its nominal voltage (EN 50160), and a varistor's own voltage is ±10 %. */
const MAINS_HIGH = 1.1;
const SPREAD = 0.9;

export function varistorWarnings(c: Circuit, nets: NetResult): string[] {
  const movs = c.parts.filter((p) => p.type === "varistor");
  const mains = c.parts.filter((p) => p.type === "mains");
  const out: string[] = [];
  for (const m of movs) {
    const on = new Set(nets.pinNets.get(m.id) ?? []);
    if (on.size < 2) continue;
    for (const v of mains) {
      const rms = parseSpice(v.params.V ?? "220") || 220;
      const [l, n] = nets.pinNets.get(v.id) ?? [];
      const across = on.has(l) && on.has(n);
      // through a fuse or a breaker it is on the same supply
      const fed = across || (on.has(n) && c.parts.some((f) => (f.type === "fuse" || f.type === "breaker") && nets.pinNets.get(f.id)?.includes(l) && nets.pinNets.get(f.id)!.some((q) => q !== l && on.has(q))));
      if (!fed) continue;
      const peak = rms * Math.SQRT2 * MAINS_HIGH;
      const { vn } = varistorModel(m.params);
      if (vn * SPREAD < peak) out.push(`${m.name}'s varistor voltage, ${eng(vn, "V")}, is too low for ${eng(rms, "V")} mains: with tolerances it can conduct on every peak, which reaches ${eng(peak, "V", 3)}, and burn. Use ${eng(Math.ceil(peak / SPREAD / 10) * 10, "V", 3)} or more.`);
      if (across && c.parts.some((f) => f.type === "fuse" || f.type === "breaker" || f.type === "rcd"))
        out.push(`${m.name} is on the supply side of the fuse: varistors fail short in the end, and nothing would cut it off. Put it after the fuse.`);
    }
  }
  return out;
}

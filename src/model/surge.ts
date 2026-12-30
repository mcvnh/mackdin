/**
 * Design checks for a varistor: one that conducts on the supply's own peaks, or that sits where no
 * fuse can cut it off when it wears out and fails short.
 */
import { varistorModel } from "../parts/library";
import type { NetResult } from "./nets";
import type { Circuit, PartInstance } from "./types";
import { eng, parseSpice } from "./units";

/** The mains may run this much above its nominal voltage (EN 50160), and a varistor's own voltage is ±10 %. */
const MAINS_HIGH = 1.1;
const SPREAD = 0.9;

/** In series with the mains and still the same supply: what protects it, switches it, or only stands for the line. */
const inLine = (p: PartInstance) =>
  ["fuse", "breaker", "switch", "inductor", "vexp", "vpulse", "vpwl"].includes(p.type) || (p.type === "resistor" && parseSpice(p.params.R ?? "") <= 10);

/** The nets that carry this side of the mains, and whether a fuse or a breaker is always on the way there. */
function reach(c: Circuit, nets: NetResult, from: string, other: string): Map<string, "bare" | "fused"> {
  const out = new Map<string, "bare" | "fused">([[from, "bare"]]);
  const parts = c.parts.filter(inLine).map((p) => ({ cuts: p.type === "fuse" || p.type === "breaker", on: nets.pinNets.get(p.id) ?? [] }));
  const todo = [from];
  while (todo.length) {
    const net = todo.pop()!;
    for (const { cuts, on } of parts) {
      if (on.length !== 2 || !on.includes(net)) continue;
      const next = on[0] === net ? on[1] : on[0];
      const state = cuts ? "fused" : out.get(net)!;
      if (next === other || out.get(next) === "bare" || out.get(next) === state) continue;
      out.set(next, state);
      todo.push(next);
    }
  }
  return out;
}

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
      const live = reach(c, nets, l, n);
      const neutral = reach(c, nets, n, l);
      const [a, b] = [...on];
      const way = live.has(a) && neutral.has(b) ? live.get(a)! : live.has(b) && neutral.has(a) ? live.get(b)! : null;
      if (!way) continue;
      const peak = rms * Math.SQRT2 * MAINS_HIGH;
      const { vn } = varistorModel(m.params);
      if (vn * SPREAD < peak) out.push(`${m.name}'s varistor voltage, ${eng(vn, "V")}, is too low for ${eng(rms, "V")} mains: with tolerances it can conduct on every peak, which reaches ${eng(peak, "V", 3)}, and burn. Use ${eng(Math.ceil(peak / SPREAD / 10) * 10, "V", 3)} or more.`);
      if (way === "bare" && c.parts.some((f) => f.type === "fuse" || f.type === "breaker" || f.type === "rcd"))
        out.push(`${m.name} is on the supply side of the fuse: varistors fail short in the end, and nothing would cut it off. Put it after the fuse.`);
    }
  }
  return out;
}

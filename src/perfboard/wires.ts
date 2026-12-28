import type { BoardLink, Perfboard, WireColor } from "../model/types";
import { PITCH } from "./layout";
import type { BoardNetlist } from "./parts";

/** What wire to buy and cut, and in which colour. */

/** Black is ground and red the supply, as everyone expects; other nets take turns with the rest. */
const OTHERS: WireColor[] = ["blue", "green", "yellow", "orange", "white", "brown"];

/** The colour of every jumper: the one the user chose, or the one that goes with its net. */
export function wireColors(links: BoardLink[], nl: Pick<BoardNetlist, "nets" | "supply">, linkNets: Map<string, string[]>): Map<string, WireColor> {
  const signals = [...nl.nets.keys()].filter((n) => n !== "GND" && n !== nl.supply);
  const out = new Map<string, WireColor>();
  for (const l of links) {
    if (l.kind !== "jumper") continue;
    const net = linkNets.get(l.id)?.[0];
    out.set(l.id, l.color ?? (net === undefined ? "white" : net === "GND" ? "black" : net === nl.supply ? "red" : OTHERS[Math.max(0, signals.indexOf(net)) % OTHERS.length]));
  }
  return out;
}

/** Insulation to take off each end, in mm: enough to reach the solder side, or a breadboard's contacts. */
export const stripFor = (b: Pick<Perfboard, "kind">) => (b.kind === "bread" ? 8 : 5);

export interface CutList {
  /** jumpers of one colour and length, longest first */
  cuts: { color: WireColor; mm: number; count: number }[];
  /** all jumpers together, with a tenth to spare (mm) */
  total: number;
  /** all traces, if they are made with bare wire (mm) */
  bare: number;
}

export function cutList(b: Perfboard, colors: Map<string, WireColor>): CutList {
  const cuts = new Map<string, CutList["cuts"][number]>();
  let sum = 0;
  let bare = 0;
  for (const l of b.links) {
    let len = 0;
    for (let i = 1; i < l.points.length; i++) len += Math.hypot(l.points[i].x - l.points[i - 1].x, l.points[i].y - l.points[i - 1].y) * PITCH;
    if (l.kind === "trace") {
      bare += len;
      continue;
    }
    const mm = Math.ceil(len + 2 * stripFor(b));
    const color = colors.get(l.id) ?? "white";
    const key = `${color} ${mm}`;
    const c = cuts.get(key) ?? { color, mm, count: 0 };
    c.count++;
    cuts.set(key, c);
    sum += mm;
  }
  return {
    cuts: [...cuts.values()].sort((p, q) => q.mm - p.mm || p.color.localeCompare(q.color)),
    total: Math.ceil((sum * 1.1) / 10) * 10,
    bare: Math.ceil(bare / 10) * 10,
  };
}

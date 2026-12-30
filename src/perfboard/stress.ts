import { axialWatts, bridgeOver, isSmdFootprint, PCB_FP, physicalNetlist, R_MAX, resistorFor } from "../model/kicad";
import { resistorRating } from "../model/power";
import type { BoardLink, Circuit, Perfboard, Pt } from "../model/types";
import { getDef } from "../parts/library";
import type { Stress } from "../sim/useStress";
import { eng } from "../model/units";
import { COOL_GAP, heatedCaps } from "./heat";
import { at, type BoardCheck } from "./check";
import { holeName, holesAlong, isBread, stripOf } from "./layout";
import type { BoardNetlist, Placed } from "./parts";

/**
 * Will it get too hot? The simulation's power and currents, held against the parts and wires drawn.
 * The limits for wires are rules of thumb, on the careful side.
 */

/** A trace of solder alone, along the pads (A). */
export const SOLDER_MAX = 1;
/** A trace with bare wire in it: past this the pads and their glue suffer (A). */
export const TRACE_MAX = 5;
/** Ordinary 22 AWG hook-up wire, as a jumper (A). */
export const JUMPER_MAX = 3;

/** The spring contacts of a breadboard (A). */
export const CONTACT_MAX = 1;

/** A part that sheds this much heats what stands next to it (W). */
export const HOT_W = 1;

export interface Heat {
  text: string;
  at: Pt[];
}

/** The current at a part's pad, if the simulation says (A, without its sign). */
function padAmps(c: Circuit, p: Placed, n: string, stress: Stress): number | undefined {
  // a package that several parts of the schematic share: their currents add up in ways not known here
  if (p.part.keys.length > 1) return undefined;
  const inst = c.parts.find((q) => `/${q.id}` === p.part.key);
  const s = inst && stress.parts.get(inst.id);
  if (!inst || !s) return undefined;
  const pins = getDef(inst.type).pins;
  if (pins.length === 2) return s.iRms;
  return s.pins?.[pins.findIndex((q) => q.name === p.part.pins.get(n)?.name)];
}

/**
 * The most that can flow at any point of a wire between these pieces of a net. A point has some of
 * them on one side and the rest on the other, and what flows is no more than either side carries.
 */
function mostBetween(sums: number[]): number {
  // too many to try every split: all but the largest is never too low
  if (sums.length > 10) return [...sums].sort((x, y) => y - x).slice(1).reduce((s, x) => s + x, 0);
  const split = (k: number, a: number, b: number): number => (k === sums.length ? Math.min(a, b) : Math.max(split(k + 1, a + sums[k], b), split(k + 1, a, b + sums[k])));
  return split(1, sums[0], 0);
}

/**
 * The most each trace and jumper may carry. Take one away and its net falls into pieces, and what
 * flows through it flows between those. A pad whose current isn't known counts as any amount, so
 * there is an answer only if all of those are in one piece.
 */
export function linkAmps(c: Circuit, b: Perfboard, check: BoardCheck, stress: Stress): Map<string, number> {
  /** holes the board itself joins are one */
  const node = (p: Pt) => stripOf(b, p) ?? at(p);
  const out = new Map<string, number>();
  const nets = new Map<string, { links: BoardLink[]; pads: { holes: string[]; amps: number }[] }>();
  for (const l of b.links) {
    const on = check.linkNets.get(l.id) ?? [];
    if (on.length === 1) nets.set(on[0], { links: [...(nets.get(on[0])?.links ?? []), l], pads: [] });
  }
  for (const p of check.placed) {
    const byPad = new Map<string, string[]>();
    for (const q of p.pads) if (q.net !== undefined) byPad.set(q.n, [...(byPad.get(q.n) ?? []), node(q)]);
    for (const [n, holes] of byPad) nets.get(p.part.pins.get(n)!.net)?.pads.push({ holes, amps: padAmps(c, p, n, stress) ?? Infinity });
  }
  for (const { links, pads } of nets.values()) {
    const total = pads.reduce((s, p) => s + p.amps, 0);
    for (const l of links) {
      const parent = new Map<string, string>();
      const find = (h: string): string => {
        const p = parent.get(h) ?? h;
        if (p === h) return h;
        const r = find(p);
        parent.set(h, r);
        return r;
      };
      const join = (hs: string[]) => hs.forEach((h) => parent.set(find(h), find(hs[0])));
      for (const p of pads) join(p.holes);
      for (const o of links) if (o !== l) join((o.kind === "trace" ? holesAlong(o.points) : o.points).map(node));
      const own = new Set((l.kind === "trace" ? holesAlong(l.points) : l.points).map((p) => find(node(p))));
      const pieces = new Map<string, number>();
      for (const p of pads) if (own.has(find(p.holes[0]))) pieces.set(find(p.holes[0]), (pieces.get(find(p.holes[0])) ?? 0) + p.amps);
      const sums = [...pieces.values()];
      // it bridges nothing, but shares the current of a loop: at most half of everything on the net
      const amps = sums.length > 1 ? mostBetween(sums) : total / 2;
      if (Number.isFinite(amps)) out.set(l.id, amps);
    }
  }
  return out;
}

export const linkName = (l: BoardLink, b: Perfboard) => `${holeName(l.points[0], b)} → ${holeName(l.points[l.points.length - 1], b)}`;
const some = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join(", ")} and ${xs.length - 3} more` : xs.join(", "));

/** What to warn about, and how many wires carry a current the simulation doesn't tell. */
export function boardHeat(c: Circuit, nl: BoardNetlist, b: Perfboard, check: BoardCheck, stress: Stress): { warnings: Heat[]; unknown: number } {
  if (!stress.from) return { warnings: [], unknown: 0 };
  const out: Heat[] = [];
  const byKey = new Map(check.placed.flatMap((p) => p.part.keys.map((k) => [k, p] as const)));

  // ---- parts over a limit of their own, and those the export for PCBs would choose bigger ----
  const told = new Set<string>();
  for (const [id, o] of stress.over) {
    const p = byKey.get(`/${id}`);
    if (!p) continue;
    told.add(`/${id}`);
    out.push({ text: o.message, at: [p.pads[0]] });
  }
  const sized = physicalNetlist(c, { mount: "tht", handSoldered: true, stress: stress.parts });
  for (const q of sized.parts) {
    const p = byKey.get(q.paths[0]);
    if (!p) continue;
    const s = stress.parts.get(q.paths[0].slice(1));
    const inst = c.parts.find((i) => i.id === q.paths[0].slice(1));
    // a surface-mount footprint isn't used here, so its power rating decides
    const own = inst?.params[PCB_FP]?.trim() && !isSmdFootprint(inst.params[PCB_FP]);
    const say = (text: string) => out.push({ text: `${q.ref} ${text}`, at: [p.pads[0]] });
    if (q.type === "resistor" && s?.pAvg) {
      const drawn = axialWatts(p.part.fp);
      const { need, rating } = resistorFor(s.pAvg);
      const hot = `turns ${eng(s.pAvg, "W")} into heat`;
      if (need > R_MAX) {
        if (need > resistorRating(inst?.params ?? {}).max) say(`${hot}: more than any resistor drawn here can shed. Use one rated ${Math.ceil(need)} W or more, on a heatsink and off the board.`);
      } else if (drawn !== undefined && need > drawn)
        say(`${hot}: too much for the ${drawn === 0.25 ? "¼" : drawn === 0.5 ? "½" : drawn} W size drawn here to stay cool. Use a ${rating} one, and ${own ? "choose its footprint under PCB in its properties" : "set that as its power rating"} to draw it at its real size.`);
    } else if (q.type === "bridge") {
      const over = bridgeOver(p.part.fp, s?.iOut);
      if (over) say(`${over}.`);
    } else if (q.type === "inductor" && s?.iRms && q.spec.fp !== p.part.fp) say(`carries ${eng(s.iRms, "A")}: it needs a bigger coil than the one drawn. Choose its footprint under PCB in its properties.`);
  }
  // heatsinks
  out.push(...sized.warnings.filter((w) => /heatsink/i.test(w) && !nl.warnings.includes(w) && ![...told].some((k) => w.startsWith(`${byKey.get(k)!.part.ref} `))).map((text) => ({ text, at: [] })));

  // heat dries an electrolytic out. Under 1 W a part doesn't get hot enough to matter from here
  for (const { hot, cap } of heatedCaps(check.placed, (p) => p.part.keys.reduce((w, k) => w + (stress.parts.get(k.slice(1))?.pAvg ?? 0), 0) >= HOT_W)) {
    const w = hot.part.keys.reduce((x, k) => x + (stress.parts.get(k.slice(1))?.pAvg ?? 0), 0);
    out.push({ text: `${hot.part.ref} turns ${eng(w, "W")} into heat right beside ${cap.part.ref}, an electrolytic capacitor, which heat wears out early. Leave at least ${COOL_GAP} free holes between them.`, at: [hot.pads[0], cap.pads[0]] });
  }

  if (isBread(b)) {
    const hot = check.placed.filter((p) => p.pads.some((q) => q.net !== undefined && (padAmps(c, p, q.n, stress) ?? 0) > CONTACT_MAX));
    if (hot.length) out.push({ text: `${hot.map((p) => p.part.ref).join(", ")}: more than ${CONTACT_MAX} A, which is too much for a breadboard's contacts. They can melt.`, at: hot.map((p) => p.pads[0]) });
  }

  // ---- wires, one line for each net and kind ----
  const amps = linkAmps(c, b, check, stress);
  const groups = new Map<string, { net: string; kind: BoardLink["kind"]; most: number; links: BoardLink[] }>();
  for (const l of b.links) {
    const i = amps.get(l.id) ?? 0;
    if (i <= (isBread(b) ? CONTACT_MAX : l.kind === "trace" ? SOLDER_MAX : JUMPER_MAX)) continue;
    const net = check.linkNets.get(l.id)![0];
    const g = groups.get(`${l.kind} ${net}`) ?? { net, kind: l.kind, most: 0, links: [] };
    g.most = Math.max(g.most, i);
    g.links.push(l);
    groups.set(`${l.kind} ${net}`, g);
  }
  for (const g of groups.values()) {
    const what = `${g.net}: the ${g.kind}${g.links.length === 1 ? "" : "s"} ${some(g.links.map((l) => linkName(l, b)))} may carry up to ${eng(g.most, "A")}.`;
    const advice =
      isBread(b)
        ? `A breadboard's contacts are good for about ${CONTACT_MAX} A: wire this part of the circuit without it.`
      : g.kind === "jumper"
        ? "Use thicker wire, 18 AWG (0.8 mm²) or more."
        : g.most > TRACE_MAX
          ? "That is too much for a perfboard's pads: run a thick wire straight from part to part instead."
          : "Solder alone gets hot: lay bare copper wire of 0.8 mm or more along it.";
    out.push({ text: `${what} ${advice}`, at: g.links.map((l) => l.points[0]) });
  }
  return { warnings: out, unknown: b.links.filter((l) => check.linkNets.get(l.id)?.length === 1 && !amps.has(l.id)).length };
}

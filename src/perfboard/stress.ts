import { physicalNetlist } from "../model/kicad";
import type { BoardLink, Circuit, Perfboard, Pt } from "../model/types";
import { getDef } from "../parts/library";
import type { Stress } from "../sim/useStress";
import { eng } from "../model/units";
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
 * The most each trace and jumper may carry. Take one away and its net falls into pieces: no more can
 * flow through it than what the pads outside the largest piece carry together. A pad whose current
 * isn't known counts as any amount, so there is an answer only if all of those are in one piece.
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
      const sums = [...pieces.values()].sort((x, y) => y - x);
      // it bridges nothing, but shares the current of a loop: at most half of everything on the net
      const amps = sums.length > 1 ? sums.slice(1).reduce((s, x) => s + x, 0) : total / 2;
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
    if (!p || q.spec.fp === p.part.fp) continue;
    const s = stress.parts.get(q.paths[0].slice(1));
    if (q.type === "resistor" && s?.pAvg)
      out.push({ text: `${q.ref} turns ${eng(s.pAvg, "W")} into heat: too much for the small ¼ W size drawn here to stay cool. Use a ${q.spec.power} one, and choose its footprint under PCB in its properties to draw it at its real size.`, at: [p.pads[0]] });
    else if (q.type === "inductor" && s?.iRms) out.push({ text: `${q.ref} carries ${eng(s.iRms, "A")}: it needs a bigger coil than the one drawn. Choose its footprint under PCB in its properties.`, at: [p.pads[0]] });
  }
  // heatsinks
  out.push(...sized.warnings.filter((w) => /heatsink/i.test(w) && !nl.warnings.includes(w) && ![...told].some((k) => w.startsWith(`${byKey.get(k)!.part.ref} `))).map((text) => ({ text, at: [] })));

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

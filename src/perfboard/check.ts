import type { Perfboard, Pt, WireColor } from "../model/types";
import { holeName, holesAlong, isBread, stripHoles, stripOf } from "./layout";
import { placedParts, type BoardNetlist, type BoardPart, type Placed } from "./parts";
import { rectOnBoard } from "./shapes";
import { wireColors } from "./wires";

export interface Problem {
  kind: "short" | "hole" | "overlap" | "covered" | "outside" | "mains";
  text: string;
  /** where it is, to mark on the board */
  at: Pt[];
}

export interface BoardCheck {
  placed: Placed[];
  waiting: BoardPart[];
  /** connections still to make: the shortest lines that would complete each net */
  missing: { net: string; a: Pt; b: Pt }[];
  problems: Problem[];
  /** the nets on the copper at a hole ("" for none), by "x,y" */
  netsAt: Map<string, string[]>;
  /** link id -> the nets it carries */
  linkNets: Map<string, string[]>;
  /** jumper id -> its colour, chosen or by its net */
  colors: Map<string, WireColor>;
}

export const at = (p: Pt) => `${p.x},${p.y}`;
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const EPS = 0.02;

export function checkBoard(nl: BoardNetlist, b: Perfboard): BoardCheck {
  const { placed, waiting } = placedParts(nl, b);
  const problems: Problem[] = [];

  // ---- copper: which holes are joined ----
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!;
    for (let x = a; x !== r; ) {
      const n = parent.get(x) ?? r;
      parent.set(x, r);
      x = n;
    }
    if (!parent.has(r)) parent.set(r, r);
    return r;
  };
  const join = (p: string, q: string) => void parent.set(find(p), find(q));
  const points = new Map<string, Pt>();
  const bread = isBread(b);
  const strips = new Set<string>();
  const seen = (p: Pt) => {
    if (bread && !points.has(at(p))) {
      // the board joins the holes of a strip
      const s = stripOf(b, p);
      if (s) {
        strips.add(s);
        join(at(p), s);
      }
    }
    points.set(at(p), p);
    return at(p);
  };
  /** what goes through each hole: leads and jumper ends */
  const inHole = new Map<string, string[]>();
  const enter = (p: Pt, what: string) => inHole.set(seen(p), [...(inHole.get(at(p)) ?? []), what]);
  /** pads: hole -> nets; an unused pin counts as a net of its own */
  const pads: { hole: string; net: string; label: string; used: boolean }[] = [];
  for (const pl of placed) {
    const first = new Map<string, string>();
    for (const q of pl.pads) {
      const label = `${pl.part.ref} pin ${q.n}`;
      enter(q, label);
      const inside = first.get(q.n);
      if (inside) join(inside, at(q));
      else first.set(q.n, at(q));
      find(at(q));
      pads.push({ hole: at(q), net: q.net ?? `\u0000${pl.key}.${q.n}`, label, used: q.net !== undefined });
    }
  }
  for (const l of b.links) {
    if (l.kind === "trace") {
      const hs = holesAlong(l.points).map(seen);
      hs.forEach((h) => join(hs[0], h));
    } else {
      l.points.forEach((p) => enter(p, "a jumper"));
      join(at(l.points[0]), at(l.points[1]));
    }
  }

  // ---- compare with the schematic ----
  const clusters = new Map<string, { nets: Map<string, string[]>; pts: Pt[]; used: Set<string> }>();
  const clusterOf = (h: string) => {
    const r = find(h);
    let c = clusters.get(r);
    if (!c) clusters.set(r, (c = { nets: new Map(), pts: [], used: new Set() }));
    return c;
  };
  for (const [h, p] of points) clusterOf(h).pts.push(p);
  for (const q of pads) {
    const c = clusterOf(q.hole);
    c.nets.set(q.net, [...(c.nets.get(q.net) ?? []), q.label]);
    if (q.used) c.used.add(q.net);
  }
  for (const c of clusters.values()) {
    if (c.nets.size < 2) continue;
    const who = [...c.nets.values()].map((labels) => labels[0]);
    const unused = c.nets.size - c.used.size;
    const text =
      c.used.size > 1
        ? `Short circuit: ${list(who.slice(0, 4))} are joined, but not in the schematic.`
        : `${list(who.slice(0, 4))} are joined, but the schematic leaves ${unused > 1 ? "some of them" : "one of them"} unconnected.`;
    problems.push({ kind: "short", text, at: c.pts });
  }
  const missing: BoardCheck["missing"] = [];
  for (const net of nl.nets.keys()) {
    const groups = [...clusters.values()].filter((c) => c.used.has(net)).map((c) => c.pts);
    if (groups.length < 2) continue;
    // the shortest tree over the separate pieces, grown from the first
    const near = groups.map(() => ({ d: Infinity, a: groups[0][0], b: groups[0][0] }));
    const done = new Set<number>([0]);
    let from = 0;
    while (done.size < groups.length) {
      let best = -1;
      for (let i = 0; i < groups.length; i++) {
        if (done.has(i)) continue;
        for (const a of groups[from])
          for (const p of groups[i]) {
            const d = Math.hypot(a.x - p.x, a.y - p.y);
            if (d < near[i].d) near[i] = { d, a, b: p };
          }
        if (best < 0 || near[i].d < near[best].d) best = i;
      }
      missing.push({ net, a: near[best].a, b: near[best].b });
      done.add(best);
      from = best;
    }
  }

  // ---- does it fit together ----
  for (const [h, who] of inHole) if (who.length > 1) problems.push({ kind: "hole", text: `Hole ${holeName(points.get(h)!, b)} holds ${list(who)}: only one lead fits.`, at: [points.get(h)!] });
  const rooms = placed.map((p) => rectOnBoard(p.shape.room, p.place));
  for (let i = 0; i < placed.length; i++) {
    const r = rooms[i];
    for (let j = i + 1; j < placed.length; j++) {
      const s = rooms[j];
      if (r.x1 < s.x2 - EPS && s.x1 < r.x2 - EPS && r.y1 < s.y2 - EPS && s.y1 < r.y2 - EPS)
        problems.push({ kind: "overlap", text: `${placed[i].part.ref} and ${placed[j].part.ref} are in each other's way.`, at: [placed[i].pads[0], placed[j].pads[0]] });
    }
    for (const l of b.links)
      if (l.kind === "jumper" && !placed[i].shape.raised)
        for (const p of l.points)
          if (p.x > r.x1 && p.x < r.x2 && p.y > r.y1 && p.y < r.y2 && !placed[i].pads.some((q) => q.x === p.x && q.y === p.y))
            problems.push({ kind: "covered", text: `A jumper ends in ${holeName(p, b)}, under ${placed[i].part.ref}.`, at: [p] });
    const out = placed[i].pads.filter((q) => !stripOf(b, q));
    if (out.length) problems.push({ kind: "outside", text: `${placed[i].part.ref} ${bread ? "has a lead where there is no hole" : "is off the board"}.`, at: bread ? out : [placed[i].pads[0]] });
  }
  for (const l of b.links) if (l.points.some((p) => !stripOf(b, p))) problems.push({ kind: "outside", text: `A ${l.kind} ${bread ? "ends where there is no hole" : "runs off the board"}.`, at: [l.points[0]] });
  if (nl.mains.size) {
    const refs = nl.parts.filter((p) => [...p.pins.values()].some((q) => nl.mains.has(q.net))).map((p) => p.ref);
    problems.unshift({ kind: "mains", text: `Mains voltage can kill. A ${bread ? "breadboard" : "perfboard"}'s holes are too close together for it, so keep ${refs.length > 6 ? `${refs.slice(0, 6).join(", ")} and others` : list(refs)} off this board.`, at: [] });
  }

  const usedAt = new Map([...clusters].map(([r, c]) => [r, [...c.used]]));
  const netsAt = new Map([...points.keys()].map((h) => [h, usedAt.get(find(h)) ?? []]));
  // every hole of a strip that something is plugged into
  for (const s of strips) for (const p of stripHoles(b, s)) if (!netsAt.has(at(p))) netsAt.set(at(p), usedAt.get(find(s)) ?? []);
  const linkNets = new Map(b.links.map((l) => [l.id, netsAt.get(at(l.points[0])) ?? []]));
  return { placed, waiting, missing, problems, netsAt, linkNets, colors: wireColors(b.links, nl, linkNets) };
}

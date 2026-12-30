import { COOL_GAP, heatedCaps, runsHot } from "./heat";
import { uid, type BoardLink, type BoardPlace, type Perfboard, type Pt, type Rot } from "../model/types";
import { at, checkBoard, type BoardCheck } from "./check";
import { BREAD_SIZES, emptyBread, railSign, stripHoles, stripOf } from "./layout";
import { placedParts, putAt, shapeFor, type BoardNetlist, type BoardPart, type Placed } from "./parts";
import type { Routed } from "./route";
import { onBoard, rectOnBoard, type Rect, type Shape } from "./shapes";

/**
 * A breadboard, laid out by itself. Parts go in one by one, each where the strips already join it to
 * its neighbours or to a supply rail, or else close to them; jumpers make the connections that are left.
 */

/** Something is plugged into the strip that nothing may join: an unused pin, mains, a short circuit. */
const BLOCKED = "\u0000";

const crosses = (r: Rect, s: Rect) => r.x1 < s.x2 - 0.02 && s.x1 < r.x2 - 0.02 && r.y1 < s.y2 - 0.02 && s.y1 < r.y2 - 0.02;
const covers = (r: Rect, p: Pt) => p.x > r.x1 && p.x < r.x2 && p.y > r.y1 && p.y < r.y2;

/** Which net a rail is meant for, as everyone uses them. */
const wish = (strip: string, nl: BoardNetlist) => (railSign(strip) === "+" ? nl.supply : railSign(strip) === "−" ? "GND" : undefined);

/** Parts that only fit across the gap go in first. */
const acrossGap = (s: Shape) => s.look === "dip" || s.look === "display" || s.look === "board";

/** What is plugged in where. */
class Bench {
  /** strip -> the net on it, or BLOCKED */
  net = new Map<string, string>();
  used = new Set<string>();
  rooms: Rect[] = [];
  /** those with no room for a wire under them */
  low: Rect[] = [];
  /** those a flat wire can go under, if it is put in first */
  raised: Rect[] = [];
  constructor(
    readonly b: Perfboard,
    readonly nl: BoardNetlist,
    check?: BoardCheck,
  ) {
    if (!check) return;
    for (const p of check.placed) this.add(p);
    for (const l of b.links)
      for (const p of l.points) {
        this.used.add(at(p));
        const s = stripOf(b, p);
        const nets = check.netsAt.get(at(p)) ?? [];
        if (s) this.net.set(s, nets.length === 1 ? nets[0] : BLOCKED);
      }
    // strips joined by jumpers to more than one net
    for (const [s] of this.net) {
      const nets = check.netsAt.get(at(stripHoles(b, s)[0])) ?? [];
      if (nets.length > 1) this.net.set(s, BLOCKED);
    }
  }
  add(p: Placed) {
    for (const q of p.pads) {
      this.used.add(at(q));
      const s = stripOf(this.b, q);
      if (!s) continue;
      const n = q.net === undefined || this.nl.mains.has(q.net) ? BLOCKED : q.net;
      this.net.set(s, this.net.has(s) && this.net.get(s) !== n ? BLOCKED : n);
    }
    const room = rectOnBoard(p.shape.room, p.place);
    this.rooms.push(room);
    (p.shape.raised ? this.raised : this.low).push(room);
  }
  /** holes of a strip that a wire can still go into */
  free(strip: string, also?: Rect): Pt[] {
    return stripHoles(this.b, strip).filter((h) => !this.used.has(at(h)) && !this.low.some((r) => covers(r, h)) && !(also && covers(also, h)));
  }
}

/** What a hole under a raised part costs a wire, in hole steps: any open hole in reach is better. */
const HIDDEN = 40;

/** The best place for a part, or null if it fits nowhere. `noise` shakes the choice up a little. */
function spot(part: BoardPart, bench: Bench, noise: () => number): BoardPlace | null {
  const { b, nl } = bench;
  const usual = shapeFor(part);
  const spans = usual.span ? Array.from({ length: usual.span.max - usual.span.min + 1 }, (_, i) => usual.span!.min + i) : [undefined];
  /** where each of its nets already is */
  const near = new Map<string, Pt[]>();
  for (const [s, n] of bench.net) if (n !== BLOCKED && !railSign(s)) near.set(n, [...(near.get(n) ?? []), stripHoles(b, s)[2]]);
  const chip = acrossGap(usual);
  let best: { score: number; place: BoardPlace } | null = null;
  for (const span of spans) {
    const shape = shapeFor(part, span);
    for (let rot = 0; rot < 4; rot++) {
      const turned = shape.pads.map((q) => ({ ...onBoard(q, { x: 0, y: 0, rot: rot as Rot }), net: part.pins.get(q.n)?.net, n: q.n }));
      const room0 = rectOnBoard(shape.room, { x: 0, y: 0, rot: rot as Rot });
      for (let y = 0; y < b.rows; y++)
        next: for (let x = 0; x < b.cols; x++) {
          const mine = new Map<string, string>();
          let score = x * 0.05 + (span !== undefined ? Math.abs(span - usual.span!.usual) * 0.12 : 0) + (chip ? Math.abs(x - 5) * 0.05 : 0);
          for (const q of turned) {
            const h = { x: x + q.x, y: y + q.y };
            const s = stripOf(b, h);
            if (!s || bench.used.has(at(h))) continue next;
            // two unused pins may not share a strip either
            const net = q.net ?? `${BLOCKED}${q.n}`;
            const there = mine.get(s) ?? bench.net.get(s);
            if (there !== undefined && there !== net) continue next;
            if (railSign(s) && wish(s, nl) !== net) continue next;
            if (q.net !== undefined && nl.nets.has(q.net)) {
              if (railSign(s) || there === net) score -= 4;
              else if (q.net !== "GND" && q.net !== nl.supply) {
                const d = Math.min(...(near.get(q.net) ?? []).map((p) => Math.abs(p.x - h.x) + 0.3 * Math.abs(p.y - h.y)));
                if (Number.isFinite(d)) score += 0.2 * d;
              }
            }
            mine.set(s, net);
          }
          if (best && score >= best.score) continue;
          const room = { x1: room0.x1 + x, y1: room0.y1 + y, x2: room0.x2 + x, y2: room0.y2 + y };
          if (room.x1 < -1 || room.x2 > b.cols || room.y1 < -1.6 || room.y2 > b.rows + 0.6 || bench.rooms.some((r) => crosses(r, room))) continue;
          if (turned.some((q) => bench.rooms.some((r) => covers(r, { x: x + q.x, y: y + q.y })))) continue;
          // leave a hole for a wire in every strip that is in use
          const pads = new Set(turned.map((q) => `${x + q.x},${y + q.y}`));
          const strips = new Set(mine.keys());
          for (let cx = Math.max(0, Math.ceil(room.x1)); cx <= Math.min(b.cols - 1, room.x2); cx++) for (const cy of [5, 12]) strips.add(stripOf(b, { x: cx, y: cy })!);
          for (const s of strips) if ((mine.has(s) || bench.net.has(s)) && !bench.free(s, shape.raised ? undefined : room).some((h) => !pads.has(at(h)))) continue next;
          // the pins in use on the side with holes left beside the part: the others need wires under it
          if (shape.raised)
            for (const q of turned) {
              const s = stripOf(b, { x: x + q.x, y: y + q.y })!;
              if (q.net !== undefined && nl.nets.has(q.net) && !bench.free(s, room).length) score += 5;
            }
          score += noise();
          if (!best || score < best.score) best = { score, place: { x, y, rot: rot as Rot, ...(span !== undefined && span !== usual.span!.usual ? { span } : {}) } };
        }
    }
  }
  return best?.place ?? null;
}

const onMains = (p: BoardPart, nl: BoardNetlist) => [...p.pins.values()].some((q) => q.net !== "GND" && nl.mains.has(q.net));

function random(seed: number) {
  let a = seed;
  return () => {
    a = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) + 0x297a2d39;
    a ^= a >>> 12;
    return ((a >>> 0) % 100000) / 100000;
  };
}

/** Put parts in, those with the most neighbours on the board first. Returns what didn't fit. */
function fill(parts: BoardPart[], bench: Bench, noise: () => number): BoardPart[] {
  const first = (p: BoardPart) => ([...p.pins.values()].some((q) => q.net === bench.nl.supply) && (p.type === "vdc" || p.type === "battery") ? 2000 : acrossGap(shapeFor(p)) ? 1000 + p.pins.size : 0);
  const rest = [...parts];
  const out: BoardPart[] = [];
  while (rest.length) {
    const nets = new Set(bench.net.values());
    const rank = (p: BoardPart) => first(p) + [...p.pins.values()].filter((q) => nets.has(q.net)).length / Math.max(1, p.pins.size) + p.pins.size * 0.01;
    let k = 0;
    for (let i = 1; i < rest.length; i++) if (rank(rest[i]) > rank(rest[k])) k = i;
    const [part] = rest.splice(k, 1);
    const place = spot(part, bench, noise);
    if (!place) {
      out.push(part);
      continue;
    }
    bench.b.places[part.key] = place;
    bench.add(putAt(part, place));
  }
  return out;
}

/** Arrange every part on the smallest breadboard that takes them all. */
export function breadPlace(nl: BoardNetlist): Perfboard {
  const parts = nl.parts.filter((p) => !onMains(p, nl));
  if (!parts.length) return emptyBread();
  let best: { score: number; board: Perfboard } | null = null;
  for (const size of BREAD_SIZES) {
    const tries = Math.max(1, Math.min(8, Math.floor(80 / parts.length)));
    for (let k = 0; k < tries; k++) {
      const rnd = random(k + 1);
      const board = emptyBread(size.cols);
      const out = fill(parts, new Bench(board, nl), k ? () => rnd() * 0.8 : () => 0);
      const r = breadRoute(nl, board);
      const length = r.links.reduce((s, l) => s + Math.hypot(l.points[0].x - l.points[1].x, l.points[0].y - l.points[1].y), 0);
      const warm = heatedCaps(placedParts(nl, board).placed, (p) => runsHot(p.part)).reduce((n, x) => n + COOL_GAP - x.gap, 0);
      const score = (out.length + r.left) * 100 + r.jumpers * 3 + length * 0.2 + warm * 2;
      if (!best || score < best.score) best = { score, board };
    }
    if (best!.score < 100) break;
  }
  return best!.board;
}

/** Places for parts that wait, on a board as it is. */
export function breadSpots(nl: BoardNetlist, b: Perfboard, parts: BoardPart[]): Placed[] {
  const board = { ...b, places: { ...b.places } };
  fill(parts, new Bench(board, nl, checkBoard(nl, b)), () => 0);
  return parts.filter((p) => board.places[p.key]).map((p) => putAt(p, board.places[p.key]));
}

/** Does the straight line from a to b run over a rectangle? */
function over(a: Pt, b: Pt, r: Rect): boolean {
  let [lo, hi] = [0, 1];
  for (const [p, d, min, max] of [
    [a.x, b.x - a.x, r.x1, r.x2],
    [a.y, b.y - a.y, r.y1, r.y2],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (p <= min || p >= max) return false;
      continue;
    }
    const [t, u] = [(min - p) / d, (max - p) / d];
    lo = Math.max(lo, Math.min(t, u));
    hi = Math.min(hi, Math.max(t, u));
  }
  return lo < hi;
}

/** "Route the rest" for a breadboard: jumpers for every connection the strips don't make. */
export function breadRoute(nl: BoardNetlist, b: Perfboard): Routed {
  const bench = new Bench(b, nl, checkBoard(nl, b));
  const links: BoardLink[] = [...b.links];
  const parent = new Map<string, string>();
  const find = (s: string): string => {
    while ((parent.get(s) ?? s) !== s) s = parent.get(s)!;
    return s;
  };
  for (const l of links) {
    const [p, q] = l.points.map((h) => stripOf(b, h));
    if (p && q) parent.set(find(p), find(q));
  }
  let left = 0;
  let jumpers = 0;
  /** the cheapest wire between two sets of strips */
  const wire = (from: string[], to: string[]): { cost: number; a: Pt; b: Pt; s: string; t: string } | null => {
    let best: { cost: number; a: Pt; b: Pt; s: string; t: string } | null = null;
    const ends = to.map((t) => [t, bench.free(t)] as const);
    for (const s of from)
      for (const p of bench.free(s))
        for (const [t, holes] of ends)
          for (const q of holes) {
            const [dx, dy] = [Math.abs(p.x - q.x), Math.abs(p.y - q.y)];
            let cost = Math.hypot(dx, dy) + (dx && dy ? 0.7 : 0);
            if (best && cost >= best.cost) continue;
            // rather around a part than over it
            for (const r of bench.rooms) if (over(p, q, r)) cost += 2;
            // under a part, right beside the pin it is for: nobody can see where else it would be
            for (const [h, strip] of [[p, s], [q, t]] as const)
              if (bench.raised.some((r) => covers(r, h))) cost += HIDDEN + 2 * Math.min(...stripHoles(b, strip).map((o) => (bench.used.has(at(o)) ? Math.abs(o.y - h.y) : 9)));
            if (!best || cost < best.cost) best = { cost, a: p, b: q, s, t };
          }
    return best;
  };
  const add = (w: NonNullable<ReturnType<typeof wire>>, net: string) => {
    links.push({ id: uid("l"), kind: "jumper", points: [w.a, w.b], auto: true });
    bench.used.add(at(w.a)).add(at(w.b));
    bench.net.set(w.s, net).set(w.t, net);
    parent.set(find(w.s), find(w.t));
    jumpers++;
  };
  const groups = (net: string) => {
    const m = new Map<string, string[]>();
    for (const [s, n] of bench.net) if (n === net) m.set(find(s), [...(m.get(find(s)) ?? []), s]);
    return [...m.values()];
  };
  const rails = ["r0", "r1", "r16", "r17"];
  const rank = (n: string) => (n === "GND" ? 0 : n === nl.supply ? 1 : 2);
  for (const net of [...nl.nets.keys()].filter((n) => !nl.mains.has(n)).sort((p, q) => rank(p) - rank(q))) {
    const own = rails.filter((s) => wish(s, nl) === net && (bench.net.get(s) ?? net) === net);
    const start = groups(net);
    // ground and the supply go to their rails, unless one wire does it
    if (own.length && (start.length > 2 || start.some((g) => g.some((s) => railSign(s)))))
      for (const g of start) {
        if (g.some((s) => railSign(s))) continue;
        const w = wire(g, own);
        if (w) add(w, net);
      }
    const stuck = new Set<string>();
    for (;;) {
      const gs = groups(net).filter((g) => !stuck.has(find(g[0])));
      if (gs.length < 2) break;
      let best: ReturnType<typeof wire> = null;
      for (let i = 1; i < gs.length; i++) {
        const w = wire(gs[0], gs[i]);
        if (w && (!best || w.cost < best.cost)) best = w;
      }
      if (best) add(best, net);
      else {
        stuck.add(find(gs[0][0]));
        left++;
      }
    }
  }
  return { links, traces: 0, jumpers, left };
}

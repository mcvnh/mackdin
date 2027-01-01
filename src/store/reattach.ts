import { current, isDraft } from "immer";
import { partBox, routeWire } from "../editor/router";
import { cleanGroups } from "../model/groups";
import { extractNets, type NetResult } from "../model/nets";
import { eq, GRID, key, onSegment, simplify, toWorld, uid, type Circuit, type PartInstance, type Pt, type Wire } from "../model/types";
import { getDef } from "../parts/library";

export const pinPositions = (p: PartInstance) => getDef(p.type).pins.map((pin) => toWorld(pin, p));

/** One-pin symbols that say something about the point they are on. They go along with what they mark. */
export const MARKERS = new Set(["label", "ground", "port", "vprobe"]);

/** Ways to bring a wire along, in the order they are tried. */
type Way = "slide" | "shift" | "direct" | "stay";
/**
 * "shift" moves the whole wire and leads its far end back, so a small move keeps the drawing's shape.
 * "direct" routes it afresh. "stay" leaves it where it is and only adds a stretch to the moved pin,
 * which can't disturb anything else on it. When one order leaves a connection broken, try the next.
 */
const ORDERS: Way[][] = [
  ["shift", "direct", "stay"],
  ["stay", "direct", "shift"],
  ["direct", "stay", "shift"],
];

/**
 * Tried first when dragging: "slide" moves only the wire's first stretch, so a part that goes back finds
 * its wires as they were. Here the tidiest way is taken, not the first that shorts nothing. The orders
 * above are for when that doesn't keep every connection.
 */
const TIDY: Way[] = ["slide", "shift", "direct", "stay"];

/** What a changed connection counts for: a short is far worse than an open pin, and that than a stray probe (1). */
const SHORT = 1000;
const OPEN = 10;

/** Said when reattachWires couldn't keep a connection. */
export const LOST_CONNECTION = "This move changed a connection: there was no room for its wire. Undo it, or move the parts apart and wire it again.";

export const onWire = (q: Pt, pts: Pt[]) => pts.some((p, i) => i > 0 && onSegment(q, pts[i - 1], p));
const isEnd = (q: Pt, pts: Pt[]) => eq(q, pts[0]) || eq(q, pts[pts.length - 1]);
const inside = (q: Pt, pts: Pt[]) => !isEnd(q, pts) && onWire(q, pts);
const shiftBy = (d: Pt) => (q: Pt): Pt => ({ x: q.x + d.x, y: q.y + d.y });
const minus = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a: Pt, b: Pt) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
/** do these two wires join: a corner or end of one on the other? (Crossing doesn't join.) */
export const joins = (a: Pt[], b: Pt[]) => a.some((q) => onWire(q, b)) || b.some((q) => onWire(q, a));

/**
 * The wires that deleting these parts and wires leaves attached to nothing: they were on a deleted part,
 * directly or through other wires, and reach no part that stays. Wires that were already loose aren't listed.
 */
export function leftLoose(c: Circuit, parts: Set<string>, wires: Set<string>): string[] {
  const left = new Set(c.wires.filter((w) => !wires.has(w.id) && w.points.length > 1));
  const pins = (gone: boolean) => c.parts.filter((p) => parts.has(p.id) === gone).flatMap(pinPositions);
  const [gone, staying] = [pins(true), pins(false)];
  const touches = (run: Wire[], at: Pt[]) => run.some((w) => at.some((q) => onWire(q, w.points)));
  const out: string[] = [];
  for (const first of left) {
    left.delete(first);
    const run = [first];
    for (let i = 0; i < run.length; i++)
      for (const w of left) if (joins(run[i].points, w.points)) left.delete(w), run.push(w);
    if (touches(run, gone) && !touches(run, staying)) out.push(...run.map((w) => w.id));
  }
  return out;
}

const length = (pts: Pt[]) => pts.reduce((n, q, i) => (i ? n + dist(q, pts[i - 1]) : 0), 0);

/** Does a wire cross or overlap itself? */
function hitsItself(pts: Pt[]): boolean {
  const at = gridPoints(pts).map(key);
  return new Set(at).size < at.length;
}

/** Does a wire run through the inside of this box? Along its edge is fine. */
const runsThrough = (pts: Pt[], b: ReturnType<typeof partBox>) =>
  pts.some((q, i) => {
    const p = pts[i - 1];
    return i > 0 && Math.max(p.x, q.x) > b.x1 + 4 && Math.min(p.x, q.x) < b.x2 - 4 && Math.max(p.y, q.y) > b.y1 + 4 && Math.min(p.y, q.y) < b.y2 - 4;
  });

/** The wire with its first point moved by `by`, its first corner giving way. Null when it has no corner to do so. */
function slide(pts: Pt[], by: Pt): Pt[] | null {
  const [a, b] = pts;
  const flat = a.y === b.y;
  if (pts.length < 3 && (flat ? by.y : by.x)) return null;
  const corner = pts.length < 3 ? b : { x: b.x + (flat ? 0 : by.x), y: b.y + (flat ? by.y : 0) };
  return simplify([shiftBy(by)(a), corner, ...pts.slice(2)]);
}

/** The grid points along a wire. */
function gridPoints(pts: Pt[]): Pt[] {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const n = Math.floor(dist(a, b) / GRID);
    for (let t = 1; t < n; t++) out.push({ x: a.x + Math.sign(b.x - a.x) * t * GRID, y: a.y + Math.sign(b.y - a.y) * t * GRID });
    out.push(b);
  }
  return out;
}

/** The wire from q, a point on it, to its last point. */
function cutTo(q: Pt, pts: Pt[]): Pt[] {
  // the last segment holding q, so a wire that doubles back loses the loop
  let i = pts.length - 1;
  while (i > 1 && !onSegment(q, pts[i - 1], pts[i])) i--;
  return simplify([q, ...pts.slice(i)]);
}

/** What was where before the move. The same for a whole drag, so it is worked out once (see `befores`). */
interface Before {
  wires: Wire[];
  nets: NetResult;
}
const befores = new WeakMap<Map<string, Pt[]>, Before>();

/**
 * After parts move, bring along what was attached to them, so the same pins stay joined: a move must
 * not open or short anything. `before` has the moved parts' old pin positions; `movedWires` were
 * already moved by `delta`. The only new connections are where a moved pin was itself put on a pin or wire.
 *
 * - A wire on a moved pin comes along keeping its shape, and so does one joined to it end to end.
 * - A symbol that only marks a point (label, ground, probe) goes along with the pin or wire it is on.
 * - Where something that stays is on a moved pin's old place, the wires stay too and the pin gets
 *   a new wire back to it. A probe doesn't: moving a probe never changes the circuit.
 *
 * False when some connection couldn't be kept, because there is no room for its wire. It is then left open.
 */
export function reattachWires(d: Circuit, before: Map<string, Pt[]>, movedWires: Set<string>, delta: Pt | null, budget?: number): boolean {
  if (!d.parts.some((p) => before.has(p.id) && pinPositions(p).some((q, i) => !eq(q, before.get(p.id)![i])))) return true;
  const now: Circuit = isDraft(d) ? current(d) : d;
  let was = befores.get(before);
  if (!was) {
    const back = shiftBy({ x: -(delta?.x ?? 0), y: -(delta?.y ?? 0) });
    const wires = now.wires.map((w) => ({ id: w.id, points: movedWires.has(w.id) ? w.points.map(back) : w.points.map((q) => ({ ...q })) }));
    was = { wires, nets: extractNets({ ...now, wires }, (p) => before.get(p.id) ?? pinPositions(p)) };
    befores.set(before, was);
  }
  let best: Attempt | null = null;
  // turning a part (no delta) sends each pin its own way: sliding whole wires after them makes a tangle
  for (const order of delta ? [TIDY, ...ORDERS] : [...ORDERS].reverse()) {
    const a = attempt(now, was, before, movedWires, order, budget);
    if (!best || a.broken < best.broken) best = a;
    if (!best.broken) break;
  }

  const wires = new Map(best!.wires.map((w) => [w.id, w]));
  for (const w of d.wires) {
    const pts = wires.get(w.id)?.points;
    if (pts && (pts.length !== w.points.length || pts.some((q, i) => !eq(q, w.points[i])))) w.points = pts.map((q) => ({ ...q }));
    wires.delete(w.id);
  }
  for (const w of wires.values()) d.wires.push({ id: w.id, points: w.points.map((q) => ({ ...q })) });
  for (const p of d.parts) {
    const at = best!.markers.get(p.id);
    if (at) [p.x, p.y] = [at.x, at.y];
  }
  if (d.wires.some((w) => w.points.length < 2)) {
    d.wires = d.wires.filter((w) => w.points.length > 1);
    const g = d.groups && cleanGroups(d);
    if (g) d.groups = g;
    else delete d.groups;
  }
  return best!.broken < OPEN;
}

interface Attempt {
  wires: Wire[];
  /** where symbols that went along are now */
  markers: Map<string, Pt>;
  /** 0 when every connection is as before; a short counts far more than an open end */
  broken: number;
}

function attempt(now: Circuit, was: Before, before: Map<string, Pt[]>, movedWires: Set<string>, order: Way[], budget?: number): Attempt {
  const cur: Circuit = { ...now, parts: [...now.parts], wires: now.wires.map((w) => ({ ...w })) };
  const wires = new Map(cur.wires.map((w) => [w.id, w]));
  const old = new Map(was.wires.filter((w) => w.points.length > 1).map((w) => [w.id, w.points]));
  const oldWires = [...old];
  const pinNet = (id: string, i = 0) => was.nets.pinNets.get(id)![i];
  const wireNet = (id: string) => was.nets.wireNets.get(id)!;
  const oldPins = (p: PartInstance) => was.nets.pinPos.get(p.id)!;

  // nets the user joined by putting a moved pin on another pin or wire
  const parent = new Map<string, string>();
  const net = (n: string): string => (parent.has(n) ? net(parent.get(n)!) : n);
  const join = (a: string, b: string) => net(a) !== net(b) && parent.set(net(a), net(b));

  const endsAt = new Map<string, string[]>();
  for (const [id, pts] of oldWires) for (const q of [pts[0], pts[pts.length - 1]]) endsAt.set(key(q), [...(endsAt.get(key(q)) ?? []), id]);
  const staying = cur.parts.filter((p) => !before.has(p.id));
  const stayingPins = new Set(staying.filter((p) => !MARKERS.has(p.type)).flatMap(oldPins).map(key));
  const stayingMarks = new Map<string, PartInstance[]>();
  for (const p of staying) if (MARKERS.has(p.type)) stayingMarks.set(key(oldPins(p)[0]), [...(stayingMarks.get(key(oldPins(p)[0])) ?? []), p]);
  const through = (q: Pt) => oldWires.filter(([, pts]) => inside(q, pts)).map(([id]) => id);

  // --- where each point things are joined at goes
  const moves = new Map<string, { from: Pt; to: Pt; net: string }>();
  const probes: { from: Pt; to: Pt; net: string }[] = [];
  for (const p of cur.parts) {
    const from = before.get(p.id);
    if (!from) continue;
    pinPositions(p).forEach((to, i) => {
      if (eq(from[i], to)) return;
      const m = { from: from[i], to, net: pinNet(p.id, i) };
      if (p.type === "vprobe") probes.push(m);
      else moves.set(key(m.from), m);
    });
  }
  for (const id of movedWires) {
    const pts = old.get(id);
    if (!pts) continue;
    const at = wires.get(id)!.points;
    for (const i of [0, pts.length - 1]) if (!moves.has(key(pts[i]))) moves.set(key(pts[i]), { from: pts[i], to: at[i], net: wireNet(id) });
  }
  // a probe takes a wire along only if that wire is there for the probe alone
  for (const m of probes) {
    const k = key(m.from);
    if (!moves.has(k) && !stayingPins.has(k) && !stayingMarks.has(k) && endsAt.get(k)?.length === 1 && !through(m.from).length) moves.set(k, m);
  }
  const comesAlong = (id: string) => movedWires.has(id) || [old.get(id)![0], old.get(id)!.at(-1)!].some((q) => moves.has(key(q)) && !stayingPins.has(key(q)));
  const loc = new Map<string, Pt>();
  const links: { from: Pt; to: Pt; net: string }[] = [];
  const markers = new Map<string, Pt>();
  const relocate = (p: PartInstance, by: Pt) => {
    const at = { ...p, x: p.x + by.x, y: p.y + by.y };
    cur.parts[cur.parts.findIndex((x) => x.id === p.id)] = at;
    markers.set(p.id, { x: at.x, y: at.y });
  };
  for (const [k, m] of moves) {
    if (stayingPins.has(k) || through(m.from).some((id) => !comesAlong(id))) {
      loc.set(k, m.from);
      links.push(m);
    } else {
      loc.set(k, m.to);
      for (const p of stayingMarks.get(k) ?? []) relocate(p, minus(m.to, m.from));
    }
  }
  const movedTo = (q: Pt) => loc.has(key(q)) && !eq(loc.get(key(q))!, q);
  const holds = (q: Pt) => stayingPins.has(key(q)) || stayingMarks.has(key(q)) || through(q).length > 0;

  // --- the wires that may have to change: on a moved point, or joined end to end to one that is
  const waiting = new Set<string>();
  const queue: string[] = [];
  const wait = (id: string) => {
    if (waiting.has(id) || movedWires.has(id)) return;
    waiting.add(id);
    queue.push(id);
  };
  for (const [id, pts] of oldWires) if (movedTo(pts[0]) || movedTo(pts[pts.length - 1])) wait(id);
  const othersAt = (q: Pt, id: string) => (endsAt.get(key(q)) ?? []).filter((x) => x !== id);
  for (let i = 0; i < queue.length; i++) {
    const pts = old.get(queue[i])!;
    for (const q of [pts[0], pts[pts.length - 1]]) {
      const others = othersAt(q, queue[i]);
      if (!loc.has(key(q)) && !holds(q) && others.length === 1) wait(others[0]);
    }
  }

  // --- joined on purpose: what was moved as it is, on what stays as it is
  const fixedWires = cur.wires.filter((w) => w.points.length > 1 && !waiting.has(w.id) && !movedWires.has(w.id));
  const moved = (p: PartInstance) => before.has(p.id) || markers.has(p.id);
  const solid = cur.parts.filter((p) => p.type !== "vprobe").map((p) => ({ moved: moved(p), pins: pinPositions(p).map((at, i) => ({ at, net: pinNet(p.id, i) })) }));
  const [movedPins, fixedPins] = [true, false].map((m) => solid.filter((s) => s.moved === m).flatMap((s) => s.pins));
  const fixedAt = new Map(fixedPins.map((p) => [key(p.at), p.net]));
  for (const p of movedPins) {
    const on = fixedAt.get(key(p.at));
    if (on) join(p.net, on);
    for (const w of fixedWires) if (onWire(p.at, w.points)) join(p.net, wireNet(w.id));
  }
  for (const id of movedWires) {
    const w = wires.get(id)!;
    if (w.points.length < 2) continue;
    for (const p of fixedPins) if (onWire(p.at, w.points)) join(wireNet(id), p.net);
    for (const f of fixedWires) if (joins(w.points, f.points)) join(wireNet(id), wireNet(f.id));
  }

  // --- laying wires
  const extra = new Map<string, string>();
  const netOf = (id: string) => extra.get(id) ?? wireNet(id);
  /** would a wire of net n along these points join another net? */
  const clash = (pts: Pt[], n: string, self?: string) =>
    [...movedPins, ...fixedPins].some((p) => net(p.net) !== net(n) && (onWire(p.at, pts) || eq(p.at, pts[0]))) ||
    cur.wires.some((w) => w.id !== self && w.points.length > 1 && !waiting.has(w.id) && net(netOf(w.id)) !== net(n) && (joins(pts, w.points) || onWire(pts[0], w.points)));
  // text and other parts with no pins don't block a wire
  const symbols = order === TIDY ? cur.parts.filter((p) => getDef(p.type).pins.length && !MARKERS.has(p.type)) : [];
  const bodies = symbols.map(partBox);
  /** the same symbols where they were before the move */
  const oldBodies = symbols.map((p, i) => {
    const by = minus(oldPins(p)[0], pinPositions(p)[0]);
    const b = bodies[i];
    return { x1: b.x1 + by.x, y1: b.y1 + by.y, x2: b.x2 + by.x, y2: b.y2 + by.y };
  });
  /** how untidy a wire is: whether it hits itself, and how many symbols it runs through */
  const flaws = (p: Pt[], among = bodies) => (hitsItself(p) ? 1 : 0) + among.filter((b) => runsThrough(p, b)).length;
  const route = (a: Pt, b: Pt, self?: string) => routeWire(cur, a, b, { ignoreWires: new Set(self ? [...waiting, self] : waiting), budget });
  /** the wire with its first point brought to q: cut short if q is on it, else with a stretch added */
  const startAt = (q: Pt, pts: Pt[], self: string) => {
    if (eq(q, pts[0])) return pts;
    if (onWire(q, pts)) return cutTo(q, pts);
    const r = route(q, pts[0], self);
    return r && simplify([...r, ...pts.slice(1)]);
  };
  const endAt = (q: Pt, pts: Pt[], self: string) => startAt(q, [...pts].reverse(), self)?.reverse() ?? null;

  /** wires laid afresh and how far their shape moved, to fix what joins them midway */
  const laid = new Map<string, Pt>([...movedWires].filter((id) => old.has(id)).map((id) => [id, minus(wires.get(id)!.points[0], old.get(id)![0])]));

  /** wires dropped because the pins at their ends now touch, and where */
  const meets = new Map<string, Pt>();

  const lay = (id: string) => {
    const orig = old.get(id)!;
    const flip = !movedTo(orig[0]) && movedTo(orig[orig.length - 1]);
    const o = flip ? [...orig].reverse() : orig;
    const [near, far] = [o[0], o[o.length - 1]];
    const start = loc.get(key(near)) ?? near;
    const by = minus(start, near);
    const others = othersAt(far, id);
    // free, or joined only to a wire that can come along too
    const loose = !loc.has(key(far)) && !holds(far) && (!others.length || (others.length === 1 && waiting.has(others[0])));
    const goal = loc.get(key(far)) ?? far;
    // a pin that stays, partway along: the wire has to keep running over it
    const over = fixedPins.filter((p) => stayingPins.has(key(p.at)) && inside(p.at, o));
    const ways: Record<Way, () => Pt[] | null> = {
      // a wire with a free end moves whole instead
      slide: () => (eq(goal, far) && (!loose || others.length) ? slide(o, by) : null),
      shift: () => {
        const s = o.map(shiftBy(by));
        if (loose || eq(s[s.length - 1], goal)) return s;
        const r = route(s[s.length - 1], goal, id);
        return r && simplify([...s, ...r.slice(1)]);
      },
      direct: () => (eq(start, goal) ? null : route(start, goal, id)),
      stay: () => {
        const s = startAt(start, o, id);
        return s && s.length > 1 ? endAt(goal, s, id) : null;
      },
    };
    let pts: Pt[] | null = null;
    let took: Way | null = null;
    let least = Infinity;
    // a wire that already ran through something may go on doing so: judged by where the parts were, or a
    // part moved onto its own wire would pass for one that was always there
    const [had, room] = [flaws(o, oldBodies), length(o) + dist(near, start)];
    // put right on what the wire led to: they touch, so no wire is needed
    const met = order === TIDY && loc.has(key(near)) && !loose && eq(start, goal);
    if (met) (pts = []), meets.set(id, start);
    for (const way of met ? [] : order) {
      const p = ways[way]();
      if (!p || p.length < 2 || clash(p, wireNet(id), id) || over.some((q) => !onWire(q.at, p))) continue;
      const n = order === TIDY ? flaws(p) * 10_000 + length(p) : 0;
      if (n >= least) continue;
      [pts, took, least] = [p, way, n];
      // good enough: no need to look for another
      if (n <= had * 10_000 + room) break;
    }
    if (took === "shift" && loose) loc.set(key(far), shiftBy(by)(far));
    if (!pts) {
      // no way through: keep as much of the far end as touches nothing, and leave the other end open
      const from = gridPoints(o).reverse();
      let n = 0;
      while (n < from.length && !clash(simplify(from.slice(0, n + 1)), wireNet(id), id)) n++;
      pts = simplify(from.slice(0, n)).reverse();
      if (!eq(goal, far)) pts = [];
    }
    if (!loc.has(key(far))) loc.set(key(far), far);
    wires.get(id)!.points = flip ? [...pts].reverse() : pts;
    waiting.delete(id);
    laid.set(id, by);
  };
  // from the moved points outwards
  for (;;) {
    const next = [...waiting].find((id) => [old.get(id)![0], old.get(id)!.at(-1)!].some(movedTo));
    if (!next) break;
    lay(next);
  }
  // the rest of a chain that didn't have to move, unless something now runs over it
  for (const id of [...waiting]) {
    if (clash(old.get(id)!, wireNet(id), id)) lay(id);
    else waiting.delete(id);
  }

  const link = (from: Pt, to: Pt, n: string) => {
    const pts = route(from, to);
    if (!pts || pts.length < 2 || clash(pts, n)) return false;
    const id = uid("w");
    extra.set(id, n);
    cur.wires.push({ id, points: pts });
    return true;
  };
  /** points on a wire to join it at, best first: where the old point went, then the nearest */
  const spots = (q: Pt, on: string) => {
    const pts = wires.get(on)!.points;
    if (pts.length < 2) return meets.has(on) ? [meets.get(on)!] : [];
    const went = shiftBy(laid.get(on)!)(q);
    return [...(onWire(went, pts) ? [went] : []), ...gridPoints(pts).sort((a, b) => dist(a, q) - dist(b, q)).slice(0, 8)].filter((t) => !clash([t], wireNet(on), on));
  };

  // --- wires that end partway along one that was laid afresh
  for (const [on] of laid) {
    const o = old.get(on)!;
    for (const [id, pts] of oldWires) {
      if (id === on) continue;
      for (const last of [false, true]) {
        const q = last ? pts[pts.length - 1] : pts[0];
        const at = wires.get(id)!.points;
        // a pin that stays holds it there; the pin itself is seen to below
        if (!inside(q, o) || at.length < 2 || stayingPins.has(key(q))) continue;
        const e = last ? at[at.length - 1] : at[0];
        if (onWire(e, wires.get(on)!.points)) continue;
        for (const t of spots(q, on)) {
          if (movedWires.has(id)) {
            if (link(e, t, wireNet(id))) break;
            continue;
          }
          const longer = last ? endAt(t, at, id) : startAt(t, at, id);
          const fit = [longer, last ? route(at[0], t, id) : route(t, at[at.length - 1], id)].filter((p) => p && p.length > 1 && !clash(p, wireNet(id), id));
          const fits = fit.find((p) => !flaws(p!)) ?? fit.find((p) => !hitsItself(p!)) ?? fit[0];
          if (!fits) continue;
          wires.get(id)!.points = fits;
          if (!laid.has(id)) laid.set(id, { x: 0, y: 0 });
          break;
        }
      }
    }
  }

  // --- pins that were on something that stays
  for (const m of links) {
    // still on the wire it was on, only further along
    const slid = through(m.from).some((id) => !movedWires.has(id) && [m.from, m.to].every((q) => onWire(q, wires.get(id)!.points)));
    if (!slid) link(m.from, m.to, m.net);
  }
  for (const id of movedWires)
    for (const p of old.has(id) ? fixedPins : [])
      if (stayingPins.has(key(p.at)) && inside(p.at, old.get(id)!) && !onWire(p.at, wires.get(id)!.points)) spots(p.at, id).some((t) => link(p.at, t, p.net));

  // --- symbols on a wire that is no longer under them
  for (const [, marks] of stayingMarks)
    for (const p of marks) {
      if (markers.has(p.id)) continue;
      const q = oldPins(p)[0];
      const on = oldWires.filter(([, pts]) => onWire(q, pts)).map(([id]) => id);
      if (!on.length || stayingPins.has(key(q)) || on.some((id) => onWire(q, wires.get(id)!.points))) continue;
      const t = on.filter((id) => laid.has(id)).flatMap((id) => spots(q, id))[0];
      if (t) relocate(p, minus(t, q));
    }

  return { wires: cur.wires, markers, broken: broken(cur, was, before, net) };
}

/** How far the pins' connections are from what they were: 0 when the same. */
function broken(cur: Circuit, was: Before, before: Map<string, Pt[]>, net: (n: string) => string): number {
  const is = extractNets(cur).pinNets;
  const into = new Map<string, string>();
  const from = new Map<string, Set<string>>();
  let n = 0;
  for (const p of cur.parts) {
    if (p.type === "vprobe") continue;
    was.nets.pinNets.get(p.id)!.forEach((name, i) => {
      const a = net(name);
      const b = is.get(p.id)![i];
      if ((into.get(b) ?? a) !== a) n += SHORT;
      into.set(b, a);
      const s = from.get(a) ?? new Set();
      if (s.size && !s.has(b)) n += OPEN;
      from.set(a, s.add(b));
    });
  }
  for (const p of cur.parts) {
    if (p.type !== "vprobe" || before.has(p.id)) continue;
    const s = from.get(net(was.nets.pinNets.get(p.id)![0]));
    if (s && !s.has(is.get(p.id)![0])) n++;
  }
  return n;
}

/**
 * Said when moving parts put a pin on another net: joining is what a drop does, but on a full board it
 * may be an accident. Null when nothing was joined, or when it was plainly meant: a loose part, or
 * a label, ground or probe on its own. `base` is the circuit before the move, `next` after it.
 */
export function joinMessage(base: Circuit, next: Circuit, movedIds: Iterable<string>): string | null {
  const ids = new Set(movedIds);
  if (!base.parts.some((p) => ids.has(p.id) && !MARKERS.has(p.type))) return null;
  const was = extractNets(base);
  const is = extractNets(next);
  interface Pin { name: string; at: Pt; from: string; moved: boolean }
  /** the real pins on each net, before and after */
  const old = new Map<string, number>();
  const now = new Map<string, Pin[]>();
  for (const p of next.parts) {
    const from = was.pinNets.get(p.id);
    if (MARKERS.has(p.type) || !from) continue;
    getDef(p.type).pins.forEach((pin, i) => {
      old.set(from[i], (old.get(from[i]) ?? 0) + 1);
      const n = is.pinNets.get(p.id)![i];
      now.set(n, [...(now.get(n) ?? []), { name: `${p.name}.${pin.name}`, at: is.pinPos.get(p.id)![i], from: from[i], moved: ids.has(p.id) }]);
    });
  }
  for (const pins of now.values()) {
    // a net only one pin was on had nothing to disturb
    const busy = pins.filter((p) => old.get(p.from)! > 1);
    if (new Set(busy.map((p) => p.from)).size < 2) continue;
    const others = base.wires.filter((w) => w.points.length > 1);
    /** put on a wire or a staying pin of another net */
    const landed = (p: Pin) =>
      others.some((w) => was.wireNets.get(w.id) !== p.from && onWire(p.at, w.points)) || busy.some((o) => !o.moved && o.from !== p.from && eq(o.at, p.at));
    const a = busy.find((p) => p.moved && landed(p)) ?? busy.find((p) => p.moved) ?? busy[0];
    const b = busy.find((p) => !p.moved && p.from !== a.from) ?? busy.find((p) => p.from !== a.from)!;
    return `${a.name} is now joined to ${b.name}. Undo to separate them.`;
  }
  return null;
}

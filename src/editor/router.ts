import { getDef } from "../parts/library";
import { noteSize } from "../parts/note";
import { extractNets } from "../model/nets";
import { GRID, onSegment, simplify, toWorld, type Circuit, type Pt } from "../model/types";

const BLOCK = 1;
const WIRE_H = 2;
const WIRE_V = 4;
const WIRE_NODE = 8;
/** under a part's name or value text: passable, but a route goes around it when it can */
const LABEL = 16;
const LABEL_COST = 6;
const PIN = 32;
/** on the edge of the box a wanted pin sits on, beside that pin */
const SIDE = 64;
const BODY_COST = 20;

/**
 * How much a search may cross. "clear" keeps out of part boxes. "sides" may also run along the box
 * edge beside the two pins being joined: a ground symbol's pin, or a source's, is boxed in on both
 * sides, so once one wire uses the way straight out, a second can only come in from there. "bodies"
 * may cross a part's body, at a high cost. None of them ever touches another pin or a wire's end.
 */
type Mode = "clear" | "sides" | "bodies";

/** drawn over the wires they sit on, so a wire may run under them */
const MARKERS = new Set(["note", "vprobe", "label", "port", "ground"]);

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

export interface RouteOptions {
  ignoreWires?: Set<string>;
  ignoreParts?: Set<string>;
  /** max cells to expand before giving up */
  budget?: number;
  /** give up rather than cross a part's body */
  aroundOnly?: boolean;
}

/** World-space bounding box of a part's body. */
export function partBox(part: Circuit["parts"][number]) {
  if (part.type === "note") {
    // sized by its text, from its top-left corner, never turned
    const s = noteSize(part.params.text ?? "");
    return { x1: part.x, y1: part.y, x2: part.x + s.w, y2: part.y + s.h };
  }
  const b = getDef(part.type).box;
  const corners = [
    toWorld({ x: b.x, y: b.y }, part),
    toWorld({ x: b.x + b.w, y: b.y + b.h }, part),
  ];
  return {
    x1: Math.min(corners[0].x, corners[1].x),
    y1: Math.min(corners[0].y, corners[1].y),
    x2: Math.max(corners[0].x, corners[1].x),
    y2: Math.max(corners[0].y, corners[1].y),
  };
}

/**
 * Where a part's name and value are drawn (see the Canvas): above and below a wide part, right of a
 * tall one. A wire through them makes both unreadable.
 */
export function labelBoxes(part: Circuit["parts"][number]): { x1: number; y1: number; x2: number; y2: number }[] {
  if (["ground", "label", "port", "note"].includes(part.type)) return [];
  const b = partBox(part);
  if (b.x2 - b.x1 >= b.y2 - b.y1) {
    const a = labelAnchors(part);
    // where the text runs: centred, or to one side of a lead that leaves the top or bottom
    const span = (x: number, anchor: string, w: number) => (anchor === "end" ? [x - w, x] : anchor === "start" ? [x, x + w] : [b.x1, b.x2]);
    const [n1, n2] = span(a.nameX, a.nameAnchor, 40);
    const [v1, v2] = span(a.valueX, a.valueAnchor, 50);
    return [
      { x1: n1, y1: b.y1 - 14, x2: n2, y2: b.y1 - 1 },
      { x1: v1, y1: b.y2 + 1, x2: v2, y2: b.y2 + 13 },
    ];
  }
  const cy = (b.y1 + b.y2) / 2;
  return [{ x1: b.x2 + 1, y1: cy - 12, x2: b.x2 + 45, y2: cy + 11 }];
}

/** A tall part has a lead leaving its right side at the middle, as a transistor turned to face right has. */
function leadOnRight(part: Circuit["parts"][number]): boolean {
  const b = partBox(part);
  return getDef(part.type).pins.some((pin) => {
    const w = toWorld(pin, part);
    return Math.abs(w.x - b.x2) < 0.5 && Math.abs(w.y - (b.y1 + b.y2) / 2) < 8;
  });
}

/** The lines a tall part's name and value stand on, right of it: one above the lead there, one below. */
export function sideLabels(part: Circuit["parts"][number]): { nameY: number; valueY: number } {
  const b = partBox(part);
  const cy = (b.y1 + b.y2) / 2;
  return leadOnRight(part) ? { nameY: cy - 6, valueY: cy + 12 } : { nameY: cy - 2, valueY: cy + 8 };
}

/**
 * Where a wide part's name (above) and value (below) are anchored. Centred, unless a lead leaves
 * that edge near the middle (an op-amp's V+ and V−, a regulator's GND): then the text sits beside
 * the lead, not on it, so the supply wire doesn't run through "U1".
 */
export function labelAnchors(part: Circuit["parts"][number]): { nameX: number; nameAnchor: "middle" | "end" | "start"; valueX: number; valueAnchor: "middle" | "end" | "start" } {
  const b = partBox(part);
  const cx = (b.x1 + b.x2) / 2;
  const leadOn = (y: number) =>
    getDef(part.type)
      .pins.map((pin) => toWorld(pin, part))
      .find((w) => Math.abs(w.y - y) < 0.5 && Math.abs(w.x - cx) < (b.x2 - b.x1) / 3);
  const top = leadOn(b.y1);
  const bottom = leadOn(b.y2);
  return {
    nameX: top ? top.x - 5 : cx,
    nameAnchor: top ? "end" : "middle",
    valueX: bottom ? bottom.x + 5 : cx,
    valueAnchor: bottom ? "start" : "middle",
  };
}

class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const k = this.k;
    const v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): number {
    const k = this.k;
    const v = this.v;
    const top = v[0];
    const lk = k.pop()!;
    const lv = v.pop()!;
    if (k.length) {
      let i = 0;
      const n = k.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}

/**
 * Orthogonal route from `from` to `to` that avoids part bodies, does not pass
 * through other pins or wire endpoints, and never overlaps an existing wire. Null when there is no
 * such route: the caller must not draw one anyway, since it would join parts that aren't meant to be.
 */
export function routeWire(c: Circuit, from: Pt, to: Pt, opts: RouteOptions = {}): Pt[] | null {
  if (from.x === to.x && from.y === to.y) return [from];
  const MARGIN = 80;
  let minX = Math.min(from.x, to.x) - MARGIN;
  let minY = Math.min(from.y, to.y) - MARGIN;
  let maxX = Math.max(from.x, to.x) + MARGIN;
  let maxY = Math.max(from.y, to.y) + MARGIN;
  // notes are text over the board: wires may cross them
  const parts = c.parts.filter((p) => !opts.ignoreParts?.has(p.id) && p.type !== "note");
  const boxes = parts.map(partBox);
  for (const b of boxes) {
    // only extend the search area for parts near the straight path
    if (b.x2 >= minX - 200 && b.x1 <= maxX + 200 && b.y2 >= minY - 200 && b.y1 <= maxY + 200) {
      minX = Math.min(minX, b.x1 - 30);
      minY = Math.min(minY, b.y1 - 30);
      maxX = Math.max(maxX, b.x2 + 30);
      maxY = Math.max(maxY, b.y2 + 30);
    }
  }
  minX = Math.floor(minX / GRID) * GRID;
  minY = Math.floor(minY / GRID) * GRID;
  const W = Math.min(400, Math.ceil((maxX - minX) / GRID) + 1);
  const H = Math.min(400, Math.ceil((maxY - minY) / GRID) + 1);
  const grid = new Uint8Array(W * H);
  const cell = (x: number, y: number) => {
    const i = Math.round((x - minX) / GRID);
    const j = Math.round((y - minY) / GRID);
    return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i;
  };

  parts.forEach((p, idx) => {
    const b = boxes[idx];
    for (let x = Math.ceil(b.x1 / GRID) * GRID; x <= b.x2; x += GRID)
      for (let y = Math.ceil(b.y1 / GRID) * GRID; y <= b.y2; y += GRID) {
        const k = cell(x, y);
        if (k >= 0) grid[k] |= BLOCK;
      }
    for (const pin of getDef(p.type).pins) {
      const w = toWorld(pin, p);
      const k = cell(w.x, w.y);
      if (k >= 0) grid[k] |= BLOCK | PIN;
    }
    for (const l of labelBoxes(p))
      for (let x = Math.ceil(l.x1 / GRID) * GRID; x <= l.x2; x += GRID)
        for (let y = Math.ceil(l.y1 / GRID) * GRID; y <= l.y2; y += GRID) {
          const k = cell(x, y);
          if (k >= 0) grid[k] |= LABEL;
        }
  });

  for (const w of c.wires) {
    if (opts.ignoreWires?.has(w.id)) continue;
    const pts = w.points;
    for (let s = 1; s < pts.length; s++) {
      const a = pts[s - 1];
      const b = pts[s];
      const horiz = a.y === b.y;
      const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / GRID;
      for (let t = 0; t <= n; t++) {
        const x = a.x + Math.sign(b.x - a.x) * t * GRID;
        const y = a.y + Math.sign(b.y - a.y) * t * GRID;
        const k = cell(x, y);
        if (k >= 0) grid[k] |= horiz ? WIRE_H : WIRE_V;
      }
    }
    for (const p of [pts[0], pts[pts.length - 1]]) {
      if (!p) continue;
      const k = cell(p.x, p.y);
      if (k >= 0) grid[k] |= WIRE_NODE;
    }
    for (let s = 1; s < pts.length - 1; s++) {
      const k = cell(pts[s].x, pts[s].y);
      if (k >= 0) grid[k] |= WIRE_NODE;
    }
  }

  parts.forEach((p, idx) => {
    const b = boxes[idx];
    for (const pin of getDef(p.type).pins) {
      const w = toWorld(pin, p);
      if (!samePt(w, from) && !samePt(w, to)) continue;
      const walk = (dx: number, dy: number) => {
        for (let x = w.x + dx, y = w.y + dy; inBox(b, x, y); x += dx, y += dy) {
          const k = cell(x, y);
          if (k < 0 || grid[k] & PIN || boxes.some((o, i) => i !== idx && insideBox(o, x, y))) return;
          grid[k] |= SIDE;
        }
      };
      if (w.y === b.y1 || w.y === b.y2) [GRID, -GRID].forEach((d) => walk(d, 0));
      if (w.x === b.x1 || w.x === b.x2) [GRID, -GRID].forEach((d) => walk(0, d));
    }
  });

  const start = cell(from.x, from.y);
  const goal = cell(to.x, to.y);
  if (start < 0 || goal < 0) return simpleRoute(c, from, to, opts);
  for (const mode of ["clear", "sides", "bodies"] as const) {
    if (mode === "sides") {
      // often only the box of a probe or a source's edge is in the way, and the plain way is fine
      const plain = simpleRoute(c, from, to, opts, true);
      if (plain) return plain;
    }
    if (mode === "bodies" && opts.aroundOnly) return null;
    const cells = search(grid, W, H, start, goal, mode, opts.budget ?? 200000);
    if (!cells) continue;
    const pts = cells.map((k) => ({ x: minX + (k % W) * GRID, y: minY + ((k / W) | 0) * GRID }));
    const ahead = corner(from, pts[0], pts.length > 2 ? pts[1] : to);
    const last = pts.length > 2 ? corner(to, pts[pts.length - 1], pts[pts.length - 2]) : [];
    return simplify([from, ...ahead, ...pts.slice(1, -1), ...last, to]);
  }
  return simpleRoute(c, from, to, opts);
}

/** The bend between a pin that is off the grid (a stepper's) and the next point of its route, which starts at the grid point `cell`. */
function corner(pin: Pt, cell: Pt, next: Pt): Pt[] {
  if (pin.x === next.x || pin.y === next.y) return [];
  return [Math.abs(next.x - cell.x) >= Math.abs(next.y - cell.y) ? { x: next.x, y: pin.y } : { x: pin.x, y: next.y }];
}

/** Cheapest path of grid cells from start to goal, or null when there is none within the budget. */
function search(grid: Uint8Array, W: number, H: number, start: number, goal: number, mode: Mode, budget: number): number[] | null {
  const gx = goal % W;
  const gy = (goal / W) | 0;

  const N = W * H * 4;
  const cost = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const heap = new Heap();
  const bodyCost = (k: number) => (mode === "bodies" && k !== goal && grid[k] & BLOCK && !(grid[k] & SIDE) ? BODY_COST : 0);
  const sx = start % W;
  const sy = (start / W) | 0;
  for (let d = 0; d < 4; d++) {
    const nx = sx + DX[d];
    const ny = sy + DY[d];
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const nk = ny * W + nx;
    if (!passable(grid, nk, d, nk === goal, mode)) continue;
    const s = nk * 4 + d;
    const g = 1 + crossCost(grid, nk, d) + bodyCost(nk);
    if (g < cost[s]) {
      cost[s] = g;
      prev[s] = -2 - start; // encodes the start cell
      heap.push(g + Math.abs(nx - gx) + Math.abs(ny - gy), s);
    }
  }

  let found = -1;
  while (heap.size && budget-- > 0) {
    const s = heap.pop();
    const k = s >> 2;
    const d = s & 3;
    if (k === goal) {
      found = s;
      break;
    }
    const g = cost[s];
    const x = k % W;
    const y = (k / W) | 0;
    for (let nd = 0; nd < 4; nd++) {
      if (nd === ((d + 2) & 3)) continue;
      const turning = nd !== d;
      if (turning && grid[k] & (WIRE_H | WIRE_V | WIRE_NODE)) continue; // can't bend on another wire
      const nx = x + DX[nd];
      const ny = y + DY[nd];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const nk = ny * W + nx;
      if (!passable(grid, nk, nd, nk === goal, mode)) continue;
      const ns = nk * 4 + nd;
      const ng = g + 1 + (turning ? 4 : 0) + crossCost(grid, nk, nd) + bodyCost(nk);
      if (ng < cost[ns]) {
        cost[ns] = ng;
        prev[ns] = s;
        heap.push(ng + Math.abs(nx - gx) + Math.abs(ny - gy), ns);
      }
    }
  }
  if (found < 0) return null;

  const cells: number[] = [];
  let s = found;
  while (s >= 0) {
    cells.push(s >> 2);
    s = prev[s];
  }
  cells.push(-(s + 2));
  return cells.reverse();
}

function passable(grid: Uint8Array, k: number, dir: number, isGoal: boolean, mode: Mode): boolean {
  const f = grid[k];
  if (isGoal) {
    // arriving along an existing wire would overlap it
    return !(f & (dir % 2 === 0 ? WIRE_H : WIRE_V)) || !!(f & WIRE_NODE);
  }
  if (f & (PIN | WIRE_NODE)) return false;
  if (f & BLOCK && mode !== "bodies" && !(mode === "sides" && f & SIDE)) return false;
  if (f & (dir % 2 === 0 ? WIRE_H : WIRE_V)) return false;
  return true;
}

const crossCost = (grid: Uint8Array, k: number, dir: number) => (grid[k] & (dir % 2 === 0 ? WIRE_V : WIRE_H) ? 3 : 0) + (grid[k] & LABEL ? LABEL_COST : 0);

/**
 * An L or a Z between two points the grid can't serve (very far apart, or the search ran out of
 * budget): the first that touches nothing on another net, or null. With `plain`, only the level-first
 * L is tried, and not through a part's body.
 */
function simpleRoute(c: Circuit, from: Pt, to: Pt, opts: RouteOptions, plain = false): Pt[] | null {
  const snapMid = (a: number, b: number) => Math.round((a + b) / 2 / GRID) * GRID;
  const [mx, my] = [snapMid(from.x, to.x), snapMid(from.y, to.y)];
  const shapes: Pt[][] = [[{ x: to.x, y: from.y }], [{ x: from.x, y: to.y }]];
  if (plain) shapes.length = 1;
  else for (const o of [0, 20, -20, 60, -60, 120, -120]) {
    shapes.push([{ x: mx + o, y: from.y }, { x: mx + o, y: to.y }]);
    shapes.push([{ x: from.x, y: my + o }, { x: to.x, y: my + o }]);
  }
  const kept: Circuit = { ...c, parts: c.parts.filter((p) => !opts.ignoreParts?.has(p.id)), wires: c.wires.filter((w) => !opts.ignoreWires?.has(w.id)) };
  // touching what is already joined to either end changes nothing; everything else is off limits
  const nets = extractNets({ ...kept, wires: [...kept.wires, { id: "from", points: [from] }, { id: "to", points: [to] }] });
  const ends = new Set([nets.wireNets.get("from"), nets.wireNets.get("to")]);
  const wires = kept.wires.filter((w) => !ends.has(nets.wireNets.get(w.id)));
  const avoid = kept.parts
    // a probe that is on nothing yet joins nothing: the wire may run over its pin
    .filter((p) => p.type !== "vprobe" || wires.some((w) => w.points.length && nets.wireNets.get(w.id) === nets.pinNets.get(p.id)![0]))
    .flatMap((p) => nets.pinPos.get(p.id)!.filter((_, i) => !ends.has(nets.pinNets.get(p.id)![i])))
    .concat(wires.flatMap((w) => w.points));
  const bodies = plain ? kept.parts.filter((p) => !MARKERS.has(p.type)).map(partBox) : [];
  const on = (q: Pt, pts: Pt[]) => pts.some((p, i) => i > 0 && onSegment(q, pts[i - 1], p));
  for (const mid of shapes) {
    const pts = simplify([from, ...mid, to]);
    if (avoid.some((q) => on(q, pts))) continue;
    if (pts.slice(1, -1).some((q) => wires.some((w) => on(q, w.points)))) continue;
    if (bodies.some((b) => pts.some((p, i) => i > 0 && crossesBox(b, pts[i - 1], p)))) continue;
    if (pts.some((p, i) => i > 0 && wires.some((w) => overlaps(pts[i - 1], p, w.points)))) continue;
    return pts;
  }
  return null;
}

/** Does the segment a–b run along part of this wire, not just cross or touch it? */
function overlaps(a: Pt, b: Pt, wire: Pt[]): boolean {
  return wire.some((q, i) => {
    if (!i) return false;
    const p = wire[i - 1];
    if (a.y === b.y && p.y === q.y && a.y === p.y) return Math.min(Math.max(a.x, b.x), Math.max(p.x, q.x)) > Math.max(Math.min(a.x, b.x), Math.min(p.x, q.x));
    if (a.x === b.x && p.x === q.x && a.x === p.x) return Math.min(Math.max(a.y, b.y), Math.max(p.y, q.y)) > Math.max(Math.min(a.y, b.y), Math.min(p.y, q.y));
    return false;
  });
}

const samePt = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;
const inBox = (b: { x1: number; y1: number; x2: number; y2: number }, x: number, y: number) => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2;
/** does the level or upright segment a–b run through the box, not just along its edge? */
const crossesBox = (b: { x1: number; y1: number; x2: number; y2: number }, p: Pt, q: Pt) =>
  Math.max(p.x, q.x) > b.x1 && Math.min(p.x, q.x) < b.x2 && Math.max(p.y, q.y) > b.y1 && Math.min(p.y, q.y) < b.y2;
/** in the box and not on its edge */
const insideBox = (b: { x1: number; y1: number; x2: number; y2: number }, x: number, y: number) => x > b.x1 && x < b.x2 && y > b.y1 && y < b.y2;

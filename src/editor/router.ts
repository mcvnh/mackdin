import { getDef } from "../parts/library";
import { noteSize } from "../parts/note";
import { GRID, simplify, toWorld, type Circuit, type Pt } from "../model/types";

const BLOCK = 1;
const WIRE_H = 2;
const WIRE_V = 4;
const WIRE_NODE = 8;
/** under a part's name or value text: passable, but a route goes around it when it can */
const LABEL = 16;
const LABEL_COST = 6;

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

export interface RouteOptions {
  ignoreWires?: Set<string>;
  ignoreParts?: Set<string>;
  /** max cells to expand before giving up */
  budget?: number;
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
 * through other pins or wire endpoints, and never overlaps an existing wire.
 */
export function routeWire(c: Circuit, from: Pt, to: Pt, opts: RouteOptions = {}): Pt[] {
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
      if (k >= 0) grid[k] |= BLOCK;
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

  const start = cell(from.x, from.y);
  const goal = cell(to.x, to.y);
  if (start < 0 || goal < 0) return fallback(from, to);
  const gx = goal % W;
  const gy = (goal / W) | 0;

  const N = W * H * 4;
  const cost = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const heap = new Heap();
  const sx = start % W;
  const sy = (start / W) | 0;
  for (let d = 0; d < 4; d++) {
    const nx = sx + DX[d];
    const ny = sy + DY[d];
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const nk = ny * W + nx;
    if (!passable(grid, nk, d, nk === goal)) continue;
    const s = nk * 4 + d;
    const g = 1 + crossCost(grid, nk, d);
    if (g < cost[s]) {
      cost[s] = g;
      prev[s] = -2 - start; // encodes the start cell
      heap.push(g + Math.abs(nx - gx) + Math.abs(ny - gy), s);
    }
  }

  let budget = opts.budget ?? 200000;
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
      if (!passable(grid, nk, nd, nk === goal)) continue;
      const ns = nk * 4 + nd;
      const ng = g + 1 + (turning ? 4 : 0) + crossCost(grid, nk, nd);
      if (ng < cost[ns]) {
        cost[ns] = ng;
        prev[ns] = s;
        heap.push(ng + Math.abs(nx - gx) + Math.abs(ny - gy), ns);
      }
    }
  }
  if (found < 0) return fallback(from, to);

  const cells: number[] = [];
  let s = found;
  while (s >= 0) {
    cells.push(s >> 2);
    s = prev[s];
  }
  cells.push(-(s + 2));
  cells.reverse();
  const pts = cells.map((k) => ({ x: minX + (k % W) * GRID, y: minY + ((k / W) | 0) * GRID }));
  pts[0] = from;
  pts[pts.length - 1] = to;
  return simplify(pts);
}

function passable(grid: Uint8Array, k: number, dir: number, isGoal: boolean): boolean {
  const f = grid[k];
  if (isGoal) {
    // arriving along an existing wire would overlap it
    return !(f & (dir % 2 === 0 ? WIRE_H : WIRE_V)) || !!(f & WIRE_NODE);
  }
  if (f & (BLOCK | WIRE_NODE)) return false;
  if (f & (dir % 2 === 0 ? WIRE_H : WIRE_V)) return false;
  return true;
}

const crossCost = (grid: Uint8Array, k: number, dir: number) => (grid[k] & (dir % 2 === 0 ? WIRE_V : WIRE_H) ? 3 : 0) + (grid[k] & LABEL ? LABEL_COST : 0);

function fallback(from: Pt, to: Pt): Pt[] {
  return simplify([from, { x: to.x, y: from.y }, to]);
}

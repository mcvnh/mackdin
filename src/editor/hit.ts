import { getDef } from "../parts/library";
import { snap, toWorld, type Circuit, type PartInstance, type Pt } from "../model/types";
import { isNetLabel, netLabelBox } from "./labels";
import { partBox } from "./router";

export interface PinHit {
  partId: string;
  index: number;
  pos: Pt;
}

export function hitPin(c: Circuit, p: Pt, tol: number): PinHit | null {
  let best: PinHit | null = null;
  let bestD = tol;
  for (const part of c.parts) {
    getDef(part.type).pins.forEach((pin, index) => {
      const w = toWorld(pin, part);
      const d = Math.hypot(w.x - p.x, w.y - p.y);
      if (d <= bestD) {
        bestD = d;
        best = { partId: part.id, index, pos: w };
      }
    });
  }
  return best;
}

export function hitPart(c: Circuit, p: Pt, pad = 3): PartInstance | null {
  for (let i = c.parts.length - 1; i >= 0; i--) {
    const part = c.parts[i];
    const b = partBox(part);
    if (p.x >= b.x1 - pad && p.x <= b.x2 + pad && p.y >= b.y1 - pad && p.y <= b.y2 + pad) return part;
  }
  // then a net label's name, which is drawn outside its small stub
  for (let i = c.parts.length - 1; i >= 0; i--) {
    const part = c.parts[i];
    if (!isNetLabel(part)) continue;
    const b = netLabelBox(part);
    if (p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2) return part;
  }
  return null;
}

/** Nearest wire within tol; `at` is the grid point on the wire closest to p. */
export function hitWire(c: Circuit, p: Pt, tol: number): { wireId: string; at: Pt } | null {
  let best: { wireId: string; at: Pt } | null = null;
  let bestD = tol;
  for (let i = c.wires.length - 1; i >= 0; i--) {
    const w = c.wires[i];
    for (let s = 1; s < w.points.length; s++) {
      const a = w.points[s - 1];
      const b = w.points[s];
      const q = {
        x: Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), p.x)),
        y: Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), p.y)),
      };
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= bestD) {
        bestD = d;
        best = { wireId: w.id, at: a.x === b.x ? { x: a.x, y: snap(q.y) } : { x: snap(q.x), y: a.y } };
      }
    }
  }
  return best;
}

/** The end of a wire near p that nothing else touches: no pin, no other wire. */
export function hitLooseEnd(c: Circuit, p: Pt, tol: number): Pt | null {
  for (const w of c.wires)
    for (const end of [w.points[0], w.points[w.points.length - 1]]) {
      if (!end || Math.hypot(end.x - p.x, end.y - p.y) > tol || hitPin(c, end, 1)) continue;
      if (!hitWire({ ...c, wires: c.wires.filter((q) => q !== w) }, end, 1)) return end;
    }
  return null;
}

export function rectHits(c: Circuit, r: { x1: number; y1: number; x2: number; y2: number }) {
  const parts = c.parts.filter((p) => {
    const b = partBox(p);
    return b.x2 >= r.x1 && b.x1 <= r.x2 && b.y2 >= r.y1 && b.y1 <= r.y2;
  });
  const wires = c.wires.filter((w) => w.points.every((q) => q.x >= r.x1 && q.x <= r.x2 && q.y >= r.y1 && q.y <= r.y2));
  return { parts: parts.map((p) => p.id), wires: wires.map((w) => w.id) };
}

export function circuitBounds(c: Circuit) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of c.parts) {
    const b = partBox(p);
    xs.push(b.x1, b.x2);
    ys.push(b.y1, b.y2);
  }
  for (const w of c.wires) for (const q of w.points) (xs.push(q.x), ys.push(q.y));
  if (!xs.length) return null;
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

export const pinWorld = (part: PartInstance, i: number) => toWorld(getDef(part.type).pins[i], part);

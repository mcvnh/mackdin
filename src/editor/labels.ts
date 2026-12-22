/**
 * Where the schematic's floating text goes: a net label's box (drawn, and clicked to select it), and
 * the live voltages and currents written along the wires, kept off each other and off the parts.
 */
import { getDef } from "../parts/library";
import { toWorld, type Circuit, type PartInstance, type Pt } from "../model/types";
import { partBox, labelBoxes } from "./router";

export interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** The box a net label's or component pin's name is drawn in, beside its connection point. */
export function netLabelBox(part: PartInstance): Rect & { dir: Pt; text: string } {
  const dir = toWorld({ x: 1, y: 0 }, { ...part, x: 0, y: 0 });
  const text = part.params.net || (part.type === "port" ? "pin" : "net");
  const w = text.length * 6.6 + 10;
  const x1 = dir.x < 0 ? part.x - 6 - w : dir.x > 0 ? part.x + 6 : part.x - w / 2;
  const y1 = dir.y < 0 ? part.y - 22 : dir.y > 0 ? part.y + 8 : part.y - 7;
  return { x1, y1, x2: x1 + w, y2: y1 + 14, dir, text };
}

export const isNetLabel = (p: PartInstance) => p.type === "label" || p.type === "port";

export interface PlacedText {
  x: number;
  y: number;
  anchor: "middle" | "start" | "end";
}

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));

/** Everything drawn that a value shouldn't be written over: the parts, their text, and the wires. */
export function labelObstacles(c: Circuit): Rect[] {
  const wires = c.wires.flatMap((w) =>
    w.points.slice(1).map((b, i): Rect => {
      const a = w.points[i];
      return { x1: Math.min(a.x, b.x) - 1, y1: Math.min(a.y, b.y) - 1, x2: Math.max(a.x, b.x) + 1, y2: Math.max(a.y, b.y) + 1 };
    }),
  );
  const parts = c.parts.flatMap((p): Rect[] => {
    if (isNetLabel(p)) return [netLabelBox(p)];
    if (p.type === "note" || p.type === "ground") return [partBox(p)];
    const texts = labelBoxes(p);
    // a meter's display is taller than the value it takes the place of
    const meter = getDef(p.type).category === "Probes & wiring" ? texts.map((t) => ({ ...t, y2: t.y2 + 16 })) : texts;
    return [partBox(p), ...meter];
  });
  return [...parts, ...wires];
}

/**
 * A place for a value beside one of the wire segments (best first): in the middle, then a quarter
 * along, on either side. The first that is clear; if none is, the one that covers least. The place
 * taken is added to `taken`, so the next value keeps clear of it. With `clearOnly`, a value that
 * could only be written over something else is left out instead.
 */
export function placeOnWire(segs: { a: Pt; b: Pt }[], size: { w: number; h: number }, taken: Rect[], prefer: "above" | "below", clearOnly = false): PlacedText | null {
  let best: { at: PlacedText; r: Rect; cost: number } | null = null;
  for (const { a, b } of segs) {
    for (const t of [0.5, 0.25, 0.75]) {
      const m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const above: PlacedText = { x: m.x, y: m.y - 5, anchor: "middle" };
      const below: PlacedText = { x: m.x, y: m.y + 3 + size.h, anchor: "middle" };
      const right: PlacedText = { x: m.x + 5, y: m.y + 3, anchor: "start" };
      const left: PlacedText = { x: m.x - 5, y: m.y + 3, anchor: "end" };
      const spots = a.y === b.y ? (prefer === "above" ? [above, below] : [below, above]) : [right, left];
      for (const at of spots) {
        const x1 = at.anchor === "middle" ? at.x - size.w / 2 : at.anchor === "start" ? at.x : at.x - size.w;
        // text sits on its baseline
        const r = { x1, y1: at.y - size.h, x2: x1 + size.w, y2: at.y + 1 };
        const cost = taken.reduce((s, o) => s + overlap(r, o), 0);
        if (!best || cost < best.cost - 1e-9) best = { at, r, cost };
        if (cost === 0) {
          taken.push(r);
          return at;
        }
      }
    }
  }
  if (!best || clearOnly) return null;
  taken.push(best.r);
  return best.at;
}

/** A wire's straight pieces, longest first. */
export const wireSegments = (points: Pt[]) =>
  points
    .slice(1)
    .map((b, i) => ({ a: points[i], b }))
    .sort((p, q) => Math.abs(q.a.x - q.b.x) + Math.abs(q.a.y - q.b.y) - Math.abs(p.a.x - p.b.x) - Math.abs(p.a.y - p.b.y));

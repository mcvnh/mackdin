import type { Circuit, PartInstance, Pt, Wire } from "../model/types";
import { key } from "../model/types";
import { joins, onWire, pinPositions } from "./reattach";

/** How far a copy is put from what it was copied from. */
export const PASTE_STEP = 40;
/** How far out to look for room before putting the copy beside the circuit. */
const REACH = 400;

const cornersOf = (parts: PartInstance[], wires: Wire[]) => [...parts.flatMap((p) => [{ x: p.x, y: p.y }, ...pinPositions(p)]), ...wires.flatMap((w) => w.points)];
const box = (pts: Pt[]) => ({
  x1: Math.min(...pts.map((q) => q.x)),
  y1: Math.min(...pts.map((q) => q.y)),
  x2: Math.max(...pts.map((q) => q.x)),
  y2: Math.max(...pts.map((q) => q.y)),
});

/** Offsets to try: down and to the right as far as REACH, then the other ways, nearest first. */
const OFFSETS: Pt[] = [];
for (let r = PASTE_STEP; r <= REACH; r += PASTE_STEP) OFFSETS.push({ x: r, y: r });
for (let r = PASTE_STEP; r <= REACH; r += PASTE_STEP)
  for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, -1], [-1, 1], [-1, -1]]) OFFSETS.push({ x: x * r, y: y * r });

/**
 * Where to put a copy so that it joins nothing on the board: no pin or wire of it touches one that is
 * there. (Labels and grounds in the copy still join by name.) `beside` when there was no room nearby
 * and it goes to the right of the circuit.
 */
export function pasteOffset(c: Circuit, clip: { parts: PartInstance[]; wires: Wire[] }): Pt & { beside?: boolean } {
  const pins = c.parts.flatMap(pinPositions);
  const pinKeys = new Set(pins.map(key));
  const wires = c.wires.map((w) => w.points);
  const clipPins = clip.parts.flatMap(pinPositions);
  const touches = (d: Pt) => {
    const by = (q: Pt) => ({ x: q.x + d.x, y: q.y + d.y });
    const ps = clipPins.map(by);
    if (ps.some((q) => pinKeys.has(key(q)) || wires.some((w) => onWire(q, w)))) return true;
    return clip.wires.some((cw) => {
      const w = cw.points.map(by);
      return pins.some((q) => onWire(q, w)) || wires.some((o) => joins(w, o));
    });
  };
  const free = OFFSETS.find((d) => !touches(d));
  if (free) return free;
  return { ...besideOffset(c, clip), y: 0, beside: true };
}

/** Where to put it to the right of everything on the board, with the tops level. */
export function besideOffset(c: Circuit, clip: { parts: PartInstance[]; wires: Wire[] }): Pt {
  const [there, copy] = [box(cornersOf(c.parts, c.wires)), box(cornersOf(clip.parts, clip.wires))];
  const up = (v: number) => Math.ceil(v / PASTE_STEP) * PASTE_STEP;
  return { x: up(there.x2 - copy.x1 + 2 * PASTE_STEP), y: up(there.y1 - copy.y1) };
}

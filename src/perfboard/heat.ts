import { axialWatts } from "../model/kicad";
import type { BoardPart, Placed } from "./parts";
import { rectOnBoard, type Rect } from "./shapes";

/**
 * Hot parts and electrolytic capacitors: heat dries the capacitor out, and it wears out years early.
 * What counts as hot while arranging follows from the part, never from a simulation (see build in parts.ts).
 */

/** Free holes to leave between the two (7.6 mm). */
export const COOL_GAP = 3;

/** Made to shed heat: a TO-220, a resistor of 1 W or more, the bigger bridge rectifier. */
export const runsHot = (p: BoardPart) => /TO-220|Bridge_Vishay_KBL/.test(p.fp) || (axialWatts(p.fp) ?? 0) >= 1;
export const isElectrolytic = (p: BoardPart) => /:CP_/.test(p.fp);

/** How far apart two bodies are, in holes (0 when they touch or overlap). */
export const apart = (a: Rect, b: Rect) => Math.hypot(Math.max(0, a.x1 - b.x2, b.x1 - a.x2), Math.max(0, a.y1 - b.y2, b.y1 - a.y2));

/** Each electrolytic too close to a part that `hot` picks. */
export function heatedCaps(placed: Placed[], hot: (p: Placed) => boolean): { hot: Placed; cap: Placed; gap: number }[] {
  const body = (p: Placed) => rectOnBoard(p.shape.body, p.place);
  const caps = placed.filter((p) => isElectrolytic(p.part));
  return caps.length ? placed.filter((p) => !isElectrolytic(p.part) && hot(p)).flatMap((h) => caps.map((cap) => ({ hot: h, cap, gap: apart(body(h), body(cap)) })).filter((x) => x.gap < COOL_GAP - 0.01)) : [];
}

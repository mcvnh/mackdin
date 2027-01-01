/**
 * Turn a part into one of another type where it stands, with its wires as they are. That works between
 * parts whose pins are in the same places: any two parts with two pins, the transistors, the gates with
 * as many inputs, the op-amps (an ideal one gains its two supply pins), the three-pin regulators.
 */
import type { Circuit, PartInstance, Pt, Rot } from "../model/types";
import { defaultParams, designator, getDef, isUserType, PARTS } from "../parts/library";
import type { PartDef } from "../parts/types";
import { onWire, pinPositions } from "./reattach";

const same = (a: Pt | undefined, b: Pt | undefined) => !!a && !!b && a.x === b.x && a.y === b.y;

/** How the new type has to be turned (added to the part's rotation) for its pins to land on the old ones, or null. */
function turn(from: PartDef, to: PartDef): number | null {
  const [a, b] = [from.pins, to.pins];
  if (a.length === 2 && b.length === 2) {
    // pin 1 stays pin 1: across or upright, both are as long
    for (let k = 0; k < 4; k++) {
      const spin = ({ x, y }: Pt): Pt => (k === 0 ? { x, y } : k === 1 ? { x: -y, y: x } : k === 2 ? { x: -x, y: -y } : { x: y, y: -x });
      if (b.every((p, i) => same(spin(p), { x: a[i].x, y: a[i].y }))) return k;
    }
    return null;
  }
  // one with more pins only where it is clear what they are for: an op-amp's supply
  if (a.length !== b.length && a.length !== 3) return null;
  return a.every((p) => b.some((q) => same(p, q))) ? 0 : null;
}

const fixed = (d: PartDef) => isUserType(d.type) || d.pins.length < 2 || d.type === "loop_probe";

/** The types a part can become, those of its own kind first. */
export function otherTypes(type: string): PartDef[] {
  const from = getDef(type);
  if (fixed(from)) return [];
  const fits = PARTS.filter((to) => {
    if (to.type === type || fixed(to) || turn(from, to) === null) return false;
    if (from.pins.length === 2) return (from.category === "Logic") === (to.category === "Logic");
    if (from.category !== to.category) return false;
    // modules have a header of their own each: only those with the same pins in the same order
    return from.pins.length < 4 || from.pins.every((p) => to.pins.some((q) => q.name === p.name && same(p, q)));
  });
  return [...fits.filter((d) => d.category === from.category), ...fits.filter((d) => d.category !== from.category)];
}

/** The part as the new type: same place and pins, and the values that mean the same there. */
export function asType(p: PartInstance, type: string, nextName: (type: string) => string): PartInstance {
  const [from, to] = [getDef(p.type), getDef(type)];
  const params = defaultParams(to);
  for (const q of to.params) {
    const old = from.params.find((o) => o.key === q.key);
    const v = p.params[q.key];
    if (!old || v === undefined) continue;
    if (q.options ? q.options.some((o) => o.value === v) && old.label === q.label : q.unit !== undefined && old.unit === q.unit && old.label === q.label) params[q.key] = v;
  }
  const k = turn(from, to) ?? 0;
  // a name that was given by hand stays; "R3" on a lamp would mislead
  const numbered = new RegExp(`^${designator(p.type)}\\d+$`, "i").test(p.name);
  const name = numbered && designator(type) !== designator(p.type) ? nextName(type) : p.name;
  // a mirrored part turns the other way
  const out = { ...p, type, params, name, rot: ((p.rot + k) % 4) as Rot };
  if (from.pins.length === 2 && !landsOn(p, out)) out.rot = ((p.rot + 4 - k) % 4) as Rot;
  return out;
}

const landsOn = (a: PartInstance, b: PartInstance) => {
  const [p, q] = [pinPositions(a), pinPositions(b)];
  return p.every((x, i) => same(x, q[i]));
};

/** True when a pin that the new type adds would land on a wire or another part's pin, and so join it. */
function joinsMore(c: Circuit, p: PartInstance, q: PartInstance): boolean {
  const old = pinPositions(p);
  return pinPositions(q).some(
    (x) =>
      !old.some((o) => same(o, x)) &&
      (c.parts.some((o) => o.id !== p.id && pinPositions(o).some((y) => same(x, y))) ||
        c.wires.some((w) => onWire(x, w.points))),
  );
}

/** The circuit with these parts changed to another type. Parts that can't be are left alone. */
export function withType(c: Circuit, ids: string[], type: string, nextName: (c: Circuit, type: string) => string): Circuit {
  let out = c;
  for (const id of ids) {
    const p = out.parts.find((x) => x.id === id);
    if (!p || !otherTypes(p.type).some((d) => d.type === type)) continue;
    const q = asType(p, type, (t) => nextName(out, t));
    if (joinsMore(out, p, q)) continue;
    out = { ...out, parts: out.parts.map((x) => (x === p ? q : x)) };
  }
  return out;
}

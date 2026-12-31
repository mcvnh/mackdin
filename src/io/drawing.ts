/**
 * Wiring up a schematic opened from another program: the connections in its file, wires that follow its
 * drawing, and a check that the two agree.
 */
import { extractNets, sanitizeNet } from "../model/nets";
import { eq, key, onSegment, simplify, toWorld, uid, type Circuit, type PartInstance, type Pt, type Rot, type Wire } from "../model/types";
import { getDef } from "../parts/library";

/** What a file says is connected, in its own units. */
export interface Drawing {
  wires: [Pt, Pt][];
  /** names on places: "0" is ground */
  flags: { at: Pt; name: string }[];
}
/** A connected pin: where it is in the file, and which pin of which part it became. */
export interface Link {
  from: Pt;
  part: PartInstance;
  pin: number;
}

/** On the line between a and b, whatever its slope. */
export const on = (p: Pt, a: Pt, b: Pt) =>
  (b.x - a.x) * (p.y - a.y) === (b.y - a.y) * (p.x - a.x) && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);

/** The net each of these points is on, from the file alone: a number for each. */
export function connections(asc: Drawing, points: Pt[]): number[] {
  const parent: number[] = asc.wires.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const add = () => parent.push(parent.length) - 1;
  const at = new Map<string, number>();
  const names = new Map<string, number>();
  const join = (a: number, b: number) => void (parent[find(a)] = find(b));
  const node = (p: Pt) => {
    let n = at.get(key(p));
    if (n === undefined) {
      at.set(key(p), (n = add()));
      asc.wires.forEach(([a, b], w) => on(p, a, b) && join(n!, w));
    }
    return n;
  };
  for (const [a, b] of asc.wires) node(a), node(b);
  const out = points.map(node);
  for (const f of asc.flags) {
    const n = node(f.at);
    const name = f.name === "0" ? "0" : `#${sanitizeNet(f.name).toLowerCase()}`;
    if (names.has(name)) join(n, names.get(name)!);
    else names.set(name, n);
  }
  return out.map(find);
}

/** Do two lists put the same places together? */
function samePartition(a: (number | string)[], b: (number | string)[]): boolean {
  const ab = new Map<number | string, number | string>();
  const ba = new Map<number | string, number | string>();
  return a.every((x, i) => {
    if (!ab.has(x)) ab.set(x, b[i]);
    if (!ba.has(b[i])) ba.set(b[i], x);
    return ab.get(x) === b[i] && ba.get(b[i]) === x;
  });
}

/** Join wires end to end where nothing else meets them, so that each can be moved as one. */
function mergeWires(lines: Pt[][], pins: Set<string>): Wire[] {
  const seen = new Set<string>();
  let list = lines.map((l) => simplify(l)).filter((l) => {
    if (l.length < 2) return false;
    const k = [key(l[0]), key(l.at(-1)!)].sort().join("|") + l.length;
    if (l.length === 2 && seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const ends = new Map<string, number>();
  for (const l of list) for (const p of [l[0], l.at(-1)!]) ends.set(key(p), (ends.get(key(p)) ?? 0) + 1);
  const passes = (p: Pt) => list.some((l) => l.some((q, i) => i > 0 && onSegment(p, l[i - 1], q) && !eq(p, l[0]) && !eq(p, l.at(-1)!)));
  for (const [k, n] of ends) {
    if (n !== 2 || pins.has(k)) continue;
    const [i, j] = list.flatMap((l, i) => (key(l[0]) === k || key(l.at(-1)!) === k ? [i] : []));
    if (j === undefined) continue;
    const [x, y] = k.split(",").map(Number);
    if (passes({ x, y })) continue;
    const a = key(list[i].at(-1)!) === k ? list[i] : [...list[i]].reverse();
    const b = key(list[j][0]) === k ? list[j] : [...list[j]].reverse();
    // a wire that comes back over itself stays as two
    const [p, q, r] = [a.at(-2)!, a.at(-1)!, b[1]];
    if ((p.x === q.x && q.x === r.x && Math.sign(q.y - p.y) !== Math.sign(r.y - q.y)) || (p.y === q.y && q.y === r.y && Math.sign(q.x - p.x) !== Math.sign(r.x - q.x))) continue;
    const joined = simplify([...a, ...b.slice(1)]);
    list = list.filter((_, m) => m !== i && m !== j);
    list.push(joined);
  }
  return list.map((points) => ({ id: uid("w"), points }));
}

/** The way a one-pin part (a ground or a label) should face: where no wire leaves and no part is. */
function facing(at: Pt, usual: Rot[], dirs: (r: Rot) => Pt, wires: Pt[][], pins: Set<string>): Rot {
  const taken = (d: Pt) => {
    const probe = { x: at.x + d.x * 10, y: at.y + d.y * 10 };
    return pins.has(key(probe)) || wires.some((l) => l.some((q, i) => i > 0 && onSegment(probe, l[i - 1], q)));
  };
  return usual.find((r) => !taken(dirs(r))) ?? usual[0];
}
const DIR: Pt[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

/** Said when labels had to take the place of the wires. */
export const LABELS_NOTE = "Net labels stand in for the wires: this drawing's wires couldn't be followed exactly on MackDin's grid. Everything is still connected as it was.";

/**
 * Put the drawing's wires, grounds and labels into a circuit. `lines` are its wires on our board, with a
 * short one from each of the file's pins to ours, and `pt` turns a place in the file into one on the board.
 * When the result isn't connected as the file is, labels take the place of all wires, and this is false.
 */
export function wireUp(c: Circuit, d: Drawing, links: Link[], lines: Pt[][], pt: (p: Pt) => Pt): boolean {
  // grounds and labels, turned away from the wires
  const pins = new Set(c.parts.flatMap((p) => getDef(p.type).pins.map((q) => key(toWorld(q, p)))));
  const flagPins: { from: Pt; part: PartInstance }[] = [];
  const placed = new Set<string>();
  for (const f of d.flags) {
    const at = pt(f.at);
    const ground = f.name === "0";
    if (placed.has(`${key(at)} ${f.name}`)) continue;
    placed.add(`${key(at)} ${f.name}`);
    const type = ground ? "ground" : "label";
    const rot = ground ? facing(at, [0, 1, 3, 2], (r) => DIR[(r + 1) % 4], lines, pins) : facing(at, [0, 2, 3, 1], (r) => DIR[r], lines, pins);
    const part: PartInstance = { id: uid("p"), type, name: "", x: at.x, y: at.y, rot, mirror: false, params: ground ? {} : { net: sanitizeNet(f.name) } };
    c.parts.push(part);
    flagPins.push({ from: f.at, part });
  }
  c.wires = mergeWires(lines, new Set([...pins, ...flagPins.map((f) => key(f.part))]));

  // the same connections as in the file?
  const should = connections(d, [...links.map((l) => l.from), ...flagPins.map((f) => f.from)]);
  const nets = extractNets(c);
  const is = [...links.map((l) => nets.pinNets.get(l.part.id)![l.pin]), ...flagPins.map((f) => nets.pinNets.get(f.part.id)![0])].map((s) => s.toLowerCase());
  if (samePartition(should, is)) return true;

  const names = new Map<number, string>();
  d.flags.forEach((f) => {
    const k = flagPins.findIndex((p) => eq(p.from, f.at));
    if (k >= 0) names.set(should[links.length + k], f.name === "0" ? "0" : sanitizeNet(f.name));
  });
  let count = 0;
  const nameOf = (net: number) => {
    if (!names.has(net)) names.set(net, `n${String(++count).padStart(3, "0")}`);
    return names.get(net)!;
  };
  const flags = new Set(flagPins.map((f) => f.part.id));
  c.parts = c.parts.filter((p) => !flags.has(p.id));
  c.wires = [];
  const alone = (net: number) => should.filter((x) => x === net).length < 2;
  links.forEach((l, i) => {
    if (!alone(should[i])) c.parts.push(pinLabel(l.part, l.pin, nameOf(should[i])));
  });
  return false;
}

/** A label, or a ground for net "0", on a part's pin, pointing away from the part. */
export function pinLabel(part: PartInstance, pin: number, net: string): PartInstance {
  const at = toWorld(getDef(part.type).pins[pin], part);
  const out = { x: Math.sign(at.x - part.x), y: Math.sign(at.y - part.y) };
  const r = Math.max(0, DIR.findIndex((d) => (Math.abs(at.x - part.x) >= Math.abs(at.y - part.y) ? d.x === out.x && d.y === 0 : d.y === out.y && d.x === 0)));
  if (net === "0") return { id: uid("p"), type: "ground", name: "", x: at.x, y: at.y, rot: ((r + 3) % 4) as Rot, mirror: false, params: {} };
  return { id: uid("p"), type: "label", name: "", x: at.x, y: at.y, rot: r as Rot, mirror: false, params: { net } };
}

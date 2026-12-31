/**
 * Wiring up a schematic opened from another program: the connections in its file, wires that follow its
 * drawing, and a check that the two agree.
 */
import { extractNets, sanitizeNet } from "../model/nets";
import { SegmentIndex } from "../model/segments";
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

/**
 * Names for a file's nets that MackDin can use. Two nets whose names differ there keep different names here,
 * though ours have fewer characters and don't tell capitals apart. `same` gives what makes two names one in
 * the file. Says in the report which got another name.
 */
export function netNames(names: string[], same: (n: string) => string, clean: (n: string) => string, report: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  const want = [...new Map(names.map((n) => [same(n), n])).entries()].map(([k, n]) => ({ k, n, name: sanitizeNet(clean(n)) }));
  // those that need no change go first
  for (const { k, n, name } of [...want.filter((w) => w.n === w.name), ...want.filter((w) => w.n !== w.name)]) {
    let nm = name;
    for (let i = 2; taken.has(nm.toLowerCase()); i++) nm = `${name}_${i}`;
    taken.add(nm.toLowerCase());
    out.set(k, nm);
    if (nm !== name) report.push(`The net ${n.slice(0, 40)} is called ${nm} here, to keep it apart from another one.`);
  }
  return out;
}

/** The net each of these points is on, from the file alone: a number for each. */
export function connections(asc: Drawing, points: Pt[]): number[] {
  const parent: number[] = asc.wires.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const add = () => parent.push(parent.length) - 1;
  const at = new Map<string, number>();
  const names = new Map<string, number>();
  const join = (a: number, b: number) => void (parent[find(a)] = find(b));
  const index = new SegmentIndex();
  asc.wires.forEach(([a, b], w) => index.add(a, b, w));
  const node = (p: Pt) => {
    let n = at.get(key(p));
    if (n === undefined) {
      at.set(key(p), (n = add()));
      index.near(p, (w) => on(p, ...asc.wires[w]) && join(n!, w));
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

/** Lines on the board, and which of them pass a place. */
class Lines {
  private index = new SegmentIndex();
  private parts: { a: Pt; b: Pt; line: Pt[] }[] = [];
  constructor(lines: Pt[][]) {
    for (const line of lines) for (let i = 1; i < line.length; i++) this.index.add(line[i - 1], line[i], this.parts.push({ a: line[i - 1], b: line[i], line }) - 1);
  }
  /** is this place on a line that `also` accepts? */
  pass(p: Pt, also: (line: Pt[]) => boolean = () => true): boolean {
    let hit = false;
    this.index.near(p, (id) => {
      const { a, b, line } = this.parts[id];
      hit ||= onSegment(p, a, b) && also(line);
    });
    return hit;
  }
}

/** Join wires end to end where nothing else meets them, so that each can be moved as one. */
function mergeWires(lines: Pt[][], pins: Set<string>): Wire[] {
  const seen = new Set<string>();
  const list: (Pt[] | null)[] = lines.map((l) => simplify(l)).filter((l) => {
    if (l.length < 2) return false;
    const k = [key(l[0]), key(l.at(-1)!)].sort().join("|") + l.length;
    if (l.length === 2 && seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const all = new Lines(list as Pt[][]);
  /** the lines that end at each place */
  const ends = new Map<string, number[]>();
  list.forEach((l, i) => {
    for (const p of [l![0], l!.at(-1)!]) ends.set(key(p), [...(ends.get(key(p)) ?? []), i]);
  });
  for (const [k, at] of ends) {
    if (at.length !== 2 || at[0] === at[1] || pins.has(k)) continue;
    const [i, j] = [Math.min(...at), Math.max(...at)];
    const [x, y] = k.split(",").map(Number);
    if (all.pass({ x, y }, (l) => !eq({ x, y }, l[0]) && !eq({ x, y }, l.at(-1)!))) continue;
    const [one, two] = [list[i]!, list[j]!];
    const a = key(one.at(-1)!) === k ? one : [...one].reverse();
    const b = key(two[0]) === k ? two : [...two].reverse();
    // a wire that comes back over itself stays as two
    const [p, q, r] = [a.at(-2)!, a.at(-1)!, b[1]];
    if ((p.x === q.x && q.x === r.x && Math.sign(q.y - p.y) !== Math.sign(r.y - q.y)) || (p.y === q.y && q.y === r.y && Math.sign(q.x - p.x) !== Math.sign(r.x - q.x))) continue;
    const joined = simplify([...a, ...b.slice(1)]);
    list[i] = list[j] = null;
    const now = list.push(joined) - 1;
    for (const e of [joined[0], joined.at(-1)!]) {
      const l = ends.get(key(e))!;
      l.forEach((id, m) => (id === i || id === j) && (l[m] = now));
    }
  }
  return list.filter((l): l is Pt[] => !!l).map((points) => ({ id: uid("w"), points }));
}

/** The way a one-pin part (a ground or a label) should face: where no wire leaves and no part is. */
function facing(at: Pt, usual: Rot[], dirs: (r: Rot) => Pt, wires: Lines, pins: Set<string>): Rot {
  const taken = (d: Pt) => {
    const probe = { x: at.x + d.x * 10, y: at.y + d.y * 10 };
    return pins.has(key(probe)) || wires.pass(probe);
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
  const around = new Lines(lines);
  for (const f of d.flags) {
    const at = pt(f.at);
    const ground = f.name === "0";
    if (placed.has(`${key(at)} ${f.name}`)) continue;
    placed.add(`${key(at)} ${f.name}`);
    const type = ground ? "ground" : "label";
    const rot = ground ? facing(at, [0, 1, 3, 2], (r) => DIR[(r + 1) % 4], around, pins) : facing(at, [0, 2, 3, 1], (r) => DIR[r], around, pins);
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
  const used = new Set([...names.values()].map((n) => n.toLowerCase()));
  let count = 0;
  const nameOf = (net: number) => {
    if (!names.has(net)) {
      let nm: string;
      do nm = `n${String(++count).padStart(3, "0")}`;
      while (used.has(nm));
      names.set(net, nm);
    }
    return names.get(net)!;
  };
  const flags = new Set(flagPins.map((f) => f.part.id));
  c.parts = c.parts.filter((p) => !flags.has(p.id));
  c.wires = [];
  const times = new Map<number, number>();
  for (const x of should) times.set(x, (times.get(x) ?? 0) + 1);
  const parts = c.parts;
  const was = parts.map(({ x, y }) => ({ x, y }));
  const apart = should.slice(0, links.length);
  // parts drawn so close that their pins touch need more room between them
  for (let room = 1; room <= 6; room++) {
    parts.forEach((p, i) => Object.assign(p, { x: was[i].x * room, y: was[i].y * room }));
    c.parts = [...parts, ...links.flatMap((l, i) => (times.get(should[i])! > 1 ? [pinLabel(l.part, l.pin, nameOf(should[i]))] : []))];
    const now = extractNets(c).pinNets;
    if (samePartition(apart, links.map((l) => now.get(l.part.id)![l.pin].toLowerCase()))) return false;
  }
  throw new Error("Its parts are drawn on top of each other, so what is connected to what can't be kept.");
}

/** A label, or a ground for net "0", on a part's pin, pointing away from the part. */
export function pinLabel(part: PartInstance, pin: number, net: string): PartInstance {
  const at = toWorld(getDef(part.type).pins[pin], part);
  const out = { x: Math.sign(at.x - part.x), y: Math.sign(at.y - part.y) };
  const r = Math.max(0, DIR.findIndex((d) => (Math.abs(at.x - part.x) >= Math.abs(at.y - part.y) ? d.x === out.x && d.y === 0 : d.y === out.y && d.x === 0)));
  if (net === "0") return { id: uid("p"), type: "ground", name: "", x: at.x, y: at.y, rot: ((r + 3) % 4) as Rot, mirror: false, params: {} };
  return { id: uid("p"), type: "label", name: "", x: at.x, y: at.y, rot: r as Rot, mirror: false, params: { net } };
}

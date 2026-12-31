import { getDef } from "../parts/library";
import { SegmentIndex } from "./segments";
import { key, onSegment, toWorld, type Circuit, type PartInstance, type Pt } from "./types";

export interface NetResult {
  /** net name per part pin, keyed by part id */
  pinNets: Map<string, string[]>;
  /** net name per wire id */
  wireNets: Map<string, string>;
  /** net name -> representative points (pins first) */
  netPoints: Map<string, Pt[]>;
  /** points where three or more connections meet (draw a dot) */
  junctions: Pt[];
  /** world positions of every pin, keyed by part id */
  pinPos: Map<string, Pt[]>;
  /** nets that only one pin touches */
  dangling: Set<string>;
}

class DSU {
  parent = new Map<string, string>();
  find(a: string): string {
    let p = this.parent.get(a);
    if (p === undefined) {
      this.parent.set(a, a);
      return a;
    }
    while (p !== a) {
      const gp = this.parent.get(p)!;
      this.parent.set(a, gp);
      a = p;
      p = this.parent.get(a)!;
    }
    return a;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

export const sanitizeNet = (s: string) => s.trim().replace(/[^A-Za-z0-9_+-]/g, "_") || "net";

/** Net names ngspice takes as global ground, even inside a .subckt: node 0 and its alias gnd (any case). */
export const isGroundName = (s: string) => /^(0|gnd)$/i.test(s);

/**
 * The SPICE node for a label's net: a name ngspice would read as ground gets a suffix
 * (GND -> GND_n), one that no other label in the circuit uses. The label itself still shows its name.
 */
function nodeName(label: string, taken: Set<string>): string {
  if (!isGroundName(label)) return label;
  let nm = `${label}_n`;
  for (let i = 2; taken.has(nm); i++) nm = `${label}_n${i}`;
  return nm;
}

/** `pinsOf` gives a part's pin positions when they aren't where it is now (see src/store/reattach.ts). */
export function extractNets(c: Circuit, pinsOf = (part: PartInstance) => getDef(part.type).pins.map((pin) => toWorld(pin, part))): NetResult {
  const dsu = new DSU();
  const pinPos = new Map<string, Pt[]>();
  const points = new Map<string, Pt>();
  const degree = new Map<string, number>();
  const bump = (p: Pt, n = 1) => degree.set(key(p), (degree.get(key(p)) ?? 0) + n);

  for (const part of c.parts) {
    const ps = pinsOf(part);
    pinPos.set(part.id, ps);
    ps.forEach((p) => {
      points.set(key(p), p);
      dsu.find(key(p));
      bump(p);
    });
    if (part.type === "ground") dsu.union(key(ps[0]), "#GND");
    if (part.type === "label" || part.type === "port") dsu.union(key(ps[0]), `#L:${sanitizeNet(part.params.net ?? "")}`);
  }

  const segments: [Pt, Pt][] = [];
  const index = new SegmentIndex();
  for (const w of c.wires) {
    for (let i = 0; i < w.points.length; i++) {
      const p = w.points[i];
      points.set(key(p), p);
      dsu.find(key(p));
      if (i > 0) {
        dsu.union(key(w.points[i - 1]), key(p));
        index.add(w.points[i - 1], p, segments.push([w.points[i - 1], p]) - 1);
      }
    }
    if (w.points.length >= 2) {
      bump(w.points[0]);
      bump(w.points[w.points.length - 1]);
      for (let i = 1; i < w.points.length - 1; i++) bump(w.points[i], 2);
    }
  }

  // T-junctions: any point lying in the middle of a segment joins that segment
  for (const p of points.values()) {
    index.near(p, (id) => {
      const [a, b] = segments[id];
      if (onSegment(p, a, b) && !(p.x === a.x && p.y === a.y) && !(p.x === b.x && p.y === b.y)) {
        dsu.union(key(p), key(a));
        bump(p, 2);
      }
    });
  }

  // name nets
  const rootName = new Map<string, string>();
  const labelsByRoot = new Map<string, string[]>();
  for (const k of dsu.parent.keys()) {
    if (k.startsWith("#L:")) {
      const r = dsu.find(k);
      labelsByRoot.set(r, [...(labelsByRoot.get(r) ?? []), k.slice(3)]);
    }
  }
  const gndRoot = dsu.parent.has("#GND") ? dsu.find("#GND") : null;
  const labelNames = new Set([...labelsByRoot.values()].flat());
  // an automatic name is never one that a label uses, in any case: ngspice would short the two nets
  const inUse = new Set([...labelNames].map((l) => l.toLowerCase()));
  let n = 1;
  const auto = (): string => {
    let nm: string;
    do nm = `N${String(n++).padStart(3, "0")}`;
    while (inUse.has(nm.toLowerCase()));
    return nm;
  };
  const nameOf = (k: string) => {
    const r = dsu.find(k);
    let nm = rootName.get(r);
    if (!nm) {
      if (r === gndRoot) nm = "0";
      else if (labelsByRoot.has(r)) nm = nodeName(labelsByRoot.get(r)!.sort()[0], labelNames);
      else nm = auto();
      rootName.set(r, nm);
    }
    return nm;
  };

  const pinNets = new Map<string, string[]>();
  const netPoints = new Map<string, Pt[]>();
  const pinCount = new Map<string, number>();
  for (const part of c.parts) {
    const ps = pinPos.get(part.id)!;
    const nets = ps.map((p) => nameOf(key(p)));
    pinNets.set(part.id, nets);
    nets.forEach((nm, i) => {
      // a component pin counts: on a component's inside, its outside connection comes later
      if (part.type !== "label" && part.type !== "ground" && part.type !== "vprobe") pinCount.set(nm, (pinCount.get(nm) ?? 0) + 1);
      netPoints.set(nm, [...(netPoints.get(nm) ?? []), ps[i]]);
    });
  }
  const wireNets = new Map<string, string>();
  for (const w of c.wires) {
    if (!w.points.length) continue;
    const nm = nameOf(key(w.points[0]));
    wireNets.set(w.id, nm);
    if (!netPoints.has(nm)) netPoints.set(nm, [w.points[0]]);
  }

  const junctions: Pt[] = [];
  for (const [k, d] of degree) if (d >= 3) junctions.push(points.get(k)!);

  const dangling = new Set<string>();
  for (const [nm, cnt] of pinCount) if (cnt < 2 && nm !== "0") dangling.add(nm);

  return { pinNets, wireNets, netPoints, junctions, pinPos, dangling };
}

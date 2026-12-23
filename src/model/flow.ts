import { getDef } from "../parts/library";
import type { NetResult } from "./nets";
import { eq, key, onSegment, type Circuit, type Pt } from "./types";

/** A straight piece of wire with the conventional current flowing from a to b (negative: from b to a). */
export interface FlowSegment {
  a: Pt;
  b: Pt;
  i: number;
}

/**
 * Current in every wire segment, from the current flowing into each part at each pin.
 *
 * Wires are ideal, so each wire-connected cluster obeys KCL: the current leaving any
 * subtree of the cluster equals what the pins inside it inject. Ground symbols and net
 * labels connect a cluster to the rest of their net with an unknown current; a cluster
 * with one such pin is still fully determined (KCL gives it), and with more, segments
 * whose current can't be known are left out. In a loop of wires, the current split is
 * not defined for ideal wires, so the loop-closing segment is shown as carrying none.
 */
export function wireFlows(c: Circuit, nets: NetResult, pinI: Record<string, number[]>): FlowSegment[] {
  return flowSolver(c, nets)(pinI);
}

/** wireFlows with the wires worked out once, for values that change many times a second. */
export function flowSolver(c: Circuit, nets: NetResult): (pinI: Record<string, number[]>) => FlowSegment[] {
  // 1. points where wires may join: every wire vertex and every pin
  const special: Pt[] = [];
  for (const w of c.wires) special.push(...w.points);
  for (const ps of nets.pinPos.values()) special.push(...ps);

  // 2. split wire segments at those points, so T-junctions and pins on a wire become graph nodes
  const edges: { a: Pt; b: Pt }[] = [];
  for (const w of c.wires)
    for (let s = 0; s + 1 < w.points.length; s++) {
      const a = w.points[s];
      const b = w.points[s + 1];
      if (eq(a, b)) continue;
      const inner = special.filter((p) => onSegment(p, a, b) && !eq(p, a) && !eq(p, b));
      const d = (p: Pt) => Math.abs(p.x - a.x) + Math.abs(p.y - a.y);
      const pts = [a, ...[...new Map(inner.map((p) => [key(p), p])).values()].sort((p, q) => d(p) - d(q)), b];
      for (let k = 0; k + 1 < pts.length; k++) edges.push({ a: pts[k], b: pts[k + 1] });
    }

  // 3. adjacency
  const adj = new Map<string, { to: string; e: number }[]>();
  const link = (u: string, v: string, e: number) => {
    if (!adj.has(u)) adj.set(u, []);
    adj.get(u)!.push({ to: v, e });
  };
  edges.forEach((ed, e) => {
    link(key(ed.a), key(ed.b), e);
    link(key(ed.b), key(ed.a), e);
  });

  // 4. per cluster: a BFS spanning tree, and the wires that close loops
  interface Cluster {
    order: string[];
    parent: Map<string, { node: string; e: number }>;
    loops: number[];
  }
  const clusters: Cluster[] = [];
  const seen = new Set<string>();
  for (const root of adj.keys()) {
    if (seen.has(root)) continue;
    const order: string[] = [];
    const parent = new Map<string, { node: string; e: number }>();
    const treeEdges = new Set<number>();
    seen.add(root);
    for (let q = [root]; q.length; ) {
      const u = q.shift()!;
      order.push(u);
      for (const { to, e } of adj.get(u)!) {
        if (seen.has(to)) continue;
        seen.add(to);
        parent.set(to, { node: u, e });
        treeEdges.add(e);
        q.push(to);
      }
    }
    const loops: number[] = [];
    for (const u of order) for (const { e } of adj.get(u)!) if (!treeEdges.has(e) && key(edges[e].a) === u) loops.push(e);
    clusters.push({ order, parent, loops });
  }

  const pins = c.parts.map((part) => {
    const def = getDef(part.type);
    // a pin of a part that has no current to give: none flows into a probe, and an unknown one into a label
    const none = part.type === "vprobe" || (!def.spice && part.type !== "ground" && part.type !== "label" && part.type !== "port");
    return { id: part.id, keys: (nets.pinPos.get(part.id) ?? []).map(key), none };
  });

  return (pinI) => {
    // 5. current injected into the wires at each point
    const inj = new Map<string, number>();
    const unknown = new Map<string, number>();
    for (const p of pins) {
      const vals = pinI[p.id];
      p.keys.forEach((k, i) => {
        const into = vals && Number.isFinite(vals[i]) ? vals[i] : p.none ? 0 : undefined;
        if (into === undefined) unknown.set(k, (unknown.get(k) ?? 0) + 1);
        else inj.set(k, (inj.get(k) ?? 0) - into); // current into the part leaves the wires
      });
    }

    // 6. subtree sums from the leaves up
    const out: FlowSegment[] = [];
    for (const { order, parent, loops } of clusters) {
      const root = order[0];
      const sum = new Map<string, number>();
      const unk = new Map<string, number>();
      for (const u of order) {
        sum.set(u, inj.get(u) ?? 0);
        unk.set(u, unknown.get(u) ?? 0);
      }
      for (let k = order.length - 1; k > 0; k--) {
        const u = order[k];
        const p = parent.get(u)!.node;
        sum.set(p, sum.get(p)! + sum.get(u)!);
        unk.set(p, unk.get(p)! + unk.get(u)!);
      }
      const totalSum = sum.get(root)!;
      const totalUnk = unk.get(root)!;
      for (const u of order.slice(1)) {
        const { e } = parent.get(u)!;
        let fromU: number;
        if (unk.get(u) === 0) fromU = sum.get(u)!;
        else if (totalUnk - unk.get(u)! === 0) fromU = -(totalSum - sum.get(u)!); // KCL: the whole cluster sums to zero
        else continue;
        const ed = edges[e];
        out.push({ a: ed.a, b: ed.b, i: key(ed.a) === u ? fromU : -fromU });
      }
      for (const e of loops) out.push({ ...edges[e], i: 0 });
    }
    return out;
  };
}

/** One label per branch: runs of segments joined end to end that carry the same current. */
export function flowBranches(segs: FlowSegment[], minAmps = 1e-7): { a: Pt; b: Pt; i: number }[] {
  const parent = segs.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  const touching = new Map<string, number[]>();
  segs.forEach((s, k) => {
    for (const p of [s.a, s.b]) {
      const t = touching.get(key(p)) ?? [];
      t.push(k);
      touching.set(key(p), t);
    }
  });
  for (const t of touching.values()) {
    if (t.length !== 2) continue;
    const [x, y] = t.map((k) => Math.abs(segs[k].i));
    if (Math.abs(x - y) <= 1e-9 + 1e-6 * Math.max(x, y)) parent[find(t[0])] = find(t[1]);
  }
  const best = new Map<number, { len: number; k: number }>();
  segs.forEach((s, k) => {
    const len = Math.abs(s.a.x - s.b.x) + Math.abs(s.a.y - s.b.y);
    const r = find(k);
    if (!best.has(r) || best.get(r)!.len < len) best.set(r, { len, k });
  });
  const out: { a: Pt; b: Pt; i: number }[] = [];
  for (const { len, k } of best.values()) {
    const s = segs[k];
    if (Math.abs(s.i) < minAmps || len < 20) continue;
    out.push({ a: s.a, b: s.b, i: Math.abs(s.i) });
  }
  return out;
}

import { simplify, uid, type BoardLink, type Perfboard, type Pt } from "../model/types";
import { checkBoard } from "./check";
import { holesAlong } from "./layout";
import type { BoardNetlist } from "./parts";
import { rectOnBoard } from "./shapes";

/**
 * "Route the rest": join what the schematic joins and the board doesn't yet. Traces on the solder side
 * where there is a way, taking away earlier automatic ones that block it if need be, and wire jumpers
 * for what is left. What the user drew stays as it is, and mains nets aren't touched.
 */
export interface Routed {
  /** all links of the board, the user's included */
  links: BoardLink[];
  traces: number;
  jumpers: number;
  /** connections it found no way for */
  left: number;
}

const FREE = -1;
/** copper that nothing may join: unused pins, mains, a short circuit, wires that lead nowhere */
const BLOCKED = -2;

const DIRS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;

class Heap {
  private a: { k: number; v: number }[] = [];
  get size() {
    return this.a.length;
  }
  push(k: number, v: number) {
    const a = this.a;
    let i = a.length;
    a.push({ k, v });
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].k <= k) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = { k, v };
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const end = a.pop()!;
    if (a.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= a.length) break;
        if (c + 1 < a.length && a[c + 1].k < a[c].k) c++;
        if (a[c].k >= end.k) break;
        a[i] = a[c];
        i = c;
      }
      a[i] = end;
    }
    return top;
  }
}

export function routeRest(nl: BoardNetlist, b: Perfboard): Routed {
  const { cols, rows } = b;
  const N = cols * rows;
  const start = checkBoard(nl, b);
  const names = [...nl.nets.keys()].filter((n) => !nl.mains.has(n));
  const index = new Map(names.map((n, i) => [n, i]));
  const hole = (p: Pt) => p.y * cols + p.x;
  const on = (p: Pt) => p.x >= 0 && p.y >= 0 && p.x < cols && p.y < rows;
  const pt = (h: number): Pt => ({ x: h % cols, y: Math.floor(h / cols) });

  // ---- what never changes: the parts ----
  const fixed = new Int32Array(N).fill(FREE);
  /** a lead is in the hole, or a body covers it: no jumper can end there */
  const covered = new Uint8Array(N);
  /** pads joined inside a part (both legs of a push button's contact) */
  const inner: [number, number][] = [];
  for (const pl of start.placed) {
    const first = new Map<string, number>();
    for (const q of pl.pads) {
      if (!on(q)) continue;
      const h = hole(q);
      const net = q.net === undefined ? BLOCKED : (index.get(q.net) ?? BLOCKED);
      // two leads in one hole: leave it to the user
      fixed[h] = fixed[h] === FREE || fixed[h] === net ? net : BLOCKED;
      covered[h] = 1;
      const f = first.get(q.n);
      if (f === undefined) first.set(q.n, h);
      else inner.push([f, h]);
    }
    const r = rectOnBoard(pl.shape.room, pl.place);
    for (let y = Math.max(0, Math.ceil(r.y1)); y <= Math.min(rows - 1, r.y2); y++) for (let x = Math.max(0, Math.ceil(r.x1)); x <= Math.min(cols - 1, r.x2); x++) covered[hole({ x, y })] = 1;
  }

  // ---- the links, with the net each is on ----
  type Wire = { link: BoardLink; net: number; holes: number[]; mine: boolean };
  const wires: Wire[] = b.links.map((link) => {
    const nets = start.linkNets.get(link.id) ?? [];
    const holes = (link.kind === "trace" ? holesAlong(link.points) : link.points).filter(on).map(hole);
    return { link, net: nets.length === 1 ? (index.get(nets[0]) ?? BLOCKED) : BLOCKED, holes, mine: link.auto === true };
  });
  const added = new Set<string>();

  let owner = new Int32Array(N);
  let taken = new Uint8Array(N);
  let parent = new Int32Array(N);
  const find = (h: number) => {
    while (parent[h] !== h) h = parent[h] = parent[parent[h]];
    return h;
  };
  /** who has the copper at each hole, and which holes are joined */
  const survey = () => {
    owner = fixed.slice();
    taken = covered.slice();
    parent = Int32Array.from({ length: N }, (_, i) => i);
    for (const [p, q] of inner) parent[find(p)] = find(q);
    for (const w of wires) {
      for (const h of w.holes) {
        owner[h] = owner[h] === FREE || owner[h] === w.net ? w.net : BLOCKED;
        parent[find(h)] = find(w.holes[0]);
        if (w.link.kind === "jumper") taken[h] = 1;
      }
    }
  };
  /** the holes of a net, by the piece they are in */
  const pieces = (net: number) => {
    const m = new Map<number, number[]>();
    for (let h = 0; h < N; h++) if (owner[h] === net) m.set(find(h), [...(m.get(find(h)) ?? []), h]);
    return [...m.values()].sort((a, c) => a.length - c.length || a[0] - c[0]);
  };

  /** holes that traces were taken away from cost more each time, so two nets don't swap for ever */
  const grudge = new Float64Array(N);

  /**
   * The cheapest way over the holes from a piece of a net to where `done` says. `through` lets it cross
   * automatic traces of other nets, at a price: the caller takes those away.
   */
  const search = (from: number[], net: number, done: (h: number) => boolean, through: boolean, limit = Infinity): number[] | null => {
    const cost = new Float64Array(N * 5).fill(Infinity);
    const back = new Int32Array(N * 5).fill(-1);
    const heap = new Heap();
    for (const h of from) {
      cost[h * 5 + 4] = 0;
      heap.push(0, h * 5 + 4);
    }
    while (heap.size) {
      const { k, v } = heap.pop();
      if (k > cost[v]) continue;
      if (k > limit) return null;
      const h = Math.floor(v / 5);
      const dir = v % 5;
      if (dir !== 4 && done(h)) {
        const path = [h];
        for (let u = back[v]; u >= 0; u = back[u]) path.push(Math.floor(u / 5));
        return path.reverse();
      }
      const p = pt(h);
      for (let d = 0; d < 4; d++) {
        const q = { x: p.x + DIRS[d][0], y: p.y + DIRS[d][1] };
        if (!on(q)) continue;
        const g = hole(q);
        const o = owner[g];
        let step = 1 + grudge[g];
        if (o !== FREE && o !== net) {
          if (!through || o === BLOCKED || fixed[g] !== FREE || !removable[g]) continue;
          step += 6;
        }
        // keep clear of other nets where there is room: less chance of a solder bridge
        for (const [dx, dy] of DIRS) {
          const r = { x: q.x + dx, y: q.y + dy };
          if (on(r) && owner[hole(r)] !== FREE && owner[hole(r)] !== net) step += 0.15;
        }
        if (dir !== 4 && dir !== d) step += 0.4;
        const u = g * 5 + d;
        if (k + step < cost[u]) {
          cost[u] = k + step;
          back[u] = v;
          heap.push(k + step, u);
        }
      }
    }
    return null;
  };
  /** holes that only automatic traces use */
  let removable = new Uint8Array(N);
  const findRemovable = () => {
    removable = new Uint8Array(N).fill(1);
    for (const w of wires) if (!w.mine || w.link.kind === "jumper") for (const h of w.holes) removable[h] = 0;
  };

  const add = (kind: BoardLink["kind"], holes: number[], net: number) => {
    const link: BoardLink = { id: uid("l"), kind, points: kind === "trace" ? simplify(holes.map(pt)) : holes.map(pt), auto: true };
    added.add(link.id);
    wires.push({ link, net, holes, mine: true });
    survey();
  };

  survey();
  const order = names
    .map((name, i) => ({ i, length: start.missing.filter((m) => m.net === name).reduce((s, m) => s + Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y), 0) }))
    .filter((n) => n.length > 0)
    .sort((p, q) => p.length - q.length || p.i - q.i)
    .map((n) => n.i);

  const queue = [...order];
  const stuck = new Set<number>();
  let rips = 12 + 3 * queue.length;
  while (queue.length) {
    const net = queue.shift()!;
    for (;;) {
      const ps = pieces(net);
      if (ps.length < 2) break;
      const own = new Set(ps[0]);
      const goal = (h: number) => owner[h] === net && !own.has(h);
      let path = search(ps[0], net, goal, false);
      if (!path && rips > 0) {
        findRemovable();
        path = search(ps[0], net, goal, true);
        if (path) {
          rips--;
          const cut = new Set(path);
          for (let i = wires.length - 1; i >= 0; i--) {
            const w = wires[i];
            if (w.net === net || !w.holes.some((h) => cut.has(h))) continue;
            for (const h of w.holes) grudge[h] += 0.5;
            wires.splice(i, 1);
            if (w.net >= 0 && !queue.includes(w.net)) queue.push(w.net);
          }
        }
      }
      if (!path) {
        stuck.add(net);
        break;
      }
      add("trace", path, net);
    }
  }

  // ---- jumpers for the rest ----
  let left = 0;
  /** the nearest hole for a wire's end that a piece reaches, with the trace to it */
  const landing = (piece: number[], net: number, not: number): number[] | null => {
    const ok = (h: number) => !taken[h] && h !== not;
    const direct = piece.find(ok);
    if (direct !== undefined) return [direct];
    return search(piece, net, (h) => ok(h) && owner[h] === FREE, false, 12);
  };
  for (const net of new Set([...stuck, ...order])) {
    const given = new Set<number>();
    for (;;) {
      const ps = pieces(net).filter((p) => !given.has(find(p[0])));
      if (ps.length < 2) break;
      // from the smallest piece to the nearest other one
      const from = ps[0].map(pt);
      const gap = (p: number[]) => Math.min(...p.map((h) => Math.min(...from.map((f) => Math.abs(f.x - pt(h).x) + Math.abs(f.y - pt(h).y)))));
      const to = ps.slice(1).sort((p, q) => gap(p) - gap(q))[0];
      const one = landing(ps[0], net, -1);
      if (one && one.length > 1) add("trace", one, net);
      const a = one?.at(-1);
      const two = a === undefined ? null : landing(to, net, a);
      if (a === undefined || !two) {
        given.add(find(ps[0][0]));
        left++;
        continue;
      }
      if (two.length > 1) add("trace", two, net);
      add("jumper", [a, two.at(-1)!], net);
    }
  }
  const links = wires.map((w) => w.link);
  const count = (kind: BoardLink["kind"]) => links.filter((l) => l.kind === kind && added.has(l.id)).length;
  return { links, traces: count("trace"), jumpers: count("jumper"), left };
}

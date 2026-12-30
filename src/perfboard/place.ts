import type { BoardPlace, Circuit, Perfboard, Pt, Rot } from "../model/types";
import { breadPlace } from "./bread";
import type { BoardKind } from "./state";
import { BOARD_SIZES, emptyBoard, MAX_SIZE } from "./layout";
import { boardNetlist, shapeFor, type BoardNetlist, type BoardPart } from "./parts";
import { routeRest } from "./route";
import { apart, COOL_GAP, isElectrolytic, runsHot } from "./heat";
import { onBoard, rectOnBoard, type Rect, type Shape } from "./shapes";

/**
 * A first arrangement of the parts: as in the schematic, then improved by simulated annealing (random
 * moves, fewer and fewer of them for the worse) until the connections are short and nothing overlaps.
 * The random numbers start from a fixed seed, so a circuit always gives the same board.
 */

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Room left around a part for solder and wires, in holes (between two parts: twice this). */
const GAP = 0.5;

const overlap = (a: Rect, b: Rect, gap: number) => {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) + gap;
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) + gap;
  return w > 0.02 && h > 0.02 ? w * h : 0;
};

interface Item {
  part: BoardPart;
  shape: Shape;
  /** its pads that join something, by net */
  pins: { net: number; x: number; y: number }[];
  /** off-board wires go to it: it belongs at an edge */
  edge: boolean;
  /** gets hot, or is harmed by heat: those two are kept apart */
  heat?: "hot" | "cap";
  home: Pt;
}

/** Parts joined to mains voltage stay off the board (the check says why). */
const onMains = (p: BoardPart, nl: BoardNetlist) => [...p.pins.values()].some((q) => q.net !== "GND" && nl.mains.has(q.net));

function itemsOf(nl: BoardNetlist, c: Circuit): Item[] {
  const nets = new Map([...nl.nets.keys()].map((n, i) => [n, i]));
  return nl.parts
    .filter((p) => !onMains(p, nl))
    .map((part) => {
      const shape = shapeFor(part);
      const owner = c.parts.find((p) => part.key === `/${p.id}` || part.key.startsWith(`/${p.id}/`));
      return {
        part,
        shape,
        pins: shape.pads.flatMap((q) => {
          const net = part.pins.get(q.n)?.net;
          return net !== undefined && nets.has(net) ? [{ net: nets.get(net)!, x: q.x, y: q.y }] : [];
        }),
        edge: shape.look === "header" || shape.look === "terminal",
        heat: isElectrolytic(part) ? "cap" : runsHot(part) ? "hot" : undefined,
        home: { x: owner?.x ?? 0, y: owner?.y ?? 0 },
      };
    });
}

/** room: holes to leave between parts, for wires; seed: another one gives another arrangement */
function anneal(items: Item[], netCount: number, cols: number, rows: number, room = 0, seed = 1): BoardPlace[] {
  const rnd = random(seed);
  const xs = items.map((i) => i.home.x);
  const ys = items.map((i) => i.home.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = (v: number, lo: number, hi: number, n: number) => Math.round(1 + ((v - lo) / (hi - lo || 1)) * (n - 3));
  const at: BoardPlace[] = items.map((it) => ({ x: scale(it.home.x, x0, x1, cols), y: scale(it.home.y, y0, y1, rows), rot: 0 }));
  const rooms = items.map((it, i) => rectOnBoard(it.shape.room, at[i]));
  /** the parts each one should keep away from */
  const away = items.map((a) => items.flatMap((b, j) => (a.heat && b.heat && a.heat !== b.heat ? [j] : [])));
  const pads = items.map((it, i) => it.pins.map((q) => ({ net: q.net, ...onBoard(q, at[i]) })));
  const onNet: number[][] = Array.from({ length: netCount }, () => []);
  items.forEach((it, i) => new Set(it.pins.map((q) => q.net)).forEach((n) => onNet[n].push(i)));

  const netLength = (n: number) => {
    let [a, b, c, d] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const i of onNet[n])
      for (const q of pads[i])
        if (q.net === n) {
          if (q.x < a) a = q.x;
          if (q.x > b) b = q.x;
          if (q.y < c) c = q.y;
          if (q.y > d) d = q.y;
        }
    return b - a + (d - c);
  };
  /** what a part's place costs by itself: in others' way, off the board, a connector far from an edge */
  const local = (i: number, skip = -1) => {
    const r = rooms[i];
    let cost = 0;
    for (let j = 0; j < items.length; j++) {
      if (j === i || j === skip) continue;
      const s = rooms[j];
      const near = 1 + room;
      if (r.x1 - near > s.x2 || s.x1 - near > r.x2 || r.y1 - near > s.y2 || s.y1 - near > r.y2) continue;
      const hard = overlap(r, s, 0);
      cost += hard ? 25 + hard * 12 : overlap(r, s, 2 * GAP + room) * (room ? 2 : 0.8);
    }
    for (const j of away[i]) if (j !== skip) cost += 4 * Math.max(0, COOL_GAP - apart(r, rooms[j]));
    const out = Math.max(0, -0.5 - r.x1) + Math.max(0, r.x2 - cols + 0.5) + Math.max(0, -0.5 - r.y1) + Math.max(0, r.y2 - rows + 0.5);
    if (out) cost += 25 + out * 15;
    if (items[i].edge) cost += 1.5 * Math.max(0, Math.min(r.x1, cols - 1 - r.x2, r.y1, rows - 1 - r.y2));
    return cost;
  };
  const move = (i: number, p: BoardPlace) => {
    at[i] = p;
    rooms[i] = rectOnBoard(items[i].shape.room, p);
    pads[i] = items[i].pins.map((q) => ({ net: q.net, ...onBoard(q, p) }));
  };
  const lengths = onNet.map((_, n) => netLength(n));

  // enough for a small board to settle, without a big one taking seconds
  const steps = Math.min(90_000, 4000 + items.length * 2500);
  for (let s = 0; s < steps; s++) {
    const heat = 12 * (0.004 ** (s / steps));
    const i = Math.floor(rnd() * items.length);
    const j = rnd() < 0.15 && items.length > 1 ? Math.floor(rnd() * items.length) : i;
    const [oldI, oldJ] = [at[i], at[j]];
    const kind = rnd();
    const nets = new Set(items[i].pins.map((q) => q.net));
    if (j !== i) items[j].pins.forEach((q) => nets.add(q.net));
    let before = local(i) + (j !== i ? local(j, i) : 0);
    for (const n of nets) before += lengths[n];
    if (j !== i) {
      move(i, { ...oldI, x: oldJ.x, y: oldJ.y });
      move(j, { ...oldJ, x: oldI.x, y: oldI.y });
    } else if (kind < 0.25) move(i, { ...oldI, rot: ((oldI.rot + 1 + Math.floor(rnd() * 3)) % 4) as Rot });
    else {
      // big jumps while hot, single holes at the end
      const reach = 1 + Math.floor((Math.max(cols, rows) / 2) * (1 - s / steps) ** 2);
      move(i, { ...oldI, x: oldI.x + Math.round((rnd() * 2 - 1) * reach), y: oldI.y + Math.round((rnd() * 2 - 1) * reach) });
    }
    let after = local(i) + (j !== i ? local(j, i) : 0);
    const fresh: [number, number][] = [];
    for (const n of nets) {
      const l = netLength(n);
      fresh.push([n, l]);
      after += l;
    }
    if (after <= before || rnd() < Math.exp((before - after) / heat)) for (const [n, l] of fresh) lengths[n] = l;
    else {
      move(i, oldI);
      if (j !== i) move(j, oldJ);
    }
  }
  return at;
}

const inside = (r: Rect, cols: number, rows: number) => r.x1 > -0.9 && r.y1 > -0.9 && r.x2 < cols - 0.1 && r.y2 < rows - 0.1;
const padsInside = (shape: Shape, p: BoardPlace, cols: number, rows: number) =>
  shape.pads.every((q) => {
    const h = onBoard(q, p);
    return h.x >= 0 && h.y >= 0 && h.x < cols && h.y < rows;
  });

/** The free spot nearest to `want` for a shape among `taken` rooms, turned as asked if possible. */
export function freeSpot(shape: Shape, want: BoardPlace, taken: Rect[], cols: number, rows: number): BoardPlace | null {
  let best = null as { d: number; p: BoardPlace } | null;
  for (const gap of [2 * GAP, 0]) {
    for (let turn = 0; turn < 4; turn++) {
      const rot = ((want.rot + turn) % 4) as Rot;
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const d = Math.hypot(x - want.x, y - want.y) + turn * 2;
          if (best && d >= best.d) continue;
          const p = { ...want, x, y, rot };
          const r = rectOnBoard(shape.room, p);
          if (!inside(r, cols, rows) || !padsInside(shape, p, cols, rows) || taken.some((t) => overlap(r, t, gap))) continue;
          best = { d, p };
        }
    }
    if (best) return best.p;
  }
  return null;
}

/** Try to arrange everything on a board of this size; null if something doesn't fit. */
function arrange(items: Item[], nets: number, cols: number, rows: number, room?: number, seed?: number): Record<string, BoardPlace> | null {
  const at = anneal(items, nets, cols, rows, room, seed);
  const taken: Rect[] = [];
  const places: Record<string, BoardPlace> = {};
  // the biggest keep their spots; whatever is still in the way moves to the nearest free one
  const order = items.map((_, i) => i).sort((a, b) => items[b].shape.pads.length - items[a].shape.pads.length || a - b);
  for (const i of order) {
    const { shape, part } = items[i];
    const r = rectOnBoard(shape.room, at[i]);
    const p = inside(r, cols, rows) && padsInside(shape, at[i], cols, rows) && !taken.some((t) => overlap(r, t, 0)) ? at[i] : freeSpot(shape, at[i], taken, cols, rows);
    if (!p) return null;
    places[part.key] = p;
    taken.push(rectOnBoard(shape.room, p));
  }
  return places;
}

/** The board sizes to try, smallest first: those sold, then bigger ones. */
function* sizes(): Generator<[number, number]> {
  for (const s of [...BOARD_SIZES].sort((a, b) => a.cols * a.rows - b.cols * b.rows)) yield [s.cols, s.rows];
  for (let n = 60; n <= MAX_SIZE; n += 10) yield [n, Math.min(MAX_SIZE, Math.round(n * 0.75))];
  yield [MAX_SIZE, MAX_SIZE];
}

export function autoPlace(nl: BoardNetlist, c: Circuit): Perfboard {
  const items = itemsOf(nl, c);
  if (!items.length) return emptyBoard();
  const area = items.reduce((a, { shape: { room: r } }) => a + (r.x2 - r.x1 + 2 * GAP) * (r.y2 - r.y1 + 2 * GAP), 0);
  let best: { score: number; left: number; board: Perfboard } | null = null;
  let tries = 0;
  for (const [cols, rows] of sizes()) {
    // room for the wires between the parts too
    if (cols * rows < area * 1.7) continue;
    const places = arrange(items, nl.nets.size, cols, rows);
    if (!places) continue;
    const board: Perfboard = { cols, rows, places, links: [] };
    // the smallest one that can also be wired, or the best of a few sizes
    const r = routeRest(nl, board);
    const score = r.left * 10 + r.jumpers;
    if (!best || score < best.score) best = { score, left: r.left, board };
    if (r.jumpers + r.left * 10 <= r.traces * 0.15 || ++tries === 4) break;
  }
  // parts close around a chip can leave no hole to reach its pins from: spread them out more
  for (let k = 0; best?.left && k < 6 && items.length <= 20; k++) {
    const { cols, rows } = best.board;
    const places = arrange(items, nl.nets.size, cols, rows, 1 + (k % 3), 1 + k);
    if (!places) continue;
    const board: Perfboard = { cols, rows, places, links: [] };
    const r = routeRest(nl, board);
    const score = r.left * 10 + r.jumpers;
    if (score < best.score) best = { score, left: r.left, board };
  }
  if (best) return best.board;
  return emptyBoard(MAX_SIZE, MAX_SIZE);
}

const last: Partial<Record<BoardKind, { nl: BoardNetlist; board: Perfboard }>> = {};

/**
 * The board of a circuit: its saved layout, or the first arrangement as long as nobody changed it.
 * That one is worked out again rather than saved, so just looking at the board doesn't change the circuit.
 */
export function boardOf(c: Circuit, kind: BoardKind = "perf"): Perfboard {
  const saved = kind === "bread" ? c.breadboard : c.perfboard;
  if (saved) return saved;
  const nl = boardNetlist(c);
  const known = last[kind];
  if (known?.nl === nl) return known.board;
  const board = kind === "bread" ? breadPlace(nl) : autoPlace(nl, c);
  last[kind] = { nl, board };
  return board;
}

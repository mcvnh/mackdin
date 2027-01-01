/** Lining up and spacing out the selected parts. The wiring stays what it was, or nothing moves. */
import { produce, type Draft } from "immer";
import { groupOf } from "../model/groups";
import { extractNets } from "../model/nets";
import { GRID, snap, type Circuit, type PartInstance } from "../model/types";
import { partBox } from "../editor/router";
import { MARKERS, pinPositions, reattachWires } from "./reattach";

export type Arrangement = "row" | "column" | "across" | "down";
/** the least room left between two parts (units of the board): names and values stand above and below them */
const GAPS = { x: 20, y: 30 };

interface Item {
  ids: string[];
  /** what is lined up: a part's own origin, so that the pins of equal parts line up too */
  at: { x: number; y: number };
  box: { x: [number, number]; y: [number, number] };
}

function boxOf(p: PartInstance): Item["box"] {
  const b = partBox(p);
  return { x: [b.x1, b.x2], y: [b.y1, b.y2] };
}

/**
 * What is moved as one: a group, or a part. Grounds, labels and probes among the parts stay with the pin or the
 * wire they mark, so they count only when nothing else is selected.
 */
export function itemsOf(c: Circuit, selected: string[]): Item[] {
  const all = c.parts.filter((p) => selected.includes(p.id));
  const real = all.filter((p) => !MARKERS.has(p.type) || groupOf(c, p.id));
  const items = new Map<string, PartInstance[]>();
  for (const p of real.length ? real : all) {
    const key = groupOf(c, p.id)?.id ?? p.id;
    items.set(key, [...(items.get(key) ?? []), p]);
  }
  return [...items.values()].map((ps) => {
    const boxes = ps.map(boxOf);
    const span = (k: "x" | "y"): [number, number] => [Math.min(...boxes.map((b) => b[k][0])), Math.max(...boxes.map((b) => b[k][1]))];
    const box = { x: span("x"), y: span("y") };
    return { ids: ps.map((p) => p.id), at: ps.length === 1 ? { x: ps[0].x, y: ps[0].y } : { x: snap((box.x[0] + box.x[1]) / 2), y: snap((box.y[0] + box.y[1]) / 2) }, box };
  });
}

/** The line that most of them are on already; otherwise the one in the middle. */
function commonLine(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const times = new Map<number, number>();
  for (const v of sorted) times.set(v, (times.get(v) ?? 0) + 1);
  const most = Math.max(...times.values());
  return most > 1 ? [...times].find(([, n]) => n === most)![0] : sorted[(sorted.length - 1) >> 1];
}

/** How far each item moves. */
function shifts(items: Item[], how: Arrangement): { x: number; y: number }[] {
  const along = how === "row" || how === "across" ? "x" : "y";
  const over = along === "x" ? "y" : "x";
  const GAP = GAPS[along];
  const out = items.map(() => ({ x: 0, y: 0 }));
  const order = items.map((_, i) => i).sort((a, b) => items[a].box[along][0] + items[a].box[along][1] - items[b].box[along][0] - items[b].box[along][1] || a - b);
  const size = (i: number) => items[i].box[along][1] - items[i].box[along][0];
  if (how === "row" || how === "column") {
    const line = commonLine(items.map((t) => t.at[over]));
    items.forEach((t, i) => (out[i][over] = line - t.at[over]));
    // parts that now stand on each other move on along the line
    let end = -Infinity;
    for (const i of order) {
      const from = items[i].box[along][0];
      if (from < end) out[i][along] = Math.ceil((end + GAP - from) / GRID) * GRID;
      end = Math.max(end, items[i].box[along][1] + out[i][along]);
    }
    return out;
  }
  const first = items[order[0]].box[along][0];
  const last = Math.max(...items.map((t) => t.box[along][1]));
  const free = last - first - order.reduce((s, i) => s + size(i), 0);
  const gap = Math.max(GAP, free / (order.length - 1));
  let at = first;
  for (const i of order) {
    out[i][along] = snap(at - items[i].box[along][0]);
    // whole steps, or the gaps between equal parts would differ by one
    at += Math.max(GRID, snap(size(i) + gap));
  }
  return out;
}

/** Which pins are joined, whatever the nets are called. */
function wiring(c: Circuit): string {
  const { pinNets } = extractNets(c);
  const nets = new Map<string, string[]>();
  for (const p of c.parts) pinNets.get(p.id)?.forEach((n, i) => nets.set(n, [...(nets.get(n) ?? []), `${p.id}.${i}`]));
  return [...nets.values()].map((pins) => pins.sort().join(" ")).sort().join("\n");
}

/** The circuit with the parts arranged; null when a connection would change. The same circuit when they already are. */
export function arrange(c: Circuit, selected: string[], how: Arrangement): Circuit | null {
  const items = itemsOf(c, selected);
  if (items.length < (how === "row" || how === "column" ? 2 : 3)) return c;
  const by = shifts(items, how);
  const moving = new Map(items.flatMap((t, i) => (by[i].x || by[i].y ? t.ids.map((id) => [id, by[i]] as const) : [])));
  if (!moving.size) return c;
  const before = wiring(c);
  const shift = (d: Draft<Circuit>, ids: Iterable<string>) => {
    const set = new Set(ids);
    const was = new Map(d.parts.filter((p) => set.has(p.id)).map((p) => [p.id, pinPositions(p as PartInstance)]));
    for (const p of d.parts) {
      const m = set.has(p.id) ? moving.get(p.id)! : null;
      if (m) {
        p.x += m.x;
        p.y += m.y;
      }
    }
    return reattachWires(d as Circuit, was, new Set(), null);
  };
  // all at once, or else one after the other, from either end: wires find other ways then
  const steps = items.map((t) => t.ids.filter((id) => moving.has(id))).filter((ids) => ids.length);
  for (const plan of [[[...moving.keys()]], steps, [...steps].reverse()]) {
    const next = produce(c, (d) => void plan.forEach((ids) => shift(d, ids)));
    if (wiring(next) === before) return next;
  }
  return null;
}

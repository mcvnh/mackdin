import type { Draft } from "immer";
import { simplify, uid, type BoardLink, type BoardPlace, type Circuit, type Perfboard, type Pt, type Rot, type WireColor } from "../model/types";
import { useStore } from "../store/store";
import { at, checkBoard } from "./check";
import { breadPlace, breadRoute, breadSpots } from "./bread";
import { holesAlong, isBread, MAX_SIZE, MIN_SIZE, railSign, same, stripOf } from "./layout";
import { boardNetlist, placedParts, putAt, shapeFor, type BoardPart, type Placed } from "./parts";
import { autoPlace, boardOf, freeSpot } from "./place";
import { routeRest } from "./route";
import { rectOnBoard } from "./shapes";
import { useBoard } from "./state";

/** Every change to the layout. Each is one undo step, unless it is part of a gesture. */

const now = () => {
  const { circuit } = useStore.getState();
  const board = boardOf(circuit, useBoard.getState().kind);
  return { circuit, board, nl: boardNetlist(circuit) };
};

/** Change the layout; the first change to an automatic one makes it the circuit's own. */
function change(fn: (b: Draft<Perfboard>) => void, how: "commit" | "mutate" = "commit") {
  const { board } = now();
  useStore.getState()[how]((d) => {
    const at = useBoard.getState().kind === "bread" ? "breadboard" : "perfboard";
    fn((d[at] ??= structuredClone(board)));
  });
}

/** Automatic wiring that ends at, or runs into, a part that moved is stale: it goes, and can be routed again. */
function dropStale(b: Draft<Perfboard>, holes: Pt[]) {
  const hit = new Set(holes.map(at));
  if (isBread(b)) {
    // on a breadboard a wire is in another hole of the same strip. The rails join too much to count
    const strips = new Set(holes.map((h) => stripOf(b, h)).filter((s) => s && !railSign(s)));
    b.links = b.links.filter((l) => !l.auto || !l.points.some((p) => hit.has(at(p)) || strips.has(stripOf(b, p))));
    return;
  }
  b.links = b.links.filter((l) => !l.auto || !(l.kind === "trace" ? holesAlong(l.points) : l.points).some((p) => hit.has(at(p))));
}

const placedNow = () => placedParts(now().nl, now().board).placed;

function setPlaces(next: Map<string, BoardPlace>, how: "commit" | "mutate" = "commit") {
  const before = placedNow().filter((p) => next.has(p.key));
  const holes = before.flatMap((p) => [...p.pads, ...putAt(p.part, next.get(p.key)!).pads]);
  change((b) => {
    for (const [key, p] of next) b.places[key] = p;
    dropStale(b, holes);
  }, how);
}

/** Move parts by whole holes from where they were when the drag began, keeping them on the board. */
export function dragParts(from: Placed[], dx: number, dy: number) {
  const { board } = now();
  const pads = from.flatMap((p) => p.pads);
  const lim = (d: number, lo: number, hi: number) => Math.max(-lo, Math.min(hi, d));
  const x = lim(dx, Math.min(...pads.map((p) => p.x)), board.cols - 1 - Math.max(...pads.map((p) => p.x)));
  const y = lim(dy, Math.min(...pads.map((p) => p.y)), board.rows - 1 - Math.max(...pads.map((p) => p.y)));
  setPlaces(new Map(from.map((p) => [p.key, { ...p.place, x: p.place.x + x, y: p.place.y + y }])), "mutate");
}

const selected = () => placedNow().filter((p) => useBoard.getState().parts.includes(p.key));

export function nudge(dx: number, dy: number) {
  const { board } = now();
  const from = selected();
  if (!from.length || from.some((p) => p.pads.some((q) => q.x + dx < 0 || q.y + dy < 0 || q.x + dx >= board.cols || q.y + dy >= board.rows))) return;
  setPlaces(new Map(from.map((p) => [p.key, { ...p.place, x: p.place.x + dx, y: p.place.y + dy }])));
}

const middle = (pads: Pt[]) => ({ x: (Math.min(...pads.map((p) => p.x)) + Math.max(...pads.map((p) => p.x))) / 2, y: (Math.min(...pads.map((p) => p.y)) + Math.max(...pads.map((p) => p.y))) / 2 });

/** The same part with another turn or lead spacing, its middle where it was, and on the board. */
function around(p: Placed, next: BoardPlace, b: Perfboard): BoardPlace {
  const pads = putAt(p.part, next).pads;
  const [m, n] = [middle(p.pads), middle(pads)];
  const lim = (d: number, vs: number[], size: number) => Math.max(-Math.min(...vs), Math.min(size - 1 - Math.max(...vs), d));
  return { ...next, x: next.x + lim(Math.floor(m.x - n.x), pads.map((q) => q.x), b.cols), y: next.y + lim(Math.floor(m.y - n.y), pads.map((q) => q.y), b.rows) };
}

export function rotateParts() {
  const { board } = now();
  const parts = selected();
  if (parts.length) setPlaces(new Map(parts.map((p) => [p.key, around(p, { ...p.place, rot: ((p.place.rot + 1) % 4) as Rot }, board)])));
}

export function setSpan(p: Placed, span: number) {
  setPlaces(new Map([[p.key, around(p, { ...p.place, span }, now().board)]]));
}

/** Delete the selected wiring; selected parts go back to the ones waiting to be placed. */
export function removeSelection() {
  const { parts, links } = useBoard.getState();
  if (!parts.length && !links.length) return;
  const holes = selected().flatMap((p) => p.pads);
  change((b) => {
    for (const k of parts) delete b.places[k];
    b.links = b.links.filter((l) => !links.includes(l.id));
    dropStale(b, holes);
  });
  if (!useStore.getState().viewing) useBoard.setState({ parts: [], links: [] });
}

/** Put waiting parts on the board, each near what it connects to. */
export function placeWaiting(parts: BoardPart[]) {
  const { board, nl } = now();
  const placed = placedParts(nl, board).placed;
  const done: Placed[] = isBread(board) ? breadSpots(nl, board, parts) : [];
  for (const part of isBread(board) ? [] : parts) {
    const all = [...placed, ...done];
    const nets = new Set([...part.pins.values()].map((p) => p.net));
    const near = all.flatMap((p) => p.pads.filter((q) => q.net !== undefined && q.net !== "GND" && nets.has(q.net)));
    const want = near.length ? middle(near) : { x: board.cols / 2, y: board.rows / 2 };
    const spot = freeSpot(shapeFor(part), { ...want, rot: 0 }, all.map((p) => rectOnBoard(p.shape.room, p.place)), board.cols, board.rows);
    if (spot) done.push(putAt(part, spot));
  }
  if (done.length) {
    change((b) => {
      for (const p of done) b.places[p.key] = p.place;
      dropStale(b, done.flatMap((p) => p.pads));
    });
    useBoard.setState({ parts: done.map((p) => p.key), links: [], tool: "select" });
  }
  if (done.length < parts.length) useStore.getState().showToast("There's no room left for that on this board. Make it bigger, or move parts closer together.");
}

export function addLink(kind: BoardLink["kind"], points: Pt[]) {
  const pts = kind === "trace" ? simplify(points) : points;
  if (pts.length < 2 || (kind === "jumper" && same(pts[0], pts[1]))) return;
  change((b) => void b.links.push({ id: uid("l"), kind, points: pts }));
}

/** Give the selected jumpers a colour, or go back to the one of their net. */
export function setColor(color: WireColor | null) {
  const { links } = useBoard.getState();
  change((b) => {
    for (const l of b.links) {
      if (l.kind !== "jumper" || !links.includes(l.id)) continue;
      if (color) l.color = color;
      else delete l.color;
    }
  });
}

export const cleanSize = (n: number) => Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(n) || MIN_SIZE));

export const resize = (cols: number, rows: number) =>
  change((b) => {
    b.cols = cleanSize(cols);
    b.rows = cleanSize(rows);
  });

export function routeAll() {
  const { board, nl, circuit } = now();
  const st = useStore.getState();
  const bread = isBread(board);
  const r = bread ? breadRoute(nl, board) : routeRest(nl, board);
  const s = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  if (r.traces + r.jumpers) change((b) => void (b.links = r.links));
  if (st.viewing || (r.traces + r.jumpers && useStore.getState().circuit === circuit)) return;
  const made = [r.traces && s(r.traces, "trace"), r.jumpers && s(r.jumpers, "jumper")].filter(Boolean).join(" and ");
  st.showToast(
    r.left
      ? `${made ? `Added ${made}. ` : ""}No room for ${s(r.left, "more connection")}: ${bread ? "every hole of a strip is taken. Move a part to another strip." : "move parts apart or use a bigger board."}`
      : made
        ? `Added ${made}.`
        : checkBoard(nl, board).missing.length
          ? "What is left is at mains voltage, which doesn't belong on this board."
          : "Every connection is already made.",
  );
}

export const clearAuto = () => change((b) => void (b.links = b.links.filter((l) => !l.auto)));

/** Start over from the automatic arrangement. */
export function arrangeAgain() {
  const { nl, circuit } = now();
  const next = useBoard.getState().kind === "bread" ? breadPlace(nl) : autoPlace(nl, circuit as Circuit);
  change((b) => void Object.assign(b, next));
  useBoard.setState({ parts: [], links: [] });
}

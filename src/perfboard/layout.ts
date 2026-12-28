import type { BoardLink, BoardPlace, Circuit, Perfboard, Pt, Rot, WireColor } from "../model/types";

/** Between holes, in mm. */
export const PITCH = 2.54;
export const MIN_SIZE = 4;
export const MAX_SIZE = 100;
const MAX_LINKS = 2000;
const MAX_POINTS = 200;
/** Leads can only be bent so far apart. */
export const MAX_SPAN = 20;

/** Boards sold everywhere, by their holes (the usual count: it differs a little between makers). */
export const BOARD_SIZES: { label: string; cols: number; rows: number }[] = [
  { label: "2 × 8 cm", cols: 28, rows: 6 },
  { label: "3 × 7 cm", cols: 24, rows: 10 },
  { label: "4 × 6 cm", cols: 20, rows: 14 },
  { label: "5 × 7 cm", cols: 24, rows: 18 },
  { label: "7 × 9 cm", cols: 31, rows: 25 },
  { label: "9 × 15 cm", cols: 56, rows: 33 },
];

/** Jumper colours, as drawn. */
export const WIRE_COLORS: Record<WireColor, string> = { red: "#ef4444", black: "#374151", blue: "#3b82f6", green: "#22a052", yellow: "#facc15", orange: "#f97316", white: "#f8fafc", brown: "#92562c" };
const colorOf = (v: unknown): { color?: WireColor } => (typeof v === "string" && Object.hasOwn(WIRE_COLORS, v) ? { color: v as WireColor } : {});

export const emptyBoard = (cols = 24, rows = 18): Perfboard => ({ cols, rows, places: {}, links: [] });

/** A hole as people read it off a board: columns are letters (A, B, … Z, AA), rows are numbers from 1. */
export function holeName(p: Pt): string {
  let c = "";
  for (let n = p.x + 1; n > 0; n = Math.floor((n - 1) / 26)) c = String.fromCharCode(65 + ((n - 1) % 26)) + c;
  return `${c}${p.y + 1}`;
}

/** The id of the top-level part a place belongs to, if the circuit has it. */
const ownerOf = (key: string, ids: string[]) => ids.find((id) => key === `/${id}` || key.startsWith(`/${id}/`));

const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/** Validate a layout from a file or link (untrusted). Anything malformed is dropped, as are places of parts that are gone. */
export function parseBoard(raw: unknown, parts: { id: string }[]): Perfboard | undefined {
  const r = raw as Partial<Perfboard> | null | undefined;
  if (!r || typeof r !== "object") return undefined;
  const cols = int(r.cols, MIN_SIZE, MAX_SIZE);
  const rows = int(r.rows, MIN_SIZE, MAX_SIZE);
  if (cols === null || rows === null) return undefined;
  const ids = parts.map((p) => p.id);
  const places: Record<string, BoardPlace> = {};
  for (const [key, v] of Object.entries(r.places && typeof r.places === "object" ? r.places : {}).slice(0, 5000)) {
    // a part may hang over the edge (the board was made smaller), but not be lost far away
    const x = int(v?.x, -MAX_SIZE, 2 * MAX_SIZE);
    const y = int(v?.y, -MAX_SIZE, 2 * MAX_SIZE);
    if (x === null || y === null || key.length > 400 || !ownerOf(key, ids)) continue;
    const span = int(v.span, 1, MAX_SPAN);
    places[key] = { x, y, rot: (int(v.rot, 0, 3) ?? 0) as Rot, ...(span !== null ? { span } : {}) };
  }
  const links: BoardLink[] = [];
  const seen = new Set<string>();
  for (const l of (Array.isArray(r.links) ? r.links : []).slice(0, MAX_LINKS)) {
    if ((l?.kind !== "trace" && l?.kind !== "jumper") || !Array.isArray(l.points) || l.points.length > MAX_POINTS) continue;
    const points = l.points.map((p) => ({ x: int(p?.x, 0, MAX_SIZE - 1), y: int(p?.y, 0, MAX_SIZE - 1) }));
    if (points.some((p) => p.x === null || p.y === null)) continue;
    const pts = points as Pt[];
    if (l.kind === "jumper" ? pts.length !== 2 || same(pts[0], pts[1]) : pts.length < 2 || pts.some((p, i) => i > 0 && (same(p, pts[i - 1]) || (p.x !== pts[i - 1].x && p.y !== pts[i - 1].y)))) continue;
    let id = String(l.id).slice(0, 64);
    for (let n = 2; seen.has(id); n++) id = `${String(l.id).slice(0, 56)}_${n}`;
    seen.add(id);
    links.push({ id, kind: l.kind, points: pts, ...(l.auto === true ? { auto: true as const } : {}), ...(l.kind === "jumper" ? colorOf(l.color) : {}) });
  }
  return { cols, rows, places, links };
}

export const same = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;

/** Every hole a trace passes, ends included. */
export function holesAlong(points: Pt[]): Pt[] {
  const out: Pt[] = points.length ? [points[0]] : [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const dx = Math.sign(b.x - a.x);
    const dy = Math.sign(b.y - a.y);
    const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + dx * k, y: a.y + dy * k });
  }
  return out;
}

/** The compact form in a share link, where parts are known by their place in the list. */
export type PackedBoard = [number, number, [string, number, number, number, number?][], [0 | 1, number[], (0 | 1)?, WireColor?][]];

export function packBoard(c: Circuit): PackedBoard | undefined {
  const b = c.perfboard;
  if (!b) return undefined;
  const ids = c.parts.map((p) => p.id);
  return [
    b.cols,
    b.rows,
    Object.entries(b.places).flatMap(([key, p]) => {
      const id = ownerOf(key, ids);
      return id === undefined ? [] : [[`${ids.indexOf(id)}${key.slice(id.length + 1)}`, p.x, p.y, p.rot, ...(p.span ? [p.span] : [])] as [string, number, number, number, number?]];
    }),
    b.links.map((l) => [l.kind === "trace" ? 0 : 1, l.points.flatMap((p) => [p.x, p.y]), ...(l.color ? [l.auto ? 1 : 0, l.color] : l.auto ? [1] : [])] as PackedBoard[3][number]),
  ];
}

/** The layout of a share link, as raw data for parseBoard. */
export function unpackBoard(p: unknown): unknown {
  if (!Array.isArray(p) || !Array.isArray(p[2]) || !Array.isArray(p[3])) return undefined;
  const [cols, rows, places, links] = p as PackedBoard;
  return {
    cols,
    rows,
    places: Object.fromEntries(places.filter(Array.isArray).map(([k, x, y, rot, span]) => [`/p${k}`, { x, y, rot, span }])),
    links: links
      .filter((l) => Array.isArray(l) && Array.isArray(l[1]))
      .map(([kind, flat, auto, color], i) => ({ id: `l${i}`, kind: kind === 0 ? "trace" : "jumper", points: Array.from({ length: Math.floor(flat.length / 2) }, (_, k) => ({ x: flat[2 * k], y: flat[2 * k + 1] })), ...(auto ? { auto: true } : {}), ...(color ? { color } : {}) })),
  };
}

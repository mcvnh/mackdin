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

/**
 * Breadboards, by their columns. Seen from above, from the top: a + and a − rail, five rows, the gap
 * that chips sit across (three holes wide), five rows, and two rails again. The five holes of a column
 * on one side of the gap are one strip; a rail is one strip along the board, in groups of five holes.
 */
export const BREAD_SIZES = [
  { label: "Half size, 400 points", cols: 30 },
  { label: "Full size, 830 points", cols: 63 },
];
export const BREAD_ROWS = 18;
const RAILS: Record<number, "+" | "−"> = { 0: "+", 1: "−", 16: "+", 17: "−" };
const LETTERS: Record<number, string> = { 3: "j", 4: "i", 5: "h", 6: "g", 7: "f", 10: "e", 11: "d", 12: "c", 13: "b", 14: "a" };

export const emptyBread = (cols = BREAD_SIZES[0].cols): Perfboard => ({ kind: "bread", cols, rows: BREAD_ROWS, places: {}, links: [] });
export const isBread = (b: Pick<Perfboard, "kind">) => b.kind === "bread";

type Size = Pick<Perfboard, "kind" | "cols" | "rows">;

/** What a hole is joined to inside the board; null where there is no hole. On a perfboard each is alone. */
export function stripOf(b: Size, p: Pt): string | null {
  if (p.x < 0 || p.y < 0 || p.x >= b.cols || p.y >= b.rows) return null;
  if (!isBread(b)) return `${p.x},${p.y}`;
  if (RAILS[p.y]) {
    const from = b.cols > 60 ? 2 : 0;
    return p.x >= from && p.x < b.cols - from && (p.x - from) % 6 !== 5 ? `r${p.y}` : null;
  }
  return LETTERS[p.y] ? `${p.y < 9 ? "t" : "b"}${p.x}` : null;
}

/** Which rail a strip is, if it is one. */
export const railSign = (strip: string): "+" | "−" | undefined => (strip[0] === "r" ? RAILS[Number(strip.slice(1))] : undefined);

const strips = new Map<number, Map<string, Pt[]>>();
/** Every hole of a breadboard's strip. */
export function stripHoles(b: Size, strip: string): Pt[] {
  let all = strips.get(b.cols);
  if (!all) {
    all = new Map();
    for (let y = 0; y < BREAD_ROWS; y++)
      for (let x = 0; x < b.cols; x++) {
        const s = stripOf(b, { x, y });
        if (s) all.set(s, [...(all.get(s) ?? []), { x, y }]);
      }
    strips.set(b.cols, all);
  }
  return all.get(strip) ?? [];
}

/**
 * A hole as people read it off a board. Perfboard: columns are letters (A, B, … Z, AA), rows are numbers
 * from 1. Breadboard: as printed on it, a row's letter and a column's number (e12), or a rail (top +12).
 */
export function holeName(p: Pt, b?: Pick<Perfboard, "kind">): string {
  if (b && isBread(b)) return RAILS[p.y] ? `${p.y < 9 ? "top" : "bottom"} ${RAILS[p.y]}${p.x + 1}` : `${LETTERS[p.y] ?? "?"}${p.x + 1}`;
  let c = "";
  for (let n = p.x + 1; n > 0; n = Math.floor((n - 1) / 26)) c = String.fromCharCode(65 + ((n - 1) % 26)) + c;
  return `${c}${p.y + 1}`;
}

/** The hole a name stands for, on this board; null if it has none by that name. */
export function parseHole(name: string, b: Size): Pt | null {
  const s = name.trim();
  let p: Pt | null = null;
  if (isBread(b)) {
    const rail = /^(top|bottom)\s*([+−-])\s*(\d{1,2})$/i.exec(s);
    const m = /^([a-j])(\d{1,2})$/i.exec(s);
    if (rail) p = { x: Number(rail[3]) - 1, y: (rail[1].toLowerCase() === "top" ? 0 : 16) + (rail[2] === "+" ? 0 : 1) };
    else if (m) p = { x: Number(m[2]) - 1, y: Number(Object.keys(LETTERS).find((y) => LETTERS[Number(y)] === m[1].toLowerCase())) };
  } else {
    const m = /^([a-z]{1,2})(\d{1,3})$/i.exec(s);
    if (m) p = { x: [...m[1].toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, y: Number(m[2]) - 1 };
  }
  return p && stripOf(b, p) ? p : null;
}

/** The id of the top-level part a place belongs to, if the circuit has it. */
const ownerOf = (key: string, ids: string[]) => ids.find((id) => key === `/${id}` || key.startsWith(`/${id}/`));

const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/** Validate a layout from a file or link (untrusted). Anything malformed is dropped, as are places of parts that are gone. */
export function parseBoard(raw: unknown, parts: { id: string }[], kind?: "bread"): Perfboard | undefined {
  const r = raw as Partial<Perfboard> | null | undefined;
  if (!r || typeof r !== "object") return undefined;
  const cols = int(r.cols, MIN_SIZE, MAX_SIZE);
  const rows = kind ? BREAD_ROWS : int(r.rows, MIN_SIZE, MAX_SIZE);
  if (cols === null || rows === null || (kind && !BREAD_SIZES.some((s) => s.cols === cols))) return undefined;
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
    if (kind && l?.kind === "trace") continue;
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
  return { ...(kind ? { kind } : {}), cols, rows, places, links };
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

export function packBoard(c: Circuit, b = c.perfboard): PackedBoard | undefined {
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

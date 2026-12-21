import { toWorld, uid, type Circuit, type Group } from "./types";
import { getDef } from "../parts/library";

/** The group a part or wire belongs to, if any. */
export const groupOf = (c: Circuit, id: string): Group | undefined => c.groups?.find((g) => g.parts.includes(id) || g.wires.includes(id));

/** A selection grown so that a group is always selected whole. */
export function expandToGroups(c: Circuit, parts: string[], wires: string[]): { parts: string[]; wires: string[] } {
  if (!c.groups?.length) return { parts, wires };
  const ps = new Set(parts);
  const ws = new Set(wires);
  for (const g of c.groups)
    if (g.parts.some((id) => ps.has(id)) || g.wires.some((id) => ws.has(id))) {
      g.parts.forEach((id) => ps.add(id));
      g.wires.forEach((id) => ws.add(id));
    }
  return { parts: [...ps], wires: [...ws] };
}

/**
 * Groups that only name parts and wires still in the circuit, each member in one group only (the
 * first), and at least two members per group. Returns the same array when nothing needed fixing.
 */
export function cleanGroups(c: Circuit): Group[] | undefined {
  if (!c.groups) return undefined;
  const parts = new Set(c.parts.map((p) => p.id));
  const wires = new Set(c.wires.map((w) => w.id));
  const seen = new Set<string>();
  const keep = (live: Set<string>) => (id: string) => {
    if (!live.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  let changed = false;
  const out: Group[] = [];
  for (const g of c.groups) {
    const ng = { ...g, parts: g.parts.filter(keep(parts)), wires: g.wires.filter(keep(wires)) };
    if (ng.parts.length !== g.parts.length || ng.wires.length !== g.wires.length) changed = true;
    if (ng.parts.length + ng.wires.length < 2) {
      changed = true;
      continue;
    }
    out.push(ng.parts.length === g.parts.length && ng.wires.length === g.wires.length ? g : ng);
  }
  if (!changed) return c.groups;
  return out.length ? out : undefined;
}

/**
 * The circuit's groups after grouping these parts and wires: groups they touch are merged into the
 * new one, and wires running between two of its parts join it too, so they move along.
 * Null when there is too little to group.
 */
export function groupWith(c: Circuit, parts: string[], wires: string[]): { groups: Group[]; group: Group } | null {
  const sel = expandToGroups(c, parts, wires);
  const ps = new Set(sel.parts);
  const ws = new Set(sel.wires);
  const pins = new Set(c.parts.filter((p) => ps.has(p.id)).flatMap((p) => getDef(p.type).pins.map((pin) => toWorld(pin, p))).map((q) => `${q.x},${q.y}`));
  for (const w of c.wires) {
    if (w.points.length < 2) continue;
    const a = w.points[0];
    const b = w.points[w.points.length - 1];
    if (pins.has(`${a.x},${a.y}`) && pins.has(`${b.x},${b.y}`)) ws.add(w.id);
  }
  // keep the circuit's order, so a group reads the same however it was selected
  const group: Group = { id: uid("g"), parts: c.parts.filter((p) => ps.has(p.id)).map((p) => p.id), wires: c.wires.filter((w) => ws.has(w.id)).map((w) => w.id) };
  if (group.parts.length + group.wires.length < 2) return null;
  const merged = (c.groups ?? []).filter((g) => g.parts.some((id) => ps.has(id)) || g.wires.some((id) => ws.has(id)));
  // a merged group's name carries over (the first one that has a name)
  const name = merged.find((g) => g.name)?.name;
  if (name) group.name = name;
  const others = (c.groups ?? []).filter((g) => !merged.includes(g));
  return { groups: [...others, group], group };
}

/** Longest group name kept, in characters. */
export const GROUP_NAME_MAX = 80;

/** The circuit's groups without those that hold any of these parts or wires. */
export function ungroupFrom(c: Circuit, parts: string[], wires: string[]): Group[] | undefined {
  const ids = new Set([...parts, ...wires]);
  const left = (c.groups ?? []).filter((g) => !g.parts.some((id) => ids.has(id)) && !g.wires.some((id) => ids.has(id)));
  return left.length ? left : undefined;
}

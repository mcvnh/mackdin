/**
 * The assistant's tools for building a circuit for real: its layouts on a perfboard and a breadboard.
 * Like the other tools they work on plain circuits; src/ai/tools.ts runs them.
 */
import { uid, type BoardLink, type Circuit, type Perfboard, type Pt, type Rot, type WireColor } from "../model/types";
import { breadPlace, breadRoute } from "../perfboard/bread";
import { at, checkBoard } from "../perfboard/check";
import { BREAD_SIZES, holeName, isBread, MAX_SIZE, MIN_SIZE, parseHole, WIRE_COLORS } from "../perfboard/layout";
import { boardNetlist, shapeFor } from "../perfboard/parts";
import { autoPlace, boardOf } from "../perfboard/place";
import { routeRest } from "../perfboard/route";
import type { BoardKind } from "../perfboard/state";

const COLORS = Object.keys(WIRE_COLORS) as WireColor[];
const board = { type: "string", enum: ["perfboard", "breadboard"], description: "Which layout: perfboard (soldered, one pad per hole) or breadboard (solderless)." };
const hole = (what: string) => ({ type: "string", description: `${what}, by its name. Perfboard: column letters and row number from the top left, "C7". Breadboard: row letter and column number, "e12", or a rail, "top +12", "bottom -3".` });
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({
  name,
  description,
  input_schema: { type: "object" as const, properties: { board, ...properties }, required: ["board", ...required], additionalProperties: false as const },
});

export const BOARD_TOOLS = [
  tool("read_board", "Describe a layout: where every part's leads are, the wires, what isn't connected yet and what is wrong. Call it before changing a layout.", {}),
  tool("arrange_board", "Place every part automatically and make all connections. It replaces the whole layout, the user's own work too: on a layout that exists, only when the user asks for a new arrangement.", {}),
  tool("route_board", "Make the connections that are still missing, with traces and jumpers on a perfboard or jumpers on a breadboard. Leaves everything else as it is.", {}),
  tool("place_on_board", "Put a part of the schematic in other holes. Automatic wires are drawn again to match.", {
    part: { type: "string", description: 'The part\'s name, "R1"' },
    hole: hole("The hole for its first lead (the first one read_board lists)"),
    rotation: { type: "integer", enum: [0, 90, 180, 270], description: "Clockwise, as read_board gives it; as it is now if left out" },
    lead_spacing: { type: "integer", description: "Holes from lead to lead, for parts whose leads bend, such as resistors" },
  }, ["part", "hole"]),
  tool("add_board_wire", "Connect two holes with a wire.", {
    from: hole("One end"),
    to: hole("The other end"),
    kind: { type: "string", enum: ["jumper", "trace"], description: "jumper: insulated wire, may cross others (default). trace: solder or bare wire under a perfboard, in a straight horizontal or vertical line; it joins every hole it passes." },
    color: { type: "string", enum: COLORS, description: "Of a jumper; by its net if left out: black for ground, red for the supply" },
  }, ["from", "to"]),
  tool("remove_board_wires", "Take away the wire between two holes, or, without from and to, all automatic ones.", { from: hole("One end"), to: hole("The other end") }),
  tool("set_board_size", `Change the size. Perfboard: ${MIN_SIZE} to ${MAX_SIZE} holes each way. Breadboard: ${BREAD_SIZES.map((s) => s.cols).join(" or ")} columns; rows is ignored.`, {
    columns: { type: "integer", description: "Holes across" },
    rows: { type: "integer", description: "Holes down" },
  }, ["columns"]),
];

const kindOf = (a: Record<string, unknown>): BoardKind => (a.board === "breadboard" ? "bread" : "perf");
const list = (xs: string[], max = 40) => (xs.length > max ? `${xs.slice(0, max).join("; ")}; and ${xs.length - max} more` : xs.join("; "));

/** How a layout stands, in a few lines. */
function state(c: Circuit, b: Perfboard): string[] {
  const nl = boardNetlist(c);
  const s = checkBoard(nl, b);
  const mains = nl.parts.filter((p) => [...p.pins.values()].some((q) => q.net !== "GND" && nl.mains.has(q.net)));
  const missing = s.missing.filter((m) => !nl.mains.has(m.net));
  const waiting = s.waiting.filter((p) => !mains.includes(p));
  return [
    waiting.length ? `Not on the board: ${list(waiting.map((p) => p.ref))}.` : "",
    missing.length ? `Not connected yet: ${list(missing.map((m) => `${m.net}: ${holeName(m.a, b)} to ${holeName(m.b, b)}`))}.` : waiting.length ? "" : "Everything is connected as in the schematic.",
    s.problems.length ? `Problems: ${list(s.problems.map((p) => p.text))}` : "",
    mains.length ? `Left off, because they are at mains voltage, which must never go on such a board: ${list(mains.map((p) => p.ref))}.` : "",
  ].filter(Boolean);
}

export function describeBoard(c: Circuit, b: Perfboard): string {
  const s = checkBoard(boardNetlist(c), b);
  return [
    `${isBread(b) ? "Breadboard" : "Perfboard"}, ${b.cols} columns, ${b.rows} rows of holes 2.54 mm apart.`,
    "Parts:",
    ...s.placed.map((p) => `- ${p.part.ref} (${p.part.value || p.part.type}), rotation ${p.place.rot * 90}${p.shape.span ? `, lead spacing ${p.place.span ?? p.shape.span.usual}` : ""}: ${p.pads.map((q) => `${p.part.pins.get(q.n)?.name || q.n} in ${holeName(q, b)}${q.net ? ` (${q.net})` : ""}`).join(", ")}`),
    `Wires: ${list(b.links.map((l) => `${l.kind} ${l.points.map((q) => holeName(q, b)).join(" to ")}${l.kind === "jumper" ? `, ${s.colors.get(l.id)}` : ""}${l.auto ? ", automatic" : ""}`), 80) || "none"}.`,
    ...state(c, b),
  ].join("\n");
}

/** Run one of BOARD_TOOLS; null if it is another tool. `fail` ends it with a message for the model. */
export function runBoardTool(name: string, a: Record<string, unknown>, c: Circuit, update: (c: Circuit) => void, fail: (msg: string) => never): string | null {
  if (!BOARD_TOOLS.some((t) => t.name === name)) return null;
  const kind = kindOf(a);
  const nl = boardNetlist(c);
  if (!nl.parts.length) fail("This circuit has no parts that go on a board.");
  const old = boardOf(c, kind);
  const save = (b: Perfboard, done: string) => {
    update(kind === "bread" ? { ...c, breadboard: b } : { ...c, perfboard: b });
    return [done, ...state(c, b)].join("\n");
  };
  const route = (b: Perfboard) => (kind === "bread" ? breadRoute(nl, b) : routeRest(nl, b));
  const holeAt = (v: unknown): Pt => parseHole(String(v), old) ?? fail(`There is no hole "${String(v)}" on this board. Its holes go from ${isBread(old) ? `a1 to j${old.cols}, and rails such as "top +1"` : `A1 to ${holeName({ x: old.cols - 1, y: old.rows - 1 })}`}.`);
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

  switch (name) {
    case "read_board":
      return describeBoard(c, old);

    case "arrange_board": {
      const b = kind === "bread" ? breadPlace(nl) : autoPlace(nl, c);
      const r = route(b);
      return save({ ...b, links: r.links }, `Arranged the parts on ${b.cols} × ${b.rows} holes, with ${kind === "bread" ? "" : `${count(r.traces, "trace")} and `}${count(r.jumpers, "jumper")}.`);
    }

    case "route_board": {
      const r = route(old);
      return save({ ...old, links: r.links }, `Added ${kind === "bread" ? "" : `${count(r.traces, "trace")} and `}${count(r.jumpers, "jumper")}.`);
    }

    case "place_on_board": {
      const ref = String(a.part).trim().toLowerCase();
      const inst = c.parts.find((p) => p.name.toLowerCase() === ref);
      const part = nl.parts.find((p) => p.ref.toLowerCase() === ref || (inst && p.keys.includes(`/${inst.id}`))) ?? fail(`No part "${String(a.part)}" goes on this board. Parts: ${list(nl.parts.map((p) => p.ref))}.`);
      const was = old.places[part.key];
      const { x, y } = holeAt(a.hole);
      const { span } = shapeFor(part);
      const lead = typeof a.lead_spacing === "number" ? a.lead_spacing : was?.span;
      if (typeof a.lead_spacing === "number" && !span) fail(`The leads of ${part.ref} have a fixed distance.`);
      if (span && lead !== undefined && (lead < span.min || lead > span.max)) fail(`The leads of ${part.ref} can be ${span.min} to ${span.max} holes apart.`);
      const rot = (typeof a.rotation === "number" ? a.rotation / 90 : (was?.rot ?? 0)) as Rot;
      let b: Perfboard = { ...old, places: { ...old.places, [part.key]: { x, y, rot, ...(span && lead !== undefined && lead !== span.usual ? { span: lead } : {}) } } };
      const outside = checkBoard(nl, b).problems.find((p) => p.kind === "outside" && p.text.startsWith(`${part.ref} `));
      if (outside) fail(`${outside.text} It was left where it was.`);
      if (b.links.some((l) => l.auto)) {
        b = { ...b, links: b.links.filter((l) => !l.auto) };
        b = { ...b, links: route(b).links };
      }
      return save(b, `Placed ${part.ref}.`);
    }

    case "add_board_wire": {
      const [from, to] = [holeAt(a.from), holeAt(a.to)];
      const trace = a.kind === "trace";
      if (trace && kind === "bread") fail("A breadboard has no traces: use a jumper.");
      if (at(from) === at(to)) fail("Both ends are in the same hole.");
      if (trace && from.x !== to.x && from.y !== to.y) fail("A trace goes straight across or straight down. Use two of them, or a jumper.");
      const color = COLORS.find((q) => q === a.color);
      const link: BoardLink = { id: uid("l"), kind: trace ? "trace" : "jumper", points: [from, to], ...(!trace && color ? { color } : {}) };
      return save({ ...old, links: [...old.links, link] }, `Added a ${link.kind} from ${holeName(from, old)} to ${holeName(to, old)}.`);
    }

    case "remove_board_wires": {
      let gone: (l: BoardLink) => boolean = (l) => !!l.auto;
      if (a.from || a.to) {
        if (!a.from || !a.to) fail("Give both ends of the wire, or neither to remove all automatic wires.");
        const ends = [at(holeAt(a.from)), at(holeAt(a.to))].sort().join();
        gone = (l) => [at(l.points[0]), at(l.points[l.points.length - 1])].sort().join() === ends;
      }
      const links = old.links.filter((l) => !gone(l));
      if (links.length === old.links.length) fail(a.from ? "No wire goes between those two holes. read_board lists them all." : "There are no automatic wires.");
      return save({ ...old, links }, `Removed ${count(old.links.length - links.length, "wire")}.`);
    }

    case "set_board_size": {
      const [cols, rows] = [Number(a.columns), kind === "bread" ? old.rows : Number(a.rows ?? old.rows)];
      if (kind === "bread" ? !BREAD_SIZES.some((s) => s.cols === cols) : ![cols, rows].every((n) => Number.isInteger(n) && n >= MIN_SIZE && n <= MAX_SIZE)) fail("That size can't be had: see the tool's description.");
      return save({ ...old, cols, rows }, `The board is now ${cols} × ${rows} holes.`);
    }
  }
  return null;
}

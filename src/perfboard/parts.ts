import { isTransformer } from "../parts/centreTap";
import { bomCsv, physicalNetlist, W_PICK, W_TRANSFORMER, type BomRow, type PartStress } from "../model/kicad";
import type { BoardPlace, Circuit, Perfboard, Pt } from "../model/types";
import { onBoard, shapeOf, type Shape } from "./shapes";

/** A part to solder onto the board. */
export interface BoardPart {
  /** what its place is kept under */
  key: string;
  /** every key it answers to: an op-amp package stands for several parts of the schematic */
  keys: string[];
  ref: string;
  value: string;
  type: string;
  fp: string;
  /** pad number -> net and pin name, for the pads the circuit uses */
  pins: Map<string, { net: string; name: string }>;
}

export interface BoardNetlist {
  parts: BoardPart[];
  /** nets joining two pads or more, with how many */
  nets: Map<string, number>;
  /** nets that carry mains voltage: a perfboard's holes are too close together for them */
  mains: Set<string>;
  /** the net of the main supply's + */
  supply?: string;
  warnings: string[];
  omitted: string[];
  table: BomRow[];
}

const MAINS_TYPES = new Set(["mains", "appliance", "breaker", "rcd"]);

/** The pins of a part that its insides connect; the groups are insulated from each other. */
function sides(type: string, names: string[]): number[][] {
  const all = names.map((_, i) => i);
  const split = (first: (n: string) => boolean) => [all.filter((i) => first(names[i])), all.filter((i) => !first(names[i]))];
  if (isTransformer(type)) return split((n) => n.startsWith("P"));
  if (type === "optocoupler") return split((n) => n === "A" || n === "K");
  if (type === "relay" || type === "relay_spst") return split((n) => /^coil|^[AL][12]$/i.test(n));
  return [all];
}

/**
 * Mains voltage reaches every net a mains part is on, and goes on through fuses, switches, rectifiers
 * and whatever else isn't insulated. It isn't followed through ground, which simulated circuits
 * share between both sides of a transformer.
 */
function mainsNets(parts: BoardPart[]): Set<string> {
  const hot = new Set<string>();
  for (const p of parts) if (MAINS_TYPES.has(p.type)) for (const { net } of p.pins.values()) hot.add(net);
  if (!hot.size) return hot;
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of parts) {
      const pins = [...p.pins.values()];
      for (const side of sides(p.type, pins.map((q) => q.name))) {
        const nets = side.map((i) => pins[i].net);
        if (!nets.some((n) => n !== "GND" && hot.has(n))) continue;
        for (const n of nets)
          if (!hot.has(n)) {
            hot.add(n);
            grew = true;
          }
      }
    }
  }
  return hot;
}

/** Where a circuit's DC supply comes from, the likeliest first: the part and the pin it leaves by. */
const SUPPLIES: { types: string[]; pin: string }[] = [
  { types: ["vdc", "battery"], pin: "+" },
  // fed by AC: what a regulator makes of it, or else the rectifier
  { types: ["reg78", "ldo", "lm317"], pin: "OUT" },
  { types: ["bridge"], pin: "+" },
];

/** The net most parts are supplied from. */
function supplyNet(parts: BoardPart[], count: Map<string, number>, mains: Set<string>): string | undefined {
  for (const { types, pin } of SUPPLIES) {
    const nets = parts.filter((p) => types.includes(p.type)).flatMap((p) => [...p.pins.values()].filter((q) => q.name === pin).map((q) => q.net));
    const best = nets.filter((n) => n !== "GND" && !mains.has(n)).sort((a, b) => count.get(b)! - count.get(a)!)[0];
    if (best) return best;
  }
  return undefined;
}

function build(c: Circuit): BoardNetlist {
  // sizes follow a part's own values, never the simulation: a layout must not change because a voltage did
  const phys = physicalNetlist(c, { mount: "tht", handSoldered: true });
  const count = new Map<string, number>();
  const parts = phys.parts.map((p): BoardPart => {
    const pins = new Map<string, { net: string; name: string }>();
    for (const pin of p.pins) {
      const net = phys.netOf(pin);
      if (net === undefined) continue;
      pins.set(pin.pad, { net, name: pin.name });
      count.set(net, (count.get(net) ?? 0) + 1);
    }
    return { key: p.paths[0], keys: p.paths, ref: p.ref, value: p.bomValue ?? p.value, type: p.type, fp: p.spec.fp, pins };
  });
  const mains = mainsNets(parts);
  return { parts, nets: new Map([...count].filter(([, n]) => n > 1)), mains, supply: supplyNet(parts, count, mains), warnings: phys.warnings, omitted: phys.omitted, table: phys.table };
}

let last: { parts: unknown; wires: unknown; components: unknown; out: BoardNetlist } | null = null;

/** The parts of a circuit to put on the board, and what connects them. Kept until the schematic changes. */
export function boardNetlist(c: Circuit): BoardNetlist {
  if (last && last.parts === c.parts && last.wires === c.wires && last.components === c.components) return last.out;
  const out = build(c);
  last = { parts: c.parts, wires: c.wires, components: c.components, out };
  return out;
}

/** What to buy: the parts as drawn, with the ratings the last simulation asks for when it is given. */
export function boardBom(c: Circuit, stress?: Map<string, PartStress>): string {
  const { table } = boardNetlist(c);
  if (!stress?.size) return bomCsv(table);
  const sized = new Map(physicalNetlist(c, { mount: "tht", handSoldered: true, stress }).table.map((r) => [r.ref, r]));
  return bomCsv(table.map((r) => ({ ...r, power: sized.get(r.ref)?.power ?? r.power, voltage: sized.get(r.ref)?.voltage ?? r.voltage })));
}

/** The schematic's warnings that matter to someone building by hand, in words for a board. */
export function buildNotes(nl: BoardNetlist): string[] {
  // drawn as a pin header because they have no standard shape
  const row = nl.warnings.flatMap((w) => [W_PICK, W_TRANSFORMER].filter((k) => w.startsWith(k)).map((k) => w.slice(k.length + 2, -1)));
  return [
    ...(row.length ? [`These come in many shapes, so they are drawn only as a row of pins. Find each pin on yours by its name, and use thin wires where the holes don't match: ${row.join(", ")}.`] : []),
    // what to do in KiCad doesn't matter here
    ...nl.warnings.filter((w) => !/KiCad|breakout|^Mains|surface-mount/.test(w)),
  ];
}

/** A part at its place. */
export interface Placed {
  part: BoardPart;
  /** the key its place is stored under */
  key: string;
  place: BoardPlace;
  shape: Shape;
  /** its pads in their holes; a pad the circuit doesn't use has no net */
  pads: (Pt & { n: string; net?: string; name?: string })[];
}

export const shapeFor = (part: BoardPart, span?: number) => shapeOf(part.fp, [...part.pins.keys()], span);

export function putAt(part: BoardPart, place: BoardPlace, key = part.key): Placed {
  const shape = shapeFor(part, place.span);
  return { part, key, place, shape, pads: shape.pads.map((q) => ({ ...onBoard(q, place), n: q.n, net: part.pins.get(q.n)?.net, name: part.pins.get(q.n)?.name })) };
}

export function placedParts(nl: BoardNetlist, b: Perfboard): { placed: Placed[]; waiting: BoardPart[] } {
  const placed: Placed[] = [];
  const waiting: BoardPart[] = [];
  for (const part of nl.parts) {
    const key = part.keys.find((k) => Object.hasOwn(b.places, k));
    if (key === undefined) waiting.push(part);
    else placed.push(putAt(part, b.places[key], key));
  }
  return { placed, waiting };
}

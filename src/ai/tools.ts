/**
 * The tools the AI assistant uses to build and change circuits. They work on plain Circuit objects
 * (no store, no UI), so they are tested directly; src/ai/agent.ts connects them to the editor.
 *
 * The model works at the level of parts and connections ("connect R1.2 to C1.1"); positions and
 * wire routes are computed here, and every connection is checked so a wire can never silently
 * join the wrong nets.
 */
import { boardOf, codeSize, ESP32, MAX_CODE } from "../parts/esp32";
import { defaultParams, designator, getDef, isUserType, PART_MAP, userDef } from "../parts/library";
import { modelOptions } from "../parts/ownModels";
import { componentType, collectComponents } from "../parts/user";
import { useComponents } from "../io/components";
import { extractNets } from "../model/nets";
import { generateNetlist } from "../model/netlist";
import { routeWire, partBox } from "../editor/router";
import { eng } from "../model/units";
import { emptyCircuit, simplify, snap, toWorld, uid, type AnalysisKind, type Circuit, type PartInstance, type Pt, type Rot } from "../model/types";
import type { SimResult } from "../sim/engine";
import { withStart } from "../sim/balance";
import { isLoopGain, withLoopGains } from "../sim/loopGain";
import { phaseDeg } from "../results/data";
import { noiseSummary, quietParts, withNoise } from "../sim/noise";
import { loopMeasures } from "../results/measurements";
import { BOARD_TOOLS, runBoardTool } from "./boardTools";
import type { BoardKind } from "../perfboard/state";

// ---------- tool definitions (JSON Schema, shared by every provider) ----------

export interface ToolSchema {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: false;
}
export interface ToolDef {
  name: string;
  description: string;
  input_schema: ToolSchema;
}

const str = (description: string) => ({ type: "string", description });
const obj = (properties: Record<string, unknown>, required: string[] = []): ToolSchema => ({ type: "object", properties, required, additionalProperties: false });
const PIN_REF = 'A pin, as "<part name>.<pin>", where <pin> is the pin name from the parts list or its 1-based number: "R1.1", "Q1.B", "U1.out", "V1.+".';

export const TOOLS: ToolDef[] = [
  {
    name: "get_circuit",
    description: "Describe the circuit on the board: every part with its values, which net each pin is on, unconnected pins, and the analysis settings. Call this before changing a circuit you did not build in this conversation.",
    input_schema: obj({}),
  },
  {
    name: "list_components",
    description:
      "List the user's own components (from My components, and any already used in this circuit): their part type (user:…), pins and settings. Use these types with add_part like any part. Call it when the user mentions their components, or before building something one of them might already do.",
    input_schema: obj({}),
  },
  {
    name: "new_circuit",
    description: "Clear the board and start an empty circuit with this title. Only when the user asks for a new circuit or the current one should be replaced.",
    input_schema: obj({ title: str("Short title for the circuit") }, ["title"]),
  },
  {
    name: "add_part",
    description: "Place a part. It is positioned automatically unless x and y are given. Returns its name and pins.",
    input_schema: obj(
      {
        type: str("Part type from the parts list, e.g. resistor, vdc, npn"),
        name: str("Optional name (designator), e.g. R3. Probe names become plot labels, e.g. out"),
        params: { type: "object", description: "Parameter values as strings, using SPICE suffixes: {\"R\": \"4.7k\"}", additionalProperties: { type: "string" } },
        rotation: { type: "integer", enum: [0, 90, 180, 270], description: "Clockwise rotation in degrees (default 0)" },
        x: { type: "number", description: "Optional position in pixels (grid of 10)" },
        y: { type: "number", description: "Optional position in pixels (grid of 10)" },
      },
      ["type"],
    ),
  },
  {
    name: "connect",
    description: `Wire two pins together, or a pin to ground with to = "GND" (adds a ground symbol). ${PIN_REF}`,
    input_schema: obj({ from: str("First pin"), to: str('Second pin, or "GND"') }, ["from", "to"]),
  },
  {
    name: "disconnect",
    description: `Remove the wires attached to a pin. ${PIN_REF}`,
    input_schema: obj({ pin: str("The pin") }, ["pin"]),
  },
  {
    name: "set_params",
    description: "Change parameter values of a part (strings with SPICE suffixes), or rename it with name.",
    input_schema: obj(
      {
        part: str("Part name, e.g. R1"),
        params: { type: "object", additionalProperties: { type: "string" }, description: "Parameters to change" },
        name: str("Optional new name"),
      },
      ["part"],
    ),
  },
  {
    name: "remove_part",
    description: "Delete a part and the wires attached to its pins.",
    input_schema: obj({ part: str("Part name") }, ["part"]),
  },
  {
    name: "set_analysis",
    description:
      "Choose what the simulation computes. op: DC operating point. tran: time response (step, stop, optional start). ac: frequency response (sweep dec/oct/lin, points per decade, fstart, fstop; sources need an ac amplitude). dc: sweep a source's value (source name, start, stop, step). Values are SPICE numbers like 10u, 5m, 1Meg.",
    input_schema: obj(
      {
        kind: { type: "string", enum: ["op", "tran", "ac", "dc"] },
        step: str("tran: maximum time step, e.g. 10u"),
        stop: str("tran: stop time, e.g. 10m"),
        start: str("tran: time to start recording (default 0)"),
        sweep: { type: "string", enum: ["dec", "oct", "lin"], description: "ac: sweep type" },
        points: str("ac: points per decade/octave, or total for lin"),
        fstart: str("ac: start frequency"),
        fstop: str("ac: stop frequency"),
        temp: str("Ambient temperature in °C for every analysis (default 27)"),
        source: str("dc: name of the source to sweep, e.g. V1"),
        dc_start: str("dc: start value"),
        dc_stop: str("dc: stop value"),
        dc_step: str("dc: step"),
        directives: str("Optional extra SPICE lines, replacing any set before, e.g. \".param R=1k\" to give a value for parts whose value is written {R}"),
      },
      ["kind"],
    ),
  },
  {
    name: "run_simulation",
    description: "Run the selected analysis and get a summary of the results (node voltages and currents, or min/max/final values over time, or gain and -3 dB points). Use it to check a design works.",
    input_schema: obj({}),
  },
  {
    name: "run_noise",
    description:
      "Work out the circuit's noise over the frequencies of the ac analysis (set that first): output noise in V RMS over the band, its density, the same noise referred to the input, and which parts make most of it. Use it for low-noise and sensor designs.",
    input_schema: obj({ output: str("Name of the probe or net to look at (default: the likeliest output)"), source: str("Name of the input source the noise is referred to (default: the ac source)"), reference: str("Name of a second probe or net, for the noise of the voltage between the two, as at a differential output (default: ground)") }),
  },
  {
    name: "tidy_layout",
    description: "Re-arrange the whole schematic neatly (signal flow left to right, grounds below) and redraw every wire, keeping all connections. Call it after building or rewiring a circuit.",
    input_schema: obj({}),
  },
  ...BOARD_TOOLS,
];

const TOOL_MAP = Object.fromEntries(TOOLS.map((t) => [t.name, t]));

/** Check a tool call's arguments against its schema (models can send malformed input). Returns an error message or null. */
export function validateInput(name: string, input: unknown): string | null {
  const def = TOOL_MAP[name];
  if (!def) return `Unknown tool "${name}".`;
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Arguments must be a JSON object.";
  const x = input as Record<string, unknown>;
  for (const k of def.input_schema.required) if (x[k] === undefined || x[k] === null || x[k] === "") return `Missing required argument "${k}".`;
  for (const [k, v] of Object.entries(x)) {
    const spec = def.input_schema.properties[k] as { type?: string; enum?: unknown[] } | undefined;
    if (!spec) return `Unknown argument "${k}".`;
    if (v === undefined || v === null) continue;
    if (spec.type === "string" && typeof v !== "string") return `"${k}" must be a string.`;
    if ((spec.type === "number" || spec.type === "integer") && typeof v !== "number") return `"${k}" must be a number.`;
    if (spec.type === "object" && (typeof v !== "object" || Array.isArray(v) || Object.values(v as object).some((s) => typeof s !== "string")))
      return `"${k}" must be an object of string values.`;
    if (spec.enum && !spec.enum.includes(v)) return `"${k}" must be one of ${spec.enum.join(", ")}.`;
  }
  return null;
}

// ---------- environment ----------

export interface ToolEnv {
  circuit(): Circuit;
  update(c: Circuit): void;
  simulate(netlist: string): Promise<SimResult>;
  /**
   * True while the AI is building this circuit from scratch (an empty board, or after new_circuit):
   * then every connection re-lays out the whole schematic from its connections, so wires are always
   * routed on a clean layout. False for the user's own circuits, whose layout is left alone.
   */
  autoLayout?: boolean;
  /** show the layout a tool has just changed */
  showBoard?(kind: BoardKind): void;
}

export interface ToolResult {
  content: string;
  isError?: boolean;
}

class ToolError extends Error {}
const fail = (msg: string): never => {
  throw new ToolError(msg);
};

// ---------- helpers ----------

const normPin = (s: string) =>
  s
    .normalize("NFD")
    .replace(/̅/g, "bar")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[−–]/g, "-")
    .replace(/\s+/g, "")
    .toLowerCase();

function findPart(c: Circuit, name: string): PartInstance {
  const n = name.trim().toLowerCase();
  return c.parts.find((p) => p.name.toLowerCase() === n) ?? fail(`No part named "${name}". Parts: ${c.parts.map((p) => p.name).join(", ") || "none"}.`);
}

interface PinAt {
  part: PartInstance;
  index: number;
  pos: Pt;
}

function resolvePin(c: Circuit, ref: string): PinAt {
  const dot = ref.indexOf(".");
  if (dot < 1) fail(`"${ref}" is not a pin reference. ${PIN_REF}`);
  const part = findPart(c, ref.slice(0, dot));
  const def = getDef(part.type);
  const pinRef = ref.slice(dot + 1).trim();
  let index = def.pins.findIndex((p) => normPin(p.name) === normPin(pinRef));
  if (index < 0 && /^\d+$/.test(pinRef)) index = Number(pinRef) - 1;
  if (index < 0 || index >= def.pins.length) fail(`${part.name} (${part.type}) has no pin "${pinRef}". Its pins: ${def.pins.map((p, i) => `${p.name} (${i + 1})`).join(", ")}.`);
  return { part, index, pos: toWorld(def.pins[index], part) };
}

const samePoint = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;

const ROT: Record<number, Rot> = { 0: 0, 90: 1, 180: 2, 270: 3 };

function nextName(c: Circuit, type: string): string {
  const d = designator(type);
  const used = new Set(c.parts.map((p) => p.name.toUpperCase()));
  for (let i = 1; ; i++) if (!used.has(`${d}${i}`.toUpperCase())) return `${d}${i}`;
}

const overlaps = (a: ReturnType<typeof partBox>, b: ReturnType<typeof partBox>, m: number) => a.x1 - m < b.x2 && b.x1 - m < a.x2 && a.y1 - m < b.y2 && b.y1 - m < a.y2;

/** A grid position where the part's body (plus a margin) touches nothing else. */
function freeSpot(c: Circuit, probe: PartInstance, near?: Pt): Pt {
  const boxes = c.parts.map(partBox);
  const free = (x: number, y: number) => {
    const b = partBox({ ...probe, x, y });
    return !boxes.some((o) => overlaps(b, o, 40));
  };
  if (near) {
    for (let r = 0; r <= 6; r++)
      for (const [dx, dy] of [[0, r], [r, 0], [0, -r], [-r, 0], [r, r], [-r, r]]) {
        const x = snap(near.x + dx * 40);
        const y = snap(near.y + dy * 40);
        if (free(x, y)) return { x, y };
      }
  }
  for (let y = 120; y < 3000; y += 120) for (let x = 120; x < 1400; x += 140) if (free(x, y)) return { x, y };
  return { x: 120, y: 3000 };
}

/** Each part pin's net, keyed "partId:index". */
function pinNetMap(c: Circuit): Map<string, string> {
  const nets = extractNets(c);
  const m = new Map<string, string>();
  for (const [id, list] of nets.pinNets) list.forEach((n, i) => m.set(`${id}:${i}`, n));
  return m;
}

/**
 * Add a wire between two points and check it joined exactly the two nets it was meant to (a route
 * that touches another pin or wire would short something). Returns the new circuit, or throws.
 */
function addCheckedWire(c: Circuit, a: PinAt, b: Pt, bKey: string | null): Circuit {
  const before = pinNetMap(c);
  if (samePoint(a.pos, b)) fail("Those points are already joined.");
  const route = routeWire(c, a.pos, b, { aroundOnly: true });
  if (!route) return fail("There is no way for that wire that avoids other pins and wires. Run tidy_layout to make room, then try again.");
  const points = simplify(route);
  const next: Circuit = { ...c, wires: [...c.wires, { id: uid("w"), points }] };
  const after = pinNetMap(next);
  const aKey = `${a.part.id}:${a.index}`;
  if (bKey && after.get(aKey) !== after.get(bKey)) fail("The wire could not be routed between those pins. Try tidy_layout, then connect again.");
  const allowed = new Set([before.get(aKey), bKey ? before.get(bKey) : undefined]);
  const merged = new Map<string, Set<string>>();
  for (const [k, n] of after) merged.set(n, (merged.get(n) ?? new Set()).add(before.get(k) ?? k));
  for (const set of merged.values())
    if (set.size > 1 && [...set].some((n) => !allowed.has(n))) fail("Routing that wire would have touched other connections, so it was not added. Run tidy_layout to make room, then try again.");
  return next;
}

/** Points a wire may end on to join a pin's net: the pin itself, the net's other pins, and its wires (a T-junction). */
function netTargets(c: Circuit, pin: PinAt, from: Pt): Pt[] {
  const nets = extractNets(c);
  const net = nets.pinNets.get(pin.part.id)?.[pin.index];
  const pts: Pt[] = [];
  for (const p of c.parts) (nets.pinNets.get(p.id) ?? []).forEach((n, i) => n === net && pts.push(toWorld(getDef(p.type).pins[i], p)));
  for (const w of c.wires) {
    if (nets.wireNets.get(w.id) !== net) continue;
    for (let i = 1; i < w.points.length; i++) {
      const a = w.points[i - 1];
      const b = w.points[i];
      const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / 10;
      for (let t = 0; t <= n; t++) pts.push({ x: a.x + Math.sign(b.x - a.x) * t * 10, y: a.y + Math.sign(b.y - a.y) * t * 10 });
    }
  }
  const d = (q: Pt) => Math.abs(q.x - from.x) + Math.abs(q.y - from.y);
  const seen = new Set<string>();
  const rest = pts.filter((q) => !samePoint(q, pin.pos) && !seen.has(`${q.x},${q.y}`) && seen.add(`${q.x},${q.y}`)).sort((p, q) => d(p) - d(q));
  return [pin.pos, ...rest];
}

/** A net label next to a pin (on the side away from its part), wired to it. */
function addLabel(c: Circuit, pin: PinAt, net: string): Circuit {
  const box = partBox(pin.part);
  const cx = (box.x1 + box.x2) / 2;
  const cy = (box.y1 + box.y2) / 2;
  const dx = pin.pos.x - cx;
  const dy = pin.pos.y - cy;
  const first = Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) || 1 };
  const dirs = [first, { x: first.y, y: first.x }, { x: -first.y, y: -first.x }, { x: -first.x, y: -first.y }];
  let lastErr: unknown;
  for (const out of dirs)
  for (const dist of [30, 50, 70])
    for (const side of [0, 20, -20]) {
      const at = { x: snap(pin.pos.x + out.x * dist + (out.y ? side : 0)), y: snap(pin.pos.y + out.y * dist + (out.x ? side : 0)) };
      const l: PartInstance = { id: uid("p"), type: "label", name: nextName(c, "label"), x: at.x, y: at.y, rot: 0, mirror: false, params: { net } };
      if (c.parts.some((p) => overlaps(partBox(l), partBox(p), 4))) continue;
      try {
        return addCheckedWire({ ...c, parts: [...c.parts, l] }, pin, at, `${l.id}:0`);
      } catch (e) {
        lastErr = e;
      }
    }
  throw lastErr ?? new ToolError(`No room for a net label next to ${pin.part.name}.`);
}

/** Join two pins' nets with a pair of matching net labels (when no wire can be routed between them). */
function connectWithLabels(c: Circuit, a: PinAt, b: PinAt): Circuit {
  const nets = extractNets(c);
  const existing = new Set(c.parts.filter((p) => p.type === "label").map((p) => (p.params.net ?? "").toLowerCase()));
  // reuse a label already naming one of the two nets, else make a new name
  const named = c.parts.find((p) => p.type === "label" && [nets.pinNets.get(a.part.id)?.[a.index], nets.pinNets.get(b.part.id)?.[b.index]].includes(nets.pinNets.get(p.id)?.[0]));
  let net = named?.params.net;
  if (!net) {
    const base = `${b.part.name}_${getDef(b.part.type).pins[b.index].name}`.replace(/[^A-Za-z0-9_]/g, "") || "net";
    net = base;
    for (let i = 2; existing.has(net.toLowerCase()); i++) net = `${base}${i}`;
  }
  const before = pinNetMap(c);
  const next = addLabel(addLabel(c, a, net), b, net);
  const after = pinNetMap(next);
  const ka = `${a.part.id}:${a.index}`;
  const kb = `${b.part.id}:${b.index}`;
  if (after.get(ka) !== after.get(kb)) fail("Could not connect those pins.");
  const allowed = new Set([before.get(ka), before.get(kb)]);
  for (const [k, n] of after) if (before.has(k) && !allowed.has(before.get(k)) && (n === after.get(ka))) fail("Could not connect those pins without touching other connections.");
  return next;
}

/**
 * Join two pins' nets: a checked wire to the pin itself if possible, else to the nearest free point
 * on its net, and as a last resort a pair of matching net labels.
 */
function connectPins(c: Circuit, a: PinAt, b: PinAt): Circuit {
  const bKey = `${b.part.id}:${b.index}`;
  const aKey = `${a.part.id}:${a.index}`;
  let first: unknown;
  for (const [from, to, key] of [
    [a, b, bKey],
    [b, a, aKey],
  ] as const) {
    for (const target of netTargets(c, to, from.pos).slice(0, 16)) {
      try {
        return addCheckedWire(c, from, target, key);
      } catch (e) {
        first ??= e;
      }
    }
  }
  try {
    return connectWithLabels(c, a, b);
  } catch {
    throw first;
  }
}

/** Ground symbol below a pin, wired to it. */
function addGround(c: Circuit, pin: PinAt): Circuit {
  const box = partBox(pin.part);
  const ownerBelow = pin.pos.y >= box.y2 - 1;
  const base = { x: pin.pos.x, y: snap(ownerBelow ? pin.pos.y + 30 : box.y2 + 30) };
  const tries: Pt[] = [base, { x: base.x, y: base.y + 30 }, { x: base.x + 30, y: base.y }, { x: base.x - 30, y: base.y }, { x: base.x, y: base.y + 60 }];
  let lastErr: unknown;
  for (const at of tries) {
    const g: PartInstance = { id: uid("p"), type: "ground", name: nextName(c, "ground"), x: at.x, y: at.y, rot: 0, mirror: false, params: {} };
    if (c.parts.some((p) => overlaps(partBox(g), partBox(p), 0))) continue;
    const withG = { ...c, parts: [...c.parts, g] };
    try {
      return addCheckedWire(withG, pin, toWorld(getDef("ground").pins[0], g), `${g.id}:0`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new ToolError(`No room for a ground symbol near ${pin.part.name}. Run tidy_layout, then try again.`);
}

/** Wires that end on one of these points. */
const wiresAt = (c: Circuit, pts: Pt[]) => c.wires.filter((w) => pts.some((p) => samePoint(w.points[0], p) || samePoint(w.points[w.points.length - 1], p)));

// ---------- describing the circuit ----------

/** The user's components: the library's newest versions, plus versions this circuit uses. */
export function listComponents(c: Circuit): string {
  const types = new Set([...useComponents.getState().list.map(componentType), ...Object.keys(collectComponents(c) ?? {})]);
  const lines: string[] = [];
  for (const type of types) {
    const d = userDef(type);
    if (!d) continue;
    const params = d.params.map((p) => `${p.key}=${p.default}`).join(", ");
    lines.push(`- ${type}: ${d.title}. ${d.description} Pins: ${d.pins.map((p) => p.name).join(", ")}.${params ? ` Params: ${params}.` : ""}`);
  }
  return lines.length ? `The user's components (use the type with add_part):\n${lines.join("\n")}` : "The user has no components yet.";
}

export function describeCircuit(c: Circuit): string {
  if (!c.parts.length) return `Title: ${c.title}\nThe board is empty.`;
  const nets = extractNets(c);
  const members = new Map<string, string[]>();
  const lines = [`Title: ${c.title}`, `Parts (${c.parts.length}):`];
  for (const p of c.parts) {
    const def = getDef(p.type);
    const pn = nets.pinNets.get(p.id) ?? [];
    def.pins.forEach((pin, i) => {
      const n = pn[i];
      if (n) members.set(n, [...(members.get(n) ?? []), `${p.name}.${pin.name}`]);
    });
    const params = Object.entries(p.params)
      .filter(([, v]) => v !== "")
      .map(([k, v]) => `${k}=${k === "code" && p.type === ESP32 ? JSON.stringify(v) : v}`)
      .join(" ");
    lines.push(`- ${p.name}: ${p.type}${isUserType(p.type) ? ` (the user's component "${def.title}")` : ""}${params ? ` ${params}` : ""} | pins ${def.pins.map((pin, i) => `${pin.name}→${pn[i] === "0" ? "GND" : (pn[i] ?? "?")}`).join(", ")}`);
  }
  const open: string[] = [];
  lines.push("Nets:");
  for (const [n, list] of members) {
    if (list.length === 1 && nets.dangling.has(n)) open.push(list[0]);
    lines.push(`- ${n === "0" ? "GND (0)" : n}: ${list.join(", ")}`);
  }
  if (open.length) lines.push(`Unconnected pins: ${open.join(", ")}`);
  lines.push(`Analysis: ${analysisText(c)}`);
  const layouts = [c.perfboard && "perfboard", c.breadboard && "breadboard"].filter(Boolean);
  if (layouts.length) lines.push(`Saved layouts: ${layouts.join(", ")} (see read_board)`);
  return lines.join("\n");
}

function analysisText(c: Circuit): string {
  const temp = c.analysis.temp?.trim();
  return `${kindText(c)}${temp ? `, at ${temp} °C` : ""}`;
}

function kindText(c: Circuit): string {
  const a = c.analysis;
  if (a.kind === "tran") return `tran step=${a.tran.step} stop=${a.tran.stop} start=${a.tran.start}`;
  if (a.kind === "ac") return `ac ${a.ac.sweep} points=${a.ac.points} fstart=${a.ac.fstart} fstop=${a.ac.fstop}`;
  if (a.kind === "dc") return `dc source=${a.dc.source || "(none)"} start=${a.dc.start} stop=${a.dc.stop} step=${a.dc.step}`;
  return "op (DC operating point)";
}

const pinList = (p: PartInstance) =>
  getDef(p.type)
    .pins.map((pin, i) => `${p.name}.${pin.name} (or ${p.name}.${i + 1})`)
    .join(", ");

// ---------- layout ----------

const SINGLE_PIN = new Set(["ground", "label", "vprobe"]);

/**
 * Lay the circuit out again from its connections: parts in columns by distance from the sources,
 * a ground symbol under every grounded pin, probes and labels next to their net, then every net
 * re-wired. If the new wiring doesn't reproduce exactly the same connections, the old layout is kept.
 */
export function tidy(c: Circuit, why?: (reason: string) => void, join?: [PinAt, PinAt]): Circuit {
  const netOf = netLookup(c, join);
  const main = c.parts.filter((p) => !SINGLE_PIN.has(p.type));
  const singles = c.parts.filter((p) => p.type === "label" || p.type === "vprobe");

  // supply rails (a DC source's other terminal when one end is grounded) are left out of the
  // column ordering like ground: nearly everything touches them
  const rails = new Set<string>(["0"]);
  for (const p of main) {
    if (!["vdc", "battery"].includes(p.type)) continue;
    const a = netOf(p, 0);
    const b = netOf(p, 1);
    if (a && b === "0") rails.add(a);
    if (b && a === "0") rails.add(b);
  }
  const byNet = new Map<string, PartInstance[]>();
  for (const p of main)
    getDef(p.type).pins.forEach((_, i) => {
      const n = netOf(p, i);
      if (n && !rails.has(n)) byNet.set(n, [...(byNet.get(n) ?? []), p]);
    });
  const neighbours = (p: PartInstance) => {
    const out = new Set<PartInstance>();
    getDef(p.type).pins.forEach((_, i) => {
      const n = netOf(p, i);
      if (n && !rails.has(n)) for (const o of byNet.get(n) ?? []) if (o.id !== p.id) out.add(o);
    });
    return [...out];
  };
  // columns: distance from the sources (all sources start together in column 0)
  const col = new Map<string, number>();
  const bfs = (starts: PartInstance[], c0: number) => {
    const q = [...starts];
    for (const s0 of starts) col.set(s0.id, c0);
    while (q.length) {
      const p = q.shift()!;
      for (const o of neighbours(p))
        if (!col.has(o.id)) {
          col.set(o.id, col.get(p.id)! + 1);
          q.push(o);
        }
    }
  };
  const sources = main.filter((p) => getDef(p.type).category === "Sources");
  bfs(sources, 0);
  // parts reached only through rails (pull-ups, supply decoupling...) go next to what they touch
  for (const p of main) if (!col.has(p.id)) bfs([p], Math.max(0, ...[...col.values()].map((v) => v + 1)));
  // rows: order each column by the average row of its neighbours in earlier columns (fewer crossings)
  const columns = new Map<number, PartInstance[]>();
  for (const p of main) columns.set(col.get(p.id)!, [...(columns.get(col.get(p.id)!) ?? []), p]);
  const rowOf = new Map<string, number>();
  for (const k of [...columns.keys()].sort((a, b) => a - b)) {
    const list = columns.get(k)!;
    const score = (p: PartInstance) => {
      const prev = neighbours(p).filter((o) => rowOf.has(o.id));
      return prev.length ? prev.reduce((s0, o) => s0 + rowOf.get(o.id)!, 0) / prev.length : list.indexOf(p);
    };
    list.sort((a, b) => score(a) - score(b)).forEach((p, i) => rowOf.set(p.id, i));
  }

  const placed: PartInstance[] = main.map((p) => {
    const k = col.get(p.id)!;
    const row = rowOf.get(p.id)!;
    const def = getDef(p.type);
    let rot = p.rot;
    // a two-pin part with one end grounded stands upright, grounded end down
    if (def.pins.length === 2 && def.pins[0].y === def.pins[1].y) {
      const g0 = netOf(p, 0) === "0";
      const g1 = netOf(p, 1) === "0";
      rot = g0 !== g1 ? (g1 ? 1 : 3) : 0;
    }
    return { ...p, x: 160 + k * 200, y: 160 + row * 160, rot, mirror: false };
  });

  let out: Circuit = { ...c, parts: placed, wires: [] };

  // net members (pins to wire together), and grounded pins
  const memberPins = new Map<string, PinAt[]>();
  const grounded: PinAt[] = [];
  for (const p of placed)
    getDef(p.type).pins.forEach((pin, i) => {
      const n = netOf(c.parts.find((o) => o.id === p.id)!, i);
      if (!n) return;
      const at: PinAt = { part: p, index: i, pos: toWorld(pin, p) };
      if (n === "0") grounded.push(at);
      else memberPins.set(n, [...(memberPins.get(n) ?? []), at]);
    });

  // probes and labels: next to the first pin of their net
  const offset = new Map<string, number>();
  for (const s of singles) {
    const n = netOf(s, 0);
    const anchor = n ? memberPins.get(n)?.[0] : undefined;
    let at: Pt;
    if (anchor) {
      const k = offset.get(n!) ?? 0;
      offset.set(n!, k + 1);
      const box = partBox(anchor.part);
      at = { x: snap(anchor.pos.x + 30 * k), y: snap(box.y1 - 30) };
      const probe = { ...s, x: at.x, y: at.y, rot: 0 as Rot, mirror: false };
      if (out.parts.some((o) => overlaps(partBox(probe), partBox(o), 5))) at = freeSpot(out, probe, at);
    } else at = freeSpot(out, s);
    const moved = { ...s, x: at.x, y: at.y, rot: 0 as Rot, mirror: false };
    out = { ...out, parts: [...out.parts, moved] };
    if (n) memberPins.set(n, [...(memberPins.get(n) ?? []), { part: moved, index: 0, pos: toWorld(getDef(moved.type).pins[0], moved) }]);
  }

  let step = "";
  try {
    for (const g of grounded) {
      step = `grounding ${g.part.name}.${getDef(g.part.type).pins[g.index].name}`;
      out = addGround(out, g);
    }
    // shorter nets first; within a net, connect pins along a minimum spanning tree
    const list = [...memberPins.values()].filter((m) => m.length > 1).sort((a, b) => span(a) - span(b));
    for (const m of list)
      for (const [a, b] of mst(m)) {
        step = `wiring ${a.part.name}.${getDef(a.part.type).pins[a.index].name} to ${b.part.name}.${getDef(b.part.type).pins[b.index].name}`;
        out = connectPins(out, a, b);
      }
  } catch {
    why?.(`it could not route a wire while ${step}`);
    return c;
  }
  if (!sameConnections(c, out, join)) {
    why?.("the new wiring would have changed connections");
    return c;
  }
  return out;
}

const span = (m: PinAt[]) => Math.max(...m.map((p) => p.pos.x)) - Math.min(...m.map((p) => p.pos.x)) + Math.max(...m.map((p) => p.pos.y)) - Math.min(...m.map((p) => p.pos.y));

function mst(m: PinAt[]): [PinAt, PinAt][] {
  const inTree = [m[0]];
  const rest = m.slice(1);
  const edges: [PinAt, PinAt][] = [];
  const d = (a: PinAt, b: PinAt) => Math.abs(a.pos.x - b.pos.x) + Math.abs(a.pos.y - b.pos.y);
  while (rest.length) {
    let best: [number, number, number] = [Infinity, 0, 0];
    inTree.forEach((a, i) => rest.forEach((b, j) => d(a, b) < best[0] && (best = [d(a, b), i, j])));
    edges.push([inTree[best[1]], rest[best[2]]]);
    inTree.push(rest.splice(best[2], 1)[0]);
  }
  return edges;
}

/** Each pin's net, optionally with two pins' nets joined (ground wins, so joining to ground grounds the net). */
function netLookup(c: Circuit, join?: [PinAt, PinAt]) {
  const nets = extractNets(c);
  const raw = (id: string, i: number) => nets.pinNets.get(id)?.[i];
  let from: string | undefined;
  let to: string | undefined;
  if (join) {
    const x = raw(join[0].part.id, join[0].index);
    const y = join[1].part.type === "ground" && join[1].part.id === "#GND" ? "0" : raw(join[1].part.id, join[1].index);
    [from, to] = y === "0" ? [x, y] : [y, x];
  }
  return (p: PartInstance | { id: string }, i: number) => {
    const n = raw(p.id, i);
    return n !== undefined && n === from ? to : n;
  };
}

/** True when b groups the pins of a's (non-ground) parts into the same nets as a (with `join` applied). */
function sameConnections(a: Circuit, b: Circuit, join?: [PinAt, PinAt]): boolean {
  const lookup = netLookup(a, join);
  const na = new Map<string, string>();
  for (const p of a.parts) getDef(p.type).pins.forEach((_, i) => {
    const n = lookup(p, i);
    if (n !== undefined) na.set(`${p.id}:${i}`, n);
  });
  const nb = pinNetMap(b);
  const keep = (c: Circuit) => new Set(c.parts.filter((p) => p.type !== "ground").map((p) => p.id));
  const ids = keep(a);
  const map = new Map<string, string>();
  const back = new Map<string, string>();
  for (const [k, n] of na) {
    if (!ids.has(k.split(":")[0])) continue;
    const m = nb.get(k);
    if (m === undefined) return false;
    if ((n === "0") !== (m === "0")) return false;
    if (map.has(n) && map.get(n) !== m) return false;
    if (back.has(m) && back.get(m) !== n) return false;
    map.set(n, m);
    back.set(m, n);
  }
  return true;
}

// ---------- simulation summary ----------

const internal = (name: string) => /_|#|sweep/.test(name);

export function summarize(r: SimResult, c: Circuit): string {
  if (!r.ok) return `The simulation failed:\n${r.errors.slice(0, 8).join("\n")}`;
  const nl = generateNetlist(c);
  const probeLabel = new Map(nl.probes.map((p) => [p.vector.toLowerCase(), p.label]));
  const names = new Map<string, string>();
  for (const [id, spice] of nl.spiceNames) {
    const p = c.parts.find((x) => x.id === id);
    if (p) names.set(spice.toLowerCase(), p.name);
  }
  // name signals the way the user sees them: probe names, and the current through a named part
  const label = (v: string) => {
    const lc = v.toLowerCase();
    const probe = probeLabel.get(lc);
    if (probe) return `${probe} (probe, ${v})`;
    const m = /^i\(@?([^[)]+)/.exec(lc);
    const part = m ? names.get(m[1]) : undefined;
    return part ? `I(${part}) (${v})` : v;
  };
  const unit = (type: string) => (type === "voltage" ? "V" : type === "current" ? "A" : "");
  const vecs = r.vectors.filter((v) => !internal(v.name)).slice(0, 30);
  const out: string[] = [];
  if (r.warnings.length) out.push(`Warnings: ${r.warnings.slice(0, 4).join(" | ")}`);
  if (r.stoppedAt !== undefined) out.push(`The run stopped early at ${eng(r.stoppedAt, "s")}.`);
  if (r.kind === "op") {
    out.push("DC operating point:");
    for (const v of vecs) out.push(`${label(v.name)} = ${eng(v.re[0], unit(v.type))}`);
  } else if (r.kind === "ac" && r.x) {
    const f = r.x.re;
    out.push(`AC sweep ${eng(f[0], "Hz")} to ${eng(f[f.length - 1], "Hz")}:`);
    for (const v of r.vectors.filter((v) => isLoopGain(v.name)))
      out.push(`${label(v.name)}: ${loopMeasures(f, v.re.map((re, i) => 20 * Math.log10(Math.hypot(re, v.im?.[i] ?? 0) || 1e-300)), phaseDeg(v)).map(([k, x]) => `${k} ${x}`).join("; ")}`);
    for (const v of vecs.filter((v) => v.type === "voltage")) {
      const db = v.re.map((re, i) => 20 * Math.log10(Math.hypot(re, v.im?.[i] ?? 0) || 1e-300));
      const peak = Math.max(...db);
      const at = db.indexOf(peak);
      const cross = (from: number, dir: 1 | -1) => {
        for (let i = from; i >= 0 && i < db.length; i += dir) if (db[i] < peak - 3) return f[i];
        return null;
      };
      const hi = cross(at, 1);
      const lo = cross(at, -1);
      const ph = (i: number) => (Math.atan2(v.im?.[i] ?? 0, v.re[i]) * 180) / Math.PI;
      out.push(
        `${label(v.name)}: ${db[0].toFixed(1)} dB at ${eng(f[0], "Hz")}, peak ${peak.toFixed(1)} dB at ${eng(f[at], "Hz")}, ${db[db.length - 1].toFixed(1)} dB at ${eng(f[f.length - 1], "Hz")}` +
          `${lo ? `, -3 dB below ${eng(lo, "Hz")}` : ""}${hi ? `, -3 dB above ${eng(hi, "Hz")}` : ""}; phase ${ph(0).toFixed(0)}° → ${ph(f.length - 1).toFixed(0)}°`,
      );
    }
  } else if (r.x) {
    const xs = r.x.re;
    const xu = r.kind === "tran" ? "s" : "";
    out.push(`${r.kind === "tran" ? "Transient" : "DC sweep"} from ${eng(xs[0], xu)} to ${eng(xs[xs.length - 1], xu)} (${r.points} points), per signal: start, min, max, final, average:`);
    for (const v of vecs) {
      const u = unit(v.type);
      const ys = v.re;
      const avg = ys.reduce((s, y) => s + y, 0) / ys.length;
      out.push(`${label(v.name)}: ${eng(ys[0], u)}, ${eng(Math.min(...ys), u)}, ${eng(Math.max(...ys), u)}, ${eng(ys[ys.length - 1], u)}, ${eng(avg, u)}`);
    }
  }
  if (r.vectors.length > vecs.length) out.push(`(${r.vectors.length - vecs.length} more internal or extra signals not shown)`);
  return out.join("\n");
}

// ---------- running a tool ----------

export async function runTool(name: string, input: unknown, env: ToolEnv): Promise<ToolResult> {
  const bad = validateInput(name, input);
  if (bad) return { content: bad, isError: true };
  const a = input as Record<string, unknown>;
  try {
    return { content: await run(name, a, env) };
  } catch (e) {
    if (e instanceof ToolError) return { content: e.message, isError: true };
    return { content: `The tool failed: ${(e as Error).message}`, isError: true };
  }
}

async function run(name: string, a: Record<string, unknown>, env: ToolEnv): Promise<string> {
  const c = env.circuit();
  const layout = runBoardTool(
    name,
    a,
    c,
    (next) => {
      env.update(next);
      env.showBoard?.(a.board === "breadboard" ? "bread" : "perf");
    },
    fail,
  );
  if (layout !== null) return layout;
  switch (name) {
    case "get_circuit":
      return describeCircuit(c);

    case "list_components":
      return listComponents(c);

    case "new_circuit": {
      env.update({ ...emptyCircuit(), title: String(a.title).slice(0, 120) });
      env.autoLayout = true;
      return `Started an empty circuit "${a.title}".`;
    }

    case "add_part": {
      const type = String(a.type);
      const def = PART_MAP[type] ?? (isUserType(type) ? userDef(type) : undefined) ?? fail(`Unknown part type "${type}". Use a type from the parts list, or from list_components for the user's own components.`);
      if (type === ESP32 && boardOf(c)) fail("A circuit can have one programmable board, and this one has it already.");
      const params = { ...defaultParams(def) };
      for (const [k, v] of Object.entries((a.params as Record<string, string>) ?? {})) {
        const q = def.params.find((p) => p.key === k) ?? fail(`${type} has no parameter "${k}". Its parameters: ${def.params.map((p) => p.key).join(", ") || "none"}.`);
        const options = q.options && modelOptions(type, k, q.options, c.analysis.extra);
        if (options && !options.some((o) => o.value === v)) fail(`${type}.${k} must be one of ${options.map((o) => o.value).join(", ")}.`);
        if (q.kind === "code" && codeSize(String(v)) > MAX_CODE) fail(`The program is too long: ${MAX_CODE / 1024} KB at most.`);
        params[k] = String(v);
      }
      const wanted = typeof a.name === "string" ? a.name.trim() : "";
      if (wanted && c.parts.some((p) => p.name.toLowerCase() === wanted.toLowerCase())) fail(`A part named "${wanted}" already exists.`);
      const part: PartInstance = { id: uid("p"), type, name: wanted || nextName(c, type), x: 0, y: 0, rot: ROT[Number(a.rotation ?? 0)] ?? 0, mirror: false, params };
      const at = typeof a.x === "number" && typeof a.y === "number" ? { x: snap(a.x), y: snap(a.y) } : freeSpot(c, part);
      Object.assign(part, at);
      env.update({ ...c, parts: [...c.parts, part] });
      return `Added ${part.name} (${type}). Pins: ${pinList(part)}.`;
    }

    case "connect": {
      const from = resolvePin(c, String(a.from));
      const to = String(a.to).trim();
      const nets = pinNetMap(c);
      if (/^(gnd|ground|0)$/i.test(to)) {
        if (nets.get(`${from.part.id}:${from.index}`) === "0") return `${a.from} is already grounded.`;
        const gnd: PinAt = { part: { id: "#GND", type: "ground", name: "GND", x: 0, y: 0, rot: 0, mirror: false, params: {} }, index: 0, pos: { x: 0, y: 0 } };
        const laid = env.autoLayout ? tidy(c, undefined, [from, gnd]) : c;
        env.update(laid !== c ? laid : addGround(c, from));
        return `Connected ${a.from} to ground.`;
      }
      const b = resolvePin(c, to);
      if (b.part.id === from.part.id && b.index === from.index) fail("That is the same pin.");
      if (nets.get(`${from.part.id}:${from.index}`) === nets.get(`${b.part.id}:${b.index}`)) return `${a.from} and ${to} are already connected.`;
      const laid = env.autoLayout ? tidy(c, undefined, [from, b]) : c;
      env.update(laid !== c ? laid : connectPins(c, from, b));
      return `Connected ${a.from} to ${to}.`;
    }

    case "disconnect": {
      const p = resolvePin(c, String(a.pin));
      const gone = new Set(wiresAt(c, [p.pos]).map((w) => w.id));
      if (!gone.size) return `No wires end at ${a.pin}.`;
      env.update({ ...c, wires: c.wires.filter((w) => !gone.has(w.id)) });
      return `Removed ${gone.size} wire${gone.size === 1 ? "" : "s"} from ${a.pin}.`;
    }

    case "set_params": {
      const part = findPart(c, String(a.part));
      const def = getDef(part.type);
      const params = { ...part.params };
      for (const [k, v] of Object.entries((a.params as Record<string, string>) ?? {})) {
        const q = def.params.find((p) => p.key === k) ?? fail(`${part.type} has no parameter "${k}". Its parameters: ${def.params.map((p) => p.key).join(", ") || "none"}.`);
        const options = q.options && modelOptions(part.type, k, q.options, c.analysis.extra);
        if (options && !options.some((o) => o.value === v)) fail(`${part.type}.${k} must be one of ${options.map((o) => o.value).join(", ")}.`);
        if (q.kind === "code" && codeSize(String(v)) > MAX_CODE) fail(`The program is too long: ${MAX_CODE / 1024} KB at most.`);
        params[k] = String(v);
      }
      const rename = typeof a.name === "string" ? a.name.trim() : "";
      if (rename && rename.toLowerCase() !== part.name.toLowerCase() && c.parts.some((p) => p.name.toLowerCase() === rename.toLowerCase())) fail(`A part named "${rename}" already exists.`);
      env.update({ ...c, parts: c.parts.map((p) => (p.id === part.id ? { ...p, params, name: rename || p.name } : p)) });
      return `Updated ${rename || part.name}: ${Object.entries((a.params as Record<string, string>) ?? {}).map(([k, v]) => `${k}=${v}`).join(", ") || "renamed"}.`;
    }

    case "remove_part": {
      const part = findPart(c, String(a.part));
      const pins = getDef(part.type).pins.map((pin) => toWorld(pin, part));
      const gone = new Set(wiresAt(c, pins).map((w) => w.id));
      env.update({ ...c, parts: c.parts.filter((p) => p.id !== part.id), wires: c.wires.filter((w) => !gone.has(w.id)) });
      return `Removed ${part.name} and ${gone.size} wire${gone.size === 1 ? "" : "s"}.`;
    }

    case "set_analysis": {
      const kind = a.kind as AnalysisKind;
      const an = structuredClone(c.analysis);
      an.kind = kind;
      // "ac" asks for the response
      if (an.noise) an.noise.on = false;
      const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : undefined);
      if (kind === "tran") an.tran = { step: s("step") ?? an.tran.step, stop: s("stop") ?? an.tran.stop, start: s("start") ?? an.tran.start };
      if (kind === "ac") an.ac = { sweep: (s("sweep") as "dec" | "oct" | "lin") ?? an.ac.sweep, points: s("points") ?? an.ac.points, fstart: s("fstart") ?? an.ac.fstart, fstop: s("fstop") ?? an.ac.fstop };
      if (kind === "dc") {
        const src = s("source");
        if (src) findPart(c, src);
        an.dc = { source: src ?? an.dc.source, start: s("dc_start") ?? an.dc.start, stop: s("dc_stop") ?? an.dc.stop, step: s("dc_step") ?? an.dc.step };
      }
      const temp = s("temp");
      if (temp !== undefined) an.temp = temp.trim().slice(0, 40) || undefined;
      const dir = s("directives");
      if (dir !== undefined) {
        if (/^\s*\.(control|endc|include|inc|lib|end)\b/im.test(dir)) fail("Directives can't contain .control, .include, .lib or .end.");
        an.extra = dir.slice(0, 2000);
      }
      const next = { ...c, analysis: an };
      env.update(next);
      return `Analysis set: ${analysisText(next)}.`;
    }

    case "run_simulation": {
      const opts = { analysis: "main", saveCurrents: true } as const;
      const nl = generateNetlist(c, opts);
      if (nl.errors.length) fail(`The circuit can't be simulated yet: ${nl.errors.join(" ")}`);
      const r = await withLoopGains(await withStart(await env.simulate(nl.text), nl, c, opts, env.simulate), nl, env.simulate);
      return r.started ? `${summarize(r, c)}\n(${r.started})` : summarize(r, c);
    }

    case "run_noise": {
      if (c.analysis.kind !== "ac") fail("Noise is worked out over the frequencies of an ac analysis: choose one with set_analysis (kind ac) first.");
      const nl = generateNetlist(c, { analysis: "main", saveCurrents: true, noise: { out: String(a.output ?? ""), source: String(a.source ?? ""), ref: String(a.reference ?? "") } });
      if (nl.errors.length) fail(`The noise can't be worked out yet: ${nl.errors.join(" ")}`);
      for (const [want, got] of [[String(a.output ?? ""), nl.noise?.out.split(" − ")[0]], [String(a.source ?? ""), nl.noise?.source]]) if (want && want.toLowerCase() !== got?.toLowerCase()) fail(`There is no "${want}" to use here. Did you mean ${got}?`);
      const r = withNoise(await env.simulate(nl.text), nl, c);
      if (!r.ok) return `The simulation failed:\n${r.errors.slice(0, 8).join("\n")}`;
      const s = noiseSummary(r, c);
      if (!s || !nl.noise) return fail("The noise run gave no result.");
      const quiet = quietParts(c);
      return [
        `Noise at ${nl.noise.out}, ${eng(s.band[0], "Hz")} to ${eng(s.band[1], "Hz")}: ${eng(s.rms, "V")} RMS in total.`,
        `Density at ${eng(s.at, "Hz")}: ${eng(s.outAt, "V")}/√Hz at the output${s.inAt === null ? "" : s.cutOff ? ` (${nl.noise.source} does not reach the output, so nothing can be referred to it)` : `, ${eng(s.inAt, nl.noise.current ? "A" : "V")}/√Hz referred to ${nl.noise.source}`}.`,
        `Share of the noise power: ${s.parts.slice(0, 8).map((p) => `${p.name} ${(p.share * 100).toFixed(1)} %`).join(", ") || "no part makes noise"}.`,
        ...(quiet.length ? [`Ideal parts that add no noise here, unlike real ones: ${quiet.join(", ")}.`] : []),
      ].join("\n");
    }

    case "tidy_layout": {
      if (!c.parts.length) return "The board is empty.";
      let reason = "";
      const next = tidy(c, (r) => (reason = r));
      if (next === c) fail(`The automatic layout was not applied (${reason}), so the circuit was left as it is. You can still connect parts; connect finds another point on the same net when a pin is crowded.`);
      env.update(next);
      return "Re-arranged the schematic and redrew the wires. All connections are unchanged.";
    }
  }
  return fail(`Unknown tool "${name}".`);
}

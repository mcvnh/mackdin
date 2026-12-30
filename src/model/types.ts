export const GRID = 10;

export interface Pt {
  x: number;
  y: number;
}

export type Rot = 0 | 1 | 2 | 3;

export interface PartInstance {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  rot: Rot;
  mirror: boolean;
  params: Record<string, string>;
}

export interface Wire {
  id: string;
  points: Pt[];
}

/**
 * Parts and wires that are selected, moved, copied and deleted as one. Flat: grouping groups
 * merges them. Every member is in at most one group, and a group has at least two members.
 */
export interface Group {
  id: string;
  /** shown on the board above the group, e.g. "Power supply" */
  name?: string;
  parts: string[];
  wires: string[];
}

export type AnalysisKind = "op" | "dc" | "ac" | "tran";

export interface AnalysisConfig {
  kind: AnalysisKind;
  tran: { step: string; stop: string; start: string };
  ac: { sweep: "dec" | "oct" | "lin"; points: string; fstart: string; fstop: string };
  dc: { source: string; start: string; stop: string; step: string };
  extra: string;
  /** ambient temperature in °C, for every run; absent or empty is SPICE's usual 27 °C */
  temp?: string;
  /** rerun the analysis for each of several values of one part parameter */
  /**
   * Run once per value of a part parameter; `more` adds further parameters, and every combination
   * runs (line voltage × load × temperature: a corner sweep).
   */
  sweep?: { on: boolean; part: string; param: string; values: string; more?: { part: string; param: string; values: string }[] };
  /** with `on`, the AC analysis works out noise instead; absent until it is used */
  noise?: NoiseSettings;
  /** runs with every part off its value; absent until it is used */
  tol?: ToleranceSettings;
}

/** A net or a source is kept by the name it is shown by; '' chooses the likeliest. */
export interface NoiseSettings {
  on: boolean;
  out: string;
  source: string;
  /** a second net: noise is that of the voltage between the two. Absent or '' is ground. */
  ref?: string;
}

export interface ToleranceSettings {
  on: boolean;
  /** ± per cent, as typed; empty or 0 holds that kind of part at its value */
  R: string;
  C: string;
  L: string;
  V: string;
  runs: string;
  /** every value in the range as likely, or a bell curve with the tolerance at 3 σ, cut off there */
  spread: "uniform" | "normal";
}

/** The settings of a circuit that has none of its own. */
export const NO_NOISE: NoiseSettings = { on: false, out: "", source: "" };
export const DEFAULT_TOLERANCE: ToleranceSettings = { on: false, R: "5", C: "10", L: "20", V: "0", runs: "100", spread: "uniform" };
export const noiseOf = (c: Pick<Circuit, "analysis">): NoiseSettings => c.analysis.noise ?? NO_NOISE;
export const toleranceOf = (c: Pick<Circuit, "analysis">): ToleranceSettings => c.analysis.tol ?? DEFAULT_TOLERANCE;

/** Longest circuit notes kept, in characters. */
export const NOTES_MAX = 5000;
/** Longest custom netlist kept, in characters. */
export const NETLIST_MAX = 200_000;

export interface Circuit {
  title: string;
  /** The author's description of the circuit: what it does and how to use it (plain text, paragraphs split by blank lines). */
  notes?: string;
  parts: PartInstance[];
  wires: Wire[];
  /** groups of parts and wires (see Group); absent when there are none */
  groups?: Group[];
  analysis: AnalysisConfig;
  /**
   * Definitions of the user-made components this circuit uses, keyed by part type
   * ("user:<id>:<rev>"), so a file or share link always opens anywhere.
   */
  components?: Record<string, ComponentDef>;
  /** When this circuit is the inside of a component in the user's library: that component's id. */
  makes?: string;
  /** The user's own SPICE netlist (Netlist tab, Custom); absent until its text differs from the drawing's. Runs only when chosen. */
  netlist?: string;
  /** how the circuit is laid out on a perfboard; absent until someone opens the board view */
  perfboard?: Perfboard;
  /** the same on a solderless breadboard */
  breadboard?: Perfboard;
}

/** Where a part sits on a perfboard: the hole its first pad is in, and its quarter turns clockwise. */
export interface BoardPlace {
  x: number;
  y: number;
  rot: Rot;
  /** holes from lead to lead, for a two-lead part whose leads were bent to another spacing */
  span?: number;
}

/**
 * A connection the user (or the router) made on a perfboard. A trace is solder or bare wire on the
 * underside: it runs from hole to hole and joins every hole it passes. A jumper is an insulated wire on
 * the component side: it joins its two ends only.
 */
export interface BoardLink {
  id: string;
  kind: "trace" | "jumper";
  points: Pt[];
  /** made by "Route the rest", which may take it away again */
  auto?: true;
  /** a jumper's insulation, if the user chose it; otherwise it goes by the net */
  color?: WireColor;
}

export type WireColor = "red" | "black" | "blue" | "green" | "yellow" | "orange" | "white" | "brown";

/**
 * A layout on a perfboard, with one copper pad per hole, or on a breadboard, whose holes are joined in
 * strips (src/perfboard/layout.ts). All positions are holes, 2.54 mm apart, from the top left.
 */
export interface Perfboard {
  kind?: "bread";
  cols: number;
  rows: number;
  /** by the path of part ids: "/p1", or "/x1/p3" for a part inside a component */
  places: Record<string, BoardPlace>;
  links: BoardLink[];
}

export type PortSide = "left" | "right" | "top" | "bottom";

/**
 * A component the user made from a circuit. Pure data: it becomes a SPICE subcircuit generated
 * by the app, so opening someone's circuit never runs their code. (A programmable board's code runs only
 * when the reader presses Run code, in a sandbox: src/board/client.ts.)
 */
export interface ComponentDef {
  /** stable across versions */
  id: string;
  /** version: every change makes a new one, so placed copies never change underneath a circuit */
  rev: number;
  name: string;
  /** letters for instance names (U → U1, U2) */
  prefix: string;
  description: string;
  /** outside connections, in pin order: each is a Component pin part in the circuit */
  ports: { name: string; side: PortSide; /** imported models: the model's node this pin connects to */ node?: string }[];
  /** values used as {key} inside the circuit */
  params: { key: string; default: string }[];
  /** the inside (its own `components` hold the components it uses); empty for an imported SPICE model */
  circuit: Circuit;
  /** an imported SPICE model instead of a drawn inside: one .subckt block (plus any .model lines) */
  spice?: string;
  /** how the symbol is drawn (the symbol editor); defaults give a plain box with pin names */
  symbol?: SymbolStyle;
  updated: number;
}

export interface SymbolStyle {
  /** nmos, pmos: a MOSFET's symbol, for three pins named D, G and S (a box otherwise) */
  shape?: "box" | "triangle" | "nmos" | "pmos";
  /** extra width and height, in 20 px grid steps */
  w?: number;
  h?: number;
  /** show pin names inside the body (default true) */
  pinNames?: boolean;
  /** text in the middle instead of the component's name ("" for none) */
  label?: string;
}

export const defaultAnalysis = (): AnalysisConfig => ({
  kind: "tran",
  tran: { step: "10u", stop: "10m", start: "0" },
  ac: { sweep: "dec", points: "50", fstart: "1", fstop: "1Meg" },
  dc: { source: "", start: "0", stop: "5", step: "0.05" },
  extra: "",
});

export const emptyCircuit = (): Circuit => ({
  title: "Untitled circuit",
  parts: [],
  wires: [],
  analysis: defaultAnalysis(),
});

let counter = 0;
export const uid = (p = "id") =>
  `${p}_${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const snap = (v: number) => Math.round(v / GRID) * GRID;
export const key = (p: Pt) => `${p.x},${p.y}`;
export const eq = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;

/** Transform a local symbol point into world coords: mirror (x), then rotate clockwise in 90° steps, then translate. */
export function toWorld(p: Pt, part: Pick<PartInstance, "x" | "y" | "rot" | "mirror">): Pt {
  let x = part.mirror ? -p.x : p.x;
  let y = p.y;
  for (let i = 0; i < part.rot; i++) [x, y] = [-y, x];
  return { x: x + part.x + 0, y: y + part.y + 0 };
}

/** The other way: where a point on the board is in a part's own coordinates. */
export function toLocal(part: Pick<PartInstance, "x" | "y" | "rot" | "mirror">, w: Pt): Pt {
  let [x, y] = [w.x - part.x, w.y - part.y];
  for (let i = 0; i < part.rot; i++) [x, y] = [y, -x];
  return { x: part.mirror ? -x : x, y };
}

/** True if point p lies on the axis-aligned segment a-b (endpoints included). */
export function onSegment(p: Pt, a: Pt, b: Pt): boolean {
  if (a.x === b.x) return p.x === a.x && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
  if (a.y === b.y) return p.y === a.y && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x);
  return false;
}

/** Remove duplicate consecutive points and collinear middle points. */
export function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    if (out.length && eq(out[out.length - 1], p)) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2];
      const b = out[out.length - 1];
      if ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) {
        out[out.length - 1] = p;
        continue;
      }
    }
    out.push(p);
  }
  return out;
}

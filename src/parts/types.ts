import type { PartInstance, Pt } from "../model/types";
import type { OwnModel } from "./ownModels";

export interface ParamDef {
  key: string;
  label: string;
  default: string;
  unit?: string;
  /** code: a program, edited in the Code tab; multiline: a text area (notes on the board); color: "#rrggbb", or empty for the usual colour */
  kind?: "text" | "select" | "range" | "multiline" | "color" | "code";
  options?: { value: string; label: string }[];
  /** color: the ones offered beside the colour picker */
  swatches?: { value: string; label: string }[];
  min?: number;
  max?: number;
  help?: string;
}

export interface Symbol {
  /** stroked SVG path data, local coords, y down */
  paths: string[];
  /** filled SVG path data */
  fills?: string[];
  circles?: { cx: number; cy: number; r: number; fill?: boolean }[];
  texts?: { x: number; y: number; t: string; size?: number }[];
  /** filled shapes in their own colour (lit display segments) */
  lit?: { d: string; color: string }[];
}

export interface EmitCtx {
  /** register a .model / .subckt block (deduplicated by exact text) */
  model(text: string): void;
  include(file: string): void;
  /** report a problem that stops the circuit from being simulated */
  error(msg: string): void;
  /** say something that doesn't stop the simulation */
  warn?(msg: string): void;
  /** a .model the user defined in the extra directives that this part can use */
  own?(name: string): OwnModel | undefined;
  /** the instance's SPICE element name with the given prefix letter, e.g. "R1" or "EU1" */
  name(prefix?: string): string;
  /** is this pin the only one on its net? */
  loose?(net: string): boolean;
  /** the analysis this netlist runs ("op" for live runs): parts with moving mechanics behave differently in "tran" */
  analysis: "op" | "dc" | "ac" | "tran";
  /** true while writing the inside of a component: one text serves every analysis */
  inside?: boolean;
}

export interface PartKey {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  press: Record<string, string>;
}

export interface PartDef {
  type: string;
  title: string;
  category: "Passive" | "Switches" | "Sources" | "Sensors" | "Semiconductors" | "Amplifiers" | "ICs" | "Controlled sources" | "Logic" | "Probes & wiring" | "My components";
  prefix: string;
  description: string;
  pins: { name: string; x: number; y: number }[];
  /** body box (should enclose pins); used for hit-testing and wire routing */
  box: { x: number; y: number; w: number; h: number };
  symbol: Symbol;
  params: ParamDef[];
  /** short value text shown next to the symbol */
  summary?(p: Record<string, string>): string;
  /** SPICE lines; nets are indexed like pins */
  spice?(inst: PartInstance, nets: string[], ctx: EmitCtx): string[];
  /** vector name to read the main device current in .op, plus optional .save expression */
  current?(spiceName: string): { save?: string; vector: string };
  /** extra currents read in live mode (e.g. each colour of an RGB LED) */
  channels?(spiceName: string): { save?: string; vector: string }[];
  channelNames?: string[];
  keywords?: string[];
  /** params patch applied on double-click (switches, fuse replacement) */
  toggle?(params: Record<string, string>): Record<string, string> | null;
  /** momentary part: params patch while the mouse is held on it */
  press?: Record<string, string>;
  /** a keypad's keys: each is an area of the symbol (local coords), and what it sets while it is held */
  keys?: PartKey[];
  /** unused pins are normal (a selector's spare positions): don't warn when they are left unconnected */
  sparePins?: boolean | readonly string[];
  /** pins with nothing on them make no SPICE, so their currents aren't measured either */
  skipLoose?: boolean;
  /** label position in local coords (default above box) */
  labelAt?: Pt;
}

/** Nothing on this pin is normal. */
export const maySpare = (def: PartDef, pin: string | undefined) => (Array.isArray(def.sparePins) ? def.sparePins.includes(pin) : !!def.sparePins);

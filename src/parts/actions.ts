/**
 * What can be done to the parts on a board while it runs: flip a switch, hold a push button, replace a
 * fuse, turn a potentiometer. The Actions panel lists these, each with a key.
 */
import type { Circuit, PartInstance } from "../model/types";
import type { ParamDef, PartKey } from "./types";
import { getDef, rotaryNames, rotaryPos } from "./library";

export interface PartAction {
  part: PartInstance;
  /** toggle: one click; press: lasts as long as it is held; slide: a level to set; keys: a keypad */
  kind: "toggle" | "press" | "slide" | "keys";
  /** what it does now, e.g. "Close" for an open switch */
  what: string;
  /** nothing to do at the moment (a fuse that hasn't blown) */
  idle?: boolean;
  /** slide: the parameter it sets */
  param?: ParamDef;
  /** keys: each lasts as long as it is held */
  keys?: PartKey[];
}

function toggleText(part: PartInstance, next: Record<string, string>): string {
  const v = part.params;
  switch (part.type) {
    case "switch":
      return next.state === "closed" ? "Close" : "Open";
    case "breaker":
    case "rcd":
      return v.state === "tripped" ? "Reset" : next.state === "on" ? "Switch on" : "Switch off";
    case "spdt":
      return `Switch to ${next.pos}`;
    case "rotary":
      return `Turn to ${rotaryNames(v)[rotaryPos({ ...v, ...next }) - 1]}`;
    case "logicin":
      return `Set to ${next.state}`;
    case "fuse":
      return "Replace";
    default:
      return "Toggle";
  }
}

/** Every action the board's parts offer, by part name (S2 before S10), so keys stay put when a part is moved. */
export function partActions(c: Circuit): PartAction[] {
  const out: PartAction[] = [];
  for (const part of c.parts) {
    const def = getDef(part.type);
    if (def.toggle) {
      const next = def.toggle(part.params);
      out.push({ part, kind: "toggle", what: next ? toggleText(part, next) : part.type === "fuse" ? "Replace when blown" : "Toggle", ...(next ? {} : { idle: true }) });
    }
    if (def.press) out.push({ part, kind: "press", what: part.type === "pir" ? "Hold to move" : "Hold to press" });
    if (def.keys) out.push({ part, kind: "keys", what: "Hold a key", keys: def.keys });
    for (const param of def.params) if (param.kind === "range") out.push({ part, kind: "slide", what: param.label, param });
  }
  return out.sort((a, b) => a.part.name.localeCompare(b.part.name, "en", { numeric: true }));
}

/** How many actions have a key: 1 to 9 and 0, then the same with Shift. */
export const KEYED = 20;
/** The key of the action at a place in the list, or undefined past the last one. */
export const actionKey = (i: number): string | undefined => (i < KEYED ? `${i >= 10 ? "Shift " : ""}${(i + 1) % 10}` : undefined);
/** The place in the list a key press stands for, or -1. Read from the key's position, since Shift 1 types "!" (or another sign, by keyboard). */
export function actionIndex(e: { code: string; shiftKey: boolean }): number {
  const d = /^Digit(\d)$/.exec(e.code)?.[1];
  return d === undefined ? -1 : ((Number(d) + 9) % 10) + (e.shiftKey ? 10 : 0);
}

/** The state of the program on the board, for the Code tab and the schematic. running.ts changes it. */
import { create } from "zustand";
import type { Screen } from "./i2c";
import type { Pixels } from "./pixels";
import { MAX_LINES } from "./protocol";

/**
 * off: hasn't run, or was stopped. loading: Python is getting ready. held: the chip is in reset.
 * over: it came to its end. error: it ended with an error, or was cut off.
 */
export type ProgramPhase = "off" | "loading" | "running" | "held" | "over" | "error";

export interface Line {
  id: number;
  kind: "out" | "note" | "error";
  text: string;
}

export interface ProgramState {
  /** input() waits for a line, after this prompt */
  asks: string | null;
  phase: ProgramPhase;
  /** the code that runs, which may not be what the editor has now */
  code: string | null;
  /** it hasn't stopped for a while: an endless loop, or a long calculation */
  stuck: boolean;
  heldBy: "EN" | "supply";
  lines: Line[];
  /** where in the code the error is */
  errorLine: number | null;
}

const OFF: ProgramState = { phase: "off", code: null, stuck: false, heldBy: "EN", lines: [], errorLine: null, asks: null };
/** A recording that is being made: how far it is, and how far it goes (s). */
export const useRecording = create<{ t: number; stop: number } | null>(() => null);

/** What the displays show, by part. */
export const useScreens = create<Record<string, Screen>>(() => ({}));

/** The colours of the NeoPixel strips, by part. */
export const usePixels = create<Record<string, Pixels["rgb"]>>(() => ({}));

export const useProgram = create<ProgramState>(() => OFF);

let id = 0;
/** Lines that aren't shown yet. */
let coming: Line[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
/** Time between two updates of the output (ms). A loop that only prints would otherwise redraw it all the time and freeze the page. */
const SHOW_EVERY = 100;

function show() {
  timer = null;
  const more = coming;
  coming = [];
  if (more.length) useProgram.setState((s) => ({ lines: [...s.lines, ...more].slice(-MAX_LINES) }));
}

export function say(kind: Line["kind"], texts: string[]) {
  for (const text of texts) coming.push({ id: ++id, kind, text });
  if (coming.length > 2 * MAX_LINES) coming = coming.slice(-MAX_LINES);
  timer ??= setTimeout(show, SHOW_EVERY);
}

/** Empty the output, with what was still to be shown. */
export function clearLines() {
  coming = [];
  useProgram.setState({ lines: [] });
}

/** A program that is there: it runs, or ran to its end. Restart then runs it again. */
export const programIn = (p: ProgramPhase) => p !== "off";
export const programWorks = (p: ProgramPhase) => p === "loading" || p === "running" || p === "held";

/** The line an error is on: the last one named, where it happened. A line of another file ("# file: …") counts like the editor's, too. */
export const errorLine = (error: string) => Number([...error.matchAll(/"\w+\.py", line (\d+)/g)].at(-1)?.[1]) || null;

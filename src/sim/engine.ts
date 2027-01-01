/**
 * Thin wrapper around ngspice (WASM, via eecircuit-engine).
 * Runs in a Web Worker in the browser and directly in Node for tests.
 */
import { commandLine, refusal } from "./safeDeck";
import type { ResultType } from "eecircuit-engine";
import { EngineExit, orExit, readable, stoppable, Unclosed } from "./engineExit";
import { droppedMessage, knownModels } from "./knownModels";
import { eng, parseSpice } from "../model/units";

export type ResultKind = "op" | "dc" | "ac" | "tran" | "noise" | "other";

export interface Vector {
  name: string;
  type: string;
  re: number[];
  im?: number[];
}

export interface SimResult {
  ok: boolean;
  kind: ResultKind;
  plotName: string;
  x?: Vector;
  vectors: Vector[];
  complex: boolean;
  points: number;
  errors: string[];
  warnings: string[];
  ms: number;
  /** set when a transient run ended before its stop time (ngspice gave up): the time it reached */
  stoppedAt?: number;
  /**
   * set when the operating point only converged through a fallback (gmin and source stepping both
   * failed, then a pseudo-transient settled it): the values can be wrong, so the run is "done with
   * warnings", not plainly done
   */
  convergence?: string;
  /** set when the app re-ran a transient that stopped early, with a smaller step: what it changed */
  retried?: string;
  /** set when the circuit started exactly balanced and was run again with a push (balance.ts): what to say */
  started?: string;
}

/**
 * The operating point only settled through ngspice's last resort, a pseudo-transient run (after gmin
 * and source stepping both failed). Unlike a stepping homotopy, which ends on a true DC solution,
 * its result can leave current flowing through capacitors and KCL not closing: say so plainly.
 */
export function convergenceMessage(msgs: string[]): string | undefined {
  if (!msgs.some((m) => /transient op started/i.test(m))) return undefined;
  return "The operating point did not converge normally: gmin and source stepping both failed, so the simulator settled it with a pseudo-transient run. Its values can be wrong (look for current through capacitors, or KCL that doesn't add up). Check for floating nodes or parts with hard switching models.";
}

/** The stop time of the deck's .tran line, if it has one. */
function tranStop(deck: string): number | null {
  const m = /^\s*\.tran\s+\S+\s+(\S+)/im.exec(deck);
  const t = m ? parseSpice(m[1]) : NaN;
  return Number.isFinite(t) && t > 0 ? t : null;
}

/** Warning shown when a transient run stops short of its stop time. */
export const stoppedEarlyMessage = (at: number, stop: number) =>
  `The simulation stopped early, at ${eng(at, "s")} of ${eng(stop, "s")}: the simulator could not find a solution past that point (often a switch or a fast edge). The plot shows only the part it reached. Try a smaller maximum step, or smooth the switching.`;

interface SimLike {
  start(): Promise<void>;
  setNetList(s: string): void;
  runSim(): Promise<ResultType>;
  getError(): string[];
}

let sim: SimLike | null = null;
let starting: Promise<SimLike> | null = null;
let runId = 0;

async function getSim(): Promise<SimLike> {
  if (sim) return sim;
  if (!starting) {
    starting = import("eecircuit-engine").then(async ({ Simulation }) => {
      const s = new Simulation() as unknown as SimLike;
      await s.start();
      stoppable(s);
      // The engine reads its results file after every run. If its very first run fails there is no file
      // yet, and it never answers; later failures leave the previous run's file, which runNetlist
      // recognises by its title. So make one with a run that can't fail.
      s.setNetList("MackDin warm-up\nV1 a 0 1\nR1 a 0 1k\n.op\n.end");
      await s.runSim();
      sim = s;
      return s;
    });
  }
  return starting;
}

export const warmUp = () => getSim().then(() => undefined);

const kindOf = (plot: string): ResultKind => {
  const p = plot.toLowerCase();
  if (p.includes("operating point")) return "op";
  if (p.includes("transient")) return "tran";
  if (p.includes("dc transfer")) return "dc";
  if (p.includes("noise")) return "noise";
  if (p.includes("ac analysis")) return "ac";
  return "other";
};

/** Run a netlist. The first line (SPICE title) is replaced with a unique tag to detect stale results. */
export async function runNetlist(netlist: string): Promise<SimResult> {
  const bad = commandLine(netlist);
  if (bad) return { ok: false, kind: "other", plotName: "", vectors: [], complex: false, points: 0, errors: [refusal(bad)], warnings: [], ms: 0 };
  const s = await getSim();
  const tag = `MackDin run ${++runId}`;
  const { text, dropped } = knownModels(netlist);
  const body = text.replace(/^\s*/, "");
  // the first line of a SPICE deck is always the title; keep the user's as a comment
  const firstNl = body.indexOf("\n");
  const userTitle = firstNl === -1 ? body : body.slice(0, firstNl);
  const rest = firstNl === -1 ? "" : body.slice(firstNl + 1);
  const deck = `${tag}\n* ${userTitle.replace(/^\*\s*/, "")}\n${rest}`;
  const t0 = performance.now();
  s.setNetList(deck);
  let r: ResultType;
  try {
    r = await orExit(s, deck, () => s.runSim());
  } catch (e) {
    if (e instanceof Unclosed) return { ok: false, kind: "other", plotName: "", vectors: [], complex: false, points: 0, errors: [e.message], warnings: dropped.map(droppedMessage), ms: 0 };
    if (!(e instanceof EngineExit)) throw e;
    // the next run gets a new one
    sim = starting = null;
    return { ok: false, kind: "other", plotName: "", vectors: [], complex: false, points: 0, errors: [e.message], warnings: dropped.map(droppedMessage), ms: performance.now() - t0 };
  }
  const ms = performance.now() - t0;
  const msgs = s.getError().map((m) => m.trim()).filter(Boolean);
  const errors = msgs.filter((m) => /error|could not|not parsed|interrupted|unknown|fatal|too many|aborted|timestep too small/i.test(m));
  const warnings = [...dropped.map(droppedMessage), ...msgs.filter((m) => !errors.includes(m))];
  const title = /Title:\s*(.*)/.exec(r.header)?.[1]?.trim();
  const plotName = /Plotname:\s*(.*)/.exec(r.header)?.[1]?.trim() ?? "";
  const ok = title?.toLowerCase() === tag.toLowerCase() && r.numVariables > 0;
  if (!ok) {
    if (!errors.length) errors.push(...(msgs.length ? msgs.slice(-6) : ["Simulation failed (no output). Check the netlist."]));
    return { ok, kind: "other", plotName, vectors: [], complex: false, points: 0, errors: readable(errors, deck, warnings), warnings, ms };
  }
  const complex = r.dataType === "complex";
  const vectors: Vector[] = r.data.map((d) => {
    if (r.dataType === "complex") {
      const vals = d.values as { real: number; img: number }[];
      return { name: d.name, type: d.type, re: vals.map((v) => v.real), im: vals.map((v) => v.img) };
    }
    return { name: d.name, type: d.type, re: (d.values as number[]).slice() };
  });
  const kind = kindOf(plotName);
  const convergence = convergenceMessage(msgs);
  let x: Vector | undefined;
  if (kind === "tran" || kind === "ac" || kind === "dc" || kind === "noise") x = vectors.shift();
  // a sweep run downwards reads the same from its low end, which plots, cursors and measurements expect
  if (kind === "dc" && x && x.re.length > 1 && x.re.every((v, k) => !k || v < x!.re[k - 1])) for (const v of [x, ...vectors]) v.re.reverse();
  // ngspice can abort a transient midway ("timestep too small") and still return what it had: say so
  const stop = kind === "tran" ? tranStop(deck) : null;
  const reached = x?.re.at(-1);
  if (stop !== null && reached !== undefined && reached < stop * (1 - 1e-6)) {
    return { ok, kind, plotName, x, vectors, complex, points: r.numPoints, errors: [], warnings: [stoppedEarlyMessage(reached, stop), ...errors, ...warnings], ms, stoppedAt: reached, convergence };
  }
  return { ok, kind, plotName, x, vectors, complex, points: r.numPoints, errors, warnings, ms, ...(convergence ? { convergence } : {}) };
}

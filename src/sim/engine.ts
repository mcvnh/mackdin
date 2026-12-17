/**
 * Thin wrapper around ngspice (WASM, via eecircuit-engine).
 * Runs in a Web Worker in the browser and directly in Node for tests.
 */
import type { ResultType } from "eecircuit-engine";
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
  const s = await getSim();
  const tag = `OpenCircuits run ${++runId}`;
  const body = netlist.replace(/^\s*/, "");
  // the first line of a SPICE deck is always the title; keep the user's as a comment
  const firstNl = body.indexOf("\n");
  const userTitle = firstNl === -1 ? body : body.slice(0, firstNl);
  const rest = firstNl === -1 ? "" : body.slice(firstNl + 1);
  const deck = `${tag}\n* ${userTitle.replace(/^\*\s*/, "")}\n${rest}`;
  const t0 = performance.now();
  s.setNetList(deck);
  const r = await s.runSim();
  const ms = performance.now() - t0;
  const msgs = s.getError().map((m) => m.trim()).filter(Boolean);
  const errors = msgs.filter((m) => /error|could not|not parsed|interrupted|unknown|fatal|too many|aborted|timestep too small/i.test(m));
  const warnings = msgs.filter((m) => !errors.includes(m));
  const title = /Title:\s*(.*)/.exec(r.header)?.[1]?.trim();
  const plotName = /Plotname:\s*(.*)/.exec(r.header)?.[1]?.trim() ?? "";
  const ok = title?.toLowerCase() === tag.toLowerCase() && r.numVariables > 0;
  if (!ok) {
    if (!errors.length) errors.push(...(msgs.length ? msgs.slice(-6) : ["Simulation failed (no output). Check the netlist."]));
    return { ok, kind: "other", plotName, vectors: [], complex: false, points: 0, errors, warnings, ms };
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
  let x: Vector | undefined;
  if (kind === "tran" || kind === "ac" || kind === "dc" || kind === "noise") x = vectors.shift();
  // ngspice can abort a transient midway ("timestep too small") and still return what it had: say so
  const stop = kind === "tran" ? tranStop(deck) : null;
  const reached = x?.re.at(-1);
  if (stop !== null && reached !== undefined && reached < stop * (1 - 1e-6)) {
    return { ok, kind, plotName, x, vectors, complex, points: r.numPoints, errors: [], warnings: [stoppedEarlyMessage(reached, stop), ...errors, ...warnings], ms, stoppedAt: reached };
  }
  return { ok, kind, plotName, x, vectors, complex, points: r.numPoints, errors, warnings, ms };
}

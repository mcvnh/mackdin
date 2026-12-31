/**
 * One ngspice kept in the middle of a transient run: it stops at a moment, hands over what is new, and
 * resumes. Runs in its own Web Worker (liveWorker.ts), and directly in Node for tests.
 *
 * eecircuit-engine only offers whole runs, but it takes its ngspice commands from a list on the
 * instance, so the session gives it a list of its own ("stop when", "resume").
 */
import type { ResultType } from "eecircuit-engine";
import { orExit, readable, stoppable, unclosed } from "./engineExit";
import { knownModels } from "./knownModels";
import { commandLine, refusal } from "./safeDeck";

/** New samples of a run, in its own time (0 at the start of its netlist). */
export interface Slice {
  t: Float64Array;
  names: string[];
  data: Float64Array[];
  /** samples ngspice holds for this run: reading them stays quick, but they take memory */
  points: number;
  /** seconds a stretch costs however short it is, in this browser */
  fixed: number;
}

/** What drives a running simulation: the session itself, or a worker that holds one. */
export interface LiveEngine {
  open(deck: string, to: number): Promise<Slice>;
  advance(to: number): Promise<Slice>;
}

/** The engine stopped answering and was replaced, or was shut down: what it was running is gone. */
export class LiveEngineLost extends Error {
  constructor() {
    super("The simulator stopped answering.");
    this.name = "LiveEngineLost";
  }
}

export interface RawSim {
  start(): Promise<void>;
  runSim(): Promise<ResultType>;
  setNetList(s: string): void;
  getError(): string[];
  commandList: string[];
  cmd: number;
  spiceModule: {
    FS: { mkdirTree(path: string): void; writeFile(path: string, text: string): void };
    Asyncify: { state: number; handleAsync(f: () => Promise<unknown>): unknown };
  };
}

const FATAL = /error|too small|singular|abort|fatal|could not|unknown|no such|can't|not enough memory/i;
/** ngspice's notes on a run that did what was asked */
const ROUTINE = /condition met|pause requested|simulation interrupted|using transient initial/i;

export class LiveSession implements LiveEngine {
  private sim: RawSim | null = null;
  /** the netlist it runs */
  protected deck = "";
  private last = 0;
  private points = 0;
  private runs = 0;
  private fixed = 0;
  /** conditions that end a stretch early, as ngspice writes them: "v(n001) > 2.4" */
  guard: string[] = [];
  /**
   * The next stretch may be this short (s). After a stop ngspice takes a tenth of its last step, or of the
   * time to the next stop it knows of, and has settled on that before it is told where to go next: up to
   * 0.1 ms, however little was asked for.
   */
  brief = 0;

  protected async get(): Promise<RawSim> {
    if (this.sim) return this.sim;
    const { Simulation } = await import("eecircuit-engine");
    const s = new Simulation() as unknown as RawSim;
    await s.start();
    stoppable(s);
    // a first run that fails never answers (see engine.ts), so make the first one a run that can't
    s.setNetList("MackDin warm-up\nV1 a 0 1\nR1 a 0 1k\n.op\n.end");
    await s.runSim();
    // ngspice looks up its memory use after every command. Without this file that is an exception each time,
    // and one thrown from WebAssembly takes Firefox a fifth of a second
    const { FS, Asyncify } = s.spiceModule;
    FS.mkdirTree("/proc/self");
    FS.writeFile("/proc/self/statm", "0 0 0 0 0 0 0\n");
    // after every command the engine also stops to look for work, and for that puts ngspice's whole stack away
    // and back: 25 ms in Firefox. There is only something to do at the end of a list of commands
    const pause = Asyncify.handleAsync;
    Asyncify.handleAsync = (f) => (Asyncify.state === 0 && s.cmd > 0 ? 0 : pause(f));
    const t0 = performance.now();
    await this.command(s, ["write out.raw"]);
    this.fixed = (performance.now() - t0) / 1000;
    return (this.sim = s);
  }

  async warm() {
    await this.get();
  }

  protected async command(s: RawSim, cmds: string[]): Promise<{ r: ResultType; msgs: string[] }> {
    s.commandList = [" ", ...cmds];
    s.cmd = 0;
    try {
      const r = await orExit(s, this.deck, () => s.runSim());
      return { r, msgs: messages(s) };
    } catch (e) {
      this.drop();
      throw e;
    }
  }

  /** Forget an engine that ended itself: the next run gets a new one. */
  protected drop() {
    this.sim = null;
  }

  /** Load a netlist and run it up to `to` seconds. */
  async open(deck: string, to: number): Promise<Slice> {
    const bad = commandLine(deck);
    if (bad) throw new Error(refusal(bad));
    const s = await this.get();
    const title = `mackdin live ${++this.runs}`;
    this.deck = `${title}\n${knownModels(`\n${deck}`).text.slice(1)}`;
    const open = unclosed(this.deck);
    if (open) throw open;
    s.setNetList(this.deck);
    // the sample at 0 is the starting point as it was solved, while everything was held in place
    this.last = 0;
    this.points = 0;
    this.guard = [];
    const { r, msgs } = await this.command(s, [
      // before the netlist is read: this also forgets which currents a netlist asks to save
      "delete all",
      "source test.cir",
      "destroy all",
      `stop when time > ${to}`,
      "run",
      "write out.raw",
    ]);
    // a run that never started leaves the results of the one before
    const got = /Title:\s*(.*)/.exec(r.header)?.[1]?.trim().toLowerCase();
    if (got !== title || !r.numPoints || !/transient/i.test(/Plotname:\s*(.*)/.exec(r.header)?.[1] ?? "")) throw new Error(this.reason(msgs));
    return this.slice(r, to, msgs);
  }

  /** Carry on to `to` seconds. */
  async advance(to: number): Promise<Slice> {
    const s = await this.get();
    const { r, msgs } = await this.command(s, [
      "delete all",
      `stop when time > ${to}`,
      ...(this.brief ? [`stop when time > ${to + this.brief}`] : []),
      ...this.guard.map((g) => `stop when ${g}`),
      "resume",
      "set livep = $curplot",
      `let cut-tstart = ${this.last}`,
      `let cut-tstop = ${to * 2 + 1}`,
      // copies only the new samples, so a long run costs no more to read than a short one
      "cutout",
      "write out.raw",
      "destroy",
      "setplot $livep",
    ]);
    return this.slice(r, to, msgs);
  }

  private reason(msgs: string[]) {
    return reason(msgs, this.deck);
  }

  private slice(r: ResultType, to: number, msgs: string[]): Slice {
    if (r.dataType !== "real" || !r.numPoints) throw new Error(this.reason(msgs));
    const time = r.data[0].values;
    let k = 0;
    while (k < time.length && time[k] <= this.last) k++;
    const n = time.length - k;
    const end = time[time.length - 1];
    // ngspice takes a step that ends within its own tolerance of the moment for having reached it
    const early = this.guard.length > 0 && !msgs.some((m) => FATAL.test(m));
    if (n <= 0 || (end < to * (1 - 1e-5) && !early)) throw new Error(this.reason(msgs));
    this.last = end;
    this.points += n;
    return {
      t: Float64Array.from(time.slice(k)),
      names: r.data.slice(1).map((d) => d.name.toLowerCase()),
      data: r.data.slice(1).map((d) => Float64Array.from(k ? d.values.slice(k) : d.values)),
      points: this.points,
      fixed: this.fixed,
    };
  }
}

/** What ngspice said that matters. */
export const messages = (s: Pick<RawSim, "getError">) => s.getError().map((m) => m.trim()).filter((m) => m && !ROUTINE.test(m));

function reason(msgs: string[], deck: string): string {
  const bad = readable(msgs.filter((m) => FATAL.test(m)), deck, msgs);
  return (bad.length ? bad : msgs).slice(-3).join("\n") || "The simulator stopped without saying why.";
}

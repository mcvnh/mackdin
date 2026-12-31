/**
 * LiveSession for a circuit whose board runs a program: Python asks for a voltage thousands of times a
 * second, and the usual way of waiting for ngspice costs up to 25 ms each time in Firefox. ngspice is
 * parked in its "waiting for work" pause (Asyncify). Waking it runs a list of commands to the end and
 * comes straight back, so a stretch is an ordinary function call.
 */
import type { ResultType } from "eecircuit-engine";
import { exitMessage } from "../sim/engineExit";
import { LiveSession, messages, type RawSim, type Slice } from "../sim/liveSession";

type Quick = RawSim & {
  error: string[];
  spiceModule: RawSim["spiceModule"] & { Asyncify: { handleSleep(start: (wake: (v: number) => void) => void): unknown }; FS: { readFile(path: string): Uint8Array } };
};

const MARK = "Binary:\n";

export class QuickSession extends LiveSession {
  private wake: ((v: number) => void) | null = null;
  private parked = false;
  /** commands to give before the next stretch: a pin that changed */
  before: string[] = [];

  private ready: Promise<RawSim> | null = null;

  /** once, however many ask while it loads */
  protected get(): Promise<RawSim> {
    return (this.ready ??= super.get().then((s) => this.park(s as Quick)));
  }

  protected drop() {
    super.drop();
    this.ready = null;
    this.wake = null;
    this.parked = false;
  }

  private async park(s: Quick): Promise<RawSim> {
    const { Asyncify } = s.spiceModule;
    Asyncify.handleAsync = () => (Asyncify.state === 0 && s.cmd > 0 ? 0 : Asyncify.handleSleep((wake) => void (this.wake = wake)));
    s.commandList = [" "];
    s.cmd = 0;
    // never answers: from here on ngspice is woken by hand
    void s.runSim();
    for (let i = 0; !this.wake && i < 1000; i++) await new Promise((r) => setTimeout(r, 5));
    if (!this.wake) throw new Error("The simulator didn't start.");
    this.parked = true;
    return s;
  }

  async open(deck: string, to: number): Promise<Slice> {
    // the deck has the pins as they are now
    this.before = [];
    return super.open(deck, to);
  }

  protected async command(raw: RawSim, cmds: string[]): Promise<{ r: ResultType; msgs: string[] }> {
    if (!this.parked) return super.command(raw, cmds);
    const s = raw as Quick;
    if (!this.wake) throw new Error("The simulator stopped.");
    // setNetList keeps the text until runSim writes it, and that call is over
    if (cmds.includes("source test.cir")) s.spiceModule.FS.writeFile("/test.cir", (s as unknown as { netList: string }).netList);
    const list = cmds.includes("resume") ? [...this.before, ...cmds] : cmds;
    if (cmds.includes("resume")) this.before = [];
    s.error = [];
    s.commandList = [" ", ...list];
    s.cmd = 0;
    const go = this.wake;
    this.wake = null;
    let end: unknown;
    try {
      go(0);
    } catch (e) {
      end = e;
    }
    if (end || !this.wake) {
      const said = messages(s);
      this.drop();
      throw new Error(exitMessage(said, this.deck));
    }
    return { r: readRaw(s.spiceModule.FS.readFile("out.raw")), msgs: messages(s) };
  }
}

/** ngspice's binary results file, for real numbers. */
export function readRaw(raw: Uint8Array): ResultType {
  // the header is text, a line for each variable
  const at = indexOf(raw, MARK);
  if (at < 0) throw new Error("The simulator gave no results.");
  const header = new TextDecoder().decode(raw.subarray(0, at));
  const nv = Number(/No\. Variables:\s*(\d+)/.exec(header)?.[1]);
  const np = Number(/No\. Points:\s*(\d+)/.exec(header)?.[1]);
  const names = header
    .slice(header.indexOf("Variables:\n") + 11)
    .trim()
    .split("\n")
    .map((l) => l.trim().split(/\s+/)[1]);
  const from = at + MARK.length;
  const all = new Float64Array(raw.slice(from, from + nv * np * 8).buffer);
  const data = names.map((name, k) => {
    const values = new Array<number>(np);
    for (let j = 0; j < np; j++) values[j] = all[j * nv + k];
    return { name, type: "voltage", values };
  });
  return { header, numVariables: nv, variableNames: names, numPoints: np, dataType: "real", data } as unknown as ResultType;
}

function indexOf(raw: Uint8Array, text: string): number {
  const b = new TextEncoder().encode(text);
  next: for (let i = 0; i + b.length <= raw.length; i++) {
    for (let k = 0; k < b.length; k++) if (raw[i + k] !== b[k]) continue next;
    return i;
  }
  return -1;
}

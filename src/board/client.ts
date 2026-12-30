/**
 * The page's side of a board that runs a program: the worker with the simulation, and the sandbox with Python.
 *
 * The program may be anyone's (a shared circuit has one in it), so it never runs in this page or in a worker
 * of this site. It runs in a frame without an origin (public/python-frame.html), which can't reach the site's
 * storage, cookies, account or network, and the only way out of it is the port to the board worker.
 */
import loaderUrl from "./micropython.mjs?url";
import type { NetlistResult } from "../model/netlist";
import type { Circuit } from "../model/types";
import { withComponents } from "../parts/user";
import { runningNetlist } from "../sim/liveDeck";
import { LiveRun } from "../sim/liveRun";
import type { BoardRequest } from "./boardWorker";
import type { HostEvent } from "./host";
import machine from "./machine.py?raw";
import wasmUrl from "./micropython.wasm?url";
import runtime from "./pyRuntime.js?raw";

/** The samples of a simulation that runs in the board worker, kept here for the schematic and the scope. */
export class BoardRun extends LiveRun {
  private sent = new Map<number, { circuit: Circuit; nl: NetlistResult }>();
  private index = new Map<string, number>();

  constructor() {
    const none = () => Promise.reject(new Error("This simulation runs in the board worker."));
    super({ open: none, advance: none });
  }

  send(epoch: number, circuit: Circuit) {
    this.sent.set(epoch, { circuit, nl: runningNetlist(circuit) });
  }

  /** From here on the simulation is of this circuit. */
  took(epoch: number, loosened: boolean, redrawn: boolean) {
    const s = this.sent.get(epoch);
    if (!s) return;
    if (redrawn) this.redraw(s.circuit);
    else this.nl = s.nl;
    this.circuit = s.circuit;
    this.loosened = loosened;
    for (const k of this.sent.keys()) if (k < epoch) this.sent.delete(k);
  }

  push(e: Extract<HostEvent, { type: "chunk" }>) {
    if (e.names) this.index = new Map(e.names.map((n, i) => [n, i]));
    this.chunks.push({ t: e.t, index: this.index, data: e.data, nl: this.nl, circuit: this.circuit });
    this.end = e.t[e.t.length - 1];
  }
}

const fetched = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Python didn't load (${r.status}). Check your connection and try again.`);
  return r;
};
let files: Promise<{ loader: string; wasm: ArrayBuffer }> | null = null;
/** MicroPython, downloaded the first time a program runs. */
function pythonFiles() {
  files ??= Promise.all([fetched(loaderUrl).then((r) => r.text()), fetched(wasmUrl).then((r) => r.arrayBuffer())]).then(([loader, wasm]) => ({ loader, wasm }));
  files.catch(() => (files = null));
  return files;
}

/** Longest Python may take to get ready, and the simulation to say something (s). */
const PY_PATIENCE = 30_000;
const SIM_PATIENCE = 15_000;
const SIM_FIRST = 60_000;

/** One program in its sandbox. */
class Sandbox {
  private frame = document.createElement("iframe");
  private heard: ((e: MessageEvent) => void) | null = null;

  /** Resolves when the program has started: `port` then speaks for it. */
  async run(code: string, died: (why: string) => void): Promise<MessagePort> {
    const { loader, wasm } = await pythonFiles();
    if (this.gone) throw new Stopped();
    const { port1, port2 } = new MessageChannel();
    await new Promise<void>((ok, no) => {
      const timer = setTimeout(() => no(new Error("Python didn't start.")), PY_PATIENCE);
      this.cancel = () => {
        clearTimeout(timer);
        no(new Stopped());
      };
      let ready = false;
      let opened = false;
      this.heard = (e) => {
        if (e.source !== this.frame.contentWindow) return;
        const m = (e.data as { python?: unknown } | null)?.python;
        // the frame has no origin to name here; only this one window gets the message
        if (m === "open") {
          // once: anything after that is the program talking
          if (opened) return;
          opened = true;
          this.frame.contentWindow!.postMessage({ runtime, loader, wasm, machine, code, port: port2 }, "*", [port2]);
        } else if (m === "ready") {
          clearTimeout(timer);
          ready = true;
          ok();
        } else if (ready) died("The program was stopped: Python crashed.");
        else if (typeof m === "string") {
          clearTimeout(timer);
          no(new Error(`Python didn't start (${m.slice(0, 200)}).`));
        }
      };
      window.addEventListener("message", this.heard);
      this.frame.setAttribute("sandbox", "allow-scripts");
      this.frame.title = "Python";
      this.frame.hidden = true;
      this.frame.src = "/python-frame";
      document.body.append(this.frame);
    });
    return port1;
  }

  private gone = false;
  private cancel: (() => void) | null = null;

  stop() {
    this.gone = true;
    this.cancel?.();
    if (this.heard) window.removeEventListener("message", this.heard);
    // its worker ends with it
    this.frame.remove();
  }
}

/** Not a failure: the program was stopped while it was starting. */
export class Stopped extends Error {}

export class BoardClient {
  readonly run = new BoardRun();
  private worker = new Worker(new URL("./boardWorker.ts", import.meta.url), { type: "module" });
  private box: Sandbox | null = null;
  private heard = performance.now();
  private first = true;
  private late = 0;
  private timer: ReturnType<typeof setInterval>;
  private epoch = 0;

  /** until: record up to this moment (s), as fast as it goes, instead of keeping to the clock */
  constructor(
    private on: (e: HostEvent) => void,
    until?: number,
  ) {
    this.worker.onmessage = (e: MessageEvent<HostEvent>) => {
      this.heard = performance.now();
      this.first = false;
      this.late = 0;
      const m = e.data;
      if (m.type === "took") this.run.took(m.epoch, m.loosened, m.redrawn);
      if (m.type === "chunk") this.run.push(m);
      this.on(m);
    };
    this.worker.onerror = () => this.lost("The simulator didn't load. Check your connection and try again.");
    this.timer = setInterval(() => {
      if (performance.now() - this.heard < (this.first ? SIM_FIRST : SIM_PATIENCE)) return;
      // twice in a row: a page that was asleep has its messages still to come
      if (++this.late > 1) this.lost("The simulator got stuck on this circuit and had to be stopped. Change the circuit, or run the code again.");
    }, 2000);
    this.ask({ type: "warm", until });
  }

  private ask(m: BoardRequest, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  private lost(message: string) {
    this.close();
    this.on({ type: "failed", message });
  }

  private circuitMessage(type: "start" | "edit", circuit: Circuit, step: number, rate: number) {
    this.run.send(++this.epoch, circuit);
    this.ask({ type, circuit: withComponents(circuit), step, rate, epoch: this.epoch });
  }

  /** The worker has a circuit: from then on it takes edits, also while that one is still starting. */
  get started() {
    return this.epoch > 0;
  }

  start = (circuit: Circuit, step: number, rate: number) => this.circuitMessage("start", circuit, step, rate);
  edit = (circuit: Circuit, step: number, rate: number) => this.circuitMessage("edit", circuit, step, rate);
  pause = (on: boolean) => this.ask({ type: "pause", on });
  type = (line: string) => this.ask({ type: "type", line });

  /** Start a program: `begin` runs at the moment it is ready to. Any program before it is stopped. */
  async program(code: string, begin?: () => void) {
    this.halt();
    const box = (this.box = new Sandbox());
    const port = await box.run(code, (why) => this.box === box && this.on({ type: "cut", why }));
    if (this.box !== box) throw new Stopped();
    begin?.();
    this.ask({ type: "program", port }, [port]);
  }

  /** Stop the program. The simulation goes on, with the pins as it left them. */
  halt() {
    if (!this.box) return;
    this.box.stop();
    this.box = null;
    this.ask({ type: "stop" });
  }

  close() {
    clearInterval(this.timer);
    this.box?.stop();
    this.box = null;
    this.worker.onmessage = null;
    this.worker.terminate();
  }
}

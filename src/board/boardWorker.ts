/** Web Worker of a circuit whose board runs a program: ngspice and the board's side of the program (host.ts). */
import type { Circuit } from "../model/types";
import { registerComponents } from "../parts/user";
import { BoardHost, type HostEvent } from "./host";
import { QuickSession } from "./quickSession";

export type BoardRequest =
  | { type: "warm"; until?: number }
  | { type: "start" | "edit"; circuit: Circuit; step: number; rate: number; epoch: number }
  | { type: "pause"; on: boolean }
  | { type: "type"; line: string }
  /** a program is about to start, at the other end of this port */
  | { type: "program"; port: MessagePort }
  | { type: "stop" };

// the engine writes every message to the console too: those that matter reach the page as events
console.log = console.warn = console.error = () => {};

const post = self as unknown as { postMessage(m: HostEvent, transfer?: Transferable[]): void };
const engine = new QuickSession();
let host: BoardHost;
const open = (until?: number) => new BoardHost(engine, (e) => post.postMessage(e, e.type === "chunk" ? [e.t.buffer, ...e.data.map((d) => d.buffer)] : []), "clock", until);

self.onmessage = (e: MessageEvent<BoardRequest>) => {
  const m = e.data;
  if (m.type === "warm") {
    host = open(m.until);
    void engine.warm().then(() => post.postMessage({ type: "alive" }));
  }
  else if (m.type === "pause") host.pause(m.on);
  else if (m.type === "program") host.attach(m.port);
  else if (m.type === "type") host.type(m.line);
  else if (m.type === "stop") host.detach();
  else {
    // the page's own components aren't known here
    registerComponents(m.circuit.components);
    if (m.type === "start") void host.start(m.circuit, m.step, m.rate, m.epoch);
    else host.edit(m.circuit, m.step, m.rate, m.epoch);
  }
};

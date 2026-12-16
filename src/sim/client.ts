import type { SimResult } from "./engine";

type Pending = { resolve: (v: SimResult) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
let ready: Promise<void> | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: SimResult; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data.result as SimResult);
    else p.reject(new Error(e.data.error ?? "Simulation worker failed"));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || "Simulation worker crashed"));
    pending.clear();
  };
  return worker;
}

const TIMEOUT_MS = 30000;

/** Kill a stuck engine; the next request starts a fresh one. */
function reset(reason: string) {
  worker?.terminate();
  worker = null;
  ready = null;
  for (const p of pending.values()) p.reject(new Error(reason));
  pending.clear();
}

function send(msg: { type: string }): Promise<SimResult> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reset(msg.type === "warm" ? "The simulation engine failed to load." : "Simulation timed out (30 s). The engine was restarted; try a shorter time span or larger step."),
      msg.type === "warm" ? 120000 : TIMEOUT_MS,
    );
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    getWorker().postMessage({ ...msg, id });
  });
}

/** Start loading the engine (~20 MB) in the background. */
export function warm(): Promise<void> {
  if (!ready) ready = send({ type: "warm" }).then(() => undefined);
  return ready;
}

export function simulate(netlist: string): Promise<SimResult> {
  return send({ type: "run", netlist } as { type: string });
}

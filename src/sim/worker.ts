/// <reference lib="webworker" />
import { runNetlist, warmUp } from "./engine";

export type WorkerRequest = { id: number; type: "run"; netlist: string } | { id: number; type: "warm" };

// Runs are serialized: ngspice holds one circuit at a time.
let queue: Promise<unknown> = Promise.resolve();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  queue = queue.then(async () => {
    try {
      if (msg.type === "warm") {
        await warmUp();
        self.postMessage({ id: msg.id, ok: true });
      } else {
        const result = await runNetlist(msg.netlist);
        self.postMessage({ id: msg.id, ok: true, result });
      }
    } catch (err) {
      self.postMessage({ id: msg.id, ok: false, error: String((err as Error)?.message ?? err) });
    }
  });
};

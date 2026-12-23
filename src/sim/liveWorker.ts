/** Web Worker of a running simulation: an ngspice of its own, so other runs never wait for it. */
import { LiveSession, type Slice } from "./liveSession";

export type LiveRequest = { id: number } & ({ type: "warm" } | { type: "open"; deck: string; to: number } | { type: "advance"; to: number });
export type LiveReply = { id: number; slice?: Slice; error?: string };

// the engine writes every message to the console too, and here that is several for each stretch it runs.
// Those that matter come back with the reply
console.log = console.warn = console.error = () => {};

const session = new LiveSession();
const post = self as unknown as { postMessage(m: LiveReply, transfer: Transferable[]): void };
let queue: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<LiveRequest>) => {
  const m = e.data;
  queue = queue.then(async () => {
    try {
      if (m.type === "warm") {
        await session.warm();
        return post.postMessage({ id: m.id }, []);
      }
      const slice = m.type === "open" ? await session.open(m.deck, m.to) : await session.advance(m.to);
      post.postMessage({ id: m.id, slice }, [slice.t.buffer, ...slice.data.map((d) => d.buffer)]);
    } catch (err) {
      post.postMessage({ id: m.id, error: err instanceof Error ? err.message : String(err) }, []);
    }
  });
};

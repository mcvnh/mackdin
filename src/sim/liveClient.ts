/** The main thread's side of liveWorker.ts, with a watchdog: ngspice can get stuck, and then never answers. */
import type { LiveReply, LiveRequest } from "./liveWorker";
import { LiveEngineLost, type LiveEngine, type Slice } from "./liveSession";

/** Longest a stretch may take. The first one also waits for the engine to download. */
const PATIENCE = 15_000;
const FIRST_PATIENCE = 60_000;

type Body = LiveRequest extends infer R ? (R extends LiveRequest ? Omit<R, "id"> : never) : never;

export class WorkerEngine implements LiveEngine {
  private worker: Worker | null = null;
  private ready = false;
  private id = 0;
  private waiting = new Map<number, { ok(s: Slice | undefined): void; no(e: Error): void; timer: ReturnType<typeof setTimeout> }>();

  warm() {
    return this.ask({ type: "warm" }).then(() => undefined);
  }

  open(deck: string, to: number) {
    return this.ask({ type: "open", deck, to }) as Promise<Slice>;
  }

  advance(to: number) {
    return this.ask({ type: "advance", to }) as Promise<Slice>;
  }

  /** Drop the engine and everything it is running. The next request starts a new one. */
  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.no(new LiveEngineLost());
    }
    this.waiting.clear();
  }

  private ask(body: Body): Promise<Slice | undefined> {
    if (!this.worker) {
      const w = (this.worker = new Worker(new URL("./liveWorker.ts", import.meta.url), { type: "module" }));
      w.onmessage = (e: MessageEvent<LiveReply>) => {
        this.ready = true;
        const { id, slice, error } = e.data;
        const p = this.waiting.get(id);
        if (!p) return;
        this.waiting.delete(id);
        clearTimeout(p.timer);
        if (error !== undefined) p.no(new Error(error));
        else p.ok(slice);
      };
      // the script or the engine didn't load
      w.onerror = () => this.stop();
    }
    const id = ++this.id;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => this.stop(), this.ready ? PATIENCE : FIRST_PATIENCE);
      this.waiting.set(id, { ok, no, timer });
      this.worker!.postMessage({ id, ...body });
    });
  }
}

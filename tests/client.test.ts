import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** A worker that never answers. */
class StuckWorker {
  static made = 0;
  static killed = 0;
  onmessage: unknown = null;
  onerror: unknown = null;
  constructor() {
    StuckWorker.made++;
  }
  postMessage() {}
  terminate() {
    StuckWorker.killed++;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", StuckWorker);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("a stuck run times out; one that was waiting behind it is told to run again", async () => {
  const { simulate, EngineRestarted } = await import("../src/sim/client");
  const stuck = simulate("stuck").catch((e: Error) => e);
  vi.advanceTimersByTime(5000);
  const waiting = simulate("fine").catch((e: Error) => e);
  vi.advanceTimersByTime(25000);
  const [a, b] = await Promise.all([stuck, waiting]);
  expect(a).toBeInstanceOf(Error);
  expect(a).not.toBeInstanceOf(EngineRestarted);
  expect((a as Error).message).toMatch(/timed out/);
  expect(b).toBeInstanceOf(EngineRestarted);
  expect(StuckWorker.killed).toBe(1);
  // the next run gets a fresh engine
  void simulate("next").catch(() => {});
  expect(StuckWorker.made).toBe(2);
});

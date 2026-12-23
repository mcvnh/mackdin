/** The running mode's controller, with the real simulator in place of its worker. */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { parseSpice } from "../src/model/units";
import { LiveSession, LiveEngineLost } from "../src/sim/liveSession";

// the store wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});

const session = new LiveSession();
/** the next request is never answered: the watchdog gives up on it */
let hang = false;

vi.mock("../src/sim/liveClient", () => ({
  WorkerEngine: class {
    private go<T>(f: () => Promise<T>) {
      if (hang) {
        hang = false;
        return Promise.reject(new LiveEngineLost());
      }
      return f();
    }
    open(deck: string, to: number) {
      return this.go(() => session.open(deck, to));
    }
    advance(to: number) {
      return this.go(() => session.advance(to));
    }
    stop() {}
  },
}));

vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) => setTimeout(() => f(performance.now()), 16));
vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));

const { useStore } = await import("../src/store/store");
const { EXAMPLES } = await import("../src/io/examples");
const { useRunning, setPaused, followStore, begin, currentRun } = await import("../src/sim/running");
const { runningOn } = await import("../src/sim/liveMode");

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
const view = () => useRunning.getState();
const until = async (what: string, ok: () => unknown, ms = 15_000) => {
  for (const t0 = Date.now(); !ok(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() - t0 > ms) throw new Error(`waited too long: ${what} (${view().phase}, t = ${view().t}, ${useStore.getState().simError})`);
};
const open = (id: string) => useStore.getState().loadCircuit(example(id));
const part = (name: string) => useStore.getState().circuit.parts.find((p) => p.name === name || p.type === name)!;

beforeAll(() => {
  // what runner.ts does at start-up
  useStore.subscribe((s, prev) => {
    const mode = runningOn(s) !== runningOn(prev);
    if (mode || (runningOn(s) && (s.circuit !== prev.circuit || s.cid !== prev.cid))) followStore({ mode, opened: s.cid !== prev.cid, circuit: s.circuit !== prev.circuit });
  });
});
afterEach(() => useStore.setState({ liveMode: "steady", lesson: null }));

describe("running mode", { timeout: 40_000 }, () => {
  it("runs on in time, pauses and goes on, and stops when it is turned off", async () => {
    open("rc-lowpass");
    useStore.setState({ liveMode: "running" });
    await until("values", () => view().t > view().rate * 0.2 && view().op);
    setPaused(true);
    const { t } = view();
    await new Promise((r) => setTimeout(r, 150));
    expect(view().t).toBe(t);
    setPaused(false);
    await until("going on", () => view().t > t);
    useStore.setState({ live: false });
    expect(view().phase).toBe("off");
    useStore.setState({ live: true });
  });

  it("keeps a 555 in step when a part is changed: its capacitor doesn't jump, and time goes on", async () => {
    open("555-blinker");
    useStore.setState({ liveMode: "running" });
    const c1 = part("C1");
    const volts = () => {
      const net = view().nl!.nets.pinNets.get(c1.id)!.find((n) => n !== "0")!;
      return view().op!.nodeV[net.toLowerCase()];
    };
    await until("a charged capacitor", () => view().op && view().t > 0.3 && volts() > 3.2);
    setPaused(true);
    // the simulator's own samples: what is drawn is averaged over a frame
    const sample = (at: number) => {
      const { c, k } = currentRun()!.find(at)!;
      const net = c.nl.nets.pinNets.get(c1.id)!.find((n) => n !== "0")!;
      return { t: c.t[k], v: c.data[c.index.get(`v(${net.toLowerCase()})`)!][k] };
    };
    const { t } = view();
    const before = sample(t);
    const was = view().nl;
    useStore.getState().setParam(part("R3").id, "R", "1k");
    await until("the edit", () => view().nl !== was);
    expect(view().phase).toBe("paused");
    expect(view().t).toBeGreaterThanOrEqual(t);
    expect(view().t).toBeLessThan(t + 0.02);
    // no further than the capacitor's own current takes it: at most 6 V across the 33 kΩ it charges through
    const after = sample(view().t);
    const slope = 6 / 33e3 / parseSpice(c1.params.C);
    expect(Math.abs(after.v - before.v)).toBeLessThan(slope * (after.t - before.t) + 0.01);
  });

  it("blows a fuse in its own time, says so, and lets it be replaced", async () => {
    open("lamps-fuse");
    useStore.setState({ liveMode: "running", toast: null });
    await until("values", () => view().op);
    useStore.getState().toggleSwitch(part("switch").id);
    await until("the fuse to blow", () => part("fuse").params.state === "blown");
    expect(useStore.getState().toast).toMatch(/F1 blew/);
    await until("no current", () => view().op!.circuit === useStore.getState().circuit && Math.abs(view().op!.partI[part("fuse").id]) < 1e-3);
    useStore.getState().toggleSwitch(part("switch").id);
    useStore.getState().toggleSwitch(part("fuse").id);
    await until("current again", () => Math.abs(view().op!.partI[part("fuse").id]) > 0.05);
    expect(part("fuse").params.state).toBe("intact");
  });

  it("waits while the circuit is incomplete, then goes on from where it was", async () => {
    open("rc-lowpass");
    useStore.setState({ liveMode: "running" });
    await until("values", () => view().op && view().t > view().rate * 0.1);
    const whole = useStore.getState().circuit;
    useStore.getState().commit((d) => void (d.parts = d.parts.filter((p) => p.type !== "ground")));
    await until("the wait", () => view().phase === "waiting");
    expect(useStore.getState().simHint).toMatch(/No ground/);
    const { t } = view();
    useStore.getState().commit((d) => void (d.parts = structuredClone(whole.parts)));
    await until("going on", () => view().phase === "running" && view().t > t);
    expect(useStore.getState().simHint).toBeNull();
  });

  it("recovers when the simulator gets stuck, without going back to the start", async () => {
    open("rc-lowpass");
    useStore.setState({ liveMode: "running" });
    await until("values", () => view().op && view().t > view().rate * 0.2);
    const { t } = view();
    hang = true;
    await until("the hang", () => !hang);
    await until("going on", () => view().t > t + view().rate * 0.5);
    expect(view().phase).toBe("running");
  });

  it("starts again at time 0, and leaves lessons to steady values", async () => {
    open("rc-lowpass");
    useStore.setState({ liveMode: "running" });
    await until("values", () => view().t > view().rate * 0.4);
    const { t } = view();
    begin();
    await until("a new start", () => view().phase === "running" && view().t < t);
    useStore.setState({ lesson: { id: "x", step: 0 } as never });
    expect(view().phase).toBe("off");
  });

  it("moving a part doesn't restart anything", async () => {
    open("rc-lowpass");
    useStore.setState({ liveMode: "running" });
    await until("values", () => view().op);
    const opened = vi.spyOn(session, "open");
    useStore.getState().commit((d) => void (d.title = "Another title"));
    await until("the new drawing", () => view().op!.circuit === useStore.getState().circuit);
    expect(opened).not.toHaveBeenCalled();
    opened.mockRestore();
  });
});

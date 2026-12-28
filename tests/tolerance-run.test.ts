/** The runner's tolerance loop: stopping it, and turning it off, without touching the main run. */
import { beforeAll, expect, it, vi } from "vitest";
import { toleranceOf, type ToleranceSettings } from "../src/model/types";
import { runNetlist, type SimResult } from "../src/sim/engine";

// each simulation waits for a turn, so a test can act in the middle of the runs
const gate = { open: true };
vi.mock("../src/sim/client", () => ({
  EngineRestarted: class extends Error {},
  warm: async () => {},
  simulate: async (text: string): Promise<SimResult> => {
    // a worker answers on a later turn of the event loop
    do await new Promise((r) => setTimeout(r, 0));
    while (!gate.open);
    return runNetlist(text);
  },
}));

let store: typeof import("../src/store/store")["useStore"];
let runner: typeof import("../src/sim/runner");
beforeAll(async () => {
  const mem = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  Object.assign(globalThis, { window: globalThis, localStorage: mem, sessionStorage: mem, matchMedia: () => ({ matches: false, addEventListener: () => {} }) });
  ({ useStore: store } = await import("../src/store/store"));
  runner = await import("../src/sim/runner");
  runner.initSimulation();
  const { NetBuilder } = await import("./build");
  const b = new NetBuilder();
  b.part("vdc", ["in", "0"], { V: "10" }, "V1");
  b.part("resistor", ["in", "out"], { R: "1k" }, "R1");
  b.part("resistor", ["out", "0"], { R: "1k" }, "R2");
  store.getState().set({ live: false });
  store.getState().loadCircuit({ ...b.c, analysis: { ...b.c.analysis, kind: "op" } });
});
const setTol = (p: Partial<ToleranceSettings>) => store.getState().commit((d) => void (d.analysis.tol = { ...tol(), ...p }));
const until = async (ok: () => boolean) => {
  for (let k = 0; k < 2000 && !ok(); k++) await new Promise((r) => setTimeout(r, 1));
  expect(ok()).toBe(true);
};
const { tol, tolResult } = { tol: () => toleranceOf(store.getState().circuit), tolResult: () => store.getState().tolResult };

it("runs the parts off their values, after the run at them", async () => {
  setTol({ on: true, runs: "20" });
  await runner.runMain();
  expect(store.getState().result!.vectors.find((v) => v.name === "v(out)")!.re[0]).toBeCloseTo(5, 6);
  expect(tolResult()).toMatchObject({ total: 20, failed: 0, done: true });
  expect(tolResult()!.runs).toHaveLength(20);
  expect(new Set(tolResult()!.runs.map((r) => r.vectors.find((v) => v.name === "v(out)")!.re[0])).size).toBe(20);
});

it("Stop keeps the runs so far, and the main result", async () => {
  setTol({ runs: "1000" });
  store.getState().set({ tolResult: null });
  const run = runner.runMain();
  await until(() => !!tolResult());
  runner.stopTolerance();
  await run;
  const t = tolResult()!;
  expect(t.done).toBe(true);
  expect(t.total).toBe(t.runs.length);
  expect(t.runs.length).toBeLessThan(1000);
  expect(store.getState().status).toBe("done");
});

it("turned off, the spread goes at once, and a run on its way doesn't bring it back", async () => {
  setTol({ runs: "1000" });
  store.getState().set({ tolResult: null });
  const run = runner.runMain();
  await until(() => !!tolResult());
  gate.open = false;
  setTol({ on: false });
  expect(tolResult()).toBeNull();
  gate.open = true;
  await run;
  expect(tolResult()).toBeNull();
  expect(store.getState().status).toBe("done");
});

it("an edit that can't run ends the runs, instead of leaving them on their way", async () => {
  setTol({ on: true, runs: "1000" });
  store.getState().set({ tolResult: null });
  const run = runner.runMain();
  await until(() => !!tolResult());
  const c = store.getState().circuit;
  store.getState().set({ circuit: { ...c, parts: c.parts.map((p) => (p.name === "R1" ? { ...p, params: { ...p.params, R: "1,,k" } } : p)) } });
  await runner.runMain();
  await run;
  expect(store.getState().status).toBe("error");
  expect(tolResult()!.done).toBe(true);
});

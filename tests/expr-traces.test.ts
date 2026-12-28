/** Expressions on the plot are worked out again for every run, whatever its nets are called. */
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Circuit } from "../src/model/types";
import { NetBuilder } from "./build";

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
Object.assign(globalThis, { window: globalThis, localStorage: storage, sessionStorage: storage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
vi.mock("../src/sim/client", async () => ({ simulate: (await import("../src/sim/engine")).runNetlist, warm: async () => {}, EngineRestarted: class extends Error {} }));

let store: typeof import("../src/store/store").useStore;
let runner: typeof import("../src/sim/runner");
beforeAll(async () => {
  ({ useStore: store } = await import("../src/store/store"));
  runner = await import("../src/sim/runner");
});

const divider = (r2: string, extra = false): Circuit => {
  const b = new NetBuilder();
  if (extra) b.part("resistor", ["x", "0"], {}, "R0"), b.part("resistor", ["x", "in"], {}, "R9");
  b.part("vdc", ["in", "0"], { V: "12" }, "V1");
  b.part("resistor", ["in", "m"], { R: "1k" }, "R1");
  b.part("resistor", ["m", "0"], { R: r2 }, "R2");
  b.b.analysis({ kind: "tran", tran: { step: "10u", stop: "1m", start: "0" } });
  return b.c;
};
const value = (src: string) => store.getState().result!.vectors.find((v) => v.name === `= ${src}`)?.re.at(-1);

beforeEach(async () => {
  store.setState({ circuit: divider("1k"), exprs: [], exprErrors: {}, traces: {}, result: null });
  await runner.runMain();
});

it("follows the circuit through a new run, and keeps its colour and tick", async () => {
  expect(runner.addExpr("V(m)/V(in)")).toBeNull();
  expect(value("V(m)/V(in)")).toBeCloseTo(0.5, 6);
  const trace = store.getState().traces["= V(m)/V(in)"];
  expect(trace.visible).toBe(true);
  store.setState({ circuit: divider("3k") });
  await runner.runMain();
  expect(value("V(m)/V(in)")).toBeCloseTo(0.75, 6);
  expect(store.getState().traces["= V(m)/V(in)"]).toEqual(trace);
  // unticked, it stays so
  store.setState({ traces: { ...store.getState().traces, "= V(m)/V(in)": { ...trace, visible: false } } });
  await runner.runMain();
  expect(store.getState().traces["= V(m)/V(in)"].visible).toBe(false);
});

it("takes any pin of a net", () => {
  expect(runner.addExpr("V(R1.2) - V(R2.2)")).not.toBeNull(); // R2.2 is ground, which has no signal
  expect(runner.addExpr("V(R1.1) - V(R2.1)")).toBeNull();
  expect(value("V(R1.1) - V(R2.1)")).toBeCloseTo(6, 6);
});

it("says why when a signal is gone, comes back with it, and can be removed", async () => {
  runner.addExpr("2*V(R0.1)");
  expect(store.getState().exprs).toEqual([]);
  store.setState({ circuit: divider("1k", true) });
  await runner.runMain();
  expect(runner.addExpr("2*V(R0.1)")).toBeNull();
  store.setState({ circuit: divider("1k") });
  await runner.runMain();
  expect(store.getState().exprErrors["2*V(R0.1)"]).toMatch(/no signal called/);
  store.setState({ circuit: divider("1k", true) });
  await runner.runMain();
  expect(store.getState().exprErrors).toEqual({});
  expect(value("2*V(R0.1)")).toBeCloseTo(12, 6);
  runner.removeExpr("2*V(R0.1)");
  expect(store.getState().exprs).toEqual([]);
  expect(value("2*V(R0.1)")).toBeUndefined();
});

it("gives a sweep one trace per run", async () => {
  const c = divider("1k");
  c.analysis.sweep = { on: true, part: c.parts.find((p) => p.name === "R2")!.id, param: "R", values: "1k 3k" };
  store.setState({ circuit: c });
  await runner.runMain();
  expect(runner.addExpr("V(m)/V(in)")).toBeNull();
  await runner.runMain();
  const got = store.getState().result!.vectors.filter((v) => v.name.startsWith("= ")).map((v) => v.re.at(-1)!);
  expect(got).toHaveLength(2);
  expect(got[0]).toBeCloseTo(0.5, 6);
  expect(got[1]).toBeCloseTo(0.75, 6);
});

it("a search after a rewiring reads the signal by its name, not by its net's old number", async () => {
  const { EXAMPLES } = await import("../src/io/examples");
  const c = EXAMPLES.find((e) => e.id === "rlc-bandpass")!.build();
  const labels = async (d: Circuit) => runner.vectorLabels((await import("../src/model/netlist")).generateNetlist(d, (await import("../src/sim/mainOptions")).mainOptions(d)), d);
  // the same circuit, its nets numbered in another order
  const turned = { ...c, parts: [...c.parts].reverse(), wires: [...c.wires].reverse() };
  const [before, after] = [await labels(c), await labels(turned)];
  const [old] = Object.entries(before).find(([, l]) => l === "out")!;
  expect(after[old]).not.toBe("out");
  store.setState({ circuit: turned });
  await runner.seekValue({ part: c.parts.find((p) => p.name === "R1")!.id, param: "R", signal: "out", measure: "Bandwidth", want: "500" }, 500, "Hz");
  const end = store.getState().seekResult!.end!;
  expect(end.found).toBe(true);
  // 2π · 10 mH · 500 Hz = 31.4 Ω
  expect(end.value).toBeGreaterThan(31);
  expect(end.value).toBeLessThan(31.9);
});

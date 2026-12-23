/** What a running simulation reads must be what a normal transient run reads. */
import { beforeAll, describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { meterReadings } from "../src/model/measure";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { tripsIn } from "../src/model/fuse";
import { runNetlist } from "../src/sim/engine";
import { LiveRun } from "../src/sim/liveRun";
import { LiveSession } from "../src/sim/liveSession";
import { asResult, averages, liveValues, waveforms } from "../src/sim/liveView";
import { snapshotAt } from "../src/sim/snapshot";
import { tranOverloads, tranStats } from "../src/sim/tranStats";

// the store wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
const { mainOptions } = await import("../src/sim/runner");

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
const tran = (c: Circuit, stop: string, step: string): Circuit => ({ ...c, analysis: { ...c.analysis, kind: "tran", tran: { stop, step, start: "0" } } });
const change = (c: Circuit, name: string, params: Record<string, string>): Circuit => ({ ...c, parts: c.parts.map((p) => (p.name === name ? { ...p, params: { ...p.params, ...params } } : p)) });

async function running(c: Circuit, step: number, stop: number) {
  const run = new LiveRun(new LiveSession());
  await run.start(c, step, stop / 10);
  while (run.end < stop * 0.999) await run.extend(stop / 10);
  return run;
}

/** Plain transient runs. All before the first running one: two engines in one process share their output (the app gives each its own worker). */
const cases = {
  house: tran(example("house-wiring"), "200m", "100u"),
  overload: tran(change(example("bjt-amp"), "RC", { prated: "1m" }), "20m", "10u"),
  fuse: tran(change(example("lamps-fuse"), "S1", { state: "closed" }), "1", "500u"),
};
const done = {} as Record<keyof typeof cases, Awaited<ReturnType<typeof transient>>>;
beforeAll(async () => {
  for (const k of Object.keys(cases) as (keyof typeof cases)[]) done[k] = await transient(cases[k]);
}, 60_000);

async function transient(c: Circuit) {
  const nl = generateNetlist(c, mainOptions(c));
  const r = await runNetlist(nl.text);
  expect(r.ok).toBe(true);
  return { nl, r };
}

/** The first number of a reading: "560 W" is 560. */
const num = (s: string) => parseFloat(s);

describe("readings of a running simulation", () => {
  it("shows the same meters as a transient run (house wiring)", { timeout: 60_000 }, async () => {
    const c = cases.house;
    const { nl, r } = done.house;
    const want = meterReadings({ kind: "tran", r, nl, circuit: c, t: 0.2 });
    const run = await running(c, 1e-4, 0.2);
    const live = asResult(run, 0.15, run.end)!;
    const got = meterReadings({ kind: "tran", r: live, nl: run.netlist, circuit: c, t: run.end, running: true });
    expect([...got.keys()]).toEqual([...want.keys()]);
    expect(got.size).toBeGreaterThan(1);
    for (const [id, m] of want) m.display.forEach((d, k) => d.startsWith("pf") || expect(Math.abs(num(got.get(id)!.display[k]) - num(d)) / Math.abs(num(d) || 1)).toBeLessThan(0.01));
  });

  it("finds the same parts over their rating", { timeout: 60_000 }, async () => {
    const c = cases.overload;
    const { nl, r } = done.overload;
    const run = await running(c, 1e-5, 0.02);
    const want = tranOverloads(c, tranStats(r, nl, c));
    const s = tranStats(asResult(run, 0.01, run.end)!, run.netlist, c)!;
    const got = tranOverloads(c, { ...s, basis: "running" });
    expect(got.size).toBeGreaterThan(0);
    expect([...got.keys()].sort()).toEqual([...want.keys()].sort());
    for (const o of got.values()) expect(o.message).toContain("Running, over the last");
  });

  it("blows a fuse when a transient run does", { timeout: 60_000 }, async () => {
    const c = cases.fuse;
    const { nl, r } = done.fuse;
    const [trip] = tripsIn(r, nl.spiceNames, c.parts);
    expect(trip).toBeDefined();
    const run = await running(c, 5e-4, Math.min(1, trip.t * 2));
    const [same] = tripsIn(asResult(run, 0, run.end, 1e6), run.netlist.spiceNames, c.parts);
    expect(same.id).toBe(trip.id);
    expect(Math.abs(same.t - trip.t) / trip.t).toBeLessThan(0.05);
  });

  it("averages what is too fast to see, and gives a lamp its RMS current", { timeout: 60_000 }, async () => {
    const c = cases.house;
    const run = await running(c, 1e-4, 0.1);
    const lamp = c.parts.find((p) => p.type === "lamp" && p.name === "CEILING")!;
    // five whole mains cycles: nothing on average, and a 100 W lamp's 0.45 A as heat
    const op = liveValues(run, run.end - 0.06, run.end)!;
    expect(op.partI[lamp.id]).toBeGreaterThan(0.2);
    expect(Math.abs(liveValues(run, run.end - 0.06, run.end, false)!.partI[lamp.id])).toBeLessThan(0.02 * op.partI[lamp.id]);
    // a window narrower than a step is the value at that moment
    const { nl, r } = done.house;
    const net = nl.nets.pinNets.get(lamp.id)![0].toLowerCase();
    const want = snapshotAt(r, nl, c, 0.0333).nodeV[net];
    expect(averages(run, 0.0333, 0.0333)!.values.get(`v(${net})`)!).toBeCloseTo(want, 0);
  });

  it("keeps a narrow spike on the scope however many samples there are", { timeout: 60_000 }, async () => {
    const c = tran(example("house-wiring"), "200m", "50u");
    const run = await running(c, 5e-5, 0.2);
    const name = [...run.chunks[0].index.keys()].find((n) => n === "v(live)" || n === "v(l)")!;
    const mid = run.chunks[4];
    mid.data[mid.index.get(name)!][100] = 9999;
    const [x, y] = waveforms(run, [name], 0, 0.2, 100);
    expect(x.length).toBeLessThan(250);
    expect(x.every((t, i) => i === 0 || t > x[i - 1])).toBe(true);
    expect(Math.max(...(y as number[]))).toBe(9999);
  });
});

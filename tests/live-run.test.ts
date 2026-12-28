import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { defaultAnalysis, type Circuit, type PartInstance } from "../src/model/types";
import { parseSpice } from "../src/model/units";
import { getDef } from "../src/parts/library";
import { LiveRun, NotReady } from "../src/sim/liveRun";
import { LiveEngineLost, LiveSession } from "../src/sim/liveSession";
import { autoRate, stepFor } from "../src/sim/liveDeck";

const defaultParams = (type: string) => Object.fromEntries(getDef(type).params.map((q) => [q.key, q.default]));
const wire = (id: string, x1: number, y1: number, x2: number, y2: number) => ({ id, points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] });

/** A source, 1 kΩ and 100 nF to ground, with the capacitor's top labelled "out". A 1 kHz sine unless V is given. */
function rc(dc?: { V: string }): Circuit {
  const part = (id: string, type: string, name: string, x: number, y: number, rot: number, params: Record<string, string>) => ({ id, type, name, x, y, rot, mirror: false, params: { ...defaultParams(type), ...params } }) as PartInstance;
  return {
    title: "rc",
    parts: [
      dc ? part("v1", "vdc", "V1", 0, 0, 0, dc) : part("v1", "vsin", "V1", 0, 0, 0, { amp: "1", freq: "1k" }),
      part("r1", "resistor", "R1", 50, -30, 0, { R: "1k" }),
      part("c1", "capacitor", "C1", 100, 0, 1, { C: "100n" }),
      part("g1", "ground", "", 0, 30, 0, {}),
      part("l1", "label", "", 100, -30, 0, { name: "out" }),
    ],
    wires: [wire("w1", 0, -30, 20, -30), wire("w2", 80, -30, 100, -30), wire("w3", 0, 30, 100, 30)],
    analysis: { ...defaultAnalysis(), tran: { step: "1u", stop: "1m", start: "0" } },
  };
}

const edited = (c: Circuit, name: string, params: Record<string, string>): Circuit => ({ ...c, parts: c.parts.map((p) => (p.name === name ? { ...p, params: { ...p.params, ...params } } : p)) });

const session = new LiveSession();

/** Named nets and part currents at time t, by a name that survives a restart. */
function values(run: LiveRun, t: number): Map<string, number> {
  const at = run.find(t)!;
  const { c, k } = at;
  const next = Math.min(k + 1, c.t.length - 1);
  const f = next > k ? (t - c.t[k]) / (c.t[next] - c.t[k]) : 0;
  const out = new Map<string, number>();
  for (const [n, i] of c.index) if (/^v\(/.test(n) && !/#|ocp/.test(n)) out.set(n, c.data[i][k] + f * (c.data[i][next] - c.data[i][k]));
  return out;
}

describe("a running simulation", () => {
  for (const ex of EXAMPLES) {
    it(`restarts ${ex.id} without a jump`, { timeout: 120_000 }, async () => {
      const c = ex.build();
      const span = c.analysis.kind === "tran" ? parseSpice(c.analysis.tran.stop) : autoRate(c) * 2;
      const step = Math.min(stepFor(c, span / 5), span / 500);
      const straight = new LiveRun(session);
      await straight.start(c, step, span / 10);
      for (let i = 1; i < 10; i++) await straight.extend(span / 10);

      const broken = new LiveRun(session);
      await broken.start(c, step, span / 10);
      for (let i = 1; i < 5; i++) await broken.extend(span / 10);
      const at = broken.end;
      await broken.edit(c, step, at, span / 10);
      for (let i = 6; i < 10; i++) await broken.extend(span / 10);

      // every part's current is there, from the first samples and after each resume
      for (const run of [straight, broken])
        for (const ch of run.chunks) expect([...ch.nl.currents.values(), ...[...ch.nl.pinVectors.values()].flat()].filter((v) => v && !ch.index.has(v))).toEqual([]);

      // the largest swing of each voltage is the scale its error is judged by
      const worst: [string, number][] = [];
      const range = new Map<string, [number, number]>();
      for (const ch of straight.chunks) for (const [n, i] of ch.index) for (const v of ch.data[i]) {
        const r = range.get(n) ?? [v, v];
        range.set(n, [Math.min(r[0], v), Math.max(r[1], v)]);
      }
      const sums = new Map<string, number>();
      const N = 200;
      for (let i = 1; i < N; i++) {
        const t = at + ((span * 0.99 - at) * i) / N;
        const a = values(straight, t);
        const b = values(broken, t);
        for (const [n, v] of a) sums.set(n, (sums.get(n) ?? 0) + Math.abs(v - (b.get(n) ?? NaN)) / N);
      }
      for (const [n, s] of sums) {
        const r = range.get(n)!;
        worst.push([n, s / Math.max(r[1] - r[0], 0.2 * Math.max(Math.abs(r[0]), Math.abs(r[1])), 0.01)]);
      }
      worst.sort((a, b) => (Number.isNaN(b[1]) ? 1 : b[1]) - (Number.isNaN(a[1]) ? 1 : a[1]));
      expect(straight.retries + broken.retries).toBe(0);
      // the engine controller's fast edges shift with any change of step, far more than with a restart
      expect(worst[0][1], worst[0][0]).toBeLessThan(ex.id === "ecm" ? 0.1 : 0.03);
    });
  }

  it("runs on past the end of one stretch, in step with one long run", { timeout: 60_000 }, async () => {
    const c = rc();
    const run = new LiveRun(session);
    await run.start(c, 1e-6, 5e-3);
    // 20000 steps is the most one stretch gets: this crosses it five times
    while (run.end < 0.1) {
      await run.extend(5e-3);
      run.trim(run.end - 0.02);
    }
    expect(run.retries).toBe(0);
    expect(run.chunks.length).toBeLessThan(8);
    // a 1 kHz sine through 1 kΩ and 100 nF, long after it started
    const w = 2 * Math.PI * 1000;
    const k = w * 1e-4;
    for (const t of [0.0901, 0.0943, 0.0999]) {
      const want = Math.sin(w * t - Math.atan(k)) / Math.hypot(1, k);
      expect(values(run, t).get("v(out)")!).toBeCloseTo(want, 2);
    }
  });

  it("only reads what is new", { timeout: 60_000 }, async () => {
    const run = new LiveRun(session);
    await run.start(rc(), 1e-5, 1e-3);
    for (let i = 0; i < 5; i++) await run.extend(1e-3);
    const t = run.chunks.flatMap((c) => [...c.t]);
    expect(t.every((x, i) => i === 0 || x > t[i - 1])).toBe(true);
    expect(t.at(-1)! - 6e-3).toBeLessThan(2e-5);
  });

  it("keeps what a circuit remembers when it is edited", { timeout: 60_000 }, async () => {
    // the supply is switched off: the capacitor goes on from its 5 V, it doesn't jump
    const c = rc({ V: "5" });
    const run = new LiveRun(session);
    await run.start(c, 1e-6, 1e-3);
    expect(values(run, run.end).get("v(out)")!).toBeCloseTo(5, 2);
    const at = run.end;
    await run.edit(edited(c, "V1", { V: "0" }), 1e-6, at, 3e-4);
    expect(values(run, at + 1e-6).get("v(out)")!).toBeGreaterThan(4.9);
    expect(values(run, at + 1e-4).get("v(out)")!).toBeCloseTo(5 / Math.E, 1);
  });

  it("moves a charged capacitor with its charge, and starts a new one empty", { timeout: 60_000 }, async () => {
    const c = rc({ V: "5" });
    const run = new LiveRun(session);
    await run.start(c, 1e-6, 1e-3);
    // a second 100 nF beside the charged one: they share the charge at once
    const more = { ...c, parts: [...c.parts, { ...c.parts.find((p) => p.name === "C1")!, id: "c2", name: "C2", x: 200 }], wires: [...c.wires, wire("w8", 100, -30, 200, -30), wire("w9", 100, 30, 200, 30)] };
    const at = run.end;
    await run.edit(more, 1e-6, at, 1e-4);
    expect(values(run, at + 2e-6).get("v(out)")!).toBeGreaterThan(2.2);
    expect(values(run, at + 2e-6).get("v(out)")!).toBeLessThan(2.8);
  });

  it("doesn't put a capacitor back at its initial voltage when something is edited", { timeout: 60_000 }, async () => {
    const c = edited(rc({ V: "0" }), "C1", { ic: "5" });
    const run = new LiveRun(session);
    await run.start(c, 1e-6, 2e-4);
    const at = run.end;
    const was = values(run, at).get("v(out)")!;
    expect(was).toBeLessThan(2);
    await run.edit(edited(c, "R1", { R: "10k" }), 1e-6, at, 1e-4);
    expect(Math.abs(values(run, at + 2e-6).get("v(out)")! - was)).toBeLessThan(0.02);
  });

  it("an edit whose engine was lost is still to be made", { timeout: 60_000 }, async () => {
    const c = EXAMPLES.find((e) => e.id === "lamps-fuse")!.build();
    let session = new LiveSession();
    let lose = false;
    const run = new LiveRun({
      advance: (t) => session.advance(t),
      open: async (deck, t) => {
        if (!lose) return session.open(deck, t);
        lose = false;
        session = new LiveSession();
        throw new LiveEngineLost();
      },
    });
    await run.start(c, 5e-3, 0.05);
    const blown = { ...c, parts: c.parts.map((p) => (p.type === "fuse" ? { ...p, params: { ...p.params, state: "blown" } } : p)) };
    lose = true;
    await expect(run.edit(blown, 5e-3, run.end, 0.05)).rejects.toThrow(LiveEngineLost);
    expect(run.differs(blown)).toBe(true);
    await run.edit(blown, 5e-3, run.end, 0.05);
    expect(run.differs(blown)).toBe(false);
  });

  it("says what is wrong with a circuit that can't run", async () => {
    const c = rc();
    await expect(new LiveRun(session).start({ ...c, parts: c.parts.filter((p) => p.type !== "ground") }, 1e-5, 1e-3)).rejects.toBeInstanceOf(NotReady);
  });
});

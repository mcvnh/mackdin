/** Every lesson's tasks: not done at first, and done once solved the way its hint says, with real results. */
import { describe, expect, it } from "vitest";
import { fusesToBlow } from "../src/model/fuse";
import { generateNetlist } from "../src/model/netlist";
import { overloads } from "../src/model/power";
import type { Circuit } from "../src/model/types";
import { LESSONS, type LessonState } from "../src/lessons/lessons";
import { runNetlist } from "../src/sim/engine";
import { withLoopGains } from "../src/sim/loopGain";
import { opFromValues } from "../src/sim/snapshot";
import { CircuitBuilder } from "../src/io/examples";

async function simulate(c: Circuit): Promise<LessonState> {
  const live = generateNetlist(c, { analysis: "op", saveCurrents: true, pinCurrents: true });
  const op = await runNetlist(live.text);
  expect(op.ok, op.errors.join("\n")).toBe(true);
  const by = new Map(op.vectors.map((v) => [v.name, v.re[0]]));
  const nl = generateNetlist(c);
  expect(nl.errors).toEqual([]);
  const r = await withLoopGains(await runNetlist(nl.text), nl, runNetlist);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  expect(r.stoppedAt).toBeUndefined();
  return { circuit: c, liveOp: opFromValues(live, c, [...by.keys()], (n) => by.get(n)), result: r, netlist: nl };
}
const set = (name: string, params: Record<string, string>) => (c: Circuit) => void Object.assign(c.parts.find((p) => p.name === name)!.params, params);

/** How to do each task, in order. The live simulation blows an overloaded fuse by itself. */
const SOLVE: Record<string, ((c: Circuit) => void | Promise<void>)[]> = {
  "led-resistor": [set("S1", { state: "closed" }), set("R1", { R: "1.5k" })],
  "divider-load": [set("S1", { state: "closed" }), (c) => { set("R1", { R: "1k" })(c); set("R2", { R: "1k" })(c); }],
  "transistor-switch": [set("RB", { R: "560" })],
  "regulator-heat": [set("V1", { V: "7.6" })],
  "opamp-gain": [set("Rf", { R: "25k" }), (c) => { set("Rin", { R: "10k" })(c); set("Rf", { R: "100k" })(c); }],
  "rc-corner": [(c) => void (c.analysis.kind = "ac"), set("C1", { C: "100n" })],
  "supply-ripple": [set("C1", { C: "470u" })],
  "fuse-rating": [
    async (c) => {
      set("S1", { state: "closed" })(c);
      const blow = fusesToBlow(c.parts, (await simulate(c)).liveOp!.partI);
      expect(blow.map((b) => b.name)).toEqual(["F1"]);
      set("F1", { state: "blown" })(c);
    },
    set("F1", { rating: "1.6", state: "intact" }),
  ],
  flyback: [
    (c) => {
      const b = new CircuitBuilder("x");
      b.c = c;
      const k = c.parts.find((p) => p.name === "K1")!;
      const d = b.add("diode", k.x - 90, k.y, { name: "D9", rot: 3 });
      b.wire([d, 1], [k.id, 0]).wire([d, 0], [k.id, 1]);
    },
  ],
  "phase-margin": [set("RISO", { R: "47" }), (c) => void (c.analysis.kind = "tran")],
};

describe("lessons", () => {
  it("have unique ids and answers that exist", () => {
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
    for (const l of LESSONS) for (const s of l.steps) if (s.kind === "ask") expect(s.options[s.answer]).toBeDefined();
  });
  for (const l of LESSONS)
    it(l.title, async () => {
      const c = structuredClone(l.build());
      let state = await simulate(c);
      const tasks = l.steps.filter((s) => s.kind === "do");
      expect(SOLVE[l.id]).toHaveLength(tasks.length);
      // what the text says the plot shows
      const peak = (name: string) => state.result!.vectors.find((v) => v.name === state.netlist!.probes.find((p) => p.label === name)!.vector)!;
      if (l.id === "flyback") expect(Math.abs(Math.max(...peak("collector").re) - 700)).toBeLessThan(60);
      const at = (name: string) => state.liveOp!.nodeV[state.netlist!.nets.pinNets.get(c.parts.find((p) => p.name === name)!.id)![0].toLowerCase()];
      if (l.id === "divider-load") expect(at("mid")).toBeCloseTo(4.5, 2);
      if (l.id === "transistor-switch") expect(Math.abs(at("collector") - 4)).toBeLessThan(0.3);
      if (l.id === "regulator-heat") {
        const hot = async (V: string) => {
          set("V1", { V })(c);
          state = await simulate(c);
          return [at("out"), overloads(c, state.liveOp!).size];
        };
        expect((await hot("6"))[0]).toBeCloseTo(4, 0);
        expect((await hot("7.5"))[1]).toBe(0);
        expect((await hot("12"))[1]).toBe(1);
      }
      if (l.id === "supply-ripple") {
        const y = peak("out").re.filter((_, i) => state.result!.x!.re[i] > 0.055);
        expect(Math.max(...y) - Math.min(...y)).toBeCloseTo(1.5, 1);
      }
      for (const [k, t] of tasks.entries()) {
        expect(t.done(state), `“${t.text}” is done before it is started`).toBe(false);
        expect(t.done({ ...state, result: null, liveOp: null })).toBe(false);
        await SOLVE[l.id][k](c);
        state = await simulate(c);
        expect(t.done(state), `“${t.text}” isn't recognised as done`).toBe(true);
      }
    });
});

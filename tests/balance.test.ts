/**
 * Oscillators start, though a run begins where they are exactly balanced; circuits that are at rest
 * are left as they are.
 */
import { describe, expect, it } from "vitest";
import { defaultAnalysis, type Circuit } from "../src/model/types";
import { generateNetlist } from "../src/model/netlist";
import { pushedNetlist, startedMessage, upset } from "../src/sim/balance";
import { runNetlist, type SimResult } from "../src/sim/engine";
import { LiveRun } from "../src/sim/liveRun";
import { LiveSession } from "../src/sim/liveSession";
import { mainOptions } from "../src/sim/mainOptions";
import { NetBuilder } from "./build";

type Build = (b: NetBuilder, T: number) => void;
const STEPS = 200;

const circuit = (build: Build, T: number, periods: number): Circuit => {
  const b = new NetBuilder();
  build(b, T);
  return { ...b.c, analysis: { ...defaultAnalysis(), kind: "tran", tran: { step: `${T / STEPS}`, stop: `${periods * T}`, start: "0" } } };
};
const signals = (r: SimResult) => (n: string) => r.vectors.find((v) => v.name === n)?.re;

/** As the Run button does it. */
async function run(build: Build, T = 1e-3, periods = 6) {
  const c = circuit(build, T, periods);
  const nl = generateNetlist(c, mainOptions(c));
  expect(nl.errors).toEqual([]);
  const first = await runNetlist(nl.text);
  expect(first.errors).toEqual([]);
  expect(first.convergence).toBeUndefined();
  const u = await upset(c, nl, signals(first), { at: 0, step: T / STEPS }, async (push) => {
    const r = await runNetlist(pushedNetlist(c, mainOptions(c), push)!);
    return { result: r, x: r.x!.re, at: signals(r) };
  });
  const r = u?.result ?? first;
  return { started: u?.started ?? [], x: r.x!.re, v: (n: string) => signals(r)(`v(${n})`)! };
}

/** when a signal rises through a level, between samples */
const rises = (x: ArrayLike<number>, y: ArrayLike<number>, level: number) => {
  const out: number[] = [];
  for (let k = 1; k < y.length; k++) if (y[k - 1] < level && y[k] >= level) out.push(x[k - 1] + ((x[k] - x[k - 1]) * (level - y[k - 1])) / (y[k] - y[k - 1]));
  return out;
};
const period = (x: ArrayLike<number>, y: ArrayLike<number>, level: number) => {
  const u = rises(x, y, level);
  return u.at(-1)! - u.at(-2)!;
};

const rails = (b: NetBuilder) => {
  b.part("vdc", ["vp", "0"], { V: "10" });
  b.part("vdc", ["0", "vn"], { V: "10" });
};
/** 50 % of the output back to +: a period of 2RC·ln 3 */
const relaxation = (type: string, params: Record<string, string>): Build => (b, T) => {
  rails(b);
  b.part(type, ["cap", "fb", "q", "vp", "vn"], params);
  b.part("resistor", ["q", "cap"], { R: "10k" });
  b.part("capacitor", ["cap", "0"], { C: `${T / (2 * Math.log(3)) / 1e4}` });
  b.part("resistor", ["q", "fb"], { R: "10k" });
  b.part("resistor", ["fb", "0"], { R: "10k" });
};
const astable: Build = (b, T) => {
  b.part("vdc", ["v", "0"], { V: "5" });
  for (const [a, z] of [["1", "2"], ["2", "1"]]) {
    b.part("npn", [`c${a}`, `b${a}`, "0"]);
    b.part("resistor", ["v", `c${a}`], { R: "1k" });
    b.part("resistor", ["v", `b${a}`], { R: "10k" });
    b.part("capacitor", [`c${a}`, `b${z}`], { C: `${T / 1.386 / 1e4}` });
  }
};

describe("an oscillator starts", () => {
  it.each([
    ["comparator", { output: "pp" }, 1e-3],
    ["comparator", { output: "pp" }, 0.1],
    ["opamp5", {}, 1e-3],
    ["opamp_ic", { model: "TL072" }, 1e-3],
    ["opamp_ic", { model: "LM358" }, 0.1],
  ] as const)("with a %s %o, period %d s", async (type, params, T) => {
    const { started, x, v } = await run(relaxation(type, params), T);
    expect(started).toEqual(["U1"]);
    expect(period(x, v("q"), 0) / T).toBeCloseTo(1, 1);
  });

  it("an integrator and a comparator make a triangle", async () => {
    const T = 1e-2;
    const { started, x, v } = await run((b) => {
      rails(b);
      b.part("opamp_ic", ["m", "0", "tri", "vp", "vn"], { model: "TL072" });
      b.part("resistor", ["sq", "m"], { R: "10k" });
      b.part("capacitor", ["m", "tri"], { C: `${T / 2e4}` });
      b.part("opamp_ic", ["0", "fb", "sq", "vp", "vn"], { model: "TL072" });
      b.part("resistor", ["tri", "fb"], { R: "10k" });
      b.part("resistor", ["sq", "fb"], { R: "20k" });
    }, T);
    // only the comparator: the ramp has no jump in it
    expect(started).toEqual(["U2"]);
    expect(Math.max(...v("tri"))).toBeLessThan(5);
    expect(period(x, v("tri"), 0) / T).toBeCloseTo(1, 1);
  });

  it("two inverters", async () => {
    const { started, x, v } = await run((b, T) => {
      b.part("not", ["a", "m"]);
      b.part("not", ["m", "q"]);
      b.part("resistor", ["m", "a"], { R: "10k" });
      b.part("capacitor", ["a", "q"], { C: `${T / 2.2 / 1e4}` });
      b.part("resistor", ["q", "0"], { R: "1Meg" });
    });
    expect(started.length).toBe(2);
    expect(period(x, v("q"), 2.5) / 1e-3).toBeCloseTo(1, 0);
  });

  it.each([1e-5, 1e-3])("two equal transistors, period about %d s", async (T) => {
    const { x, v } = await run(astable, T, 10);
    expect(period(x, v("c1"), 2.5) / T).toBeCloseTo(1, 0);
    expect(rises(x, v("c1"), 2.5).length).toBeGreaterThan(5);
  });

  it("a Schmitt inverter starts by itself, without a warning", async () => {
    const T = 1e-3;
    const { started, x, v } = await run((b) => {
      b.part("schmitt", ["a", "q"]);
      b.part("resistor", ["q", "a"], { R: "10k" });
      b.part("capacitor", ["a", "0"], { C: `${T / Math.log(1.5 * 1.5) / 1e4}` });
    }, T);
    expect(started).toEqual([]);
    expect(period(x, v("q"), 2.5) / T).toBeCloseTo(1, 1);
  });
});

it("a latch of two gates or two transistors doesn't rest half-way", async () => {
  const gates = await run((b) => {
    b.part("nor", ["0", "nq", "q"]);
    b.part("nor", ["0", "q", "nq"]);
  });
  expect(Math.abs(gates.v("q").at(-1)! - gates.v("nq").at(-1)!)).toBeGreaterThan(4.9);
  const bjts = await run((b) => {
    b.part("vdc", ["v", "0"], { V: "5" });
    for (const [a, z] of [["1", "2"], ["2", "1"]]) {
      b.part("npn", [`c${a}`, `b${a}`, "0"]);
      b.part("resistor", ["v", `c${a}`], { R: "1k" });
      b.part("resistor", [`c${z}`, `b${a}`], { R: "10k" });
    }
  });
  expect(Math.abs(bjts.v("c1").at(-1)! - bjts.v("c2").at(-1)!)).toBeGreaterThan(4);
});

describe("a circuit at rest stays as it is", () => {
  const signal = (b: NetBuilder) => {
    rails(b);
    b.part("vdc", ["i", "0"], { V: "1" });
  };
  const still: [string, Build][] = [
    ["an op-amp amplifier with a load capacitor", (b) => {
      signal(b);
      b.part("opamp_ic", ["m", "i", "q", "vp", "vn"]);
      b.part("resistor", ["q", "m"], { R: "20k" });
      b.part("resistor", ["m", "0"], { R: "10k" });
      b.part("capacitor", ["q", "0"], { C: "1u" });
    }],
    // pushing the buffer could trip the comparator, which has settled
    ["a buffer into a comparator with hysteresis", (b) => {
      signal(b);
      b.part("opamp_ic", ["q", "i", "q", "vp", "vn"]);
      b.part("resistor", ["q", "fb"], { R: "10k" });
      b.part("resistor", ["o", "fb"], { R: "10k" });
      b.part("comparator", ["0", "fb", "o", "vp", "vn"], { output: "pp" });
    }],
    ["a transistor amplifier without a signal", (b) => {
      b.part("vdc", ["v", "0"], { V: "12" });
      b.part("resistor", ["v", "b"], { R: "47k" });
      b.part("resistor", ["b", "0"], { R: "10k" });
      b.part("npn", ["c", "b", "e"]);
      b.part("resistor", ["v", "c"], { R: "4.7k" });
      b.part("resistor", ["e", "0"], { R: "1k" });
      b.part("capacitor", ["e", "0"], { C: "100u" });
      b.part("capacitor", ["c", "o"], { C: "10u" });
      b.part("resistor", ["o", "0"], { R: "10k" });
    }],
  ];
  it.each(still)("%s", async (_name, build) => {
    expect((await run(build)).started).toEqual([]);
  });
});

it("a charge left on a capacitor by the push isn't an oscillator", async () => {
  // a peak detector: the diode lets the push's charge in, and nothing lets it out
  for (const bleed of ["", "1Meg"])
    for (const [T, flip] of [[2e-3, 1], [2e-4, 1], [2e-3, -1]]) {
      const r = await run((b) => {
        rails(b);
        b.part("vdc", ["in", "0"], { V: String(2 * flip) });
        b.part("opamp_ic", ["pk", "in", "o", "vp", "vn"], { model: "TL072" });
        b.part("diode", flip > 0 ? ["o", "pk"] : ["pk", "o"]);
        b.part("capacitor", ["pk", "0"], { C: "100n" });
        if (bleed) b.part("resistor", ["pk", "0"], { R: bleed });
      }, T);
      expect(r.started).toEqual([]);
      expect(r.v("pk").at(-1)).toBeCloseTo(2 * flip, 1);
    }
});

describe("the running simulation", () => {
  const session = new LiveSession();
  const T = 1e-3;

  it("starts an oscillator, and keeps it going", async () => {
    const live = new LiveRun(session);
    await live.start(circuit(relaxation("opamp_ic", { model: "TL072" }), T, 6), T / STEPS, T / 2);
    for (let k = 0; k < 8; k++) await live.extend(T / 2);
    const x: number[] = [];
    const y: number[] = [];
    for (const c of live.chunks) for (let k = 0; k < c.t.length; k++) (x.push(c.t[k]), y.push(c.data[c.index.get("v(q)")!][k]));
    expect(x.every((t, k) => !k || t >= x[k - 1])).toBe(true);
    expect(period(x, y, 0) / T).toBeCloseTo(1, 1);
  });

  it("starts one whose supply is switched on while it runs", async () => {
    const build = (state: string): Build => (b) => {
      b.part("vdc", ["bat", "0"], { V: "5" });
      b.part("switch", ["bat", "v"], { state });
      b.part("comparator", ["cap", "fb", "q", "v", "0"]);
      b.part("resistor", ["v", "q"], { R: "1k" });
      b.part("resistor", ["q", "cap"], { R: "100k" });
      b.part("capacitor", ["cap", "0"], { C: `${T / 1.5e5}` });
      for (const n of ["q", "0", "v"]) b.part("resistor", [n, "fb"], { R: "100k" });
    };
    const c = circuit(build("open"), T, 6);
    const live = new LiveRun(session);
    await live.start(c, T / STEPS, T / 2);
    const on = { ...c, parts: c.parts.map((p) => (p.type === "switch" ? { ...p, params: { ...p.params, state: "closed" } } : p)) };
    await live.edit(on, T / STEPS, live.end, T / 2);
    for (let k = 0; k < 10; k++) await live.extend(T / 2);
    const c1 = live.chunks.at(-1)!;
    const q = live.chunks.slice(-4).flatMap((k) => [...k.data[k.index.get("v(q)")!]]);
    expect(c1.t.at(-1)).toBeCloseTo(6e-3, 5);
    expect(Math.max(...q) - Math.min(...q)).toBeGreaterThan(4);
  });

  it("leaves a stretch alone when nothing was balanced", async () => {
    const live = new LiveRun(session);
    await live.start(circuit(still(), T, 6), T / STEPS, T / 2);
    expect(live.chunks.length).toBe(1);
    const c = live.chunks[0];
    const y = c.data[c.index.get("v(q)")!];
    expect(Math.max(...y) - Math.min(...y)).toBeLessThan(1e-3);
  });
  const still = (): Build => (b) => {
    rails(b);
    b.part("vdc", ["i", "0"], { V: "1" });
    b.part("opamp_ic", ["q", "i", "q", "vp", "vn"]);
  };
});

it("says which parts it was", () => {
  expect(startedMessage(["U1"])).toMatch(/^U1 started/);
  expect(startedMessage(["U1", "U2"])).toMatch(/^U1 and U2 started/);
  expect(startedMessage(["A", "B", "C", "D"])).toMatch(/^A, B, C and others started/);
});

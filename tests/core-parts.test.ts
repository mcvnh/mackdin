import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { getDef, defaultParams, logicLevel, ohmsFrom, cleanExpr, crystalL } from "../src/parts/library";
import { overloadOf } from "../src/model/power";

type Result = Awaited<ReturnType<typeof runNetlist>>;

/** SPICE for one part with its pins on the given nodes (plus the models it needs). */
function partSpice(type: string, nets: string[], params: Record<string, string> = {}, analysis: "op" | "tran" | "ac" = "tran", name = "U1") {
  const def = getDef(type);
  const models: string[] = [];
  const inst = { id: name, type, name, x: 0, y: 0, rot: 0 as const, mirror: false, params: { ...defaultParams(def), ...params } };
  const errors: string[] = [];
  const lines = def.spice!(inst, nets, {
    model: (t) => void (models.includes(t) || models.push(t)),
    include() {},
    error: (m) => void errors.push(m),
    name: (p = def.prefix) => `${p}${name}`,
    analysis,
  });
  if (errors.length) throw new Error(errors.join("; "));
  return [...models, ...lines].join("\n");
}

async function sim(text: string): Promise<Result> {
  const r = await runNetlist(`test\n${text}\n.end`);
  expect(r.errors, r.errors.join("\n")).toEqual([]);
  expect(r.ok).toBe(true);
  return r;
}

const vecOf = (r: Result, name: string) => {
  const v = r.vectors.find((x) => x.name === name.toLowerCase());
  if (!v) throw new Error(`missing ${name} in ${r.vectors.map((x) => x.name).join(", ")}`);
  return v.re;
};
const op = (r: Result, name: string) => vecOf(r, name)[0];
/** value of a vector at time t in a transient run */
const at = (r: Result, name: string, t: number) => {
  const x = r.x!.re;
  const v = vecOf(r, name);
  const k = x.findIndex((q) => q >= t);
  return v[k < 0 ? v.length - 1 : k];
};

describe("JFETs", () => {
  it("an N-JFET conducts at Vgs = 0 and pinches off below Vto", async () => {
    const j = partSpice("njfet", ["d", "g", "0"]);
    const on = await sim(`${j}\nVd vd 0 10\nVm vd d 0\nVg g 0 0\n.op`);
    // saturation: Id = β·Vto² = 1.304 mA/V² × 9 V² ≈ 11.7 mA (plus a little channel-length modulation)
    expect(op(on, "i(vm)")).toBeGreaterThan(11e-3);
    expect(op(on, "i(vm)")).toBeLessThan(13e-3);
    const off = await sim(`${j}\nVd vd 0 10\nVm vd d 0\nVg g 0 -4\n.op`);
    expect(Math.abs(op(off, "i(vm)"))).toBeLessThan(1e-6);
  });

  it("a P-JFET conducts at Vgs = 0 and pinches off with the gate above the source", async () => {
    const j = partSpice("pjfet", ["d", "g", "s"]);
    const on = await sim(`${j}\nVs s 0 10\nVm d 0 0\nVg g 0 10\n.op`);
    expect(op(on, "i(vm)")).toBeGreaterThan(5e-3);
    const off = await sim(`${j}\nVs s 0 10\nVm d 0 0\nVg g 0 14\n.op`);
    expect(Math.abs(op(off, "i(vm)"))).toBeLessThan(1e-6);
  });
});

describe("thyristors", () => {
  it("an SCR stays off, fires on a gate pulse, keeps conducting after it, and drops out when the current stops", async () => {
    const x = partSpice("scr", ["a", "k", "g"]);
    // 12 V through 100 Ω; a 1 ms gate pulse at 1 ms; the supply dips to 0 at 6 ms and comes back at 7 ms
    const r = await sim(`${x}\nVs s 0 PWL(0 12 6m 12 6.1m 0 7m 0 7.1m 12)\nRl s a 100\nVk k 0 0\nVg gs 0 PULSE(0 5 1m 1u 1u 1m 100m)\nRg gs g 1k\n.tran 10u 9m`);
    expect(Math.abs(at(r, "i(vk)", 0.5e-3))).toBeLessThan(1e-4);
    expect(at(r, "i(vk)", 1.5e-3)).toBeGreaterThan(0.09);
    // gate released at 2 ms: still on
    expect(at(r, "i(vk)", 4e-3)).toBeGreaterThan(0.09);
    // after the supply interruption it stays off
    expect(Math.abs(at(r, "i(vk)", 8.5e-3))).toBeLessThan(1e-3);
  });

  it("in live simulation an SCR is off, and conducts while its gate is driven", async () => {
    const run = (vg: number) => sim(`${partSpice("scr", ["a", "k", "g"], {}, "op")}\nVs s 0 12\nRl s a 100\nVk k 0 0\nVg gs 0 ${vg}\nRg gs g 1k\n.op`);
    expect(Math.abs(op(await run(0), "i(vk)"))).toBeLessThan(1e-4);
    expect(op(await run(5), "i(vk)")).toBeGreaterThan(0.09);
  });

  it("a TRIAC fires in both directions, from gate pulses of either polarity", async () => {
    const x = partSpice("triac", ["mt2", "0", "g"]);
    for (const [vs, vg] of [
      [12, 5],
      [-12, -5],
      [-12, 5],
    ]) {
      const r = await sim(`${x}\nVs s 0 ${vs}\nRl s m 100\nVm m mt2 0\nVg gs 0 PULSE(0 ${vg} 1m 1u 1u 1m 100m)\nRg gs g 470\n.tran 10u 4m`);
      expect(Math.abs(at(r, "i(vm)", 0.5e-3)), `off before the pulse (${vs} V, gate ${vg} V)`).toBeLessThan(1e-3);
      expect(Math.abs(at(r, "i(vm)", 3.5e-3)), `latched after the pulse (${vs} V, gate ${vg} V)`).toBeGreaterThan(0.09);
    }
  });

  it("a DIAC blocks below breakover and snaps back once it conducts", async () => {
    const d = partSpice("diac", ["a", "0"]);
    const below = await sim(`${d}\nVs a 0 20\n.op`);
    expect(Math.abs(op(below, "i(vs)"))).toBeLessThan(20e-6);
    // driven with 10 mA it sits at about Vbo − snap-back
    const on = await sim(`${d}\nIs 0 a 10m\n.op`);
    expect(op(on, "v(a)")).toBeGreaterThan(25);
    expect(op(on, "v(a)")).toBeLessThan(28);
    const rev = await sim(`${d}\nIs a 0 10m\n.op`);
    expect(op(rev, "v(a)")).toBeCloseTo(-op(on, "v(a)"), 3);
  });
});

describe("light-sensitive parts", () => {
  it("a photodiode's reverse current is proportional to the light", async () => {
    const run = async (light: string) => sim(`${partSpice("photodiode", ["0", "k"], { light })}\nVs s 0 5\nR1 s k 10k\n.op`);
    // 50 % = 100 lux → 5 µA (50 µA at 1000 lux); 66.7 % = 1000 lux → 50 µA
    const v100 = 5 - op(await run("50"), "v(k)");
    const v1000 = 5 - op(await run("66.6667"), "v(k)");
    expect(v100).toBeCloseTo(0.05, 2);
    expect(v1000 / v100).toBeCloseTo(10, 0);
  });

  it("a phototransistor passes about its set collector current at 1000 lux", async () => {
    const r = await sim(`${partSpice("phototransistor", ["c", "0"], { light: "66.6667" })}\nVs s 0 10\nR1 s c 1k\n.op`);
    // 1 mA through 1 kΩ
    expect(10 - op(r, "v(c)")).toBeGreaterThan(0.85);
    expect(10 - op(r, "v(c)")).toBeLessThan(1.15);
  });

  it("an optocoupler's collector current is the LED current times the CTR", async () => {
    const r = await sim(`${partSpice("optocoupler", ["a", "0", "c", "0"], { ctr: "50" })}\nIf 0 a 10m\nVs s 0 10\nR1 s c 100\n.op`);
    // 50 % of 10 mA = 5 mA → 0.5 V across 100 Ω
    expect(10 - op(r, "v(c)")).toBeCloseTo(0.5, 1);
  });
});

describe("bridge rectifier", () => {
  it("gives a positive output for both half-cycles, two diode drops below the peak", async () => {
    const r = await sim(`${partSpice("bridge", ["ac1", "ac2", "p", "n"])}\nVac ac1 ac2 SIN(0 10 50)\nRg ac2 0 1Meg\nRl p n 1k\nVn n 0 0\n.tran 50u 40m`);
    const x = r.x!.re;
    const out = vecOf(r, "v(p)");
    expect(Math.min(...out)).toBeGreaterThan(-0.05);
    const peak = Math.max(...out);
    expect(peak).toBeGreaterThan(8.2);
    expect(peak).toBeLessThan(9);
    // positive peaks in both half-cycles: at 5 ms and at 15 ms
    expect(at(r, "v(p)", 5e-3)).toBeGreaterThan(8);
    expect(at(r, "v(p)", 15e-3)).toBeGreaterThan(8);
    expect(x.length).toBeGreaterThan(10);
  });
});

describe("new sources", () => {
  it("behavioural source follows a formula of a named net and of time", async () => {
    const v = await sim(`${partSpice("bsource", ["out", "0"], { expr: "2*V(in) + 1" }, "op")}\nVin in 0 1.5\nRl out 0 1k\n.op`);
    expect(op(v, "v(out)")).toBeCloseTo(4, 6);
    const i = await sim(`${partSpice("bsource", ["out", "0"], { out: "i", expr: "1m*V(in)" }, "op")}\nVin in 0 2\nRl out 0 1k\n.op`);
    // 2 mA out of + through 1 kΩ
    expect(op(i, "v(out)")).toBeCloseTo(2, 6);
    const t = await sim(`${partSpice("bsource", ["out", "0"], { expr: "5*(time > 1m)" })}\nRl out 0 1k\n.tran 10u 2m`);
    expect(at(t, "v(out)", 0.5e-3)).toBeCloseTo(0, 3);
    expect(at(t, "v(out)", 1.5e-3)).toBeCloseTo(5, 3);
  });

  it("the formula keeps only expression characters, so it can't add netlist lines", () => {
    expect(cleanExpr("2*V(in)\n.control\nshell rm -rf\n")).toBe("2*V(in) .control shell rm -rf");
    expect(cleanExpr('V(a,b)^2 ; "x"')).toBe("V(a,b)^2 x");
  });

  it("exponential source rises and falls with its time constants", async () => {
    const r = await sim(`${partSpice("vexp", ["a", "0"], { tau1: "0.1m", td2: "1m", tau2: "0.2m" })}\nRl a 0 1k\n.tran 2u 2m`);
    expect(at(r, "v(a)", 0.1e-3)).toBeCloseTo(5 * (1 - Math.exp(-1)), 1);
    expect(at(r, "v(a)", 0.9e-3)).toBeGreaterThan(4.9);
    expect(at(r, "v(a)", 1.2e-3)).toBeLessThan(5 * Math.exp(-1) + 0.2);
  });

  it("pulse and PWL current sources push their current out of the arrow's terminal", async () => {
    const p = await sim(`${partSpice("ipulse", ["a", "0"], { i2: "2m", delay: "0.2m", width: "0.5m", period: "2m" })}\nRl a 0 1k\n.tran 5u 1m`);
    expect(at(p, "v(a)", 0.1e-3)).toBeCloseTo(0, 3);
    expect(at(p, "v(a)", 0.5e-3)).toBeCloseTo(2, 2);
    const w = await sim(`${partSpice("ipwl", ["a", "0"], { points: "0 0 1m 10m" })}\nRl a 0 100\n.tran 10u 1m`);
    expect(at(w, "v(a)", 0.5e-3)).toBeCloseTo(0.5, 2);
  });
});

describe("new passives and switches", () => {
  it("electrolytic capacitor warns on reverse bias and over-voltage, not in normal use", () => {
    const c = { id: "c", type: "electrolytic", name: "C1", x: 0, y: 0, rot: 0 as const, mirror: false, params: defaultParams(getDef("electrolytic")) };
    expect(overloadOf(c, 0, 0, 12)).toBeNull();
    expect(overloadOf(c, 0, 0, -0.5)).toBeNull();
    expect(overloadOf(c, 0, 0, -5)?.message).toMatch(/reverse biased/);
    expect(overloadOf(c, 0, 0, 30)?.message).toMatch(/over its 25 V rating/);
  });

  it("crystal has its series resonance at the set frequency", async () => {
    expect(crystalL({ freq: "1Meg", cm: "10f" })).toBeCloseTo(1 / ((2 * Math.PI * 1e6) ** 2 * 10e-15), 6);
    const x = partSpice("crystal", ["a", "b"], {}, "ac");
    // a 1 V AC source through the crystal into 50 Ω: the current peaks at the series resonance
    const r = await sim(`${x}\nVs a 0 DC 0 AC 1\nRl b 0 50\n.ac lin 401 0.998Meg 1.002Meg`);
    const f = r.x!.re;
    const vb = vecOf(r, "v(b)");
    const im = r.vectors.find((v) => v.name === "v(b)")!.im!;
    const mag = vb.map((re, k) => Math.hypot(re, im[k]));
    const k = mag.indexOf(Math.max(...mag));
    expect(f[k] / 1e6).toBeCloseTo(1, 3);
    // at resonance only Rm (50 Ω) is left in series: half the voltage across the load
    expect(mag[k]).toBeCloseTo(0.5, 1);
  });

  it("speaker is its coil resistance at DC and warns over its power rating", async () => {
    const r = await sim(`${partSpice("speaker", ["a", "0"], {}, "op")}\nVs a 0 1\n.op`);
    expect(-op(r, "i(vs)")).toBeCloseTo(1 / 6.5, 4);
    const s = { id: "s", type: "speaker", name: "LS1", x: 0, y: 0, rot: 0 as const, mirror: false, params: defaultParams(getDef("speaker")) };
    expect(overloadOf(s, 0.5, 0.2)).toBeNull();
    expect(overloadOf(s, 3, 0.7)?.message).toMatch(/over its 1 W rating/);
  });

  it("voltage-controlled switch follows its control voltage", async () => {
    const sw = partSpice("vswitch", ["a", "b", "c", "0"], {}, "op");
    const on = await sim(`${sw}\nVs a 0 5\nRl b 0 1k\nVc c 0 3\n.op`);
    expect(op(on, "v(b)")).toBeCloseTo(5, 3);
    const off = await sim(`${sw}\nVs a 0 5\nRl b 0 1k\nVc c 0 2\n.op`);
    expect(op(off, "v(b)")).toBeLessThan(1e-3);
  });
});

describe("new logic parts", () => {
  const Y = 5 * (10e3 / 10050);

  it.each([
    ["and3", (a: number, b: number, c: number) => a & b & c],
    ["or3", (a: number, b: number, c: number) => a | b | c],
  ] as const)("%s truth table", async (type, f) => {
    for (let k = 0; k < 8; k++) {
      const [a, b, c] = [k & 1, (k >> 1) & 1, (k >> 2) & 1];
      const r = await sim(`${partSpice(type, ["a", "b", "c", "y"], {}, "op")}\nVa a 0 ${a * 5}\nVb b 0 ${b * 5}\nVc c 0 ${c * 5}\nRl y 0 10k\n.op`);
      expect(op(r, "v(y)"), `${type}(${a},${b},${c})`).toBeCloseTo(f(a, b, c) * Y, 1);
    }
  });

  it("buffer copies its input", async () => {
    for (const a of [0, 1]) {
      const r = await sim(`${partSpice("buffer", ["a", "y"], {}, "op")}\nVa a 0 ${a * 5}\nRl y 0 10k\n.op`);
      expect(op(r, "v(y)")).toBeCloseTo(a * Y, 1);
    }
  });

  it("tri-state buffer drives when enabled and lets go when not", async () => {
    const t = partSpice("tristate", ["a", "en", "y"], {}, "op");
    const on = await sim(`${t}\nVa a 0 5\nVe en 0 5\nRl y 0 10k\n.op`);
    expect(op(on, "v(y)")).toBeCloseTo(Y, 1);
    // disabled: a 10 kΩ pull-up to 3 V sets the bus
    const off = await sim(`${t}\nVa a 0 0\nVe en 0 0\nVp p 0 3\nRp p y 10k\n.op`);
    expect(op(off, "v(y)")).toBeCloseTo(3, 2);
  });

  it("SR latch sets, holds, resets and holds", async () => {
    const r = await sim(`${partSpice("srlatch", ["s", "r", "q", "qn"])}\nVs s 0 PULSE(0 5 1m 1u 1u 0.5m 100m)\nVr r 0 PULSE(0 5 3m 1u 1u 0.5m 100m)\n.tran 5u 5m`);
    expect(at(r, "v(q)", 0.5e-3)).toBeLessThan(0.5);
    expect(at(r, "v(q)", 1.2e-3)).toBeGreaterThan(4.5);
    expect(at(r, "v(q)", 2.5e-3)).toBeGreaterThan(4.5);
    expect(at(r, "v(q)", 3.2e-3)).toBeLessThan(0.5);
    expect(at(r, "v(qn)", 3.2e-3)).toBeGreaterThan(4.5);
    expect(at(r, "v(q)", 4.5e-3)).toBeLessThan(0.5);
  });

  it("JK flip-flop with J = K = 1 toggles on each rising edge; J = 1, K = 0 sets", async () => {
    const tog = await sim(`${partSpice("jkff", ["h", "clk", "h", "q", "qn"])}\nVh h 0 5\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\n.tran 5u 5m`);
    expect([1, 2, 3, 4].map((t) => at(tog, "v(q)", t * 1e-3) > 2.5)).toEqual([true, false, true, false]);
    const set = await sim(`${partSpice("jkff", ["h", "clk", "l", "q", "qn"])}\nVh h 0 5\nVl l 0 0\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\n.tran 5u 3m`);
    expect([1, 2].map((t) => at(set, "v(q)", t * 1e-3) > 2.5)).toEqual([true, true]);
  });

  it("T flip-flop toggles only while T is high", async () => {
    // T high until 2.2 ms, then low
    const r = await sim(`${partSpice("tff", ["t", "clk", "q", "qn"])}\nVt t 0 PWL(0 5 2.2m 5 2.21m 0)\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\n.tran 5u 5m`);
    expect([1, 2, 3, 4].map((t) => at(r, "v(q)", t * 1e-3) > 2.5)).toEqual([true, false, false, false]);
  });

  it("4-bit counter counts in binary, carries at 15, wraps and resets", async () => {
    const outs = ["q0", "q1", "q2", "q3", "co"];
    const c = partSpice("counter4", ["clk", "en", "rst", ...outs]);
    const loads = outs.map((o) => `Rl_${o} ${o} 0 100k`).join("\n");
    // EN left open (pulled up); reset pulse at 18.6–18.8 ms, between clock edges
    const r = await sim(`${c}\n${loads}\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\nRen en 0 1T\nVr rst 0 PULSE(0 5 18.6m 1u 1u 0.2m 100m)\n.tran 5u 19m`);
    const count = (t: number) => [0, 1, 2, 3].reduce((s, k) => s + (at(r, `v(q${k})`, t) > 2.5 ? 1 << k : 0), 0);
    for (let k = 0; k <= 17; k++) expect(count((k + 0.2) * 1e-3), `after ${k} edges`).toBe(k % 16);
    expect(at(r, "v(co)", 15.2e-3)).toBeGreaterThan(2.5);
    expect(at(r, "v(co)", 14.2e-3)).toBeLessThan(2.5);
    expect(count(18.9e-3)).toBe(0);
  });

  it("4-bit counter holds while EN is low", async () => {
    const outs = ["q0", "q1", "q2", "q3", "co"];
    const r = await sim(`${partSpice("counter4", ["clk", "en", "0", ...outs])}\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\nVe en 0 PWL(0 5 2.2m 5 2.21m 0)\n.tran 5u 5m`);
    const count = (t: number) => [0, 1, 2, 3].reduce((s, k) => s + (at(r, `v(q${k})`, t) > 2.5 ? 1 << k : 0), 0);
    expect(count(2.4e-3)).toBe(2);
    expect(count(4.4e-3)).toBe(2);
  });

  it("logic input drives 0 or logic high, and double-click flips it", async () => {
    const def = getDef("logicin");
    expect(def.toggle!({ state: "0" })).toEqual({ state: "1" });
    expect(def.toggle!({ state: "1" })).toEqual({ state: "0" });
    const hi = await sim(`${partSpice("logicin", ["y"], { state: "1", vdd: "3.3" }, "op")}\nRl y 0 10k\n.op`);
    expect(op(hi, "v(y)")).toBeCloseTo(3.3 * (10e3 / 10050), 3);
    const lo = await sim(`${partSpice("logicin", ["y"], { state: "0" }, "op")}\nRl y 0 10k\n.op`);
    expect(op(lo, "v(y)")).toBeCloseTo(0, 6);
  });

  it("logic probe reads 1, 0 or undecided", () => {
    expect(logicLevel({ vdd: "5" }, 4.9)).toBe("1");
    expect(logicLevel({ vdd: "5" }, 0.2)).toBe("0");
    expect(logicLevel({ vdd: "5" }, 2.5)).toBe("?");
    expect(logicLevel({ vdd: "3.3" }, 3)).toBe("1");
    expect(logicLevel({ vdd: "5" }, undefined)).toBeUndefined();
  });
});

describe("ohmmeter", () => {
  it("reads a resistor network, a short, and an open circuit", async () => {
    const om = partSpice("ohmmeter", ["a", "b"], {}, "op");
    const r = await sim(`${om}\nR1 a m 3.3k\nR2 m b 1k\nR3 m b 1k\n.op`);
    expect(ohmsFrom(op(r, "i(vu1)"))).toBeCloseTo(3800, 0);
    const short = await sim(`${om}\nR1 a b 0.001\n.op`);
    expect(ohmsFrom(op(short, "i(vu1)"))).toBeLessThan(0.01);
    const open = await sim(`${om}\nR1 a b 1G\n.op`);
    expect(ohmsFrom(op(open, "i(vu1)"))).toBe(Infinity);
  });
});

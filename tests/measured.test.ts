import { expect, it, describe } from "vitest";
import { apart, guessUses, guessX, headUnit, heldFrom, lineUp, readTable, rowsOf, withSpikes, type Column } from "../src/results/measured";
import { tranMeasures } from "../src/results/measurements";
import { toCSV } from "../src/results/data";
import type { SimResult } from "../src/sim/engine";

const table = (text: string) => {
  const t = readTable(text);
  if (typeof t === "string") throw new Error(t);
  return t.cols;
};
const whole = (text: string) => {
  const t = readTable(text);
  if (typeof t === "string") throw new Error(t);
  return t;
};
const si = (c: Column) => c.values.map((v) => +(v * c.scale).toPrecision(9));

describe("files that instruments save", () => {
  it("Keysight: two heading lines", () => {
    const [t, v] = table("x-axis,1\r\nsecond,Volt\r\n-5.000E-04,+2.0E-02\r\n-4.990E-04,+4.0E-02\r\n");
    expect([t.unit, v.unit, si(t), si(v)]).toEqual(["s", "V", [-5e-4, -4.99e-4], [0.02, 0.04]]);
  });
  it("Rigol: counted samples with a start and an increment", () => {
    const [t, a, b] = table("X,CH1,CH2,Start,Increment,\nSequence,Volt,Volt,-6.0e-04,1.0e-06\n0,0.1,1.1,,\n1,0.2,1.2,,\n2,0.3,1.3,,\n");
    expect(si(t)).toEqual([-6e-4, -5.99e-4, -5.98e-4]);
    expect([a.head, a.unit, si(b)]).toEqual(["CH1 Volt", "V", [1.1, 1.2, 1.3]]);
  });
  it("Tektronix: settings beside the data", () => {
    const rows = Array.from({ length: 20 }, (_, k) => `${["Record Length,2.5e3", "Sample Interval,2e-6", "Trigger Point,1.25e3"][k] ?? ","},,${(-0.0005 + k * 2e-6).toFixed(6)},${k / 10},`);
    const t = table(rows.join("\n"));
    expect(t).toHaveLength(2);
    expect(si(t[0]).slice(0, 2)).toEqual([-0.0005, -0.000498]);
    expect(t[1].values[3]).toBe(0.3);
  });
  it("Siglent: a block of settings before it", () => {
    const t = table("Record Length,Analog:14\nSample Interval,Analog:0.000000100\nVertical Units,CH1:V\nSource,CH1\nSecond,Volt\n-0.0007,0.04\n-0.0006,0.08\n-0.0005,0.12\n");
    expect(t.map((c) => c.unit)).toEqual(["s", "V"]);
    expect(si(t[0])).toEqual([-7e-4, -6e-4, -5e-4]);
  });
  it("PicoScope: units on a line of their own, and prefixes", () => {
    const [t, a] = table("Time,Channel A\n(ms),(mV)\n\n-5.00,10.5\n-4.00,20.5\n");
    expect([si(t), si(a)]).toEqual([[-0.005, -0.004], [0.0105, 0.0205]]);
  });
  it("WaveForms: comments, and a response in dB and degrees", () => {
    const t = table("#Digilent WaveForms Network Analyzer\n#Date Time: x\n\nFrequency (Hz),Channel 1 Magnitude (dB),Channel 2 Magnitude (dB),Channel 2 Phase (deg)\n10,0,-0.1,-1\n100,0,-3,-45\n");
    expect(t[0].head).toBe("Frequency (Hz)");
    expect(t.map((c) => c.unit)).toEqual(["Hz", "dB", "dB", "°"]);
    expect(guessX(t, "ac")).toBe(0);
    expect(guessUses(t, 0, "ac", ["in", "out"])).toMatchObject([{ col: 1, signal: "in", as: "dB" }, { col: 2, signal: "out", as: "dB" }, { col: 3, signal: "out", as: "deg" }]);
  });
  it("semicolons with decimal commas, tabs, and spaces", () => {
    for (const text of ["Zeit (s);U (V)\n0,001;1,5\n0,002;2,5\n", "Time (s)\tU (V)\n0.001\t1.5\n0.002\t2.5", "0.001  1.5\n0.002  2.5"]) expect(table(text).map(si)).toEqual([[0.001, 0.002], [1.5, 2.5]]);
  });
  it("says so when there is no table", () => {
    for (const text of ["", "hello\nworld", "1\n2\n3", "a,b\nc,d"]) expect(readTable(text)).toMatch(/no table of numbers/);
  });
  it("reads units", () => {
    expect([headUnit("Time (µs)"), headUnit("Freq [kHz]"), headUnit("OUT [v(n2)] (V)"), headUnit("V(out)"), headUnit("phase (rad)").unit]).toEqual([{ unit: "s", scale: 1e-6 }, { unit: "Hz", scale: 1e3 }, { unit: "V", scale: 1 }, { unit: "", scale: 1 }, "°"]);
  });
});

const run = (over: Partial<SimResult>): SimResult => ({ ok: true, kind: "tran", plotName: "", complex: false, points: 3, errors: [], warnings: [], ms: 0, vectors: [], ...over });

it("reads back what the app exports, matched by name", () => {
  const labels = { "v(n1)": "in", "v(n2)": "out" };
  const f = [10, 100, 1000];
  const r = run({ kind: "ac", complex: true, x: { name: "frequency", type: "frequency", re: f }, vectors: [{ name: "v(n1)", type: "voltage", re: [1, 1, 1], im: [0, 0, 0] }, { name: "v(n2)", type: "voltage", re: [0.9, 0.5, 0.01], im: [-0.1, -0.5, -0.1] }] });
  const t = table(toCSV(r, labels));
  // listed the other way round on screen: the names decide
  const h = heldFrom(t, 0, guessUses(t, 0, "ac", ["out", "in"]), r, labels, 0, "x.csv");
  if (typeof h === "string") throw new Error(h);
  expect(h.noPhase).toEqual([]);
  h.signals.out.re.forEach((v, k) => expect(v).toBeCloseTo(r.vectors[1].re[k], 9));
  h.signals.out.im!.forEach((v, k) => expect(v).toBeCloseTo(r.vectors[1].im![k], 9));
});

it("sorts, drops gaps, scales, and says what is missing", () => {
  const r = run({ x: { name: "time", type: "time", re: [0, 1, 2] }, vectors: [{ name: "v(a)", type: "voltage", re: [0, 0, 0] }] });
  const labels = { "v(a)": "A" };
  const t: Column[] = [{ head: "t", unit: "s", scale: 1e-3, values: [3, 1, 2, 2, 4] }, { head: "CH1", unit: "V", scale: 1, values: [30, 10, 20, 99, NaN] }];
  const use = { col: 1, signal: "A", as: "value" as const, times: 10 };
  const h = heldFrom(t, 0, [use], r, labels, 0.001, "f");
  expect(h).toMatchObject({ x: [0.002, 0.003, 0.004], signals: { A: { re: [100, 200, 300], type: "voltage" } }, measured: "f" });
  expect(heldFrom(t, 0, [], r, labels, 0, "f")).toMatch(/Choose the signal/);
  expect(heldFrom(t, 0, [{ ...use, as: "deg" }], r, labels, 0, "f")).toMatch(/needs the gain/);
  expect(heldFrom(t, 0, [use, { ...use, col: 0 }], r, labels, 0, "f")).toMatch(/same signal/);
});

describe("lining up", () => {
  const grid = (a: number, b: number, n: number) => Array.from({ length: n }, (_, k) => a + ((b - a) * k) / (n - 1));
  const noise = (k: number) => 0.05 * Math.sin(k * 12.9898) * Math.cos(k * 78.233);
  it("a step captured around its trigger", () => {
    const step = (t: number) => (t < 1e-3 ? 0 : 5 * (1 - Math.exp(-(t - 1e-3) / 3e-4)));
    const sim = grid(0, 5e-3, 700);
    // another gain, offset and some noise, and triggered as it rises
    const t = grid(-2.5e-3, 2.5e-3, 2500);
    const s = lineUp(t, t.map((v, k) => 0.3 + 0.8 * step(v + 1.2e-3) + noise(k)), sim, sim.map(step))!.shift;
    expect(s).toBeCloseTo(1.2e-3, 5);
  });
  it("a repeating wave moves less than a cycle", () => {
    const w = (t: number) => Math.sin(2 * Math.PI * 1000 * t);
    const sim = grid(0, 10e-3, 2000);
    const t = grid(-5e-3, 5e-3, 2000);
    const s = lineUp(t, t.map((v) => w(v + 0.2e-3)), sim, sim.map(w))!.shift;
    expect(Math.abs(s - 0.2e-3 - Math.round((s - 0.2e-3) * 1000) / 1000)).toBeLessThan(2e-6);
    expect(Math.abs(s)).toBeLessThan(1e-3);
  });
  it("has no answer for a flat line", () => {
    const t = grid(0, 1, 100);
    expect(lineUp(t, t.map(() => 1), t, t)).toBeNull();
  });
});

it("says how far apart they are", () => {
  const x = [0, 1, 2, 3, 4];
  expect(apart(x, [1, 1, 1, 1, 1], { x: [1, 3], y: [3, 3] }, false)!.value).toBeCloseTo(2, 12);
  // at what was measured: nothing is known of the point between
  expect(apart(x, [0, -1, -9, -2, 50], { x: [0, 2, 3], y: [0, 0, 0] }, true)).toEqual({ value: -9, at: 2 });
  expect(apart(x, [0, -1, -9, -2, 50], { x: [0, 3], y: [0, 0] }, true)).toEqual({ value: -2, at: 3 });
  expect(apart(x, x, { x: [10, 11], y: [0, 0] }, false)).toBeNull();
});

describe("files that used to be misread", () => {
  const f = [10, 100, 1000];
  const ac = run({ kind: "ac", complex: true, x: { name: "frequency", type: "frequency", re: f }, vectors: ["v(n1)", "v(n2)"].map((name) => ({ name, type: "voltage", re: [1, 1, 1], im: [0, 0, 0] })) });
  it("units written other ways", () => {
    const of = (h: string) => [headUnit(h).unit, headUnit(h).scale];
    expect(["t/ms", "U/mV", "CH1 (mVrms)", "Time_ms", "Time (milliseconds)", "Out (millivolts)", "Density (nV/rtHz)", "Noise [nV/√Hz]", "n (V/sqrt(Hz))", "f/kHz"].map(of)).toEqual([["s", 1e-3], ["V", 1e-3], ["V", 1e-3], ["s", 1e-3], ["s", 1e-3], ["V", 1e-3], ["V/√Hz", 1e-9], ["V/√Hz", 1e-9], ["V/√Hz", 1], ["Hz", 1e3]]);
    expect(["V(out)", "Vpp ratio", "CH1", "samples"].map((h) => headUnit(h).unit)).toEqual(["", "", "", ""]);
  });
  it("a row counter and the generator's amplitude beside the gain", () => {
    const t = table("#, Frequency (Hz), Amplitude (Vpp), Gain (dB), Phase (deg)\n1,10,1,-0.1,-1\n2,100,1,-3,-45\n3,1000,1,-20,-84");
    expect(guessX(t, "ac")).toBe(1);
    expect(guessUses(t, 1, "ac", ["in", "out"])).toEqual([{ col: 3, signal: "out", as: "dB", times: 1 }, { col: 4, signal: "out", as: "deg", times: 1 }]);
  });
  it("one gain alone is the output's, and a reference channel the input's or nobody's", () => {
    expect(guessUses(table("Freq (Hz),Gain (dB)\n10,-1\n20,-9"), 0, "ac", ["in", "out"])).toMatchObject([{ signal: "out" }]);
    const two = table("Freq (Hz),Channel 1 (dB),Channel 2 (dB)\n10,0,-1\n20,0,-9");
    expect(guessUses(two, 0, "ac", ["out", "x"])).toMatchObject([{ col: 2, signal: "out" }]);
  });
  it("thousands separators, and rows that can't be read are counted", () => {
    const t = whole('Frequency (Hz),Gain (dB)\n"900",-1\n"1,000",-2\n"1,250,000.5",-3\nerror here,x\n2e6,-4');
    expect(t.cols[0].values).toEqual([900, 1000, 1250000.5, 2e6]);
    expect(t.skipped).toBe(1);
    expect(table("f (Hz);G (dB)\n900;-1.5\n1,000;-4.1").map(si)).toEqual([[900, 1000], [-1.5, -4.1]]);
  });
  it("a stepped LTspice export is one run at a time", () => {
    const t = whole("time\tV(out)\nStep Information: R=1K  (Run: 1/2)\n0\t1\n1\t2\n2\t3\nStep Information: R=4K  (Run: 2/2)\n0\t5\n1\t6");
    expect(t.runs).toEqual([{ name: "R=1K", from: 0, to: 3 }, { name: "R=4K", from: 3, to: 5 }]);
    expect(rowsOf(t.cols, t.runs[1]).map((c) => c.values)).toEqual([[0, 1], [5, 6]]);
    expect(t.skipped).toBe(0);
  });
  it("LTspice's gain and phase in one cell, and complex numbers", () => {
    for (const row of ["(-6.0206e+000dB,-9.0e+001\u00b0)", "(-6.0206e+000dB,-9.0e+001\ufffd)", "0.0,-0.5"]) {
      const t = table(`Freq.\tV(out)\n1.0e1\t${row}\n1.0e2\t${row}`);
      expect(t.map((c) => c.unit)).toEqual(["", "dB", "°"]);
      expect(t[1].values[1]).toBeCloseTo(-6.0206, 4);
      expect(t[2].values[1]).toBeCloseTo(-90, 6);
      expect(guessUses(t, guessX(t, "ac"), "ac", ["in", "out"])).toMatchObject([{ signal: "out", as: "dB" }, { signal: "out", as: "deg" }]);
    }
  });
  it("readings with the clock in the heading, and a voltage never taken for time", () => {
    const t = table("CH1V,CH2V,t0 =-2.0e-03, tInc =1.0e-03\n0.1,5\n0.3,6\n0.2,7");
    expect(si(t[0])).toEqual([-2e-3, -1e-3, 0]);
    expect(t[1].values).toEqual([0.1, 0.3, 0.2]);
    const wave: Column[] = [0, 1].map((c) => ({ head: `CH${c + 1}`, unit: "V", scale: 1, values: Array.from({ length: 50 }, (_, k) => Math.sin(k + c)) }));
    const r = run({ x: { name: "time", type: "time", re: f }, vectors: [{ name: "v(a)", type: "voltage", re: f }] });
    expect(heldFrom(wave, 0, [{ col: 1, signal: "A", as: "value", times: 1 }], r, { "v(a)": "A" }, 0, "f")).toMatch(/goes up and down/);
  });
  it("a glitch in a long record is kept, and drawn", () => {
    const n = 200_000;
    const t = Array.from({ length: n }, (_, k) => k * 5e-9);
    const y = t.map((v, k) => (k >= 70_000 && k < 70_010 ? 5 : 0.156 * Math.sin(2 * Math.PI * 2000 * v)));
    const grid = Array.from({ length: 501 }, (_, k) => k * 2e-6);
    const r = run({ x: { name: "time", type: "time", re: grid }, vectors: [{ name: "v(a)", type: "voltage", re: grid }] });
    const h = heldFrom([{ head: "t", unit: "s", scale: 1, values: t }, { head: "a", unit: "V", scale: 1, values: y }], 0, [{ col: 1, signal: "A", as: "value", times: 1 }], r, { "v(a)": "A" }, 0, "f");
    if (typeof h === "string") throw new Error(h);
    expect(h.signals.A.re.reduce((a, b) => Math.max(a, b))).toBe(5);
    const flat = grid.map((v) => 0.156 * Math.sin(2 * Math.PI * 2000 * v));
    const drawn = withSpikes({ x: h.x, y: h.signals.A.re }, grid, flat);
    expect(drawn.filter((v) => v === 5)).toHaveLength(1);
    // the rest is as it was
    expect(drawn.filter((v, k) => v !== flat[k])).toHaveLength(1);
  });
  it("a gap stays one, and isn't counted", () => {
    const t = Array.from({ length: 1000 }, (_, k) => k * 5e-6);
    const w = (v: number) => Math.sin(2 * Math.PI * 1000 * v);
    const y = t.map((v, k) => (k > 400 && k < 550 ? NaN : w(v)));
    const r = run({ x: { name: "time", type: "time", re: t }, vectors: [{ name: "v(a)", type: "voltage", re: t.map(w) }] });
    const cols: Column[] = [{ head: "t", unit: "s", scale: 1, values: t }, { head: "a", unit: "V", scale: 1, values: y }];
    const h = heldFrom(cols, 0, [{ col: 1, signal: "A", as: "value", times: 1 }], r, { "v(a)": "A" }, 0, "f");
    if (typeof h === "string") throw new Error(h);
    expect(apart(t, t.map(w), { x: h.x, y: h.signals.A.re }, false)!.value).toBeLessThan(1e-9);
    expect(Math.abs(lineUp(h.x, h.signals.A.re, t, t.map(w))!.shift)).toBeLessThan(1e-7);
    // two volts, and three after a gap: half the time each, however long the gap
    const [a, b] = [[0, 1, 2, 3, 97, 98, 99, 100], [2, 2, 2, NaN, NaN, 3, 3, 3]];
    expect(tranMeasures(a, b, "V").find(([k]) => k === "Average")![1]).toBe("2.5 V");
  });
  it("coarse points of a perfect response are no distance from it", () => {
    const fs = Array.from({ length: 201 }, (_, k) => 10 ** (1 + k / 50));
    const db = (v: number) => -10 * Math.log10(1 + (v / 159) ** 2);
    const at = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 1e4, 2e4, 5e4];
    expect(Math.abs(apart(fs, fs.map(db), { x: at, y: at.map(db) }, true)!.value)).toBeLessThan(0.01);
    expect(ac.kind).toBe("ac");
  });
});

describe("lining up what used to go wrong", () => {
  const grid = (a: number, b: number, n: number) => Array.from({ length: n }, (_, k) => a + ((b - a) * k) / (n - 1));
  const step = (t: number) => (t < 0 ? 0 : 1 - Math.exp(-t / 1e-4));
  it("a short event in a record a thousand times longer", () => {
    const [t, sim] = [grid(-0.5, 0.5, 200_001), grid(0, 1e-3, 1000)];
    const s = lineUp(t, t.map(step), sim, sim.map((v) => step(v - 1e-4)))!;
    expect(Math.abs(s.shift - 1e-4)).toBeLessThan(5e-6);
  });
  it("a narrow pulse", () => {
    const pulse = (v: number) => (v >= 0 && v < 1e-6 ? 5 : 0);
    const [t, sim] = [grid(-2.5e-3, 2.5e-3, 50_001), [0, 1e-3, 1e-3 + 1e-9, 1.001e-3, 1.001e-3 + 1e-9, 5e-3]];
    const s = lineUp(t, t.map(pulse), sim, [0, 0, 5, 5, 0, 0])!;
    expect(Math.abs(s.shift - 1e-3)).toBeLessThan(1.5e-6);
  });
  it("says when it only fits upside down", () => {
    const [t, sim] = [grid(-1e-3, 1e-3, 2000), grid(0, 1e-3, 800)];
    const s = lineUp(t, t.map((v) => -step(v)), sim, sim.map((v) => step(v - 2e-4)))!;
    expect(s.upsideDown).toBe(true);
    expect(Math.abs(s.shift - 2e-4)).toBeLessThan(5e-6);
  });
});

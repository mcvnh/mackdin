import { expect, it, describe } from "vitest";
import { apart, guessUses, guessX, headUnit, heldFrom, lineUp, MOST_POINTS, readTable, type Column } from "../src/results/measured";
import { toCSV } from "../src/results/data";
import type { SimResult } from "../src/sim/engine";

const table = (text: string) => {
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
  const big = Array.from({ length: 3 * MOST_POINTS }, (_, k) => k);
  const long = heldFrom([{ ...t[0], values: big }, { ...t[1], values: big }], 0, [use], r, labels, 0, "f");
  expect(typeof long !== "string" && long.x.length).toBe(MOST_POINTS);
});

describe("lining up", () => {
  const grid = (a: number, b: number, n: number) => Array.from({ length: n }, (_, k) => a + ((b - a) * k) / (n - 1));
  const noise = (k: number) => 0.05 * Math.sin(k * 12.9898) * Math.cos(k * 78.233);
  it("a step captured around its trigger", () => {
    const step = (t: number) => (t < 1e-3 ? 0 : 5 * (1 - Math.exp(-(t - 1e-3) / 3e-4)));
    const sim = grid(0, 5e-3, 700);
    // another gain, offset and some noise, and triggered as it rises
    const t = grid(-2.5e-3, 2.5e-3, 2500);
    const s = lineUp(t, t.map((v, k) => 0.3 + 0.8 * step(v + 1.2e-3) + noise(k)), sim, sim.map(step))!;
    expect(s).toBeCloseTo(1.2e-3, 5);
  });
  it("a repeating wave moves less than a cycle", () => {
    const w = (t: number) => Math.sin(2 * Math.PI * 1000 * t);
    const sim = grid(0, 10e-3, 2000);
    const t = grid(-5e-3, 5e-3, 2000);
    const s = lineUp(t, t.map((v) => w(v + 0.2e-3)), sim, sim.map(w))!;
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
  expect(apart(x, [0, -1, -9, -2, 50], { x: [0, 3], y: [0, 0] }, true)).toEqual({ value: -9, at: 2 });
  expect(apart(x, x, { x: [10, 11], y: [0, 0] }, false)).toBeNull();
});

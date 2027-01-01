import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { extractNets } from "../src/model/nets";
import { ratingOf } from "../src/model/power";
import { CD4511_DIGITS } from "../src/parts/logicChips";
import { getDef } from "../src/parts/library";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { tranOverloads, tranStats } from "../src/sim/tranStats";
import { remembering } from "../src/sim/truth";
import { NetBuilder } from "./build";

type Nets = Record<string, string>;
/** a part with its pins on nets by pin name; the rest stay open */
const place = (b: NetBuilder, type: string, nets: Nets, params: Record<string, string> = {}) => b.part(type, getDef(type).pins.map((p) => nets[p.name] ?? ""), params, "U1");

/** binary inputs as DC sources, and the voltage of each named net */
async function levels(type: string, nets: Nets, high: string[], params: Record<string, string> = {}) {
  const b = new NetBuilder();
  place(b, type, nets, params);
  for (const pin of Object.keys(nets)) if (!/^[YS]\d|COUT|^[a-g]$|^COM$|^CH/.test(pin)) b.part("vdc", [nets[pin], "0"], { V: high.includes(pin) ? "5" : "0" });
  for (const pin of Object.keys(nets)) if (/^[YS]\d|COUT|^[a-g]$/.test(pin)) b.part("resistor", [nets[pin], "0"], { R: "100k" });
  b.c.analysis.kind = "op";
  const nl = generateNetlist(b.c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  return (net: string) => r.vectors.find((v) => v.name === `v(${net})`)!.re[0];
}
const names = (...pins: string[]): Nets => Object.fromEntries(pins.map((p) => [p, `n_${p.normalize("NFD").replace(/[^\w]/g, "").toLowerCase()}`]));
const bits = (n: number, pins: string[]) => pins.filter((_, k) => (n >> k) & 1);

describe("CD4511", () => {
  const segs = [..."abcdefg"];
  const nets = Object.fromEntries([..."ABCD"].map((p) => [p, `in_${p.toLowerCase()}`]).concat(segs.map((s) => [s, `seg_${s}`])));
  const shown = async (high: string[], extra: Nets = {}) => {
    const v = await levels("cd4511", { ...nets, ...extra }, high);
    return segs.filter((s) => v(`seg_${s}`) > 2.5).join("");
  };
  it("lights the segments of 0 to 9, and none above", async () => {
    for (let n = 0; n < 16; n++) expect(await shown(bits(n, ["A", "B", "C", "D"])), `${n}`).toBe(CD4511_DIGITS[n] ?? "");
  });
  it("tests the lamps and blanks the display, the test first", async () => {
    expect(await shown(["BL̅"], { "LT̅": "lt", "BL̅": "bl" })).toBe("abcdefg");
    expect(await shown(["LT̅", "A"], { "LT̅": "lt", "BL̅": "bl" })).toBe("");
    expect(await shown([], { "LT̅": "lt", "BL̅": "bl" })).toBe("abcdefg");
  });
  it("holds the digit while LE is high, and counts as memory only then", async () => {
    const b = new NetBuilder();
    place(b, "cd4511", { ...nets, LE: "le", B: "0", C: "0", D: "0" });
    b.part("vpulse", ["in_a", "0"], { v1: "0", v2: "5", delay: "1m", rise: "1u", fall: "1u", width: "1m", period: "2m" });
    b.part("vpwl", ["le", "0"], { points: "0 0 1.5m 0 1.501m 5 3.2m 5 3.201m 0" });
    for (const s of segs) b.part("resistor", [`seg_${s}`, "0"], { R: "100k" });
    b.c.analysis = { ...b.c.analysis, kind: "tran", tran: { step: "10u", stop: "5m", start: "0" } };
    const nl = generateNetlist(b.c);
    expect(nl.errors).toEqual([]);
    const r = await runNetlist(nl.text);
    expect(r.errors).toEqual([]);
    const d = r.vectors.find((v) => v.name === "v(seg_d)")!.re;
    const at = (t: number) => d[r.x!.re.findIndex((x) => x >= t)] > 2.5;
    // d is on for 0 and off for 1. The input is 1 from 1 to 2 ms and 3 to 4 ms; held from 1.5 to 3.2 ms
    expect([0.5e-3, 1.3e-3, 2.5e-3, 3.5e-3, 4.5e-3].map(at)).toEqual([true, false, false, false, true]);
    expect(remembering(b.c)).toEqual(["U1"]);
    const open = new NetBuilder();
    place(open, "cd4511", nets);
    expect(remembering(open.c)).toEqual([]);
  });
});

describe("74HC138", () => {
  const outs = Array.from({ length: 8 }, (_, k) => `Y${k}̅`);
  const nets = { ...names("A", "B", "C"), ...Object.fromEntries(outs.map((y, k) => [y, `y${k}`])) };
  it("pulls the chosen output low, and none while it is off", async () => {
    for (const n of [0, 3, 5, 7]) {
      const v = await levels("hc138", nets, bits(n, ["A", "B", "C"]));
      expect(outs.map((_, k) => v(`y${k}`) < 2.5)).toEqual(outs.map((_, k) => k === n));
    }
    for (const [pin, high] of [["E1̅", ["E1̅"]], ["E2̅", ["E2̅"]], ["E3", []]] as const) {
      const v = await levels("hc138", { ...nets, [pin]: "e" }, [...high]);
      expect(outs.every((_, k) => v(`y${k}`) > 2.5), pin).toBe(true);
    }
  });
});

describe("74HC283", () => {
  const a = ["A0", "A1", "A2", "A3"];
  const bb = ["B0", "B1", "B2", "B3"];
  const s = ["S0", "S1", "S2", "S3", "COUT"];
  const nets = names(...a, ...bb, "CIN", ...s);
  it("adds, with carry in and out", async () => {
    for (const [x, y, c] of [[0, 0, 0], [5, 3, 0], [9, 7, 0], [15, 15, 1], [10, 5, 1], [6, 11, 0]]) {
      const v = await levels("hc283", nets, [...bits(x, a), ...bits(y, bb), ...(c ? ["CIN"] : [])]);
      expect(s.reduce((sum, p, k) => sum + (v(nets[p]) > 2.5 ? 1 << k : 0), 0), `${x}+${y}+${c}`).toBe(x + y + c);
    }
  });
});

describe("CD4051", () => {
  it("joins COM to the chosen channel both ways, through its resistance, and opens with INH", async () => {
    const run = async (high: string[], feedCom: boolean) => {
      const b = new NetBuilder();
      place(b, "cd4051", { ...names("A", "B", "C", "INH"), COM: "com", CH2: "two", CH5: "five" });
      for (const p of ["A", "B", "C", "INH"]) b.part("vdc", [names(p)[p], "0"], { V: high.includes(p) ? "5" : "0" });
      if (feedCom) b.part("vdc", ["com", "0"], { V: "2" });
      else {
        b.part("vdc", ["two", "0"], { V: "1" });
        b.part("vdc", ["five", "0"], { V: "3" });
        b.part("resistor", ["com", "0"], { R: "1k" });
      }
      if (feedCom) for (const n of ["two", "five"]) b.part("resistor", [n, "0"], { R: "1k" });
      b.c.analysis.kind = "op";
      const r = await runNetlist(generateNetlist(b.c).text);
      expect(r.errors).toEqual([]);
      return (n: string) => r.vectors.find((v) => v.name === `v(${n})`)!.re[0];
    };
    // 1 kΩ against 125 Ω: 8/9 of the voltage
    expect((await run(["B"], false))("com")).toBeCloseTo(8 / 9, 4);
    expect((await run(["A", "C"], false))("com")).toBeCloseTo(24 / 9, 4);
    expect((await run(["A", "C", "INH"], false))("com")).toBeCloseTo(0, 4);
    const back = await run(["A", "C"], true);
    expect(back("five")).toBeCloseTo(16 / 9, 4);
    expect(back("two")).toBeCloseTo(0, 4);
  });
});

describe("transformer with a centre tap", () => {
  it("gives two opposite halves that sag under load as their rating says", async () => {
    const b = new NetBuilder();
    b.part("vsin", ["p", "0"], { amp: String(230 * Math.SQRT2), freq: "50" });
    b.part("transformer_ct", ["p", "0", "s1", "0", "s2"], {}, "T1");
    // full load: 10 VA over two halves of 12 V is 0.417 A, 28.8 Ω each
    b.part("resistor", ["s1", "0"], { R: "28.8" });
    b.part("resistor", ["s2", "0"], { R: "28.8" });
    b.c.analysis = { ...b.c.analysis, kind: "tran", tran: { step: "50u", stop: "200m", start: "0" } };
    const nl = generateNetlist(b.c);
    const r = await runNetlist(nl.text);
    expect(r.errors).toEqual([]);
    const t = r.x!.re;
    const [s1, s2] = ["s1", "s2"].map((n) => r.vectors.find((v) => v.name === `v(${n})`)!.re);
    const k = t.findIndex((x) => x >= 0.185);
    expect(s1[k]).toBeGreaterThan(14);
    expect(s2[k]).toBeCloseTo(-s1[k], 2);
    // 5 % is lost in the primary and 5 % in the secondary: about 12 V / 1.1
    const late = [...s1].filter((_, j) => t[j] > 0.1);
    expect(Math.max(...late) / Math.SQRT2).toBeGreaterThan(10.7);
    expect(Math.max(...late) / Math.SQRT2).toBeLessThan(11.1);
    const t1 = b.c.parts.find((p) => p.type === "transformer_ct")!;
    expect(ratingOf(t1)!.max).toBeCloseTo(10 / 24, 4);
    expect(tranStats(r, nl, b.c)!.parts.get(t1.id)!.iRms).toBeCloseTo(Math.max(...late) / Math.SQRT2 / 28.8, 2);
  });
  it("warns when only the lower half is overloaded", async () => {
    const b = new NetBuilder();
    b.part("vsin", ["p", "0"], { amp: String(230 * Math.SQRT2), freq: "50" });
    b.part("transformer_ct", ["p", "0", "s1", "0", "s2"], {}, "T1");
    b.part("resistor", ["s1", "0"], { R: "1k" });
    b.part("resistor", ["s2", "0"], { R: "10", prated: "50" });
    b.c.analysis = { ...b.c.analysis, kind: "tran", tran: { step: "50u", stop: "200m", start: "0" } };
    const nl = generateNetlist(b.c, mainOptions(b.c));
    const stats = tranStats(await runNetlist(nl.text), nl, b.c)!;
    expect([...tranOverloads(b.c, stats).values()].map((o) => o.message).join()).toContain("T1's secondary carries");
  });
});

describe("their examples", () => {
  const run = async (id: string) => {
    const c = EXAMPLES.find((e) => e.id === id)!.build();
    const nl = generateNetlist(c, mainOptions(c));
    expect(nl.errors).toEqual([]);
    const r = await runNetlist(nl.text);
    expect(r.errors).toEqual([]);
    return { c, r, nl, nets: extractNets(c) };
  };
  it("the supply gives plus and minus 15 V", async () => {
    const { r, nl, c } = await run("dual-supply");
    const end = (n: string) => r.vectors.find((v) => v.name === nl.probes.find((p) => p.label === n)!.vector)!.re.at(-1)!;
    expect(end("plus")).toBeGreaterThan(14);
    expect(end("plus")).toBeLessThan(16.3);
    expect(end("minus")).toBeCloseTo(-end("plus"), 0);
    expect([...tranOverloads(c, tranStats(r, nl, c)).values()]).toEqual([]);
  });
  it("the counter shows 0 to 9 and starts again", async () => {
    const { r, nets, c } = await run("digit-counter");
    // no two segments joined, on either side of the resistors
    const pins = (type: string) => nets.pinNets.get(c.parts.find((p) => p.type === type)!.id)!;
    expect(new Set([...pins("seg7"), ...pins("cd4511").slice(7)]).size).toBe(15);
    const q = pins("counter4").slice(3, 7);
    const v = q.map((n) => r.vectors.find((x) => x.name === `v(${n.toLowerCase()})`)!.re);
    const count = (t: number) => v.reduce((s, x, k) => s + (x[r.x!.re.findIndex((y) => y >= t)] > 2.5 ? 1 << k : 0), 0);
    expect(Array.from({ length: 12 }, (_, k) => count(0.1 + 0.5 * k))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1]);
  });
});

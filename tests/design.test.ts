/** Each calculator's circuit, simulated, does what the calculator says. */
import { describe, expect, it } from "vitest";
import { extractNets } from "../src/model/nets";
import { generateNetlist } from "../src/model/netlist";
import { DESIGNS, ledVolts, typed, type Solution } from "../src/model/design";
import { parseSpice } from "../src/model/units";
import { mainOptions } from "../src/sim/mainOptions";
import { runNetlist } from "../src/sim/engine";
import { tranOverloads, tranStats } from "../src/sim/tranStats";

const design = (id: string) => DESIGNS.find((d) => d.id === id)!;
const defaults = (id: string) => Object.fromEntries(design(id).fields.map((f) => [f.key, f.default]));
function solve(id: string, v: Record<string, string> = {}): Solution {
  const s = design(id).solve({ ...defaults(id), ...v });
  if (typeof s === "string") throw new Error(s);
  return s;
}
/** "3.305 V (+0.2 %)" → 3.305 */
const shown = (s: Solution, name: string) => {
  const text = s.results.find(([n]) => n.startsWith(name))![1];
  const m = /^([−-]?[\d.]+)\s*([pnµmkM]?)/.exec(text)!;
  return Number(m[1].replace("−", "-")) * { p: 1e-12, n: 1e-9, µ: 1e-6, m: 1e-3, "": 1, k: 1e3, M: 1e6 }[m[2]]!;
};
async function run(s: Solution) {
  const c = s.build(true);
  const nl = generateNetlist(c, mainOptions(c));
  expect(nl.errors).toEqual([]);
  expect(nl.warnings).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  const vec = (n: string) => r.vectors.find((v) => v.name === n.toLowerCase())!;
  const probe = (label: string) => vec(nl.probes.find((p) => p.label === label)!.vector);
  return { c, nl, r, vec, probe };
}

describe("design calculators", () => {
  it("writes values as they are typed", () => {
    expect([4700, 1e-7, 2.2e6, 330, 0.25, 3.3e-12].map(typed)).toEqual(["4.7k", "100n", "2.2Meg", "330", "250m", "3.3p"]);
  });

  it.each(DESIGNS.flatMap((d) => [true, false].map((s) => [d.id, s] as const)))("%s: every pin is joined (with a source: %s)", (id, source) => {
    const c = solve(id).build(source);
    const nets = extractNets(c);
    const loose = c.parts.flatMap((p) => nets.pinNets.get(p.id)!.filter((n) => nets.dangling.has(n)).map((n) => `${p.name} ${n}`));
    // without a source, the ends it would be on are open
    expect(loose.length).toBeLessThanOrEqual(source ? 0 : 2);
  });

  it.each([["9", "red", "10m", "1"], ["12", "white", "20m", "3"], ["5", "green", "2m", "1"]])("LED at %s V, %s, %s, %s in series", async (vs, color, i, n) => {
    const s = solve("led", { vs, color, i, n });
    const { vec } = await run(s);
    expect(vec("i(@r1[i])").re[0] / shown(s, "Current")).toBeCloseTo(1, 1.8);
    // the resistor is rounded up: never more than asked
    expect(shown(s, "Current")).toBeLessThanOrEqual(parseSpice(i) * 1.001);
    expect(shown(s, "Current")).toBeGreaterThan(parseSpice(i) * 0.85);
  });

  it.each([["12", "3.3", "1m"], ["5", "2.5", "100u"], ["230", "1", "50u"]])("divider %s V to %s V", async (vin, vout, i) => {
    const s = solve("divider", { vin, vout, i });
    const { probe } = await run(s);
    expect(probe("out").re[0] / shown(s, "Output")).toBeCloseTo(1, 2);
    expect(Math.abs(shown(s, "Output") / Number(vout) - 1)).toBeLessThan(0.02);
  });

  it.each([["rc", { kind: "low", fc: "1k" }, 1e3], ["rc", { kind: "high", fc: "50" }, 50], ["rc", { kind: "low", fc: "2.5Meg", r: "1k" }, 2.5e6], ["sallen", { fc: "1k" }, 1e3], ["sallen", { fc: "47" }, 47], ["sallen", { fc: "20k", r: "4.7k" }, 20e3]] as const)("%s %o has its corner there", async (id, v, want) => {
    const s = solve(id, v);
    const { r, probe } = await run(s);
    const f = r.x!.re;
    const p = probe("out");
    const db = p.re.map((re, k) => 20 * Math.log10(Math.hypot(re, p.im![k])));
    const high = (v as { kind?: string }).kind === "high";
    const k = high ? db.findIndex((d) => d > -3.0103) : db.findIndex((d) => d < -3.0103);
    const at = f[k - 1] * (f[k] / f[k - 1]) ** ((-3.0103 - db[k - 1]) / (db[k] - db[k - 1]));
    expect(at / shown(s, "Corner")).toBeCloseTo(1, 2);
    expect(Math.abs(at / want - 1)).toBeLessThan(0.05);
    if (id === "sallen") {
      expect(Math.max(...db)).toBeLessThan(0.1);
      expect(db[f.findIndex((x) => x >= 10 * at)]).toBeCloseTo(-40, -0.7);
    }
  });

  it.each([["non", "10"], ["non", "3.5"], ["inv", "4"], ["inv", "0.5"], ["inv", "-20"]])("op-amp, %s, gain %s", async (kind, a) => {
    const s = solve("gain", { kind, a });
    const { probe } = await run(s);
    const top = Math.max(...probe("out").re);
    expect(top / 0.1 / Math.abs(shown(s, "Gain"))).toBeCloseTo(1, 2);
    expect(Math.abs(Math.abs(shown(s, "Gain")) / Math.abs(Number(a)) - 1)).toBeLessThan(0.02);
  });

  it.each([["1k", "60"], ["1", "55"], ["40k", "75"]])("555 at %s Hz, high for %s %%", async (f, d) => {
    const s = solve("555", { f, d });
    const { r, probe } = await run(s);
    const [t, y] = [r.x!.re, probe("out").re];
    const ups = t.filter((_, k) => k > 0 && y[k - 1] < 3 && y[k] >= 3);
    const downs = t.filter((_, k) => k > 0 && y[k - 1] >= 3 && y[k] < 3);
    const T = ups.at(-1)! - ups.at(-2)!;
    expect(1 / T / shown(s, "Frequency")).toBeGreaterThan(0.93);
    expect(1 / T / shown(s, "Frequency")).toBeLessThan(1.05);
    const fall = downs.find((x) => x > ups.at(-2)!)!;
    expect(((fall - ups.at(-2)!) / T) * 100).toBeCloseTo(shown(s, "High"), -1);
    expect(Math.abs(shown(s, "Frequency") / parseSpice(f) - 1)).toBeLessThan(0.04);
  });

  it.each([["12", "5", "200m"], ["9", "3.3", "50m"], ["30", "24", "500m"]])("LM317 from %s V to %s V", async (vin, vout, i) => {
    const s = solve("lm317", { vin, vout, i });
    const { probe } = await run(s);
    expect(probe("out").re[0] / Number(vout)).toBeGreaterThan(0.97);
    expect(probe("out").re[0] / Number(vout)).toBeLessThan(1.03);
  });

  it.each([["12", "100m", "3.3"], ["5", "20m", "3.3"], ["24", "300m", "5"]])("transistor switching %s V, %s from %s V", async (vs, i, vd) => {
    const s = solve("switch", { vs, i, vd });
    const { c, nl, r, probe } = await run(s);
    const y = probe("collector").re;
    expect(Math.min(...y)).toBeLessThan(0.5);
    expect(Math.max(...y)).toBeGreaterThan(Number(vs) * 0.99);
    expect([...tranOverloads(c, tranStats(r, nl, c)).values()]).toEqual([]);
  });

  it("finds the LED's current however little is left for the resistor", () => {
    for (const n of [1, 3, 6, 12])
      for (const spare of [0.105, 0.13, 0.17, 0.3, 2]) {
        const s = DESIGNS.find((d) => d.id === "led")!.solve({ vs: String(n * ledVolts("red", 0.01) + spare), color: "red", i: "10m", n: String(n) });
        if (typeof s === "string") throw new Error(s);
        const i = parseSpice(s.results[0][1].replace(" ", "").replace(/A$/, "").replace("µ", "u"));
        expect(i, `${n} LEDs, ${spare} V`).toBeLessThanOrEqual(0.01001);
        expect(i, `${n} LEDs, ${spare} V`).toBeGreaterThan(0.009);
      }
  });

  it("says what can't be done", () => {
    for (const [id, v, say] of [
      ["led", { vs: "1.5" }, /needs about/], ["led", { vs: "abc" }, /Supply voltage has to be/], ["divider", { vout: "12" }, /lower than/], ["gain", { a: "1" }, /above 1/],
      ["555", { d: "50" }, /more than 50/], ["lm317", { vin: "6" }, /3 V above/], ["switch", { i: "2" }, /MOSFET/],
    ] as const) expect(design(id).solve({ ...defaults(id), ...v })).toMatch(say);
    expect(ledVolts("red", 0.01)).toBeGreaterThan(1.6);
  });
});

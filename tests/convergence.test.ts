import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { defaultParams, getDef, OPAMPS } from "../src/parts/library";
import type { PartInstance } from "../src/model/types";

/** SPICE lines for one built-in part on the given nets, with the models it needs. */
function partLines(type: string, nets: string[], params: Record<string, string> = {}, name = "U1") {
  const def = getDef(type);
  const inst: PartInstance = { id: name, type, name, x: 0, y: 0, rot: 0, mirror: false, params: { ...defaultParams(def), ...params } } as PartInstance;
  const models: string[] = [];
  const lines = def.spice!(inst, nets, {
    model: (t: string) => void (models.includes(t) || models.push(t)),
    include: () => {},
    error: (m: string) => {
      throw new Error(m);
    },
    name: (prefix?: string) => `${prefix ?? def.prefix}${name}`,
    analysis: "op",
  } as never);
  return [...lines, ...models];
}

/**
 * The bench where the review saw the TL072 fail: a unity-gain Sallen-Key low-pass on ±12 V. Its
 * operating point must converge without gmin/source-stepping fallbacks, for every op-amp model.
 */
const sallenKey = (model: string) =>
  [
    "* sallen-key",
    "V1 in 0 DC 0 AC 1 SIN(0 1 1k)",
    "Vp vp 0 DC 12",
    "Vn 0 vn DC 12",
    "R1 in a 10k",
    "R2 a b 10k",
    "C1 a out 22n",
    "C2 b 0 10n",
    ...partLines("opamp_ic", ["out", "b", "out", "vp", "vn"], { model }),
    ".op",
    ".end",
  ].join("\n");

describe("convergence of built-in models", () => {
  for (const model of Object.keys(OPAMPS))
    it(`${model}: Sallen-Key operating point converges cleanly`, async () => {
      const r = await runNetlist(sallenKey(model));
      expect(r.ok, r.errors.join()).toBe(true);
      expect(r.convergence, r.warnings.join("\n")).toBeUndefined();
      const v = (n: string) => r.vectors.find((x) => x.name === `v(${n})`)!.re[0];
      // both capacitors are open at DC: only the input bias current flows through R2
      // (and the offset voltage across the 10 MΩ input resistance)
      expect(Math.abs(v("b") - v("a"))).toBeLessThan((OPAMPS[model].ib + OPAMPS[model].vos / 10e6) * 10e3 * 1.2 + 1e-6);
      expect(Math.abs(v("out"))).toBeLessThan(0.02);
    });

  it("a mains transformer across its source has a DC operating point", async () => {
    const deck = [
      "* xfmr",
      "V1 l 0 DC 0 SIN(0 325 50)",
      ...partLines("transformer", ["l", "0", "s1", "s2"], {}, "T1"),
      "Rl s1 s2 10",
      "Rg s2 0 1Meg",
      ".op",
      ".end",
    ].join("\n");
    const r = await runNetlist(deck);
    expect(r.ok, r.errors.join() + r.warnings.join()).toBe(true);
    expect(r.warnings.join()).not.toMatch(/singular/i);
  });

  it("a 7805 fed from a rectifier converges", async () => {
    const deck = [
      "* reg",
      "Vi in 0 DC 14",
      ...partLines("reg78", ["in", "out", "0"]),
      "Rl out 0 10",
      ".op",
      ".end",
    ].join("\n");
    const r = await runNetlist(deck);
    expect(r.ok).toBe(true);
    expect(r.convergence).toBeUndefined();
    expect(r.vectors.find((x) => x.name === "v(out)")!.re[0]).toBeCloseTo(5, 1);
  });
});

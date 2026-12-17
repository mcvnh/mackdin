import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { fusesToBlow } from "../src/model/fuse";
import { runNetlist } from "../src/sim/engine";
import type { Circuit } from "../src/model/types";

const build = () => EXAMPLES.find((e) => e.id === "house-wiring")!.build();
const part = (c: Circuit, name: string) => c.parts.find((p) => p.name === name)!;
const live = async (c: Circuit) => {
  const nl = generateNetlist(c, { analysis: "op", saveCurrents: true });
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  return (vec: string) => r.vectors.find((v) => v.name === vec)!.re[0];
};

describe("house wiring example", () => {
  it("live runs use the RMS voltage: each load draws its rated power", async () => {
    const v = await live(build());
    expect(v("v(l)")).toBeCloseTo(220, 0);
    // on at the start: ceiling light 100 W, TV 150 W, bedroom light 60 W, kitchen light 100 W, fridge 150 W
    expect(v("i(vimain)")).toBeCloseTo((100 + 150 + 60 + 100 + 150) / 220, 2);
  });

  it("either two-way switch toggles the bedroom light", async () => {
    const c = build();
    const on = Math.abs((await live(c))("i(@rbedlight[i])"));
    part(c, "S4_DOOR").params.pos = "B";
    const off = Math.abs((await live(c))("i(@rbedlight[i])"));
    part(c, "S5_BED").params.pos = "A";
    const onAgain = Math.abs((await live(c))("i(@rbedlight[i])"));
    expect(on).toBeGreaterThan(0.25);
    expect(off).toBeLessThan(1e-3);
    expect(onAgain).toBeGreaterThan(0.25);
  });

  it("the kitchen breaker holds the kettle and microwave but trips when the toaster joins them", async () => {
    const c = build();
    part(c, "PLUG4").params.state = "closed";
    part(c, "PLUG5").params.state = "closed";
    const read = async () => {
      const r = await runNetlist(generateNetlist(c, { analysis: "op", saveCurrents: true }).text);
      const partI: Record<string, number> = {};
      for (const p of c.parts) {
        const vec = r.vectors.find((v) => v.name === `i(@r${p.name.toLowerCase()}[i])`);
        if (vec) partI[p.id] = vec.re[0];
      }
      return fusesToBlow(c.parts, partI).map((b) => b.name);
    };
    expect(await read()).toEqual([]);
    part(c, "PLUG6").params.state = "closed";
    expect(await read()).toEqual(["CB_KITCHEN"]);
  });

  it("a transient run gives the 50 Hz sine wave, 311 V peak", async () => {
    const c = build();
    c.analysis = { ...c.analysis, kind: "tran", tran: { step: "100u", stop: "40m", start: "0" } };
    const r = await runNetlist(generateNetlist(c, { analysis: "main", saveCurrents: true }).text);
    expect(r.ok, r.errors.join("\n")).toBe(true);
    const vl = r.vectors.find((v) => v.name === "v(l)")!.re;
    expect(Math.max(...vl)).toBeGreaterThan(305);
    expect(Math.min(...vl)).toBeLessThan(-305);
    // two full cycles in 40 ms: the voltage falls through zero at 10 ms and 30 ms
    const t = r.x!.re;
    const downs = t.filter((_, i) => i > 0 && vl[i - 1] > 0 && vl[i] <= 0);
    expect(downs.length).toBe(2);
    expect(downs[0]).toBeCloseTo(0.01, 3);
    expect(downs[1]).toBeCloseTo(0.03, 3);
  });
});

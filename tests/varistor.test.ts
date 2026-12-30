import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { physicalNetlist } from "../src/model/kicad";
import { generateNetlist } from "../src/model/netlist";
import { overloadOf, surgeOverload } from "../src/model/power";
import type { PartInstance } from "../src/model/types";
import { defaultParams, getDef, varistorModel } from "../src/parts/library";
import { shapeOf } from "../src/perfboard/shapes";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { tranOverloads, tranStats } from "../src/sim/tranStats";
import { NetBuilder } from "./build";

/** The voltage a current brings across the default varistor, by its power law. */
const { vn, alpha } = varistorModel({});
const at = (i: number) => vn * (i / 1e-3) ** (1 / alpha);

async function op(i: string) {
  const b = new NetBuilder();
  b.part("idc", ["0", "a"], { I: i });
  b.part("varistor", ["a", "0"]);
  b.b.analysis({ kind: "op" });
  const r = await runNetlist(generateNetlist(b.c).text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  return r.vectors.find((v) => v.name === "v(a)")!.re[0];
}

describe("varistor", () => {
  it("goes through both of its datasheet points, either way round", async () => {
    // one run at a time: they share an engine
    const [low, high, back] = [await op("1m"), await op("50"), await op("-1m")];
    expect(Math.abs(low)).toBeCloseTo(430, 0);
    expect(Math.abs(high)).toBeCloseTo(710, 0);
    expect(back).toBeCloseTo(-low, 3);
  });

  it("takes the usual curve for figures no varistor has", () => {
    for (const bad of [{ vc: "400" }, { vc: "x" }, { ic: "0" }, { vn: "" }]) {
      const m = varistorModel({ vn: "430", vc: "710", ic: "50", ...bad });
      expect(m.alpha).toBeGreaterThan(5);
      expect(m.alpha).toBeLessThanOrEqual(60);
      expect(m.vn).toBe(430);
    }
  });

  it("holds a 2 kV surge down as worked out by hand, and lets it through when it is off", async () => {
    const run = async (state: string) => {
      const c = EXAMPLES.find((e) => e.id === "mains-surge")!.build();
      c.parts.find((p) => p.type === "switch")!.params.state = state;
      const nl = generateNetlist(c, mainOptions(c));
      expect(nl.errors).toEqual([]);
      expect(nl.warnings).toEqual([]);
      const r = await runNetlist(nl.text);
      expect(r.ok, r.errors.join("\n")).toBe(true);
      expect(r.stoppedAt).toBeUndefined();
      const stats = tranStats(r, nl, c)!;
      const load = c.parts.find((p) => p.name === "load")!;
      return { peak: Math.max(...r.vectors.find((v) => v.name === `v(${nl.nets.pinNets.get(load.id)![0].toLowerCase()})`)!.re), rv: stats.parts.get(c.parts.find((p) => p.type === "varistor")!.id)!, over: tranOverloads(c, stats) };
    };
    const on = await run("closed");
    const off = await run("open");
    // 2 kV on 325 V, through 2 Ω: solve V = at(I), I = (2325 − V) / 2 − V / 100 by repetition
    let v = 700;
    for (let k = 0; k < 50; k++) v = at((2325 - v) / 2.0 - v / 100);
    expect(Math.abs(on.peak - v) / v).toBeLessThan(0.02);
    expect(off.peak).toBeGreaterThan(2325 * (100 / 102) * 0.97);
    // the energy: the surge's exponential, V almost constant. I falls from its peak to nothing when the surge is down to V − 325
    const tau = 68e-6;
    const n = 4000;
    let joules = 0;
    for (let k = 0; k < n; k++) {
      const t = ((k + 0.5) / n) * 5 * tau;
      const e = 325 + 2000 * Math.exp(-t / tau);
      let u = 600;
      for (let j = 0; j < 40; j++) u = at(Math.max(1e-9, (e - u) / 2 - u / 100));
      joules += u * Math.max(0, (e - u) / 2 - u / 100) * ((5 * tau) / n);
    }
    expect(Math.abs(on.rv.surge!.joules - joules) / joules).toBeLessThan(0.08);
    expect(on.rv.surge!.i).toBeGreaterThan(700);
    expect([...on.over.values()].map((o) => o.message)).toEqual([]);
  });

  const part = (params: Record<string, string>): PartInstance => ({ id: "a", type: "varistor", name: "RV1", x: 0, y: 0, rot: 0, mirror: false, params: { ...defaultParams(getDef("varistor")), ...params } });
  it("warns of too much energy, and of heat", () => {
    expect(surgeOverload(part({}), 90)?.message).toMatch(/90 J during the run, over the 71 J/);
    expect(surgeOverload(part({}), 60)).toBeNull();
    expect(overloadOf(part({}), 2, 0.01)?.message).toMatch(/2 W on average, over the 600 mW/);
  });

  it("judges its heat by power that goes on, not by one surge", async () => {
    const stats = async (vn: string, stop: string) => {
      const b = new NetBuilder();
      b.part("mains", ["l", "0"], { V: "230" });
      b.part("resistor", ["l", "a"], { R: "100" });
      b.part("varistor", ["a", "0"], { vn, vc: String(Number(vn) * 1.65) });
      b.b.analysis({ kind: "tran", tran: { step: "50u", stop, start: "0" } });
      const nl = generateNetlist(b.c, mainOptions(b.c));
      const r = await runNetlist(nl.text);
      return [...tranOverloads(b.c, tranStats(r, nl, b.c)).values()].map((o) => o.message).join();
    };
    // conducting on every peak heats it, however short the run
    expect(await stats("240", "20m")).toMatch(/RV1 takes .* on average/);
    expect(await stats("430", "20m")).not.toMatch(/RV1/);
  });

  const mains = (o: { vn?: string; v?: string; before?: boolean }) => {
    const b = new NetBuilder();
    b.part("mains", ["l", "0"], { V: o.v ?? "230" });
    b.part("fuse", ["l", "f"], { rating: "5" });
    b.part("resistor", ["f", "0"], { R: "1k" });
    b.part("varistor", [o.before ? "l" : "f", "0"], { vn: o.vn ?? "430" });
    return generateNetlist(b.c).warnings.filter((w) => /varistor|supply side/.test(w));
  };
  it("checks its voltage against the mains, and that a fuse can cut it off", () => {
    expect(mains({})).toEqual([]);
    expect(mains({ vn: "240", v: "120" })).toEqual([]);
    expect(mains({ vn: "240" })[0]).toMatch(/240 V, is too low for 230 V mains.*Use 400 V or more/);
    // through the line's own resistance, a surge source and a switch, as in the example
    const example = (vn: string) => {
      const c = EXAMPLES.find((e) => e.id === "mains-surge")!.build();
      Object.assign(c.parts.find((p) => p.type === "varistor")!.params, { vn, vc: String(1.65 * Number(vn)) });
      return generateNetlist(c).warnings.filter((w) => /varistor|supply side/.test(w));
    };
    expect(example("430")).toEqual([]);
    expect(example("330")[0]).toMatch(/330 V, is too low for 230 V mains/);
    expect(mains({ before: true })[0]).toMatch(/supply side of the fuse/);
  });

  it("is asked for when mains goes to a circuit board without one", () => {
    const says = (mov: boolean) => {
      const b = new NetBuilder();
      b.part("mains", ["l", "0"]);
      b.part("resistor", ["l", "0"], { R: "1k" });
      if (mov) b.part("varistor", ["l", "0"]);
      return physicalNetlist(b.c, { mount: "tht", handSoldered: true }).warnings.filter((w) => /no varistor/.test(w));
    };
    expect(says(false)).toHaveLength(1);
    expect(says(true)).toEqual([]);
  });

  it("has a real footprint, sized by its energy", () => {
    const b = new NetBuilder();
    b.part("vdc", ["a", "0"], { V: "12" });
    b.part("varistor", ["a", "0"], { energy: "30" });
    const p = physicalNetlist(b.c, { mount: "tht", handSoldered: true }).parts.find((q) => q.type === "varistor")!;
    expect(p.spec.fp).toBe("Varistor:RV_Disc_D12mm_W5mm_P7.5mm");
    const s = shapeOf(p.spec.fp, ["1", "2"]);
    expect(s.unknown).toBeUndefined();
    expect(s.pads.map((q) => q.x)).toEqual([0, 3]);
  });
});

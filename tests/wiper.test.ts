import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { defaultParams, getDef } from "../src/parts/library";
import type { EmitCtx } from "../src/parts/types";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";

/** SPICE for one part on the given nodes, with the models it registers. */
function partSpice(type: string, name: string, nets: string[], params: Record<string, string> = {}, analysis: EmitCtx["analysis"] = "tran") {
  const def = getDef(type);
  const models: string[] = [];
  const inst = { id: name, type, name, x: 0, y: 0, rot: 0 as const, mirror: false, params: { ...defaultParams(def), ...params } };
  const lines = def.spice!(inst, nets, { model: (t) => void (models.includes(t) || models.push(t)), include() {}, error() {}, name: (p = def.prefix) => (name.startsWith(p) ? name : `${p}${name}`), analysis });
  return [...models, ...lines];
}
const last = (r: Awaited<ReturnType<typeof runNetlist>>, vec: string) => r.vectors.find((v) => v.name === vec)!.re.at(-1)!;
const series = (r: Awaited<ReturnType<typeof runNetlist>>, vec: string) => r.vectors.find((v) => v.name === vec)!.re;
const PARK_CENTRE = 0.35;
/** output-shaft angle within one turn, in degrees from the park position's centre (−180…180) */
const fromPark = (th: number) => ((((th - PARK_CENTRE) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) * (180 / Math.PI) - 180;

describe("wiper motor", () => {
  const run = async (body: string[], stop = "4") => {
    const r = await runNetlist(["* wiper", ...body, `.tran 1m ${stop}`, ".end"].join("\n"));
    expect(r.ok, r.errors.join("\n")).toBe(true);
    return r;
  };

  it("runs at about 45 wipes a minute on LOW and faster on HIGH", async () => {
    const lo = await run(["V1 bp 0 12", ...partSpice("wiper_motor", "M1", ["bp", "nchi", "park", "bp", "0"])], "3");
    const hi = await run(["V1 bp 0 12", ...partSpice("wiper_motor", "M1", ["nclo", "bp", "park", "bp", "0"])], "3");
    const wpm = (r: typeof lo) => (last(r, "v(rm1_w)") * 60) / (2 * Math.PI) / 60;
    expect(wpm(lo)).toBeGreaterThan(38);
    expect(wpm(lo)).toBeLessThan(55);
    expect(wpm(hi)).toBeGreaterThan(wpm(lo) * 1.2);
    // the shaft angle integrates the speed: about two and a bit turns in 3 s on LOW
    expect(last(lo, "v(rm1_th)") / (2 * Math.PI)).toBeGreaterThan(1.8);
  });

  it("switched off mid-sweep, it runs on to the park position, brakes and stays there", async () => {
    // LO fed from 12 V for 0.6 s (a timed NO button), then from PARK (a timed NC button), like a stalk's OFF position
    const r = await run([
      "V1 bp 0 12",
      ...partSpice("button_no", "S1", ["bp", "lo"], { hold: "0.6" }),
      ...partSpice("button_nc", "S2", ["park", "lo"], { hold: "0.6" }),
      ...partSpice("wiper_motor", "M1", ["lo", "nchi", "park", "bp", "0"]),
    ]);
    const th = series(r, "v(rm1_th)");
    const w = series(r, "v(rm1_w)");
    const t = r.x!.re;
    const at = (s: number) => t.findIndex((x) => x >= s);
    // still running well after the switch-off at 0.6 s
    expect(w[at(0.9)]).toBeGreaterThan(100);
    // parked: stopped, one full turn later, inside the park zone (±25°)
    expect(Math.abs(last(r, "v(rm1_w)"))).toBeLessThan(1);
    expect(last(r, "v(rm1_th)")).toBeGreaterThan(2 * Math.PI);
    expect(last(r, "v(rm1_th)")).toBeLessThan(2 * Math.PI + 1.2);
    expect(Math.abs(fromPark(last(r, "v(rm1_th)")))).toBeLessThan(25);
    // and it stays put: the angle doesn't move over the last second
    expect(Math.abs(th.at(-1)! - th[at(3)])).toBeLessThan(0.01);
    // PARK is at ground once parked (the brake), at 12 V while running
    expect(series(r, "v(park)")[at(0.9)]).toBeGreaterThan(11);
    expect(Math.abs(last(r, "v(park)"))).toBeLessThan(0.1);
  });

  it("in a live run the blades count as parked: OFF stays stopped, LOW runs", async () => {
    const op = async (lines: string[]) => {
      const r = await runNetlist(["* wiper op", ...lines, ".op", ".end"].join("\n"));
      expect(r.ok, r.errors.join("\n")).toBe(true);
      return last(r, "v(rm1_w)");
    };
    expect(Math.abs(await op(["V1 bp 0 12", ...partSpice("wiper_motor", "M1", ["park", "nchi", "park", "bp", "0"], {}, "op")]))).toBeLessThan(0.5);
    expect(await op(["V1 bp 0 12", ...partSpice("wiper_motor", "M1", ["bp", "nchi", "park", "bp", "0"], {}, "op")])).toBeGreaterThan(200);
  });
});

describe("windscreen wipers example", () => {
  const build = (pos: string, hold?: string) => {
    const c = EXAMPLES.find((e) => e.id === "wipers")!.build();
    c.parts.find((p) => p.name === "STALK")!.params.pos = pos;
    if (hold !== undefined) c.parts.find((p) => p.name === "WASH")!.params.hold = hold;
    return c;
  };
  const tran = async (c: ReturnType<typeof build>, stop: string) => {
    c.analysis = { ...c.analysis, kind: "tran", tran: { step: "2m", stop, start: "0" } };
    const nl = generateNetlist(c, { analysis: "main", saveCurrents: true });
    expect(nl.errors).toEqual([]);
    const r = await runNetlist(nl.text);
    expect(r.ok, r.errors.join("\n")).toBe(true);
    expect(r.x!.re.at(-1)!).toBeCloseTo(Number(stop), 2);
    return r;
  };
  /** times at which the blades leave the park position */
  const starts = (r: Awaited<ReturnType<typeof runNetlist>>) => {
    const t = r.x!.re;
    const w = series(r, "v(rm1_w)");
    return t.filter((_, i) => i > 0 && w[i - 1] < 5 && w[i] >= 5);
  };

  it("wipe-after-wash: one press gives about three wipes, then the blades park", async () => {
    const r = await tran(build("1"), "8");
    const turns = last(r, "v(rm1_th)") / (2 * Math.PI);
    expect(turns).toBeGreaterThan(2.5);
    expect(turns).toBeLessThan(4.5);
    expect(Math.abs(fromPark(last(r, "v(rm1_th)")))).toBeLessThan(25);
    expect(Math.abs(last(r, "v(rm1_w)"))).toBeLessThan(1);
  }, 60000);

  it("with no wash press and the stalk OFF, nothing moves", async () => {
    const r = await tran(build("1", "0"), "2");
    expect(Math.abs(last(r, "v(rm1_th)") - PARK_CENTRE)).toBeLessThan(0.01);
  }, 60000);

  it("INT gives single wipes a few seconds apart", async () => {
    const r = await tran(build("2", "0"), "10");
    const s = starts(r);
    expect(s.length).toBeGreaterThanOrEqual(3);
    const gaps = s.slice(1).map((t, i) => t - s[i]);
    for (const g of gaps) expect(g).toBeGreaterThan(2.5);
    for (const g of gaps) expect(g).toBeLessThan(6);
  }, 60000);

  it("live (operating-point) runs settle quickly in every stalk position", async () => {
    for (const pos of ["1", "2", "3", "4"]) {
      const nl = generateNetlist(build(pos), { analysis: "op", saveCurrents: true });
      const r = await runNetlist(nl.text);
      expect(r.ok, `pos ${pos}: ${r.errors.join("\n")}`).toBe(true);
      const w = r.vectors.find((v) => v.name === "v(rm1_w)")!.re[0];
      if (pos === "1") expect(Math.abs(w)).toBeLessThan(1);
      else expect(w).toBeGreaterThan(200);
    }
  }, 60000);
});

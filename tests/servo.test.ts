/** The servo against what its data sheet and its pulse widths give by hand. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";

import { runNetlist } from "../src/sim/engine";
import { NetBuilder, withBoard } from "./build";

/** The angle over time, for pulses of `width` 50 times a second. */
async function turn(width: string, params: Record<string, string> = {}, { supply = "4.8", level = "3.3", period = "20m", stop = "400m" } = {}) {
  const b = new NetBuilder();
  b.part("vdc", ["v", "0"], { V: supply });
  b.part("vpulse", ["s", "0"], { v1: "0", v2: level, delay: "1m", rise: "1u", fall: "1u", width, period });
  b.part("servo", ["0", "v", "s"], params, "M1");
  b.b.analysis({ kind: "tran", tran: { stop, step: "100u", start: "0" } });
  const r = await runNetlist(generateNetlist(b.c).text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  const get = (n: string) => r.vectors.find((v) => v.name === n)!.re;
  const [t, th, i] = [r.x!.re, get("v(rm1_th)"), get("i(vrm1_s)")];
  const when = (f: (a: number) => boolean) => t[th.findIndex(f)];
  return { t, th, i, when, end: th.at(-1)! };
}

describe("servo", () => {
  it("goes to the angle each pulse width stands for", async () => {
    for (const [w, angle] of [["500u", 0], ["1m", 45], ["1.5m", 90], ["2m", 135], ["2.5m", 180]] as const) {
      const r = await turn(w);
      expect(r.end, w).toBeGreaterThan(angle - 1.5);
      expect(r.end, w).toBeLessThan(angle + 1.5);
    }
  }, 60_000);

  it("turns 60° in the time its data sheet says", async () => {
    const r = await turn("2.5m", { start: "0" });
    expect(r.when((a) => a > 90) - r.when((a) => a > 30)).toBeCloseTo(0.1, 2);
    // and takes its moving current meanwhile, next to nothing after
    expect(r.i[r.t.findIndex((t) => t > 0.1)]).toBeCloseTo(0.206, 2);
    expect(r.i.at(-1)!).toBeLessThan(0.03);
  });

  it("is slower with less voltage or a load, and stalls at its torque", async () => {
    const sixty = async (p: Record<string, string>, supply?: string) => {
      const r = await turn("2.5m", { start: "0", ...p }, { supply, stop: "600m" });
      return r.when((a) => a > 90) - r.when((a) => a > 30);
    };
    expect(await sixty({}, "6")).toBeCloseTo(0.08, 2);
    expect(await sixty({ load: "90m" })).toBeCloseTo(0.2, 2);
    const stuck = await turn("2.5m", { start: "0", load: "0.2" });
    expect(stuck.end).toBeLessThan(1);
    expect(stuck.i.at(-1)!).toBeCloseTo(0.656, 2);
  });

  it("stays where it is without pulses it can read", async () => {
    // PWM left at a high frequency, a level too low to count, too little supply, a signal that never falls
    expect((await turn("100u", { start: "30" }, { period: "200u", stop: "50m" })).end).toBeCloseTo(30, 0);
    expect((await turn("2.5m", { start: "30" }, { level: "0.8" })).end).toBeCloseTo(30, 0);
    expect((await turn("2.5m", { start: "30" }, { supply: "3" })).end).toBeCloseTo(30, 0);
    expect((await turn("1", { start: "30" }, { period: "2" })).end).toBeCloseTo(30, 0);
  }, 60_000);

  it("warns about the board's 3V3 pin and a ground that isn't shared", () => {
    const warn = (nets: string[], pins: Record<string, string>) => {
      const { c } = withBoard({ GND: "0", "18": "s", ...pins }, {}, (b) => {
        b.part("servo", nets, {}, "M1");
        b.part("vdc", ["v", "g"], { V: "5" });
        b.part("resistor", ["g", "0"], { R: "1Meg" });
      });
      return generateNetlist(c).warnings.filter((w) => w.startsWith("M1"));
    };
    expect(warn(["0", "v", "s"], {})).toEqual([]);
    expect(warn(["0", "x", "s"], { "3V3": "x" })).toEqual([expect.stringMatching(/3V3 pin/)]);
    expect(warn(["g", "v", "s"], {})).toEqual([expect.stringMatching(/GND isn't connected/)]);
  });
});

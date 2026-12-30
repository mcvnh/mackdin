/** The stepper motor against its data sheet: steps to a turn, coil current, order, and the speed it can follow. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

/** `steps` steps of `ms`, through the patterns over and over (bit 0 is IN1), and a rest on the last one. */
async function drive(patterns: number[], steps: number, ms: number, { v = "5", high = "3.3" } = {}) {
  const b = new NetBuilder();
  b.part("vdc", ["v", "0"], { V: v });
  const wave = (k: number) => {
    const pts = [[0, 0]];
    for (let s = 0; s < steps; s++) {
      const on = (patterns[s % patterns.length] >> k) & 1;
      const was = pts.at(-1)![1];
      if (on !== was) pts.push([s * ms + 0.001, was], [s * ms + 0.002, on]);
    }
    return pts;
  };
  for (let k = 0; k < 4; k++) {
    b.part("vpwl", [`w${k}`, "0"], { points: wave(k).map(([t, on]) => `${t.toFixed(3)}m ${on * Number(high)}`).join(" ") });
    b.part("resistor", [`w${k}`, `i${k}`], { R: "30" });
  }
  b.part("stepper", ["i0", "i1", "i2", "i3", "v", "0"], {}, "M1");
  b.b.analysis({ kind: "tran", tran: { stop: `${steps * ms + 20}m`, step: "200u", start: "0" } });
  const r = await runNetlist(generateNetlist(b.c).text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  const get = (n: string) => r.vectors.find((q) => q.name === n)!.re;
  return { end: get("v(rm1_th)").at(-1)!, i: get("i(vrm1_s)") };
}
const WAVE = [1, 2, 4, 8];
const FULL = [3, 6, 12, 9];
const HALF = [1, 3, 2, 6, 4, 12, 8, 9];
/** degrees of one full step */
const STEP = 360 / 2048;

describe("stepper motor", () => {
  it("moves by 1/2048 turn with each step, and back in the other order", async () => {
    // it begins where IN1 alone pulls it
    expect(Math.abs((await drive(WAVE, 129, 2)).end - 128 * STEP)).toBeLessThan(0.02);
    expect(Math.abs((await drive([...WAVE].reverse(), 129, 2)).end + 129 * STEP)).toBeLessThan(0.02);
    expect(Math.abs((await drive(FULL, 128, 2)).end - 127.5 * STEP)).toBeLessThan(0.02);
    expect(Math.abs((await drive(HALF, 257, 1)).end - 128 * STEP)).toBeLessThan(0.02);
  }, 60_000);

  it("takes 84 mA for each coil that is on, and nothing at rest", async () => {
    expect((await drive([1], 5, 2)).i.at(-1)!).toBeCloseTo(0.084, 3);
    expect((await drive([3], 5, 2)).i.at(-1)!).toBeCloseTo(0.168, 3);
    expect(Math.abs((await drive([0], 5, 2)).i.at(-1)!)).toBeLessThan(1e-4);
  });

  it("is off without 5 V or without GND, and nothing says it is the wrong way round", async () => {
    for (const nets of [["i", "", "", "", "", "0"], ["i", "", "", "", "v", ""], ["i", "i", "", "", "", ""]])
      for (const kind of ["op", "tran"] as const) {
        const b = new NetBuilder();
        b.part("vdc", ["v", "0"], { V: "5" });
        b.part("vdc", ["i", "0"], { V: "3.3" });
        b.part("resistor", ["v", "0"], { R: "1k" });
        const id = b.part("stepper", nets, {}, "M1");
        b.b.analysis({ kind, tran: { stop: "10m", step: "200u", start: "0" } });
        const nl = generateNetlist(b.c);
        const r = await runNetlist(nl.text);
        expect(r.ok, `${nets} ${kind} ${r.errors.join("\n")}`).toBe(true);
        const at = (k: number) => r.vectors.find((q) => q.name === `v(${nl.nets.pinNets.get(id)![k].toLowerCase()})`)?.re.at(-1) ?? 0;
        expect(at(4) - at(5), `${nets} ${kind}`).toBeGreaterThan(-0.4);
      }
  }, 60_000);

  it("can't follow steps that come too quickly, at half the voltage, or from 1.5 V", async () => {
    expect(Math.abs((await drive(FULL, 256, 0.7)).end)).toBeLessThan(200 * STEP);
    expect(Math.abs((await drive(WAVE, 129, 2, { v: "2" })).end)).toBeLessThan(100 * STEP);
    expect(Math.abs((await drive(WAVE, 129, 2, { high: "1.5" })).end)).toBeLessThan(1);
  }, 60_000);
});

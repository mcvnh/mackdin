/** The distance sensor against its data sheet: how long ECHO is high for each distance. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { echoTime, SOUND } from "../src/parts/sonar";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

/** When ECHO rises and falls (ms), for a trigger at 1 ms. */
async function measure(params: Record<string, string>, { width = "10u", supply = "5", period = "100m", stop = "60m", step = "1m" } = {}) {
  const b = new NetBuilder();
  b.part("vdc", ["v", "0"], { V: supply });
  b.part("vpulse", ["t", "0"], { v2: "3.3", delay: "1m", rise: "0.1u", fall: "0.1u", width, period });
  b.part("sonar", ["v", "t", "e", "0"], params, "U1");
  b.part("resistor", ["e", "0"], { R: "10k" });
  b.b.analysis({ kind: "tran", tran: { stop, step, start: "0" } });
  const r = await runNetlist(generateNetlist(b.c).text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  const t = r.x!.re;
  const v = r.vectors.find((q) => q.name === "v(e)")!.re;
  const at = (up: boolean) => t.flatMap((_, k) => (k && v[k - 1] < 1.5 !== v[k] < 1.5 && v[k] > v[k - 1] === up ? [(t[k - 1] + ((1.5 - v[k - 1]) / (v[k] - v[k - 1])) * (t[k] - t[k - 1])) * 1e3] : []));
  return { up: at(true), down: at(false), top: Math.max(...v), points: t.length };
}

describe("distance sensor", () => {
  it("holds ECHO high for the time sound takes, there and back", async () => {
    for (const cm of [2, 10, 57, 400]) {
      const r = await measure({ d: String(cm) });
      expect(r.up, `${cm} cm`).toHaveLength(1);
      expect(r.down).toHaveLength(1);
      expect(r.up[0]).toBeCloseTo(1.46, 1);
      const back = (((r.down[0] - r.up[0]) / 1e3) * SOUND * 100) / 2;
      // the real one is good to 3 mm
      expect(Math.abs(back - cm), `${cm} cm reads ${back}`).toBeLessThan(0.3);
      expect(r.points).toBeLessThan(6000);
    }
    expect(echoTime(100) * 1000).toBeCloseTo(5831, 0);
  }, 60_000);

  it("gives up after 38 ms when nothing comes back", async () => {
    const r = await measure({ object: "no" });
    expect(r.down[0] - r.up[0]).toBeCloseTo(38, 1);
  });

  it("measures again and again, and not on a trigger too short or a supply too low", async () => {
    const often = await measure({ d: "100" }, { period: "15m" });
    expect(often.up).toHaveLength(4);
    often.down.forEach((d, k) => expect(d - often.up[k]).toBeCloseTo(5.83, 1));
    expect((await measure({}, { width: "2u" })).up).toEqual([]);
    expect((await measure({}, { supply: "3.3" })).up).toEqual([]);
    const low = await measure({ model: "HC-SR04P" }, { supply: "3.3" });
    expect(low.up).toHaveLength(1);
    expect(low.top).toBeLessThan(3.31);
  }, 60_000);
});

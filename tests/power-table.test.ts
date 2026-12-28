/** The power table: who supplies and who takes, the efficiency, and a switch's losses, against hand calculations. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { EXAMPLES } from "../src/io/examples";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { efficiency, powerCSV, powerTable } from "../src/sim/powerTable";
import { switchLoss } from "../src/sim/tranStats";
import type { AnalysisConfig, Circuit } from "../src/model/types";
import { NetBuilder } from "./build";

async function table(c: Circuit) {
  const nl = generateNetlist(c, mainOptions(c));
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  const t = powerTable(r, nl, c)!;
  return { t, p: (name: string) => t.rows.find((q) => q.name === name)! };
}
const run = (b: NetBuilder, a: Partial<AnalysisConfig> & { kind: AnalysisConfig["kind"] }) => (b.b.analysis(a), table(b.c));
const near = (got: number, want: number, rel = 0.01) => expect(Math.abs(got - want), `${got} against ${want}`).toBeLessThan(Math.abs(want) * rel);

describe("at DC", () => {
  it("a divider: 12 V over 1k + 2k is 4 mA, 16 mW and 32 mW, all from the source", async () => {
    const b = new NetBuilder();
    b.part("vdc", ["in", "0"], { V: "12" }, "V1");
    b.part("resistor", ["in", "m"], { R: "1k" }, "R1");
    b.part("resistor", ["m", "0"], { R: "2k" }, "RL");
    const { t, p } = await run(b, { kind: "op" });
    near(p("R1").v!, 4);
    near(p("R1").i!, 4e-3);
    near(p("R1").p, 16e-3);
    near(p("RL").p, 32e-3);
    near(p("V1").p, -48e-3);
    near(t.supplied, t.taken, 1e-6);
    near(efficiency(t, new Set([p("RL").id]))!, 2 / 3);
    expect(t.rows[0].name).toBe("V1");
    expect(powerCSV(t).split("\n")).toHaveLength(4);
  });

  it("a current source and a transistor are measured too, and the powers balance", async () => {
    const b = new NetBuilder();
    b.part("vdc", ["vcc", "0"], { V: "10" }, "V1");
    b.part("idc", ["vcc", "b"], { I: "20u" }, "I1");
    b.part("resistor", ["vcc", "c"], { R: "1k" }, "R1");
    b.part("npn", ["c", "b", "0"], {}, "Q1");
    const { t, p } = await run(b, { kind: "op" });
    expect(p("Q1").p).toBeGreaterThan(1e-3);
    expect(p("I1")).toBeDefined();
    expect(t.unknown).toEqual([]);
    near(t.supplied, t.taken, 1e-3);
  });
});

describe("over a transient run", () => {
  it("a sine into a resistor: V²/2R on average, twice that at the peak", async () => {
    const b = new NetBuilder();
    b.part("vsin", ["in", "0"], { amp: "10", freq: "1k" }, "V1");
    b.part("resistor", ["in", "0"], { R: "50" }, "R1");
    const { p } = await run(b, { kind: "tran", tran: { step: "5u", stop: "5m", start: "0" } });
    near(p("R1").p, 1);
    near(p("R1").peak!, 2);
    near(p("V1").p, -1);
  });

  it("a MOSFET switching a resistor: I²·Rds·D while on, V·I/6·(tr+tf)·f at the edges, and the balance closes", async () => {
    const b = new NetBuilder();
    b.part("vdc", ["vcc", "0"], { V: "24" }, "V1");
    b.part("resistor", ["vcc", "d"], { R: "12" }, "RL");
    b.part("nmos", ["d", "g", "0"], { model: "IRF540N" }, "M1");
    b.part("vpulse", ["in", "0"], { v1: "0", v2: "10", delay: "0", rise: "20n", fall: "20n", width: "5u", period: "10u" }, "VG");
    b.part("resistor", ["in", "g"], { R: "47" }, "RG");
    const { t, p } = await run(b, { kind: "tran", tran: { step: "10n", stop: "100u", start: "0" } });
    const { p: total, loss } = p("M1");
    expect(loss).toBeDefined();
    near(loss!.on + loss!.switching + loss!.drive, total, 1e-3);
    // slow gate drive at 100 kHz: the edges cost more than the 44 mΩ
    expect(loss!.switching).toBeGreaterThan(loss!.on);
    expect(loss!.on).toBeGreaterThan(0.5 * 4 * 0.044 * 0.5);
    expect(loss!.on).toBeLessThan(2 * 4 * 0.06 * 0.5);
    near(t.supplied, t.taken, 0.02);
  });

  it("an amplifier's transistor has no switching loss", async () => {
    const c = EXAMPLES.find((e) => e.id === "bjt-amp")?.build();
    expect(c).toBeDefined();
    const { t } = await table({ ...c!, analysis: { ...c!.analysis, kind: "tran" } });
    expect(t.rows.every((q) => !q.loss)).toBe(true);
  });
});

it("the split is exact on straight-line edges: V·I/6 of each edge, whole", () => {
  // 10 V, 1 A, on 40 µs of 100, with 10 µs edges where voltage and current cross as straight lines
  const T = Array.from({ length: 10001 }, (_, k) => k * 1e-8);
  const on = (t: number) => (t < 40e-6 ? 1 : t < 50e-6 ? 1 - (t - 40e-6) / 10e-6 : t < 90e-6 ? 0 : (t - 90e-6) / 10e-6);
  const v = (k: number) => 0.1 + 9.9 * (1 - on(T[k]));
  const i = (k: number) => on(T[k]);
  const s = switchLoss(T, v, i, () => 0, 0, T.length - 1)!;
  // both edges: 2 · ∫ v·i dt over 10 µs, with v from 0.1 to 10 V
  const edges = (2 * 10e-6 * (0.1 / 2 + 9.9 / 6)) / 100e-6;
  near(s.on + s.switching, 0.1 * 0.4 + edges, 0.005);
  // the first and last tenth of each edge counts as on or off
  expect(s.switching / edges).toBeGreaterThan(0.93);
});

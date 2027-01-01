/** docs/ee-feedback-2026-12-28.md, "Known, seen again" and "Missing features" 1, 2 and 4. */
import { describe, expect, it } from "vitest";
import { kicadNetlist } from "../src/model/kicad";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { breadRoute } from "../src/perfboard/bread";
import { checkBoard } from "../src/perfboard/check";
import { railSign, stripOf } from "../src/perfboard/layout";
import { boardNetlist, buildNotes } from "../src/perfboard/parts";
import { boardOf } from "../src/perfboard/place";
import { EXAMPLES } from "../src/io/examples";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

type Row = [type: string, name: string, nets: string[], params?: Record<string, string>];
function circuit(parts: Row[], stop = "10m", step = "10u"): Circuit {
  const b = new NetBuilder();
  for (const [type, name, nets, params] of parts) b.part(type, nets, params, name);
  b.c.analysis = { ...b.c.analysis, kind: "tran", tran: { step, stop, start: "0" } };
  return structuredClone(b.c);
}
async function run(c: Circuit) {
  const r = await runNetlist(generateNetlist(c).text);
  expect(r.ok, r.errors.join()).toBe(true);
  expect(r.stoppedAt).toBeUndefined();
  return { r, v: (n: string) => r.vectors.find((x) => x.name.toLowerCase() === `v(${n})`)!.re };
}
/** when a signal rises through a level */
const rises = (t: number[], y: number[], level: number) => t.filter((_, i) => i > 0 && y[i - 1] < level && y[i] >= level);

describe("a 555 starts without a convergence warning", () => {
  const astable = (vcc: string, ra: string, rb: string, c: string, stop: string, step: string) =>
    circuit(
      [
        ["vdc", "V1", ["VCC", "0"], { V: vcc }],
        ["resistor", "RA", ["VCC", "DIS"], { R: ra }],
        ["resistor", "RB", ["DIS", "CAP"], { R: rb }],
        ["capacitor", "CT", ["CAP", "0"], { C: c }],
        ["ne555", "U1", ["0", "CAP", "OUT", "VCC", "", "CAP", "DIS", "VCC"]],
        ["resistor", "RL", ["OUT", "0"], { R: "1k" }],
      ],
      stop,
      step,
    );
  it.each([
    ["9", "1k", "68k", "10u", "4", "1m", 0.693 * 137e3 * 10e-6],
    ["5", "1k", "10k", "10n", "1m", "1u", 0.693 * 21e3 * 10e-9],
    ["15", "10k", "100k", "100n", "100m", "50u", 0.693 * 210e3 * 100e-9],
    // small capacitors: DIS may only act once the latch has flipped for good, or the two fight at the threshold
    ["9", "13k", "24k", "4.7n", "1.2m", "200n", 0.693 * 61e3 * 4.7e-9],
    ["9", "6.2k", "12k", "470p", "60u", "10n", 0.693 * 30.2e3 * 470e-12],
  ])("%s V astable, RA %s, RB %s, C %s, and runs at 0.693 (RA + 2RB) C", async (vcc, ra, rb, c, stop, step, period) => {
    const { r, v } = await run(astable(vcc, ra, rb, c, stop, step));
    expect(r.convergence).toBeUndefined();
    const up = rises(r.x!.re, v("out"), 2);
    expect(up.length).toBeGreaterThan(2);
    expect(Math.abs((up.at(-1)! - up[0]) / (up.length - 1) / period - 1)).toBeLessThan(0.02);
  });

  it("the blinker example is plainly done", async () => {
    const { r } = await run(EXAMPLES.find((e) => e.id === "555-blinker")!.build());
    expect(r.convergence).toBeUndefined();
  });

  it("a one-shot rests low and gives one pulse of 1.1 RC", async () => {
    const { r, v } = await run(
      circuit(
        [
          ["vdc", "V1", ["VCC", "0"], { V: "5" }],
          ["resistor", "RA", ["VCC", "CAP"], { R: "10k" }],
          ["capacitor", "CT", ["CAP", "0"], { C: "1u" }],
          ["vpulse", "VT", ["TRIG", "0"], { v1: "5", v2: "0", delay: "5m", rise: "1u", fall: "1u", width: "1m", period: "1" }],
          ["ne555", "U1", ["0", "TRIG", "OUT", "VCC", "", "CAP", "CAP", "VCC"]],
          ["resistor", "RL", ["OUT", "0"], { R: "1k" }],
        ],
        "30m",
        "20u",
      ),
    );
    expect(r.convergence).toBeUndefined();
    const [t, out] = [r.x!.re, v("out")];
    expect(out[0]).toBeLessThan(0.1);
    const up = rises(t, out, 2);
    const down = rises(t, out.map((y) => -y), -2);
    expect(up).toHaveLength(1);
    expect(up[0]).toBeCloseTo(5e-3, 4);
    expect(Math.abs((down.at(-1)! - up[0]) / 11e-3 - 1)).toBeLessThan(0.02);
  });
});

describe("amplifiers left over in an op-amp package", () => {
  const amps = (model: string, n: number) =>
    circuit([
      ["vdc", "V1", ["VCC", "0"], { V: "9" }],
      ...Array.from({ length: n }, (_, i): Row => ["opamp_ic", `U${i + 1}`, [`O${i}`, `I${i}`, `O${i}`, "VCC", "0"], { model }]),
    ]);
  const spare = (c: Circuit) => [buildNotes(boardNetlist(c)), kicadNetlist(c).warnings].map((w) => w.filter((x) => /Unused amplifier/.test(x)));
  it("names the pins to join, on the boards and in the export", () => {
    // LM358: amplifier B is 6 −, 5 +, 7 out
    for (const [note, ...more] of spare(amps("LM358", 1))) {
      expect(more).toEqual([]);
      expect(note).toMatch(/Unused amplifier in the LM358.*\(6 to 7\).*\+ pin \(5\).*: U1\.$/);
    }
    // LM324: C is 9 −, 10 +, 8 out and D is 13 −, 12 +, 14 out
    for (const [note] of spare(amps("LM324", 2))) expect(note).toMatch(/Unused amplifiers in the LM324.*\(9 to 8, 13 to 14\).*\(10, 12\)/);
  });
  it("says nothing when every amplifier is used, or there is only one", () => {
    for (const c of [amps("LM358", 2), amps("LM324", 4), amps("LM741", 1)]) expect(spare(c)).toEqual([[], []]);
  });
});

const acSupply = (regulated: boolean, extra: Row[] = []) =>
  circuit([
    ["vsin", "V1", ["AC1", "AC2"], { amp: "17", freq: "50" }],
    ["bridge", "BR1", ["AC1", "AC2", "RAW", "0"]],
    ["electrolytic", "C1", ["RAW", "0"], { C: "470u", vrated: "35" }],
    ...(regulated ? ([["reg78", "U1", ["RAW", "5V", "0"], { model: "7805" }]] as Row[]) : []),
    // more leads than one strip of five holes takes, so that the supply needs its rail
    ...[1, 2, 3, 4, 5, 6, 7].map((i): Row => ["resistor", `R${i}`, [regulated ? "5V" : "RAW", `L${i}`], { R: "1k" }]),
    ...[1, 2, 3, 4, 5, 6, 7].map((i): Row => ["led", `D${i}`, [`L${i}`, "0"]]),
    ...extra,
  ]);

describe("the supply of a circuit fed by AC", () => {
  it("is the regulator's output, or else the rectifier's", () => {
    expect(boardNetlist(acSupply(true)).supply).toBe("5V");
    expect(boardNetlist(acSupply(false)).supply).toBe("RAW");
    // a DC source still comes first
    expect(boardNetlist(acSupply(true, [["battery", "BT1", ["BAT", "0"]], ["resistor", "R9", ["BAT", "0"]]])).supply).toBe("BAT");
    expect(boardNetlist(circuit([["vsin", "V1", ["IN", "0"]], ["resistor", "R1", ["IN", "0"]]])).supply).toBeUndefined();
  });
  it("runs along the + rails, in red, and everything still matches the schematic", () => {
    const c = acSupply(true);
    const nl = boardNetlist(c);
    const empty = boardOf(c, "bread");
    const board = { ...empty, links: breadRoute(nl, empty).links };
    const check = checkBoard(nl, board);
    expect(check.waiting).toEqual([]);
    expect(check.problems).toEqual([]);
    expect(check.missing).toEqual([]);
    const plus = (p: { x: number; y: number }) => railSign(stripOf(board, p) ?? "x") === "+";
    const wires = board.links.filter((l) => l.points.some(plus));
    const pads = check.placed.flatMap((p) => p.pads).filter(plus);
    expect(wires.length + pads.length).toBeGreaterThan(2);
    for (const l of wires) {
      expect(check.linkNets.get(l.id)).toEqual(["5V"]);
      expect(check.colors.get(l.id)).toBe("red");
    }
    for (const p of pads) expect(p.net).toBe("5V");
  });
});

describe("an AC feed is named by its voltage", () => {
  const value = (params: Record<string, string>) => boardNetlist(circuit([["vsin", "V1", ["A", "0"], params], ["resistor", "R1", ["A", "0"]]])).table.find((r) => r.ref === "V1")!.value;
  it("in RMS volts, at mains frequency only", () => {
    expect(value({ amp: "17", freq: "50" })).toBe("12V AC supply");
    expect(value({ amp: "34", freq: "60" })).toBe("24V AC supply");
    expect(value({ amp: "1", freq: "50" })).toBe("Signal input");
    expect(value({ amp: "17", freq: "1k" })).toBe("Signal input");
    expect(value({ amp: "17", freq: "50", offset: "5" })).toBe("Signal input");
  });
});

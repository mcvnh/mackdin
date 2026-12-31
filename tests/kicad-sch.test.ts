/** Opening KiCad schematics: pin places under every turn and mirror, values, sources, supplies, and results on the real engine. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { importKicadSch, isKicadSch, kiNumber, parseSexpr } from "../src/io/kicadSch";
import { parseCircuit, serialize } from "../src/io/persist";
import { extractNets } from "../src/model/nets";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { getDef } from "../src/parts/library";
import { runNetlist } from "../src/sim/engine";

// ---- small schematics, written the way KiCad writes them ----

type P = [num: string, name: string, x: number, y: number, kind?: string];
const LIB: Record<string, { pins: P[][]; props?: Record<string, string>; power?: boolean }> = {
  "Device:R": { pins: [[["1", "~", 0, 3.81], ["2", "~", 0, -3.81]]] },
  "Device:C": { pins: [[["1", "~", 0, 3.81], ["2", "~", 0, -3.81]]] },
  "Device:C_Polarized": { pins: [[["1", "~", 0, 3.81], ["2", "~", 0, -3.81]]] },
  "Device:D": { pins: [[["1", "K", -3.81, 0], ["2", "A", 3.81, 0]]] },
  "Device:LED": { pins: [[["1", "K", -3.81, 0], ["2", "A", 3.81, 0]]] },
  "Device:R_Potentiometer": { pins: [[["1", "1", 0, 3.81], ["2", "2", 3.81, 0], ["3", "3", 0, -3.81]]] },
  "Device:Q_NPN_BCE": { pins: [[["1", "B", -5.08, 0], ["2", "C", 2.54, 5.08], ["3", "E", 2.54, -5.08]]] },
  "Transistor_FET:2N7000": { pins: [[["1", "S", 2.54, -5.08], ["2", "G", -5.08, 0], ["3", "D", 2.54, 5.08]]], props: { Description: "0.2A Id, 200V Vds, N-Channel MOSFET, 2.6V Logic Level, TO-92" } },
  "Simulation_SPICE:VDC": { pins: [[["1", "~", 0, 5.08], ["2", "~", 0, -5.08]]] },
  "Simulation_SPICE:VSIN": { pins: [[["1", "~", 0, 5.08], ["2", "~", 0, -5.08]]] },
  "Simulation_SPICE:IDC": { pins: [[["1", "~", 0, 5.08], ["2", "~", 0, -5.08]]] },
  "Amplifier_Operational:LM358": {
    pins: [
      [["1", "~", 7.62, 0, "output"], ["2", "-", -7.62, -2.54, "input"], ["3", "+", -7.62, 2.54, "input"]],
      [["5", "+", -7.62, 2.54, "input"], ["6", "-", -7.62, -2.54, "input"], ["7", "~", 7.62, 0, "output"]],
      [["4", "V-", -2.54, -7.62, "power_in"], ["8", "V+", -2.54, 7.62, "power_in"]],
    ],
  },
  "74xx:74HC00": { pins: [[["1", "~", -7.62, 2.54, "input"], ["2", "~", -7.62, -2.54, "input"], ["3", "~", 7.62, 0, "output"]]] },
  "Regulator_Linear:L7805": { pins: [[["1", "IN", -7.62, 0, "power_in"], ["2", "GND", 0, -6.35, "power_in"], ["3", "OUT", 7.62, 0, "power_out"]]] },
  "MCU:ATmega328P": { pins: [[["1", "RESET", -10.16, 0], ["2", "PD0", 10.16, 0]]] },
  "Connector:Conn_01x02": { pins: [[["1", "Pin_1", 5.08, 0], ["2", "Pin_2", 5.08, -2.54]]] },
  "power:GND": { pins: [[["1", "GND", 0, 0, "power_in"]]], power: true },
  "power:+5V": { pins: [[["1", "+5V", 0, 0, "power_in"]]], power: true },
  "power:GNDA": { pins: [[["1", "GNDA", 0, 0, "power_in"]]], power: true },
};
const G = 2.54;
interface Sym { lib: string; ref: string; value?: string; at: [number, number, number?]; mirror?: "x" | "y"; unit?: number; props?: Record<string, string>; flags?: string }
const prop = (k: string, v: string) => `(property "${k}" "${v.replace(/"/g, '\\"')}" (at 0 0 0))`;

/** Places are in steps of 2.54 mm. */
function sch(symbols: Sym[], rest: { wires?: number[][]; labels?: [string, number, number][]; text?: string[]; more?: string } = {}): string {
  const libs = [...new Set(symbols.map((s) => s.lib))].map((id) => {
    const name = id.split(":")[1];
    const units = LIB[id].pins.map((pins, u) => `(symbol "${name}_${u + 1}_1" ${pins.map(([n, nm, x, y, kind = "passive"]) => `(pin ${kind} line (at ${x} ${y} 0) (length 2.54) (name "${nm}") (number "${n}"))`).join(" ")})`);
    return `(symbol "${id}" ${LIB[id].power ? "(power)" : ""} ${Object.entries(LIB[id].props ?? {}).map(([k, v]) => prop(k, v)).join(" ")} ${units.join("\n")})`;
  });
  const syms = symbols.map((s) => `(symbol (lib_id "${s.lib}") (at ${s.at[0] * G} ${s.at[1] * G} ${s.at[2] ?? 0}) ${s.mirror ? `(mirror ${s.mirror})` : ""} (unit ${s.unit ?? 1}) ${s.flags ?? ""} ${prop("Reference", s.ref)} ${prop("Value", s.value ?? s.lib.split(":")[1])} ${Object.entries(s.props ?? {}).map(([k, v]) => prop(k, v)).join(" ")})`);
  const wires = (rest.wires ?? []).map(([a, b, c, d]) => `(wire (pts (xy ${a * G} ${b * G}) (xy ${c * G} ${d * G})))`);
  const labels = (rest.labels ?? []).map(([n, x, y]) => `(label "${n}" (at ${x * G} ${y * G} 0))`);
  const text = (rest.text ?? []).map((t) => `(text "${t.replace(/\n/g, "\\n")}" (at 0 0 0))`);
  return `(kicad_sch (version 20250114) (generator "eeschema") (lib_symbols ${libs.join("\n")})\n${[...wires, ...labels, ...text, ...syms].join("\n")}\n${rest.more ?? ""})`;
}
const part = (c: Circuit, name: string) => c.parts.find((p) => p.name === name)!;
/** the nets of a part's pins, by pin name */
const netsOf = (c: Circuit, name: string) => {
  const p = part(c, name);
  const nets = extractNets(c).pinNets.get(p.id)!;
  return Object.fromEntries(getDef(p.type).pins.map((q, i) => [q.name, nets[i]]));
};
const run = async (c: Circuit) => {
  const nl = generateNetlist(c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  return (name: string) => r.vectors.find((v) => v.name === `v(${name})`)!;
};

describe("reading the file", () => {
  it("reads nested lists, quotes and escapes", () => {
    expect(parseSexpr('(a "b \\"c\\"\\n(d)" (e 1.5 f))')).toEqual(["a", 'b "c"\n(d)', ["e", "1.5", "f"]]);
    expect(() => parseSexpr("(a (b)")).toThrow(/incomplete/);
    expect(() => parseSexpr("(a))")).toThrow(/damaged/);
  });

  it("says what is wrong with other files", () => {
    expect(isKicadSch('(kicad_sch (version 20211123))')).toBe(true);
    expect(isKicadSch("(kicad_pcb)")).toBe(false);
    expect(() => importKicadSch("(kicad_pcb)")).toThrow("Not a KiCad schematic.");
    expect(() => importKicadSch("EESchema Schematic File Version 4")).toThrow(/KiCad 5/);
    expect(() => importKicadSch(sch([]))).toThrow("no parts");
    expect(() => importKicadSch(sch([], { more: '(sheet (at 1 1) (property "Sheetname" "Power") (property "Sheetfile" "power.kicad_sch"))' }))).toThrow(/only other sheets. Open one of those: power.kicad_sch/);
  });

  it.each([
    ["4k7", "4.7k"], ["10k", "10k"], ["1M", "1Meg"], ["1Meg", "1Meg"], ["2m", "2m"], ["R47", "0.47"], ["10R", "10"], ["4R7", "4.7"],
    ["100nF", "100n"], ["1UF", "1u"], ["2,2uF", "2.2u"], ["2u2", "2.2u"], ["47µF/25V", "47u"], ["220 Ohm", "220"], ["1e-6", "1e-6"], [".1u", "0.1u"], ["12V", "12"], ["10pF", "10p"], ["{R}", "{R}"],
    ["1F", "1"], ["2fF", "2f"], ["BC547", null], ["", null], ["~", null],
  ])("reads %s as %s", (said, want) => {
    expect(kiNumber(said)).toBe(want);
  });
});

describe("placing", () => {
  const turns = [0, 90, 180, 270].flatMap((r) => [undefined, "x", "y"].map((m) => [r, m] as const));

  // pins worked out by hand: KiCad turns anticlockwise and then mirrors; y points down on the sheet
  const where = (x: number, y: number, r: number, m?: string) => {
    let [a, b] = [x, -y];
    if (r === 90) [a, b] = [b, -a];
    if (r === 180) [a, b] = [-a, -b];
    if (r === 270) [a, b] = [-b, a];
    return [m === "y" ? -a : a, m === "x" ? -b : b];
  };

  it.each(turns)("finds a transistor's pins turned by %i, mirror %s", (r, m) => {
    const at = (x: number, y: number) => where(x, y, r, m).map((v) => 20 + v) as [number, number];
    const { circuit } = importKicadSch(sch([{ lib: "Device:Q_NPN_BCE", ref: "Q1", value: "2N3904", at: [20, 20, r], mirror: m as "x" }], { labels: [["base", ...at(-2, 0)], ["coll", ...at(1, 2)], ["emit", ...at(1, -2)]] }));
    expect(part(circuit, "Q1").type).toBe("npn");
    expect(netsOf(circuit, "Q1")).toEqual({ C: "coll", B: "base", E: "emit" });
  });

  it.each(turns)("finds an op-amp's pins turned by %i, mirror %s", (r, m) => {
    const at = (x: number, y: number) => where(x, y, r, m).map((v) => 20 + v) as [number, number];
    const { circuit } = importKicadSch(
      sch(
        [
          { lib: "Amplifier_Operational:LM358", ref: "U1", at: [20, 20, r], mirror: m as "x" },
          { lib: "Amplifier_Operational:LM358", ref: "U1", unit: 3, at: [40, 20] },
        ],
        { labels: [["p", ...at(-3, 1)], ["n", ...at(-3, -1)], ["o", ...at(3, 0)], ["vcc", 39, 17], ["vee", 39, 23]] },
      ),
    );
    const u = part(circuit, "U1");
    expect([u.type, u.params.model]).toEqual(["opamp_ic", "LM358"]);
    // its supply pins are on a unit of their own
    expect(extractNets(circuit).pinNets.get(u.id)).toEqual(["n", "p", "o", "vcc", "vee"]);
  });

  it("keeps wires as wires, and unrelated ones apart", () => {
    const { circuit, report } = importKicadSch(DIVIDER);
    expect(report).toEqual(["V1: added to supply +5V, which the schematic only names."]);
    expect(circuit.parts.filter((p) => p.type === "label" && p.params.net === "mid")).toHaveLength(1);
    expect(netsOf(circuit, "R1")).not.toEqual(netsOf(circuit, "R2"));
    expect(circuit.wires.length).toBeGreaterThan(2);
  });
});

/** 5 V over 4k7 and 10k, drawn with power symbols only. */
const DIVIDER = sch(
  [
    { lib: "Device:R", ref: "R1", value: "4k7", at: [20, 20] },
    { lib: "Device:R", ref: "R2", value: "10k", at: [20, 26] },
    { lib: "power:+5V", ref: "#PWR01", at: [20, 16] },
    { lib: "power:GND", ref: "#PWR02", at: [20, 30] },
  ],
  { wires: [[20, 16, 20, 18.5], [20, 21.5, 20, 24.5], [20, 27.5, 20, 30]], labels: [["mid", 20, 23]] },
);

describe("results", () => {
  it("supplies a circuit that only names its supply", async () => {
    const { circuit } = importKicadSch(DIVIDER);
    expect(circuit.analysis.kind).toBe("op");
    expect((await run(circuit))("mid").re[0]).toBeCloseTo((5 * 10) / 14.7, 3);
  });

  it("runs a sine source, a diode and a directive", async () => {
    const { circuit, report } = importKicadSch(
      sch(
        [
          { lib: "Simulation_SPICE:VSIN", ref: "V1", at: [10, 22], props: { "Sim.Device": "V", "Sim.Type": "SIN", "Sim.Params": "dc=0 ampl=10 f=50", "Sim.Pins": "1=+ 2=-" } },
          { lib: "Device:D", ref: "D1", value: "1N4007", at: [15, 20, 180] },
          { lib: "Device:C_Polarized", ref: "C1", value: "100u/25V", at: [20, 21.5] },
          { lib: "Device:R", ref: "R1", value: "1k", at: [25, 21.5] },
          { lib: "power:GND", ref: "#PWR1", at: [10, 24] },
        ],
        { wires: [[10, 20, 13.5, 20], [16.5, 20, 25, 20], [10, 24, 25, 24], [20, 23, 20, 24], [25, 23, 25, 24]], labels: [["out", 25, 20]], text: [".tran 0.1m 100m", "Half-wave rectifier"] },
      ),
    );
    expect(report).toEqual([]);
    expect(part(circuit, "C1").params).toMatchObject({ C: "100u", vrated: "25" });
    expect(circuit.parts.find((p) => p.type === "note")!.params.text).toBe("Half-wave rectifier");
    expect(circuit.analysis.kind).toBe("tran");
    const out = (await run(circuit))("out").re;
    // one diode drop below the peak, less the ripple of 100 µF into 1 kΩ (under 1.8 V)
    expect(out[out.length - 1]).toBeGreaterThan(7.2);
    expect(Math.max(...out)).toBeLessThan(9.6);
    // saved and opened again, it is the same circuit
    expect(generateNetlist(parseCircuit(JSON.parse(serialize(circuit)))).text).toBe(generateNetlist(circuit).text);
  });

  it("sets a run that suits the sources when the sheet has none", () => {
    const { circuit } = importKicadSch(sch([{ lib: "Simulation_SPICE:VSIN", ref: "V1", at: [10, 22], props: { "Sim.Device": "V", "Sim.Type": "SIN", "Sim.Params": "ampl=1 f=20k" } }]));
    expect(circuit.analysis).toMatchObject({ kind: "tran", tran: { start: "0", stop: "250u", step: "500n" } });
  });

  it("sends a current source's current the way KiCad's does", async () => {
    // KiCad's + pin is SPICE's first: 1 mA goes in at it, through the source, and out at the other
    const { circuit } = importKicadSch(
      sch(
        [
          { lib: "Simulation_SPICE:IDC", ref: "I1", value: "1m", at: [10, 22], props: { "Sim.Device": "I", "Sim.Type": "DC", "Sim.Pins": "1=+ 2=-" } },
          { lib: "Device:R", ref: "R1", value: "1k", at: [15, 21.5] },
          { lib: "power:GND", ref: "#PWR1", at: [10, 24] },
        ],
        { wires: [[10, 20, 15, 20], [10, 24, 15, 24], [15, 23, 15, 24]], labels: [["a", 15, 20]] },
      ),
    );
    expect((await run(circuit))("a").re[0]).toBeCloseTo(-1, 6);
  });
});

describe("counterparts", () => {
  const one = (s: Partial<Sym> & { lib: string }) => {
    const r = importKicadSch(sch([{ ref: "X1", at: [20, 20], ...s }]));
    return { p: r.circuit.parts.find((p) => p.name === "X1"), ...r };
  };

  it("reads sources in each way KiCad writes them", () => {
    const v = (s: Partial<Sym>) => one({ lib: "Simulation_SPICE:VDC", ...s }).p!;
    expect(v({ value: "12" })).toMatchObject({ type: "vdc", params: { V: "12" } });
    expect(v({ value: "DC 3V3", props: { "Sim.Device": "V", "Sim.Type": "DC", "Sim.Params": "dc=3.3" } }).params.V).toBe("3.3");
    expect(v({ value: "${SIM.PARAMS}", props: { "Sim.Device": "V", "Sim.Type": "DC", "Sim.Params": "ac=1" } })).toMatchObject({ type: "vdc", params: { V: "0", ac: "1" } });
    expect(v({ value: "dc 0 SIN(0 170 60)" })).toMatchObject({ type: "vsin", params: { amp: "170", freq: "60" } });
    expect(v({ value: "VPULSE", props: { "Sim.Device": "V", "Sim.Type": "PULSE", "Sim.Params": "y1=0 y2=3 td=0 tr=1n tf=1n tw=1m per=2m" } })).toMatchObject({ type: "vpulse", params: { v2: "3", width: "1m", period: "2m" } });
    expect(v({ value: "x", props: { "Sim.Device": "SPICE", "Sim.Params": 'type="V" model="SINE(0 1.5 1k)" lib=""' } })).toMatchObject({ type: "vsin", params: { amp: "1.5", freq: "1k" } });
    expect(v({ value: "VPWL", props: { "Sim.Device": "V", "Sim.Type": "PWL", "Sim.Params": 'pwl="0 0 1m 5"' } })).toMatchObject({ type: "vpwl", params: { points: "0 0 1m 5" } });
  });

  it("picks our model of a transistor, or says what stands in", () => {
    expect(one({ lib: "Transistor_FET:2N7000" }).p).toMatchObject({ type: "nmos", params: { model: "M2N7000" } });
    const bc = one({ lib: "Device:Q_NPN_BCE", value: "BC337-25" });
    expect(bc.p!.type).toBe("npn");
    expect(bc.report[0]).toMatch(/^X1: MackDin has no BC337-25 model: Generic NPN/);
  });

  it("uses a model written on the sheet", () => {
    const { circuit } = importKicadSch(sch([{ lib: "Device:Q_NPN_BCE", ref: "Q1", value: "FZT1049A", at: [20, 20] }], { text: [".model FZT1049A NPN\n+ (BF=400)"] }));
    expect(part(circuit, "Q1").params.model).toBe("FZT1049A");
    expect(circuit.analysis.extra).toMatch(/\.model FZT1049A NPN\s+\(BF=400\)/);
  });

  it("maps pots, LEDs, gates and regulators", () => {
    expect(one({ lib: "Device:R_Potentiometer", value: "10k" }).p).toMatchObject({ type: "potentiometer", params: { R: "10k" } });
    expect(one({ lib: "Device:LED", value: "GREEN" }).p).toMatchObject({ type: "led", params: { color: "green" } });
    expect(one({ lib: "74xx:74HC00" }).p!.type).toBe("nand");
    expect(one({ lib: "Regulator_Linear:L7805" }).p).toMatchObject({ type: "reg78", params: { model: "7805" } });
  });

  it("marks what it can't open, and says what it left out", () => {
    const { circuit, report } = importKicadSch(
      sch([
        { lib: "Device:R", ref: "R1", value: "1k", at: [10, 10] },
        { lib: "Device:R", ref: "R2", value: "1k", at: [14, 10], flags: "(dnp yes)" },
        { lib: "Device:R", ref: "R3", value: "1k", at: [18, 10], flags: "(exclude_from_sim yes)" },
        { lib: "MCU:ATmega328P", ref: "U1", at: [30, 10] },
        { lib: "Connector:Conn_01x02", ref: "J1", at: [40, 10] },
      ]),
    );
    expect(circuit.parts.filter((p) => p.type === "resistor").map((p) => p.name)).toEqual(["R1"]);
    expect(report).toEqual([
      "Left out, as they are marked as not fitted in KiCad: R2.",
      "Left out, as they are marked as left out of the simulation in KiCad: R3.",
      "Left out: the connector J1. Put a source or a load where it was.",
      "U1: KiCad's ATmega328P has no counterpart in MackDin. A note marks the place.",
      "The schematic has no ground: add one, or nothing can be simulated.",
    ]);
    expect(circuit.parts.find((p) => p.type === "note")!.params.text).toMatch(/^U1 was here/);
    expect(circuit.notes).toMatch(/^Opened from a KiCad schematic\. What changed/);
  });

  it("takes another ground as 0 V only when there is no GND", () => {
    const r = (more: Sym[]) => importKicadSch(sch([{ lib: "Device:R", ref: "R1", value: "1k", at: [10, 11.5] }, { lib: "power:GNDA", ref: "#PWR1", at: [10, 13] }, ...more]));
    expect(Object.values(netsOf(r([]).circuit, "R1"))[1]).toBe("0");
    const both = r([{ lib: "power:GND", ref: "#PWR2", at: [10, 10] }]).circuit;
    expect(Object.values(netsOf(both, "R1"))).toEqual(["0", "GNDA"]);
  });
});

it("opens the fixture used in the browser test", async () => {
  const { circuit, report } = importKicadSch(readFileSync("tests/fixtures/inverting-amplifier.kicad_sch", "utf8"));
  expect(report).toEqual(["V2: added to supply +12V, which the schematic only names.", "V3: added to supply -12V, which the schematic only names."]);
  const out = (await run(circuit))("out").re;
  expect(Math.max(...out)).toBeCloseTo(1, 1);
});

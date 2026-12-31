/** Findings of an independent review of the LTspice and KiCad imports (2026-12-31), each as a regression test. */
import { describe, expect, it } from "vitest";
import { Ds3231 } from "../src/board/i2c";
import { netNames } from "../src/io/drawing";
import { calculate, paramsOf } from "../src/io/formula";
import { importKicadSch, kiNumber, parseSexpr } from "../src/io/kicadSch";
import { importLtspice, isLtspice } from "../src/io/ltspice";
import { extractNets } from "../src/model/nets";
import { generateNetlist } from "../src/model/netlist";
import { emptyCircuit, type Circuit, type PartInstance } from "../src/model/types";
import { runNetlist } from "../src/sim/engine";

const part = (c: Circuit, name: string) => c.parts.find((p) => p.name === name)!;
const nets = (c: Circuit, name: string) => extractNets(c).pinNets.get(part(c, name).id)!;
const run = async (c: Circuit) => {
  const nl = generateNetlist(c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  return (name: string) => r.vectors.find((v) => v.name.toLowerCase() === name.toLowerCase())!;
};

/** An LTspice drawing without wires: every part has a flag on each pin, 200 units from the next. */
type Part = [symbol: string, name: string, value: string, nets: string[]];
const PINS: Record<string, [number, number][]> = { voltage: [[0, 16], [0, 96]], res: [[16, 16], [16, 96]], diode: [[16, 0], [16, 64]], npn: [[64, 0], [0, 48], [64, 96]], nmos: [[48, 0], [0, 80], [48, 96]] };
const asc = (parts: Part[], ...directives: string[]) =>
  [
    "Version 4",
    "SHEET 1 880 680",
    ...parts.flatMap(([, , , on], i) => PINS[parts[i][0]].map(([x, y], k) => `FLAG ${i * 192 + x} ${y} ${on[k]}`)),
    ...parts.flatMap(([s, name, value], i) => [`SYMBOL ${s} ${i * 192} 0 R0`, `SYMATTR InstName ${name}`, ...value.split("|").map((v, k) => `SYMATTR ${k ? "Value2" : "Value"} ${v}`)]),
    ...directives.map((d) => `TEXT 0 400 Left 2 !${d}`),
  ].join("\n");

/** The same for KiCad, with symbols that have two pins one above the other. */
const kicad = (parts: { lib?: string; name: string; ref: string; value?: string; nets: [string, string]; sim?: Record<string, string> }[], ...text: string[]) => {
  const G = 2.54;
  const libs = [...new Set(parts.map((p) => p.name))].map((n) => `(symbol "X:${n}" (symbol "${n}_1_1" (pin passive line (at 0 2.54 270) (name "1") (number "1")) (pin passive line (at 0 -2.54 90) (name "2") (number "2"))))`);
  return `(kicad_sch (version 20250114) (lib_symbols ${libs.join(" ")}) ${parts
    .map((p, i) => {
      const x = i * 10 * G;
      const props = Object.entries({ Reference: p.ref, Value: p.value ?? p.name, ...p.sim }).map(([k, v]) => `(property "${k}" "${v}" (at 0 0 0))`);
      return `(symbol (lib_id "X:${p.name}") (at ${x} 0 0) (unit 1) ${props.join(" ")}) ${p.nets.map((n, k) => (n ? `(label "${n}" (at ${x} ${k ? G : -G} 0))` : "")).join(" ")}`;
    })
    .join("\n")} ${text.map((t) => `(text "${t}" (at 0 0 0))`).join(" ")})`;
};
const V = (on: string, value = "5"): Part => ["voltage", "V1", value, [on, "0"]];

describe("nets that differ in the file stay apart", () => {
  it.each([["RESET", "~{RESET}"], ["输入", "输出"], ["A#", "A_"], ["Out", "OUT"]])("KiCad: %s and %s", async (a, b) => {
    const { circuit, report } = importKicadSch(kicad([{ name: "VDC", ref: "V1", value: "5", nets: [a, "GND"] }, { name: "R", ref: "R1", value: "1k", nets: [b, "GND"] }, { name: "R", ref: "R2", value: "1k", nets: [a, "GND"] }]));
    expect(nets(circuit, "V1")[0]).toBe(nets(circuit, "R2")[0]);
    expect(nets(circuit, "V1")[0].toLowerCase()).not.toBe(nets(circuit, "R1")[0].toLowerCase());
    expect(report.join()).toContain("to keep it apart");
    const v = await run(circuit);
    expect(v(`v(${nets(circuit, "R1")[0]})`).re[0]).toBeCloseTo(0, 6);
  });
  it("LTspice: capitals don't matter there, other signs do", () => {
    const { circuit } = importLtspice(asc([V("a#"), ["res", "R1", "1k", ["a_", "0"]], ["res", "R2", "1k", ["A#", "0"]]]));
    expect(nets(circuit, "R2")[0]).toBe(nets(circuit, "V1")[0]);
    expect(nets(circuit, "R1")[0]).not.toBe(nets(circuit, "V1")[0]);
  });
  it("names that need no change keep theirs", () => {
    const report: string[] = [];
    expect([...netNames(["~{X}", "X", "x y"], (n) => n, (n) => n.replace(/~\{(.*)\}/, "$1"), report)]).toEqual([["X", "X"], ["~{X}", "X_2"], ["x y", "x_y"]]);
    expect(report).toHaveLength(1);
  });
  it("labels that stand in for wires keep clear of the file's own n001, and of touching pins", async () => {
    // a wire two units from another can't be followed on our grid
    const text = asc([V("n001"), ["res", "R1", "1k", ["n001", "x"]], ["res", "R2", "1k", ["y", "0"]]]).replace("SYMBOL", "WIRE 400 200 480 200\nWIRE 400 202 480 202\nFLAG 400 200 p\nFLAG 400 202 q\nSYMBOL");
    const joined = text.replace("FLAG 208 96 x", "WIRE 208 96 400 16").replace("FLAG 400 16 y\n", "");
    const { circuit } = importLtspice(joined);
    expect(nets(circuit, "R1")[1]).toBe(nets(circuit, "R2")[0]);
    expect(nets(circuit, "R1")[1].toLowerCase()).not.toBe("n001");
    const v = await run(circuit);
    expect(v(`v(${nets(circuit, "R2")[0]})`).re[0]).toBeCloseTo(2.5, 4);

    const close = importLtspice(["Version 4", "SHEET 1 880 680", "FLAG 16 16 a", "FLAG 16 96 b", "FLAG 0 64 c", "FLAG -80 64 d", "SYMBOL ind 0 0 M0", "SYMATTR InstName L1", "SYMATTR Value 1m", "SYMBOL ind 16 48 M90", "SYMATTR InstName L2", "SYMATTR Value 1m"].join("\n")).circuit;
    expect(new Set([...nets(close, "L1"), ...nets(close, "L2")]).size).toBe(4);
  });
  it("LTspice's GND is node 0", () => {
    const { circuit } = importLtspice(asc([["voltage", "V1", "5", ["a", "GND"]], ["res", "R1", "1k", ["a", "gnd"]]]));
    expect(nets(circuit, "V1")[1]).toBe("0");
    expect(nets(circuit, "R1")[1]).toBe("0");
  });
  it("a KiCad net tie joins its nets", () => {
    const { circuit } = importKicadSch(kicad([{ name: "VDC", ref: "V1", value: "5", nets: ["a", "GND"] }, { name: "R", ref: "R1", value: "1k", nets: ["a", "AGND"] }, { name: "NetTie_2", ref: "NT1", nets: ["GND", "AGND"] }]));
    expect(nets(circuit, "R1")[1]).toBe("0");
  });
});

describe("values", () => {
  it.each([["10kohm", "10k"], ["10kOhm", "10k"], ["10 kohms", "10k"], ["1Mohm", "1Meg"], ["5mohm", "5m"], ["100nFarad", "100n"], ["3V7", "3.7"], ["-3V3", "-3.3"], ["47 ohm 1W", "47"], ["4k7", "4.7k"], ["100nF", "100n"]])("KiCad's %s is %s", (a, b) => expect(kiNumber(a)).toBe(b));
  it("reads a Zener's voltage and a battery's", () => {
    const { circuit } = importKicadSch(kicad([["D_Zener", "D1", "5.1V"], ["D_Zener", "D2", "3.3V 500mW"], ["D_Zener", "D3", "BZX84C5V1"], ["D_Zener", "D4", "12V"], ["Battery_Cell", "BT1", "3V7"], ["VDC", "V1", "3V3"]].map(([name, ref, value]) => ({ name, ref, value, nets: ["a", "GND"] as [string, string] }))));
    expect(["D1", "D2", "D3", "D4"].map((n) => part(circuit, n).params.bv)).toEqual(["5.1", "3.3", "5.1", "12"]);
    expect([part(circuit, "BT1").params.V, part(circuit, "V1").params.V]).toEqual(["3.7", "3.3"]);
  });
  it("keeps the AC magnitude of a KiCad pulse", () => {
    const { circuit } = importKicadSch(kicad([{ name: "VPULSE", ref: "V1", nets: ["a", "GND"], sim: { "Sim.Device": "V", "Sim.Type": "PULSE", "Sim.Params": "y1=0 y2=5 tw=5u per=10u ac=1" } }]));
    expect(part(circuit, "V1").params.ac).toBe("1");
  });
  it("says what stands in for a Schottky, and leaves out a neon lamp", () => {
    const { circuit, report } = importKicadSch(kicad([{ name: "D_Schottky", ref: "D1", value: "SB560", nets: ["a", "GND"] }, { name: "Lamp_Neon", ref: "NE1", nets: ["a", "GND"] }]));
    expect(report.join()).toMatch(/1N5819.*SB560/);
    expect(report.join()).toMatch(/NE1: KiCad's Lamp_Neon has no counterpart/);
    expect(part(circuit, "NE1")).toBeUndefined();
  });
  it("runs a pulse whose width is a formula", async () => {
    const { circuit } = importLtspice(asc([V("a", "PULSE(0 5 0 1n 1n {D/f} {1/f})"), ["res", "R1", "1k", ["a", "0"]]], ".param D=0.5 f=100k", ".tran 40u"));
    const r = await runNetlist(generateNetlist(circuit).text);
    const [t, v] = [r.x!.re, r.vectors.find((x) => x.name === "v(a)")!.re];
    // stuck high, it would average 5 V
    let area = 0;
    for (let i = 1; i < t.length; i++) area += ((v[i] + v[i - 1]) / 2) * (t[i] - t[i - 1]);
    expect(area / t[t.length - 1]).toBeCloseTo(2.5, 1);
  });
  it("counts the channels of m=, and says so where it can't", async () => {
    const mos = (extra: string) => importLtspice(asc([["voltage", "V1", "5", ["d", "0"]], ["voltage", "V2", "3", ["g", "0"]], ["nmos", "M1", `NM|l=1u w=10u ${extra}`, ["d", "g", "0"]]], ".model NM NMOS(Vto=1 Kp=100u)", ".op")).circuit;
    const amps = async (c: Circuit) => Math.abs((await run(c))("i(v1)")?.re[0] ?? (await run(c))("v1#branch").re[0]);
    expect((await amps(mos("m=4"))) / (await amps(mos("")))).toBeCloseTo(4, 3);
    const { report } = importLtspice(asc([V("a"), ["diode", "D1", "D|n=3 m=2", ["a", "0"]], ["npn", "Q1", "2N3904|m=4", ["a", "a", "0"]]]));
    expect(report.filter((r) => /left out: this is only one/.test(r))).toHaveLength(3);
  });
});

describe("models", () => {
  it("a 1N4007 blocks 300 V", async () => {
    const { circuit } = importLtspice(asc([V("a", "-300"), ["res", "R1", "1k", ["a", "b"]], ["diode", "D1", "1N4007", ["b", "0"]]], ".op"));
    expect(part(circuit, "D1").params.model).toBe("D1N4007");
    expect((await run(circuit))("v(b)").re[0]).toBeLessThan(-299);
    expect(importLtspice(asc([V("a"), ["diode", "D1", "1N4004", ["a", "0"]]])).report.join()).toMatch(/1N4007 of the same family/);
  });
  it("the user's .model goes before a built-in one of its name", async () => {
    const { circuit } = importLtspice(asc([V("c"), V("b", "0.65").map((x, i) => (i === 1 ? "V2" : x)) as Part, ["npn", "Q1", "Q2N3904", ["c", "b", "0"]]], ".model Q2N3904 NPN(Bf=20 Is=1e-14)", ".op"));
    const text = generateNetlist(circuit).text;
    expect(text.match(/^\.model Q2N3904/gim)).toHaveLength(1);
    const v = await run(circuit);
    const i = (n: string) => Math.abs(v(`${n}#branch`)?.re[0] ?? v(`i(${n})`).re[0]);
    expect(i("v1") / i("v2")).toBeCloseTo(20, 1);
  });
});

describe("directives", () => {
  const only = (...d: string[]) => importLtspice(asc([V("a", "{X}"), ["res", "R1", "1k", ["a", "0"]]], ...d));
  it("works out formulas in the settings of a run", () => {
    const { circuit, report } = only(".param f=1k X=1 T={5/f}", ".tran {T}");
    expect(circuit.analysis.tran).toMatchObject({ stop: "0.005" });
    expect(Number(circuit.analysis.tran.step)).toBeGreaterThan(0);
    expect(report.join()).toContain("{T} is set to 0.005");
  });
  it("takes a temperature from .options, and names other options it leaves out", () => {
    const { circuit, report } = only(".param X=1", ".options temp=100 plotwinsize=0 foo=3");
    expect(circuit.analysis.temp).toBe("100");
    expect(report).toEqual(["Left out: .options foo=3"]);
  });
  it("says what it makes of a list of frequencies and of a long .step", () => {
    const list = only(".param X=1", ".ac list 1k 5k");
    expect(list.circuit.analysis.ac).toMatchObject({ sweep: "dec", fstart: "1000", fstop: "5000" });
    expect(list.report.join()).toContain("list of frequencies");
    expect(only(".step dec param X 1 1Meg 10").report.join()).toContain("more than 12 steps");
    expect(only(".step dec param X 1 1k 3").report.join()).not.toContain("more than 12 steps");
  });
  it("calculates", () => {
    const p = paramsOf([".param a=2 b = {a*3}, c='b+1'", ".params loop={loop}"]);
    const cases: [string, number][] = [["{a+b*c}", 44], ["2**3**2", 512], ["-(1k+1)/2", -500.5], ["sqrt(16)+max(1,3)", 7], ["1u*1Meg", 1], ["pi", Math.PI]];
    for (const [s, v] of cases) expect(calculate(s, p), s).toBeCloseTo(v, 9);
    for (const s of ["loop", "nothing", "1/0", "2+", "constructor(1)", "(".repeat(400), "V(a)"]) expect(calculate(s, p), s).toBeNaN();
  });
});

describe("files that are odd, hostile or huge", () => {
  const quick = (f: () => void, ms = 1500) => {
    const t = performance.now();
    f();
    expect(performance.now() - t).toBeLessThan(ms);
  };
  it("symbols called constructor and __proto__ are unknown ones", () => {
    const { report } = importLtspice(asc([V("a")]) + "\nSYMBOL constructor 0 0 R0\nSYMBOL __proto__ 0 200 R0\nSYMBOL Opamps\\\\My amp 0 300 M90");
    expect(report.filter((r) => /no counterpart/.test(r))).toHaveLength(3);
    expect(report.join()).toContain("My amp");
  });
  it("long lines don't hang the reader", () => {
    const long = 100_000;
    quick(() => importLtspice(asc([V("a")]) + `\nSYMBOL ${" ".repeat(long)}x`));
    quick(() => isLtspice(`Version 4${"\n".repeat(long)}`));
    quick(() => importLtspice(asc([V("a", "a".repeat(long))])));
    quick(() => expect(() => parseSexpr(`(kicad_sch "${'\\"'.repeat(long)}`)).toThrow("incomplete"));
  });
  it("opens thousands of wires in seconds", () => {
    const wires = Array.from({ length: 16_000 }, (_, i) => [(i % 128) * 32, 1000 + Math.floor(i / 128) * 32]);
    quick(() => importLtspice(`${asc([V("a")])}\n${wires.map(([x, y]) => `WIRE ${x} ${y} ${x + 16} ${y}`).join("\n")}`), 5000);
    const k = kicad([{ name: "R", ref: "R1", value: "1k", nets: ["a", "GND"] }]);
    quick(() => importKicadSch(`${k.slice(0, -1)} ${wires.slice(0, 8000).map(([x, y]) => `(wire (pts (xy ${x * 1.27} ${y * 1.27}) (xy ${(x + 16) * 1.27} ${y * 1.27})))`).join("\n")})`), 5000);
  });
  it("ten thousand labels called N0001 and up are no trouble", () => {
    const label = (i: number): PartInstance => ({ id: `l${i}`, type: "label", name: "", x: i * 100, y: 0, rot: 0, mirror: false, params: { net: `N${String(i).padStart(3, "0")}` } });
    const c = { ...emptyCircuit(), parts: [...Array.from({ length: 12_000 }, (_, i) => label(i + 1)), { ...label(0), id: "r", type: "resistor", x: -500, y: 500, params: {} }] };
    expect(extractNets(c).pinNets.get("r")).toEqual(["N12001", "N12002"]);
  });
});

describe("the battery clock", () => {
  const clock = (params: Record<string, string>) => {
    const d = new Ds3231();
    const p = { params } as unknown as PartInstance;
    const around = (now: number) => ({ now, volt: () => 3.3 });
    return { get: (r: number, n: number, now: number) => (d.write(Uint8Array.of(r), p, around(now)), [...d.read(n, p, around(now))]), set: (now: number, ...b: number[]) => d.write(Uint8Array.from(b), p, around(now)) };
  };
  it("shows the computer's time however late it is first asked", () => {
    const c = clock({ start: "now" });
    const [s, m] = c.get(0, 2, 600);
    const now = new Date();
    const was = parseInt(m.toString(16)) * 60 + parseInt(s.toString(16));
    const is = now.getMinutes() * 60 + now.getSeconds();
    expect((is - was + 3600) % 3600).toBeLessThan(5);
  });
  it("takes a new date one register at a time, through dates that don't exist", () => {
    const c = clock({ start: "set", time: "2027-02-10 12:00:00" });
    c.set(1, 4, 0x31);
    expect(c.get(4, 3, 1)).toEqual([0x31, 0x02, 0x27]);
    c.set(1, 5, 0x01);
    c.set(1, 6, 0x28);
    expect(c.get(4, 3, 1)).toEqual([0x31, 0x01, 0x28]);
    expect(c.get(0, 7, 1 + 12 * 3600)).toEqual([0x01, 0, 0, c.get(3, 1, 1 + 12 * 3600)[0], 0x01, 0x02, 0x28]);
  });
});

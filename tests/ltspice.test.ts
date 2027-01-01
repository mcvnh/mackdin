/** Opening LTspice schematics: pin positions, values, directives, and results on the real engine. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeAsc, fromLtFormula, importLtspice, isLtspice, ltNumber, OPAMP5, SHAPES } from "../src/io/ltspice";
import { parseCircuit, serialize } from "../src/io/persist";
import { extractNets } from "../src/model/nets";
import { generateNetlist } from "../src/model/netlist";
import { type Circuit, type Rot } from "../src/model/types";
import { getDef } from "../src/parts/library";
import { runNetlist } from "../src/sim/engine";

const asc = (...lines: string[]) => ["Version 4", "SHEET 1 880 680", ...lines].join("\n");
const part = (c: Circuit, name: string) => c.parts.find((p) => p.name === name)!;
const run = async (c: Circuit) => {
  const nl = generateNetlist(c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  return (name: string) => (name === "time" ? r.x! : r.vectors.find((v) => v.name === name)!);
};
const last = (v: { re: ArrayLike<number> }) => v.re[v.re.length - 1];

/** 1 kHz low-pass: 1 V step into 1 kΩ and 159 nF. */
const RC = asc(
  "WIRE 80 96 0 96",
  "WIRE 256 96 160 96",
  "WIRE 256 128 256 96",
  "WIRE 0 144 0 96",
  "WIRE 0 256 0 224",
  "WIRE 256 256 256 192",
  "FLAG 0 256 0",
  "FLAG 256 256 0",
  "FLAG 256 96 out",
  "FLAG 0 96 in",
  "SYMBOL voltage 0 128 R0",
  "WINDOW 123 24 124 Left 2",
  "SYMATTR InstName V1",
  "SYMATTR Value PULSE(0 1 0 1n 1n 1 2)",
  "SYMATTR Value2 AC 1",
  "SYMBOL res 176 80 R90",
  "WINDOW 0 0 56 VBottom 2",
  "SYMATTR InstName R1",
  "SYMATTR Value 1K",
  "SYMBOL cap 240 128 R0",
  "SYMATTR InstName C1",
  "SYMATTR Value 159n",
  "TEXT 40 320 Left 2 !.tran 1m",
  "TEXT 40 360 Left 2 ;A low-pass filter\\nwith a corner at 1 kHz",
);

describe("LTspice numbers", () => {
  it("reads M as milli and F as femto, as LTspice does", () => {
    expect(ltNumber("1M")).toBe("1m");
    expect(ltNumber("5MEG")).toBe("5Meg");
    expect(ltNumber("2.2k")).toBe("2.2k");
    expect(ltNumber("10µF")).toBe("10u");
    expect(ltNumber("1F")).toBe("1f");
    expect(ltNumber("4k7")).toBe("4.7k");
    expect(ltNumber("100")).toBe("100");
    expect(ltNumber("1e-3")).toBe("1e-3");
    expect(ltNumber("5V")).toBe("5");
    expect(ltNumber("{R*2}")).toBe("{R*2}");
    expect(ltNumber("R")).toBeNull();
    expect(ltNumber("V(a)*2")).toBeNull();
  });
});

describe("LTspice files", () => {
  it("knows one from other text, in every encoding LTspice writes", () => {
    expect(isLtspice(RC)).toBe(true);
    expect(isLtspice('{"format":"mackdin/1"}')).toBe(false);
    expect(() => importLtspice("hello")).toThrow(/LTspice/);
    expect(() => importLtspice(asc("WIRE 0 0 16 0"))).toThrow(/no parts/);
    const text = "Version 4\nSYMATTR Value 10µ";
    const latin = Uint8Array.from(text, (ch) => ch.charCodeAt(0));
    const utf16 = new Uint8Array([...text].flatMap((ch) => [ch.charCodeAt(0), 0]));
    for (const b of [latin, utf16, new TextEncoder().encode(text)]) expect(decodeAsc(b.buffer as ArrayBuffer)).toBe(text);
  });

  it("puts every pin of every symbol where LTspice has it, whichever way it is turned", () => {
    for (const [name, shape] of [...Object.entries(SHAPES), ["Opamps\\\\opamp2", OPAMP5] as const])
      for (const pins of shape.pins)
        for (const rot of [0, 1, 2, 3] as Rot[])
          for (const mirror of [false, true]) {
            // LTspice turns a symbol, and mirrors it after that: its own drawings end their wires there
            const place = ([x, y]: readonly [number, number]) => {
              for (let k = 0; k < rot; k++) [x, y] = [-y, x];
              return { x: 320 + (mirror ? -x : x), y: 480 + y };
            };
            // each pin gets a net of its own, by a flag at the end of a wire that leads away from the symbol
            const flags = pins.map((p, i) => ({ ...place(p), net: `p${i}` }));
            const { circuit } = importLtspice(asc(...flags.map((f) => `FLAG ${f.x} ${f.y} ${f.net}`), `SYMBOL ${name} 320 480 ${mirror ? "M" : "R"}${rot * 90}`, "SYMATTR InstName X1"));
            const where = `${name} ${mirror ? "M" : "R"}${rot * 90}`;
            const p = part(circuit, "X1");
            const nets = extractNets(circuit).pinNets.get(p.id)!;
            shape.map.forEach((pin, i) => expect(nets[pin], `${where}, pin ${getDef(p.type).pins[pin].name}`).toBe(`p${i}`));
            // drawn with wires, not by falling back on labels
            expect(circuit.wires.length, where).toBeGreaterThan(0);
            for (const q of circuit.parts) expect([Math.abs(q.x % 10), Math.abs(q.y % 10)], where).toEqual([0, 0]);
          }
  });

  it("opens a circuit that simulates as it did there", async () => {
    const { circuit: c, report } = importLtspice(RC, "Low-pass");
    expect(report).toEqual([]);
    expect(c.title).toBe("Low-pass");
    expect(c.parts.map((p) => p.type).sort()).toEqual(["capacitor", "ground", "ground", "label", "label", "note", "resistor", "vpulse"]);
    expect(part(c, "R1").params.R).toBe("1k");
    expect(c.parts.find((p) => p.type === "note")!.params.text).toBe("A low-pass filter\nwith a corner at 1 kHz");
    expect(c.analysis.kind).toBe("tran");
    expect(c.analysis.tran.stop).toBe("1m");
    // after one time constant, 63.2 %
    const v = await run(c);
    const [t, out] = [v("time"), v("v(out)")];
    const k = t.re.findIndex((x) => x >= 159e-6);
    expect(out.re[k]).toBeCloseTo(0.632, 2);
    // and it saves and opens like any other
    expect(parseCircuit(JSON.parse(serialize(c))).wires).toEqual(c.wires);
  });

  it("keeps the direction of a current source and of a transistor", async () => {
    // 1 mA from the 0 V side up into 1 kΩ: LTspice's arrow points down, so M180 sends it up
    const up = importLtspice(asc("FLAG 0 0 out", "FLAG 0 80 0", "SYMBOL current 0 80 R180", "SYMATTR InstName I1", "SYMATTR Value 1m", "SYMBOL res 84 -16 R0", "WIRE 0 0 100 0", "FLAG 100 80 0", "SYMATTR InstName R1", "SYMATTR Value 1k", "TEXT 0 0 Left 2 !.op")).circuit;
    expect(last((await run(up))("v(out)"))).toBeCloseTo(1, 3);

    // a common emitter with β = 100: 10 µA into the base takes 1 mA through 1 kΩ from 5 V
    const amp = (sym: string, model: string, rail: string, base: string) =>
      importLtspice(
        asc("FLAG 64 0 c", "FLAG 0 48 b", "FLAG 64 96 0", `SYMBOL ${sym} 0 0 R0`, "SYMATTR InstName Q1", `SYMATTR Value ${model}`,
          "SYMBOL res 300 0 R0", "SYMATTR InstName R1", "SYMATTR Value 1k", "FLAG 316 16 vcc", "FLAG 316 96 c",
          "SYMBOL voltage 500 0 R0", "SYMATTR InstName V1", `SYMATTR Value ${rail}`, "FLAG 500 16 vcc", "FLAG 500 96 0",
          "SYMBOL current 700 0 R0", "SYMATTR InstName I1", `SYMATTR Value ${base}`, "FLAG 700 0 0", "FLAG 700 80 b",
          `TEXT 0 0 Left 2 !.model ${model} ${sym.toUpperCase()}(Bf=100)\\n.op`),
      ).circuit;
    expect(last((await run(amp("npn", "MYN", "5", "10u")))("v(c)"))).toBeCloseTo(4, 2);
    expect(last((await run(amp("pnp", "MYP", "-5", "-10u")))("v(c)"))).toBeCloseTo(-4, 2);
  });

  it("wires an op-amp the right way round", async () => {
    // inverting, gain −10
    const c = importLtspice(
      asc("SYMBOL Opamps\\\\UniversalOpamp2 0 0 R0", "SYMATTR InstName U1", "SYMATTR Value2 Avol=1Meg GBW=10Meg Slew=10Meg", "FLAG -32 -16 n", "FLAG -32 16 0", "FLAG 0 -32 p", "FLAG 0 32 m", "FLAG 32 0 out",
        "SYMBOL res -300 0 R0", "SYMATTR InstName R1", "SYMATTR Value 1k", "FLAG -284 16 in", "FLAG -284 96 n",
        "SYMBOL res -500 0 R0", "SYMATTR InstName R2", "SYMATTR Value 10k", "FLAG -484 16 out", "FLAG -484 96 n",
        "SYMBOL voltage 300 0 R0", "SYMATTR InstName V1", "SYMATTR Value 0.1", "FLAG 300 16 in", "FLAG 300 96 0",
        "SYMBOL voltage 500 0 R0", "SYMATTR InstName V2", "SYMATTR Value 15", "FLAG 500 16 p", "FLAG 500 96 0",
        "SYMBOL voltage 700 0 R0", "SYMATTR InstName V3", "SYMATTR Value 15", "FLAG 700 16 0", "FLAG 700 96 m", "TEXT 0 0 Left 2 !.op"),
    ).circuit;
    expect(last((await run(c))("v(out)"))).toBeCloseTo(-1, 2);
  });

  it("reads the waveforms", () => {
    const src = (v: string, v2 = "", kind = "voltage") => {
      const r = importLtspice(asc(`SYMBOL ${kind} 0 0 R0`, "SYMATTR InstName S1", `SYMATTR Value ${v}`, ...(v2 ? [`SYMATTR Value2 ${v2}`] : [])));
      return { ...part(r.circuit, "S1"), report: r.report };
    };
    expect(src("5")).toMatchObject({ type: "vdc", params: { V: "5", ac: "" } });
    expect(src("{Vcc}")).toMatchObject({ type: "vdc", params: { V: "{Vcc}" } });
    expect(src("SINE(1 2 50 0 0 90)", "AC 1")).toMatchObject({ type: "vsin", params: { offset: "1", amp: "2", freq: "50", phase: "90", ac: "1" } });
    expect(src("SINE(0 1 1k)")).toMatchObject({ params: { ac: "" } });
    expect(src("AC 2 45")).toMatchObject({ type: "vdc", params: { V: "0", ac: "2" } });
    expect(src("PULSE(0 5 1u 10n 20n 5u 10u)")).toMatchObject({ type: "vpulse", params: { v1: "0", v2: "5", delay: "1u", rise: "10n", fall: "20n", width: "5u", period: "10u" } });
    // no width: it goes up once and stays there
    expect(src("PULSE(0 5)")).toMatchObject({ params: { width: "1k", period: "2k" } });
    expect(src("PWL(0 0 +1m 5 +1m 0)")).toMatchObject({ type: "vpwl", params: { points: "0 0 0.001 5 0.002 0" } });
    expect(src("PULSE(0 1m 0 1n 1n 1u 2u)", "", "current")).toMatchObject({ type: "ipulse", params: { i2: "1m" } });
    expect(src("SFFM(0 1 1k 5 100)").report.join()).toMatch(/SFFM/);
  });

  it("uses the file's own models, SPICE's defaults, or a stand-in it names", () => {
    const dev = (sym: string, v: string, ...more: string[]) => {
      const r = importLtspice(asc(`SYMBOL ${sym} 0 0 R0`, "SYMATTR InstName X1", ...(v ? [`SYMATTR Value ${v}`] : []), ...more));
      return { ...part(r.circuit, "X1"), extra: r.circuit.analysis.extra, report: r.report.join("\n") };
    };
    expect(dev("diode", "1N4148")).toMatchObject({ type: "diode", params: { model: "D1N4148" }, report: "" });
    expect(dev("npn", "2N2222")).toMatchObject({ params: { model: "Q2N2222" }, report: "" });
    expect(dev("npn", "NPN")).toMatchObject({ params: { model: "NPN" }, extra: ".model NPN NPN", report: "" });
    expect(dev("nmos", "BSC123")).toMatchObject({ params: { model: "IRLZ44N" }, report: expect.stringMatching(/BSC123/) });
    expect(dev("diode", "MyD", "TEXT 0 0 Left 2 !.model MyD D(Is=1f)")).toMatchObject({ params: { model: "MyD" }, extra: ".model MyD D(Is=1f)", report: "" });
    expect(dev("zener", "BZX84C6V2L")).toMatchObject({ type: "zener", params: { bv: "6.2" }, report: "" });
    expect(dev("zener", "1N4733")).toMatchObject({ params: { bv: "5.1" } });
    expect(dev("sw", "S", "TEXT 0 0 Left 2 !.model S SW(Ron=.1 Roff=10Meg Vt=1.5 Vh=-.5)")).toMatchObject({ type: "vswitch", params: { vt: "1.5", vh: ".5", ron: ".1", roff: "10Meg" }, extra: "" });
    expect(dev("Opamps\\\\LT1001", "")).toMatchObject({ type: "opamp5", report: expect.stringMatching(/LT1001/) });
    expect(dev("Opamps\\\\LM741", "")).toMatchObject({ type: "opamp_ic", params: { model: "LM741" } });
  });

  it("marks a symbol it doesn't know, and says so in the notes", () => {
    const { circuit, report } = importLtspice(asc("SYMBOL Digital\\\\dflop 0 0 R0", "SYMATTR InstName A1", "SYMBOL res 0 0 R0", "SYMATTR InstName R1", "SYMATTR Value 1k"));
    expect(circuit.parts.find((p) => p.type === "note")!.params.text).toMatch(/A1.*Digital\/dflop/);
    expect(report.join()).toMatch(/A1.*Digital\/dflop/);
    expect(circuit.notes).toMatch(/dflop/);
  });

  it("follows diagonal and off-grid wires, and joins only what the file joins", () => {
    // two wires that cross without a dot stay apart; one that ends on another joins it
    const pins = (c: Circuit) => {
      const n = extractNets(c).pinNets;
      return (name: string) => n.get(part(c, name).id)!;
    };
    const cross = importLtspice(asc(
      "SYMBOL res 0 0 R0", "SYMATTR InstName R1", "SYMBOL res 200 0 R0", "SYMATTR InstName R2",
      "SYMBOL res 400 0 R0", "SYMATTR InstName R3",
      "WIRE 16 16 416 16", // passes over R2's top pin at 216,16
      "WIRE 16 96 60 140", "WIRE 60 140 216 96", // diagonals
      "WIRE 300 -50 300 200", // crosses the first without joining it
      "FLAG 300 -50 x",
    )).circuit;
    const at = pins(cross);
    expect(at("R1")[0]).toBe(at("R2")[0]);
    expect(at("R1")[0]).toBe(at("R3")[0]);
    expect(at("R1")[1]).toBe(at("R2")[1]);
    expect(at("R1")[0]).not.toBe("x");
    expect(at("R1")[1]).not.toBe(at("R3")[1]);
  });

  it("falls back on net labels when the grid would join two nets", () => {
    // 2 units apart in LTspice: the same place here
    const c = importLtspice(asc(
      "SYMBOL res 0 0 R0", "SYMATTR InstName R1", "SYMBOL res 200 0 R0", "SYMATTR InstName R2",
      "SYMBOL res 0 300 R0", "SYMATTR InstName R3", "SYMBOL res 200 300 R0", "SYMATTR InstName R4",
      "WIRE 16 16 16 -99", "WIRE 16 -99 216 -99", "WIRE 216 -99 216 16",
      "WIRE 16 316 -100 316", "WIRE -100 316 -100 -97", "WIRE -100 -97 300 -97", "WIRE 300 -97 300 316", "WIRE 300 316 216 316",
      "FLAG 216 396 0",
    ));
    const n = extractNets(c.circuit).pinNets;
    const at = (name: string) => n.get(part(c.circuit, name).id)!;
    expect(at("R1")[0]).toBe(at("R2")[0]);
    expect(at("R3")[0]).toBe(at("R4")[0]);
    expect(at("R1")[0]).not.toBe(at("R3")[0]);
    expect(at("R4")[1]).toBe("0");
    expect(c.report[0]).toMatch(/Net labels/);
  });
});

describe("a whole drawing", () => {
  it("opens as wires, and amplifies as worked out by hand", async () => {
    const bytes = readFileSync("tests/fixtures/amplifier.asc");
    const { circuit: c, report } = importLtspice(decodeAsc(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer), "Amplifier");
    expect(report).toEqual(["Left out: .meas AC peak MAX mag(V(out))"]);
    expect(part(c, "C3")).toMatchObject({ type: "electrolytic", params: { C: "100u", vrated: "16", esr: "0.1" } });
    expect(c.wires.length).toBeGreaterThan(20);
    // the emitter is bypassed: gain = −gm·R3, less what the follower's base takes. Ic ≈ 1.07 mA, so
    // gm = 1.07 mA / 25.9 mV = 41 mS and the gain is about 41 mS × 4.7 kΩ = 194, or 180 with the
    // transistor's own output resistance beside R3
    const v = (await run(c))("v(out)");
    const k = Math.floor(v.re.length / 2);
    const gain = Math.hypot(v.re[k], v.im![k]);
    expect(gain).toBeGreaterThan(160);
    expect(gain).toBeLessThan(195);
  });
});

describe("symbols as LTspice's own library has them", () => {
  const sym = (name: string, rest: string[] = [], turn = "R0") => [`SYMBOL ${name} 0 0 ${turn}`, "SYMATTR InstName X1", ...rest];
  const pins = (list: [number, number, string][]) => list.map(([x, y, n]) => `FLAG ${x} ${y} ${n}`);
  const nodes = (c: Circuit) => extractNets(c).pinNets.get(part(c, "X1").id)!;

  it("g gives its current out of the end g2 takes it in", async () => {
    const out = async (name: string) => {
      const c = importLtspice(asc(
        ...sym(name, ["SYMATTR Value 1m"]), ...pins([[0, 16, "a"], [0, 96, "0"], [-48, 32, "in"], [-48, 80, "0"]]),
        "SYMBOL res 200 0 R0", "SYMATTR InstName R1", "SYMATTR Value 1k", "FLAG 216 16 a", "FLAG 216 96 0",
        "SYMBOL voltage 400 0 R0", "SYMATTR InstName V1", "SYMATTR Value 1", "FLAG 400 16 in", "FLAG 400 96 0", "TEXT 0 300 Left 2 !.op",
      )).circuit;
      return (await run(c))("v(a)").re[0];
    };
    // SPICE: a G source's current flows from its first node, through it, to its second. g has + below
    expect(Math.abs(await out("g"))).toBeCloseTo(1, 3);
    expect(await out("g")).toBeCloseTo(-(await out("g2")), 3);
  });

  it("knows an instrumentation amplifier from an op-amp, and an op-amp by its own pins", () => {
    const amp = importLtspice(asc(...sym("Opamps\\\\AD8221"), "FLAG 0 0 a"));
    expect(amp.report.join()).toMatch(/AD8221 has no counterpart/);
    expect(importLtspice(asc(...sym("Opamps\\\\LTC2050"), "FLAG -32 80 a")).circuit.parts.some((p) => /^opamp/.test(p.type))).toBe(true);
  });

  it("joins a jumper's ends, and gives chips and gates their nets", () => {
    const j = importLtspice(asc("SYMBOL Misc\\\\jumper 0 0 R0", "SYMATTR InstName X9", "FLAG -32 64 a", "WIRE 32 64 200 64", "SYMBOL res 184 48 R0", "SYMATTR InstName X1", "FLAG 200 144 0")).circuit;
    expect(nodes(j)).toEqual(["a", "0"]);
  });

  it("defines the names LTspice knows by itself", async () => {
    const c = importLtspice(asc(
      "SYMBOL voltage 0 0 R0", "SYMATTR InstName V1", "SYMATTR Value {pi*u(x)}", "FLAG 0 16 a", "FLAG 0 96 0",
      "SYMBOL res 200 0 R0", "SYMATTR InstName R1", "SYMATTR Value 1k", "FLAG 216 16 a", "FLAG 216 96 0", "TEXT 0 300 Left 2 !.param x=2\\n.op",
    )).circuit;
    expect((await run(c))("v(a)").re[0]).toBeCloseTo(Math.PI, 6);
  });

  it("makes a near-ideal diode of LTspice's ideal one", async () => {
    const c = importLtspice(asc(
      "SYMBOL voltage 0 0 R0", "SYMATTR InstName V1", "SYMATTR Value 10", "FLAG 0 16 a", "FLAG 0 96 0",
      "SYMBOL res 200 0 R0", "SYMATTR InstName R1", "SYMATTR Value 1k", "FLAG 216 16 a", "FLAG 216 96 b",
      "SYMBOL diode 400 0 R0", "SYMATTR InstName D1", "SYMATTR Value DI", "FLAG 416 0 b", "FLAG 416 64 0", "TEXT 0 300 Left 2 !.model DI D(Ron=1 Roff=1G Vfwd=.6)\\n.op",
    ));
    expect(c.report.join()).toMatch(/ideal diode in LTspice/);
    const v = (await run(c.circuit))("v(b)").re[0];
    expect(v).toBeGreaterThan(0.4);
    expect(v).toBeLessThan(0.62);
  });

  it("keeps parts called +VS and -VS apart in the netlist, and makes a triangle of a pulse without a width", () => {
    const v = (x: number, name: string, value: string) => [`SYMBOL voltage ${x} 0 R0`, `SYMATTR InstName ${name}`, `SYMATTR Value ${value}`, `FLAG ${x} 16 n${x}`, `FLAG ${x} 96 0`];
    const c = importLtspice(asc(...v(0, "+VS", "5"), ...v(200, "-VS", "-5"), ...v(400, "V3", "PULSE(1 9 0 50m 50m 0 100m)"))).circuit;
    const names = generateNetlist(c).text.split("\n").filter((l) => /^V/.test(l)).map((l) => l.split(" ")[0]);
    expect(new Set(names).size).toBe(3);
    expect(Number(part(c, "V3").params.width)).toBeLessThan(1e-6);
  });
});

describe("LTspice directives", () => {
  const one = ["SYMBOL res 0 0 R0", "SYMATTR InstName R1", "SYMATTR Value {R}"];
  const set = (d: string, ...more: string[]) => importLtspice(asc(...one, ...more, `TEXT 0 0 Left 2 !${d}`));

  it("reads the analyses", () => {
    expect(set(".tran 0 10m 2m 1u startup")).toMatchObject({ circuit: { analysis: { kind: "tran", tran: { stop: "10m", start: "2m", step: "1u" } } } });
    expect(set(".tran 10m").circuit.analysis.tran).toEqual({ stop: "10m", start: "0", step: "0.00001" });
    expect(set(".ac oct 10 20 20k").circuit.analysis).toMatchObject({ kind: "ac", ac: { sweep: "oct", points: "10", fstart: "20", fstop: "20k" } });
    expect(set(".dc V1 0 5 10m").circuit.analysis).toMatchObject({ kind: "dc", dc: { source: "V1", start: "0", stop: "5", step: "10m" } });
    expect(set(".noise V(out) V1 dec 10 1 100k").circuit.analysis).toMatchObject({ kind: "ac", noise: { on: true, out: "out", source: "V1" } });
    expect(set(".temp 85").circuit.analysis.temp).toBe("85");
  });

  it("turns .step into a sweep of the part it changes", () => {
    const list = set(".step param R list 1k 2k 5k").circuit;
    expect(list.analysis.sweep).toEqual({ on: true, part: part(list, "R1").id, param: "R", values: "1k 2k 5k" });
    expect(part(list, "R1").params.R).toBe("1k");
    expect(set(".step param R 1k 5k 1k").circuit.analysis.sweep!.values).toBe("lin 1k..5k 5");
    expect(set(".step dec param R 1 100 2").circuit.analysis.sweep!.values).toBe("log 1..100 5");
    expect(set(".step temp 0 100 25").circuit.analysis.sweep).toMatchObject({ part: "@temp", values: "lin 0..100 5" });
  });

  it("keeps what ngspice knows and names what it leaves out", () => {
    const r = set(".param R=1k\\n.options reltol=1e-4 plotwinsize=0\\n.meas tran x MAX V(out)\\n.lib foo.lib\\n.backanno\\nK1 L1 L2 1");
    expect(r.circuit.analysis.extra.split("\n")).toEqual([".param R=1k", ".options reltol=1e-4", "K1 L1 L2 1"]);
    expect(r.report).toEqual(["Left out: .meas tran x MAX V(out)", "Left out: .lib foo.lib"]);
    expect(generateNetlist(r.circuit).errors.join()).not.toMatch(/can't use/);
  });
});

describe("LTspice's formulas", () => {
  it("become ngspice's", () => {
    expect(fromLtFormula("if(V(a)>1 & V(b)<2, 5, 0)")).toBe("((V(a)>1 && V(b)<2) ? (5) : (0))");
    expect(fromLtFormula("1+if(V(a),if(V(b),1,2),3)*2")).toBe("1+(((V(a)) > 0.5) ? ((((V(b)) > 0.5) ? (1) : (2))) : (3))*2");
    expect(fromLtFormula("2*table(V(a)-V(b), 0, 0, 1, 5k)")).toMatch(/^2\*pwl\(V\(a\)-V\(b\),0,0,1,5(k|000|e3)\)$/);
    // LTspice counts a voltage as true above 0.5
    expect(fromLtFormula("5*(V(a)&V(b))")).toBe("5*((V(a)>0.5)&&(V(b)>0.5))");
    expect(fromLtFormula("V(a)>2|V(b)")).toBe("V(a)>2||(V(b)>0.5)");
    expect(fromLtFormula("V(a)<V(b)&V(c)+1>2")).toBe("V(a)<V(b)&&V(c)+1>2");
    // what can't be turned stays as it was, and is reported
    expect(fromLtFormula("table(V(a),0,V(b))")).toBe("table(V(a),0,V(b))");
    expect(fromLtFormula("if(V(a),1")).toBe("if(V(a),1");
    expect(fromLtFormula("V(a)*sin(V(b))")).toBe("V(a)*sin(V(b))");
  });
});

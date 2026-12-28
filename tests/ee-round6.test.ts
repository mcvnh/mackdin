/** docs/ee-feedback-2026-12-28.md, EE-29 to EE-35: what the boards and the KiCad export say to build. */
import { describe, expect, it } from "vitest";
import { bomCsv, kicadNetlist, PCB_FP, type PartStress } from "../src/model/kicad";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { PARTS } from "../src/parts/library";
import { breadRoute } from "../src/perfboard/bread";
import { checkBoard } from "../src/perfboard/check";
import { boardBom, boardNetlist, buildNotes } from "../src/perfboard/parts";
import { boardOf } from "../src/perfboard/place";
import { routeRest } from "../src/perfboard/route";
import { boardHeat, linkAmps } from "../src/perfboard/stress";
import { runNetlist } from "../src/sim/engine";
import { mainOptions } from "../src/sim/mainOptions";
import { tranStats } from "../src/sim/tranStats";
import { NetBuilder } from "./build";

Object.assign(globalThis, { window: globalThis, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
const { stressOf } = await import("../src/sim/useStress");
type Stress = ReturnType<typeof stressOf>;
const { buildSteps } = await import("../src/perfboard/output");

const DIP4 = "Diode_THT:Diode_Bridge_DIP-4_W7.62mm_P5.08mm";
const KBL = "Diode_THT:Diode_Bridge_Vishay_KBL";
const AXIAL = (s: string) => new RegExp(`R_Axial_${s}`);

/** A circuit from net names, as the app would have it after a run. */
function circuit(parts: [type: string, name: string, nets: string[], params?: Record<string, string>][], stop = "10m", step = "10u"): Circuit {
  const b = new NetBuilder();
  for (const [type, name, nets, params] of parts) b.part(type, nets, params, name);
  b.c.analysis = { ...b.c.analysis, kind: "tran", tran: { step, stop, start: "0" } };
  return structuredClone(b.c);
}
async function run(c: Circuit) {
  const net = generateNetlist(c, mainOptions(c));
  const r = await runNetlist(net.text);
  expect(r.ok, r.errors.join()).toBe(true);
  return stressOf(c, tranStats(r, net, c), null);
}
const idOf = (c: Circuit, name: string) => c.parts.find((p) => p.name === name)!.id;
/** A stress as the simulation would report it, by part name. */
const stress = (c: Circuit, by: Record<string, PartStress>): Stress => ({ parts: new Map(Object.entries(by).map(([n, s]) => [idOf(c, n), s])), over: new Map(), from: "a test" });
function laidOut(c: Circuit, kind?: "bread") {
  const nl = boardNetlist(c);
  const empty = kind ? boardOf(c, kind) : boardOf(c);
  const board = { ...empty, links: (kind ? breadRoute : routeRest)(nl, empty).links };
  return { nl, board, check: checkBoard(nl, board) };
}
const heat = (c: Circuit, s: Stress, kind?: "bread") => {
  const { nl, board, check } = laidOut(c, kind);
  return boardHeat(c, nl, board, check, s).warnings.map((w) => w.text);
};
const compOf = (text: string, ref: string) => {
  const m = new RegExp(`\\(comp \\(ref "${ref}"\\)\\s*\\(value "([^"]*)"\\)\\s*\\(footprint "([^"]*)"\\)\\s*\\(libsource \\(lib "([^"]*)"\\) \\(part "([^"]*)"\\)`).exec(text)!;
  return { value: m[1], fp: m[2], sym: `${m[3]}:${m[4]}` };
};
/** pad -> net of a part in the exported netlist */
function padNets(text: string, ref: string) {
  const out: Record<string, string> = {};
  let net = "";
  for (const line of text.split("\n")) {
    net = /\(net \(code "\d+"\) \(name "([^"]*)"\)/.exec(line)?.[1] ?? net;
    const n = /\(node \(ref "([^"]+)"\) \(pin "([^"]+)"\)/.exec(line);
    if (n?.[1] === ref) out[n[2]] = net.replace("/", "");
  }
  return out;
}

const supply = (fp = "") =>
  circuit(
    [
      ["vsin", "V1", ["AC1", "AC2"], { amp: "17", freq: "50" }],
      ["bridge", "BR1", ["AC1", "AC2", "RAW", "0"], fp ? { [PCB_FP]: fp } : {}],
      ["electrolytic", "C1", ["RAW", "0"], { C: "4700u", vrated: "35" }],
      ["resistor", "R1", ["RAW", "0"], { R: "6", prated: "50" }],
    ],
    "0.4",
    "50u",
  );

describe("EE-29: a bridge's pads are those of the package it is drawn as", () => {
  // KiCad's Diode_Bridge library: DF01M and B40C800DM (DIP-4) number 1 +, 2 −, 3 ~, 4 ~; the in-line KBL 1 +, 2 ~, 3 ~, 4 −
  const dip = { 1: "RAW", 2: "GND", 3: "AC1", 4: "AC2" };
  const kbl = { 1: "RAW", 2: "AC1", 3: "AC2", 4: "GND" };
  it("in the KiCad export", () => {
    const small = kicadNetlist(supply()).text;
    expect(padNets(small, "BR1")).toEqual(dip);
    expect(compOf(small, "BR1")).toEqual({ value: "DB104", fp: DIP4, sym: "Device:D_Bridge_+-AA" });
    const c = supply();
    const big = kicadNetlist(c, { stress: stress(c, { BR1: { iOut: 2 } }).parts }).text;
    expect(padNets(big, "BR1")).toEqual(kbl);
    expect(compOf(big, "BR1")).toEqual({ value: "KBL04", fp: KBL, sym: "Device:D_Bridge_+AA-" });
  });
  it("when the footprint was chosen by hand", () => {
    const text = kicadNetlist(supply(KBL)).text;
    expect(padNets(text, "BR1")).toEqual(kbl);
    expect(compOf(text, "BR1").value).toBe("KBL04");
  });
  it("on both boards, with + and − on one side of the DIP", () => {
    for (const kind of [undefined, "bread"] as const)
      for (const [fp, want] of [["", dip], [KBL, kbl]] as const) {
        const { check } = laidOut(supply(fp), kind);
        const br = check.placed.find((p) => p.part.ref === "BR1")!;
        expect(Object.fromEntries(br.pads.map((p) => [p.n, p.net]))).toEqual(want);
        const at = (net: string) => br.pads.find((p) => p.net === net)!;
        // 5.08 mm between + and − of a DB104: two holes, not across the body
        if (!fp) expect(Math.hypot(at("RAW").x - at("GND").x, at("RAW").y - at("GND").y)).toBe(2);
      }
  });
});

const one = (params: Record<string, string>) => circuit([["vdc", "V1", ["VCC", "0"], { V: "12" }], ["resistor", "R1", ["VCC", "0"], { R: "4.7", ...params }]]);
const r1 = (c: Circuit, s?: object) => kicadNetlist(c, s ? { stress: stress(c, { R1: s }).parts } : {}).table.find((r) => r.ref === "R1")!;

describe("EE-30: a resistor is at least what its power rating says", () => {
  it("in the export: the larger of the rating and twice the power", () => {
    expect(r1(one({}))).toMatchObject({ power: "0.25 W", footprint: expect.stringMatching(AXIAL("DIN0207")) });
    expect(r1(one({ prated: "250m" }))).toMatchObject({ power: "0.25 W", footprint: expect.stringMatching(AXIAL("DIN0207")) });
    expect(r1(one({ prated: "1" }))).toMatchObject({ power: "1 W", footprint: expect.stringMatching(AXIAL("DIN0411")) });
    expect(r1(one({ prated: "5" }), { pAvg: 0.01 }).power).toBe("5 W");
    // 0.9 W with the 2× margin needs 1.8 W, whatever the rating
    expect(r1(one({ prated: "1" }), { pAvg: 0.9 }).power).toBe("2 W");
    // a chip resistor: the default stays 0805, and 5 W has no chip
    const smd = (c: Circuit) => kicadNetlist(c, { mount: "smd" }).table.find((r) => r.ref === "R1")!.footprint;
    expect(smd(one({}))).toMatch(/R_0805/);
    expect(smd(one({ prated: "1" }))).toMatch(/R_2512/);
    expect(smd(one({ prated: "5" }))).toMatch(AXIAL("Power"));
  });
  it("on the board: drawn at that size, and never at one a simulation asks for", () => {
    const drawn = (c: Circuit) => boardNetlist(c).parts.find((p) => p.ref === "R1")!.fp;
    expect(drawn(one({}))).toMatch(AXIAL("DIN0207"));
    expect(drawn(one({ prated: "3" }))).toMatch(AXIAL("DIN0918"));
    const c = one({});
    const before = JSON.stringify(boardNetlist(c).parts);
    const row = boardBom(c, stress(c, { R1: { pAvg: 0.4 } }).parts).split("\n").find((l) => l.startsWith("R1"))!;
    // the rating to buy follows the run (2 × 0.4 W), the shape drawn doesn't
    expect(row).toMatch(/R_Axial_DIN0207.*,1 W,/);
    expect(JSON.stringify(boardNetlist(c).parts)).toBe(before);
    expect(boardBom(one({ prated: "5" }))).toMatch(/R1,.*,5 W,/);
  });
  it("takes ¼ W for a rating it can't read, and says so", () => {
    for (const prated of ["abc", "{2*x}", "-5", "0"]) {
      const res = kicadNetlist(one({ prated }));
      expect(res.table.find((r) => r.ref === "R1")!.power, prated).toBe("0.25 W");
      expect(res.warnings.join(), prated).toMatch(/power rating.*¼ W.*R1/i);
    }
    expect(kicadNetlist(one({ prated: "" })).warnings).toEqual([]);
  });
});

describe("EE-31: a resistor above 5 W isn't called a 5 W one", () => {
  it("in the export's rating and warnings", () => {
    // 27.8 W needs 55.6 W
    const c = one({ prated: "50" });
    expect(r1(c, { pAvg: 27.8 }).power).toBe("≥ 56 W");
    expect(r1(c, { pAvg: 20 }).power).toBe("50 W");
    expect(r1(c, { pAvg: 27.8 }).footprint).toMatch(AXIAL("Power"));
    expect(kicadNetlist(c).warnings.join()).toMatch(/over 5 W.*R1/);
    expect(kicadNetlist(one({}), {}).warnings.join()).not.toMatch(/over 5 W/);
    expect(bomCsv(kicadNetlist(c).table)).toMatch(/,50 W,/);
    // a footprint of the user's own isn't a stand-in
    expect(kicadNetlist(one({ prated: "50", [PCB_FP]: "Mine:R_50W" })).warnings.join()).not.toMatch(/over 5 W/);
  });
  it("on the board", () => {
    const say = (params: Record<string, string>, pAvg: number) => {
      const c = one(params);
      return heat(c, stress(c, { R1: { pAvg } })).join("\n");
    };
    expect(say({ prated: "50" }, 30.6)).toMatch(/R1 turns 30.6 W into heat.*62 W or more.*off the board/);
    expect(say({ prated: "50" }, 30.6)).not.toMatch(/5 W one/);
    expect(say({}, 1.2)).toMatch(/R1 turns 1.2 W into heat.*¼ W.*Use a 3 W one/);
    expect(say({ prated: "1" }, 0.9)).toMatch(/1 W size.*Use a 2 W one/);
    expect(say({ prated: "2" }, 0.9)).toBe("");
    // a footprint chosen by hand is held against the power too
    expect(say({ [PCB_FP]: "Resistor_THT:R_Axial_DIN0309_L9.0mm_D3.2mm_P12.70mm_Horizontal" }, 0.2)).toBe("");
    expect(say({ [PCB_FP]: "Resistor_THT:R_Axial_DIN0309_L9.0mm_D3.2mm_P12.70mm_Horizontal" }, 0.4)).toMatch(/Use a 1 W one/);
  });
});

describe("EE-32: the wiring's currents at parts with more than two pins", () => {
  it("every part's pins have names of their own, which the pads are matched by", () => {
    for (const d of PARTS) expect(new Set(d.pins.map((p) => p.name)).size, d.type).toBe(d.pins.length);
  });
  it("a relay coil's trace carries the coil's current, not the whole supply's", async () => {
    const c = circuit([
      ["vdc", "V1", ["VCC", "0"], { V: "12" }],
      ["resistor", "R1", ["VCC", "0"], { R: "4.7", prated: "50" }],
      ["relay_spst", "K1", ["VCC", "0", "VCC", "L2"], { rcoil: "270", vpull: "9" }],
      ["resistor", "R2", ["L2", "0"], { R: "3", prated: "100" }],
    ]);
    const s = await run(c);
    // coil 12/270 = 44.4 mA, R1 12/4.7 = 2.553 A, contact and R2 just under 12/3 = 4 A
    const pins = s.parts.get(idOf(c, "K1"))!.pins!;
    expect(pins.slice(0, 2).map((i) => Math.abs(i / (12 / 270) - 1) < 0.01)).toEqual([true, true]);
    expect(pins[2]).toBeGreaterThan(3.9);
    expect(pins[3]).toBeCloseTo(pins[2], 3);
    const total = 12 / 270 + 12 / 4.7 + 4;
    for (const kind of [undefined, "bread"] as const) {
      const { nl, board, check } = laidOut(c, kind);
      const amps = linkAmps(c, board, check, s);
      expect(boardHeat(c, nl, board, check, s).unknown).toBe(0);
      const gnd = board.links.filter((l) => check.linkNets.get(l.id)?.[0] === "GND").map((l) => amps.get(l.id)!);
      expect(Math.max(...gnd)).toBeLessThan(total * 1.01);
    }
    // a wire of its own from each part to the supply's −: each carries that part's current
    const { nl, board, check } = laidOut(c);
    const pad = (ref: string) => check.placed.find((p) => p.part.ref === ref)!.pads.find((p) => p.net === "GND")!;
    const star = { ...board, links: ["K1", "R1", "R2"].map((id) => ({ id, kind: "jumper" as const, points: [pad(id), pad("V1")].map(({ x, y }) => ({ x, y })) })) };
    const amps = linkAmps(c, star, checkBoard(nl, star), s);
    // the relay's model has 100 times its coil's resistance across the coil: 1 % more
    expect(amps.get("K1")).toBeCloseTo((12 / 270) * 1.01, 5);
    expect(amps.get("R1")).toBeCloseTo(12 / 4.7, 3);
    expect(amps.get("R2")! / 4).toBeCloseTo(1, 1);
  });
  it("a trace past three parts carries no more than the one that feeds it", () => {
    const c = circuit([["vdc", "V1", ["VCC", "0"]], ["resistor", "R1", ["VCC", "0"]], ["resistor", "R2", ["VCC", "0"]]]);
    const { nl, board } = laidOut(c);
    const key = (ref: string) => nl.parts.find((p) => p.ref === ref)!.key;
    const places = { [key("R1")]: { x: 0, y: 0, rot: 1 as const }, [key("V1")]: { x: 4, y: 0, rot: 1 as const }, [key("R2")]: { x: 8, y: 0, rot: 1 as const } };
    const b = { ...board, places, links: [{ id: "a", kind: "trace" as const, points: [{ x: 0, y: 0 }, { x: 8, y: 0 }] }] };
    const amps = (v1: number, r1: number, r2: number) => linkAmps(c, b, checkBoard(nl, b), stress(c, { V1: { iRms: v1 }, R1: { iRms: r1 }, R2: { iRms: r2 } })).get("a");
    // a rectifier's 4.08 A into 3.41 A of capacitor ripple and 2.15 A of load: not 3.41 + 2.15 = 5.56 A
    expect(amps(4.08, 3.41, 2.15)).toBeCloseTo(4.08, 9);
    expect(amps(3, 1, 2)).toBeCloseTo(3, 9);
  });
  it("a switched MOSFET's drain current is known, and counts for a breadboard", async () => {
    const c = circuit(
      [
        ["vdc", "V1", ["VCC", "0"], { V: "12" }],
        ["vpulse", "V2", ["G", "0"], { v1: "0", v2: "10", delay: "0", rise: "100n", fall: "100n", width: "50u", period: "100u" }],
        ["resistor", "R1", ["VCC", "D"], { R: "3", prated: "100" }],
        ["nmos", "M1", ["D", "G", "0"], { model: "IRLZ44N" }],
      ],
      "1m",
      "200n",
    );
    const s = await run(c);
    // 12 V / 3 Ω, half of the time: 4 A × √½ = 2.83 A RMS, less some 1 % in the MOSFET
    const i = s.parts.get(idOf(c, "M1"))!.pins!;
    expect(i[0] / (4 * Math.SQRT1_2)).toBeGreaterThan(0.97);
    expect(i[0] / (4 * Math.SQRT1_2)).toBeLessThan(1.01);
    expect(i[2]).toBeCloseTo(i[0], 1);
    expect(i[1]).toBeLessThan(0.5);
    expect(heat(c, s, "bread").join("\n")).toMatch(/M1.*: more than 1 A/);
  });
});

describe("EE-33: a bridge is held to its average output current", () => {
  it("is warned about on the board that draws a DB104, and the export takes a KBL04", async () => {
    const c = supply();
    const s = await run(c);
    // V ≈ 17 − 2 × 0.8 less half the ripple, about 13 V over 6 Ω: some 2.1 A
    const i = s.parts.get(idOf(c, "BR1"))!.iOut!;
    expect(i).toBeGreaterThan(1.9);
    expect(i).toBeLessThan(2.4);
    // what goes into a capacitor and a resistor in parallel is, on average, the resistor's current
    expect(i / (s.parts.get(idOf(c, "R1"))!.iRms ?? 0)).toBeCloseTo(1, 1);
    expect(heat(c, s).join("\n")).toMatch(/BR1 puts out 2\.\d+ A on average, too much for a DB104.*rated for 1 A.*20 %.*Use a KBL04/);
    expect(compOf(kicadNetlist(c, { stress: s.parts }).text, "BR1").value).toBe("KBL04");
    const chosen = supply(KBL);
    expect(heat(chosen, stress(chosen, { BR1: { iOut: i } })).join()).not.toMatch(/BR1/);
  });
  it("by the package: 1 A for a DB104 and 4 A for a KBL04, less 20 % into a capacitor", () => {
    const say = (fp: string, iOut: number) => {
      const c = supply(fp);
      const s = stress(c, { BR1: { iOut } });
      const w = kicadNetlist(c, { stress: s.parts }).warnings.join("\n");
      return { board: /BR1 puts out/.test(heat(c, s).join()), export: /BR1 puts out/.test(w), text: w };
    };
    expect(say("", 0.79)).toMatchObject({ board: false, export: false });
    expect(say("", 0.81)).toMatchObject({ board: true, export: false });
    // chosen by hand, the export can't take a bigger one: it must say so
    expect(say(DIP4, 0.81)).toMatchObject({ board: true, export: true });
    expect(say(KBL, 3.1)).toMatchObject({ board: false, export: false });
    expect(say(KBL, 3.3)).toMatchObject({ board: true, export: true });
    expect(say("", 3.3).text).toMatch(/too much for a KBL04.*bigger bridge/);
  });
});

describe("EE-34: a part drawn as a row of pins is pointed out on the boards", () => {
  it("in words for a board, not for KiCad", () => {
    const c = circuit([
      ["vdc", "V1", ["VCC", "0"], { V: "12" }],
      ["relay", "K1", ["VCC", "0", "A", "B", "VCC"]],
      ["relay_spst", "K2", ["VCC", "0", "VCC", "out"]],
      ["resistor", "R1", ["A", "0"]],
    ]);
    const notes = buildNotes(boardNetlist(c));
    const row = notes.filter((n) => /row of pins/.test(n));
    expect(row).toHaveLength(1);
    expect(row[0]).toMatch(/K1, K2/);
    expect(notes.join()).not.toMatch(/KiCad/);
    expect(buildNotes(boardNetlist(one({})))).toEqual([]);
  });
});

describe("EE-35: the checklist places a package with more than one row", () => {
  const step = (c: Circuit, ref: string) => {
    const { board, check } = laidOut(c);
    return { s: buildSteps(board, check).flatMap((g) => g.steps).find((s) => s.what.startsWith(`${ref} `))!, p: check.placed.find((q) => q.part.ref === ref)! };
  };
  it("a bridge by its + − ~ ~ marks: it has no notch", () => {
    for (const fp of ["", KBL]) {
      const { s } = step(supply(fp), "BR1");
      expect(s.how).not.toMatch(/notch/);
      for (const m of [/\+ in [A-Z]+\d+/, /− in [A-Z]+\d+/, /~ in [A-Z]+\d+.*~ in [A-Z]+\d+/]) expect(s.how).toMatch(m);
    }
  });
  it("a chip by three corners, and its tick keeps its id", () => {
    const c = circuit([["vdc", "V1", ["VCC", "0"], { V: "9" }], ["opamp_ic", "U1", ["X", "Y", "X", "VCC", "0"], { model: "LM358" }], ["resistor", "R1", ["X", "0"]]]);
    const { s, p } = step(c, "U1");
    expect(s.how).toMatch(/^pin 1 \(by the notch\) in [A-Z]+\d+, pin 4 in [A-Z]+\d+, pin 8 in [A-Z]+\d+; use a socket$/);
    expect(s.id).toMatch(new RegExp(`^p${p.key}@[A-Z]+\\d+\\.${p.place.rot}\\.$`));
  });
});

/** Every part of the library on a board: does a real one go in those holes, with those pins? */
import { describe, expect, it } from "vitest";
import { bomValueOf, electrolyticFp, footprintOf, W_2N2222, W_CAPACITOR_BIG } from "../src/model/kicad";
import type { PartInstance } from "../src/model/types";
import { defaultParams, getDef, PARTS } from "../src/parts/library";
import { breadPlace, breadRoute } from "../src/perfboard/bread";
import { checkBoard } from "../src/perfboard/check";
import { boardNetlist } from "../src/perfboard/parts";
import { autoPlace } from "../src/perfboard/place";
import { routeRest } from "../src/perfboard/route";
import { shapeOf } from "../src/perfboard/shapes";
import { NetBuilder } from "./build";

Object.assign(globalThis, { window: globalThis, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
const { buildSteps } = await import("../src/perfboard/output");

const inst = (type: string, params: Record<string, string> = {}) => ({ id: "p1", type, name: "X1", x: 0, y: 0, rot: 0, params: { ...defaultParams(getDef(type)), ...params } }) as unknown as PartInstance;
/** "D=1 G=2 S=3": which pad each pin goes to */
const pinout = (type: string, params?: Record<string, string>) => {
  const s = footprintOf(inst(type, params))!;
  return getDef(type).pins.map((p, i) => `${p.name}=${s.pads?.[i] ?? i + 1}`).join(" ");
};
const fp = (type: string, params?: Record<string, string>) => footprintOf(inst(type, params))!.fp.split(":")[1];

const everyModel = PARTS.flatMap((d) => (d.params.find((p) => p.key === "model")?.options ?? [{ value: "" }]).map((o) => [d.type, o.value] as const)).filter(([t, m]) => footprintOf(inst(t, m ? { model: m } : {})));

describe("every part has a shape that takes its pins", () => {
  it.each(everyModel)("%s %s", (type, model) => {
    const s = footprintOf(inst(type, model ? { model } : {}))!;
    const pads = getDef(type).pins.map((_, i) => s.pads?.[i] ?? String(i + 1));
    expect(new Set(pads).size).toBe(pads.length);
    const shape = shapeOf(s.fp, pads);
    expect(shape.unknown).toBeUndefined();
    for (const n of pads) expect(shape.pads.map((p) => p.n)).toContain(n);
    expect(new Set(shape.pads.map((p) => `${p.x},${p.y}`)).size).toBe(shape.pads.length);
    expect(shape.pads.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
  });
});

describe("pin orders from the datasheets", () => {
  it.each([
    // onsemi 2N5457/D (case 29 style 5), 2N5460/D (style 7), Central 2N3819
    ["njfet", "J2N3819", "D=1 G=2 S=3"],
    ["njfet", "J2N5457", "D=1 G=3 S=2"],
    ["pjfet", "J2N5460", "D=2 G=3 S=1"],
    // Vishay 72712, Diodes DS33014; the 2N7000 is the other way round
    ["pmos", "MBS250", "D=1 G=2 S=3"],
    ["nmos", "M2N7000", "D=3 G=2 S=1"],
    ["npn", "Q2N2222", "C=3 B=2 E=1"],
  ])("%s %s: %s", (type, model, want) => expect(pinout(type, { model })).toBe(want));
  it("displays and RGB LEDs", () => {
    expect(pinout("seg7")).toBe("a=7 b=6 c=4 d=2 e=1 f=9 g=10 COM=3");
    expect(pinout("rgbled")).toBe("R=1 G=3 B=4 K=2");
  });
  it("tells that a plastic 2N2222 comes in two pinouts", () => {
    expect(footprintOf(inst("npn", { model: "Q2N2222" }))!.warn).toBe(W_2N2222);
    expect(footprintOf(inst("npn", { model: "Q2N3904" }))!.warn).toBeUndefined();
  });
});

describe("cases that real parts come in", () => {
  it("a crystal by its frequency", () => {
    expect(fp("crystal", { freq: "32.768k" })).toMatch(/C26-LF/);
    expect(fp("crystal", { freq: "1Meg" })).toMatch(/HC49-U_/);
    expect(fp("crystal", { freq: "16Meg" })).toMatch(/HC49-4H/);
    expect(bomValueOf(inst("crystal", { freq: "32.768k" }))).toBe("32.768 kHz");
  });
  it("a capacitor over 10 µF is a can, not a small disc", () => {
    expect(fp("capacitor", { C: "10u" })).toMatch(/C_Disc/);
    const big = footprintOf(inst("capacitor", { C: "330u" }))!;
    expect(big.fp).toMatch(/C_Radial_D8/);
    expect(big.warn).toBe(W_CAPACITOR_BIG);
    const shape = shapeOf(big.fp);
    expect(shape.look).toBe("can");
    expect((shape.body.y2 - shape.body.y1) * 2.54).toBeCloseTo(8);
  });
  it("big and high-voltage electrolytics", () => {
    expect(electrolyticFp(100e-6, 25)).toMatch(/D6\.3/);
    expect(electrolyticFp(4700e-6, 50)).toMatch(/D18/);
    expect(electrolyticFp(10e-6, 400)).toMatch(/D10/);
    const snap = electrolyticFp(10000e-6, 63);
    expect(snap).toMatch(/D25.*SnapIn/);
    expect(shapeOf(snap)).toMatchObject({ look: "radial", drill: 2 });
  });
});

it("the new shapes lay out on both boards", () => {
  const b = new NetBuilder();
  b.part("vdc", ["VCC", "0"], {}, "V1");
  b.part("seg7", ["a", "a", "a", "a", "a", "a", "a", "0"], {}, "DS1");
  b.part("rgbled", ["a", "r", "a", "0"], {}, "D1");
  b.part("resistor", ["VCC", "a"], {}, "R1");
  b.part("resistor", ["VCC", "r"], {}, "R2");
  b.part("buzzer", ["VCC", "0"], {}, "BZ1");
  b.part("phototransistor", ["VCC", "r"], {}, "Q1");
  b.part("crystal", ["a", "r"], { freq: "32.768k" }, "Y1");
  b.part("capacitor", ["VCC", "0"], { C: "100u" }, "C1");
  const nl = boardNetlist(b.c);
  const bread = breadPlace(nl);
  const how = Object.fromEntries(buildSteps(bread, checkBoard(nl, bread)).flatMap((g) => g.steps).map((s) => [s.what.split(" ")[0], s.how]));
  expect(how.BZ1).toMatch(/^\+ in .+, − in /);
  expect(how.Q1).toMatch(/^collector in .+, emitter in /);
  expect(how.D1).toMatch(/^R in .+, K in .+, G in .+, B in /);
  expect(how.DS1).toMatch(/^e in .+, d in .+, COM in .+, c in .+, pin 5 in .+; the decimal point is at pin 5$/);
  for (const [board, route] of [[breadPlace(nl), breadRoute], [autoPlace(nl, b.c), routeRest]] as const) {
    const check = checkBoard(nl, { ...board, links: route(nl, board).links });
    expect([check.waiting.map((p) => p.ref), check.missing, check.problems]).toEqual([[], [], []]);
  }
});

import { expect, it } from "vitest";
import { actionIndex, actionKey, partActions } from "../src/parts/actions";
import { defaultParams, getDef, PARTS } from "../src/parts/library";
import { emptyCircuit, type PartInstance } from "../src/model/types";

const part = (type: string, name: string, params: Record<string, string> = {}): PartInstance => ({ id: name, type, name, x: 0, y: 0, rot: 0, mirror: false, params: { ...defaultParams(getDef(type)), ...params } });
const board = (...parts: PartInstance[]) => partActions({ ...emptyCircuit(), parts });
const texts = (...parts: PartInstance[]) => board(...parts).map((a) => `${a.part.name} ${a.what}`);

it("lists what each part can do now, by name", () => {
  expect(texts(part("switch", "S10"), part("resistor", "R1"), part("switch", "S2", { state: "closed" }))).toEqual(["S2 Open", "S10 Close"]);
  expect(texts(part("breaker", "CB1", { state: "tripped" }), part("breaker", "CB2", { state: "on" }))).toEqual(["CB1 Reset", "CB2 Switch off"]);
  expect(texts(part("spdt", "S1", { pos: "A" }), part("rotary", "S2", { pos: "4", names: "OFF,INT,LO,HI" }))).toEqual(["S1 Switch to B", "S2 Turn to OFF"]);
  expect(texts(part("potentiometer", "RV1"))).toEqual(["RV1 Wiper position"]);
  expect(board(part("fuse", "F1"))[0]).toMatchObject({ idle: true });
  expect(board(part("fuse", "F1", { state: "blown" }))[0]).toMatchObject({ what: "Replace" });
});

it("leaves out no part that can be operated, and has words for each", () => {
  for (const d of PARTS) {
    const n = (d.toggle ? 1 : 0) + (d.press ? 1 : 0) + (d.keys ? 1 : 0) + d.params.filter((p) => p.kind === "range").length;
    const got = board(part(d.type, "X1"));
    expect(got, d.type).toHaveLength(n);
    expect(got.map((a) => a.what), d.type).not.toContain("Toggle");
  }
});

it("gives the first twenty a key, and reads it back", () => {
  expect([0, 8, 9, 10, 19, 20].map(actionKey)).toEqual(["1", "9", "0", "Shift 1", "Shift 0", undefined]);
  expect([["Digit1", false], ["Digit0", false], ["Digit1", true], ["KeyA", false]].map(([code, shiftKey]) => actionIndex({ code, shiftKey } as { code: string; shiftKey: boolean }))).toEqual([0, 9, 10, -1]);
});

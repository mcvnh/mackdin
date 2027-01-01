import { expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { findOnBoard } from "../src/model/find";

const b = new CircuitBuilder("find");
b.add("resistor", 0, 0, { params: { R: "4.7k" } });
b.add("resistor", 100, 0, { params: { R: "10k" } });
b.add("lamp", 200, 0);
b.add("npn", 300, 0, { params: { model: "Q2N2222" } });
b.add("label", 0, 100, { params: { net: "Vout" } });
b.add("label", 300, 100, { params: { net: "Vout" } });
b.add("ground", 0, 200);
b.add("note", 0, 300, { params: { text: "Power supply\nfor the amplifier" } });
for (let k = 0; k < 8; k++) b.add("capacitor", 50 * k, 400, { params: { C: "100n" } });
b.add("capacitor", 500, 400, { name: "C10", params: { C: "2.2u" } });
const names = (q: string) => findOnBoard(b.c, q).map((f) => f.name);

it("finds by name, the exact one first", () => {
  expect(names("r1")).toEqual(["R1"]);
  expect(names("C1")).toEqual(["C1", "C10"]);
  expect(names("c").slice(0, 9)).toEqual(["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8", "C10"]);
});

it("finds by value, however it is written", () => {
  expect(names("4k7")).toEqual(["R1"]);
  expect(names("4700")).toEqual(["R1"]);
  expect(names("10 kΩ")).toEqual(["R2"]);
  expect(names("0.1u")).toHaveLength(8);
  expect(names("2.2µF")).toEqual(["C10"]);
  expect(names("2n2222")).toEqual(["Q1"]);
});

it("finds by kind, net and note", () => {
  expect(names("lamp")).toEqual(["LA1"]);
  expect(names("transistor")).toEqual(["Q1"]);
  const [net] = findOnBoard(b.c, "vout");
  expect(net).toMatchObject({ name: "Vout", value: "2 places", kind: "Net" });
  expect(net.ids).toHaveLength(2);
  expect(findOnBoard(b.c, "amplifier").map((f) => f.type)).toEqual(["note"]);
  expect(names("zzz")).toEqual([]);
});

it("lists everything but grounds when nothing is typed", () => {
  expect(names("")).toHaveLength(b.c.parts.length - 2);
  expect(names("").filter((n) => /^C/.test(n)).at(-1)).toBe("C10");
});

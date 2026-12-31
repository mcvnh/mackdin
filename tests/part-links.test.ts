import { describe, expect, it } from "vitest";
import { linkParts } from "../src/results/partLinks";

const parts = [
  { id: "a", name: "R1" }, { id: "b", name: "R10" }, { id: "c", name: "LA1" }, { id: "d", name: "OUT" },
  { id: "e", name: "D1" }, { id: "f", name: "D1" }, { id: "g", name: "+VS" }, { id: "h", name: "Motor 2" },
];
const spice = new Map([["a", "R1"], ["b", "R10"], ["c", "RLA1"]]);
const found = (msg: string) => linkParts(msg, parts, spice).filter((p) => p.part).map((p) => `${p.text}=${p.part}`);

describe("parts named in a message", () => {
  it.each<[string, string[]]>([
    ["R1 pin 2 isn't connected to anything (net N003).", ["R1=a"]],
    ["R10 and R1 are in parallel", ["R10=b", "R1=a"]],
    ["The simulator can't read “RLA1 a 0 {2*}”: no", ["RLA1=c"]],
    ["Fatal error: r1: no such thing", ["r1=a"]],
    ["it goes out of range", []],
    ["Probe “OUT” isn't on a wire", ["OUT=d"]],
    ["OUT isn't connected\nR1 is", ["OUT=d", "R1=a"]],
    ["D1 is one of two", []],
    ["xR1 R1a R1.5 V(R1)", []],
    ["the current I(R1)", ["R1=a"]],
    ["+VS isn't connected", ["+VS=g"]],
    ["Motor 2 stalls.", ["Motor 2=h"]],
  ])("%s", (msg, names) => {
    expect(found(msg)).toEqual(names);
    expect(linkParts(msg, parts, spice).map((p) => p.text).join("")).toBe(msg);
  });

  it("leaves a message alone when there are no parts", () => {
    expect(linkParts("No ground", [])).toEqual([{ text: "No ground" }]);
  });
});

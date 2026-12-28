import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { fromShareHash, parseCircuit, shareUrl } from "../src/io/persist";
import type { BoardLink, Perfboard } from "../src/model/types";
import { checkBoard } from "../src/perfboard/check";
import { emptyBoard } from "../src/perfboard/layout";
import { boardNetlist } from "../src/perfboard/parts";
import { boardOf } from "../src/perfboard/place";
import { cutList, wireColors } from "../src/perfboard/wires";

const c = EXAMPLES.find((e) => e.id === "555-blinker")!.build();
const nl = boardNetlist(c);
const jumper = (id: string, x1: number, y1: number, x2: number, y2: number, more: Partial<BoardLink> = {}): BoardLink => ({ id, kind: "jumper", points: [{ x: x1, y: y1 }, { x: x2, y: y2 }], ...more });

describe("jumper colours", () => {
  it("are black for ground, red for the supply, and another one for each signal", () => {
    expect(nl.supply).toBeDefined();
    const other = [...nl.nets.keys()].filter((n) => n !== "GND" && n !== nl.supply);
    const links = ["g", "v", "a", "b", "x"].map((id) => jumper(id, 0, 0, 1, 0));
    const col = wireColors(links, nl, new Map([["g", ["GND"]], ["v", [nl.supply!]], ["a", [other[0]]], ["b", [other[1]]]]));
    expect([col.get("g"), col.get("v")]).toEqual(["black", "red"]);
    expect(col.get("a")).not.toBe(col.get("b"));
    expect(["black", "red"]).not.toContain(col.get("a"));
    // on no net yet
    expect(col.get("x")).toBe("white");
  });
  it("can be chosen, and are kept in files and links", () => {
    const board: Perfboard = { ...boardOf(c), links: [jumper("j", 0, 0, 3, 0, { color: "green" }), jumper("k", 0, 1, 3, 1, { auto: true })] };
    expect(checkBoard(nl, board).colors.get("j")).toBe("green");
    const back = fromShareHash(new URL(shareUrl({ ...c, perfboard: board }, "https://x.test/")).hash)!;
    expect(back.perfboard!.links.map((l) => [l.color, l.auto])).toEqual([["green", undefined], [undefined, true]]);
    const bad = parseCircuit(JSON.parse(JSON.stringify({ ...c, perfboard: { ...board, links: [{ ...board.links[0], color: "url(x)" }] } })));
    expect(bad.perfboard!.links[0]).not.toHaveProperty("color");
  });
});

describe("the wire cutting list", () => {
  it("groups equal wires, with the stripped ends counted", () => {
    const b: Perfboard = { ...emptyBoard(), links: [jumper("a", 0, 0, 4, 0), jumper("b", 0, 1, 4, 1), jumper("c", 0, 2, 0, 12), { id: "t", kind: "trace", points: [{ x: 5, y: 0 }, { x: 5, y: 3 }, { x: 9, y: 3 }] }] };
    const l = cutList(b, new Map([["a", "red"], ["b", "red"], ["c", "black"]]));
    // 4 holes are 10.16 mm, and 5 mm at each end
    expect(l.cuts).toEqual([{ color: "black", mm: 36, count: 1 }, { color: "red", mm: 21, count: 2 }]);
    expect(l.total).toBe(90);
    // 7 holes: 17.8 mm
    expect(l.bare).toBe(20);
  });
});

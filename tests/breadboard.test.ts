import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { fromShareHash, parseCircuit, serialize, shareUrl } from "../src/io/persist";
import type { Circuit, Perfboard } from "../src/model/types";
import { breadPlace, breadRoute } from "../src/perfboard/bread";
import { checkBoard } from "../src/perfboard/check";
import { emptyBread, holeName, parseHole, stripHoles, stripOf } from "../src/perfboard/layout";
import { boardNetlist } from "../src/perfboard/parts";

describe("a breadboard's holes", () => {
  it("count up to what is printed on the box", () => {
    for (const [cols, points] of [[30, 400], [63, 830]]) {
      const b = emptyBread(cols);
      let n = 0;
      for (let y = 0; y < b.rows; y++) for (let x = 0; x < cols; x++) if (stripOf(b, { x, y })) n++;
      expect(n).toBe(points);
    }
  });
  it("are joined five by five, and along the rails", () => {
    const b = emptyBread();
    expect(stripHoles(b, stripOf(b, { x: 4, y: 3 })!)).toHaveLength(5);
    expect(stripOf(b, { x: 4, y: 7 })).not.toBe(stripOf(b, { x: 4, y: 10 }));
    expect(stripHoles(b, stripOf(b, { x: 0, y: 0 })!)).toHaveLength(25);
    expect(stripOf(b, { x: 4, y: 8 })).toBeNull();
  });
  it("have names that can be read back", () => {
    for (const b of [emptyBread(63), { cols: 60, rows: 30, places: {}, links: [] } as Perfboard])
      for (let y = 0; y < b.rows; y++) for (let x = 0; x < b.cols; x++) if (stripOf(b, { x, y })) expect(parseHole(holeName({ x, y }, b), b)).toEqual({ x, y });
    expect(parseHole("e12", emptyBread())).toEqual({ x: 11, y: 10 });
    expect(parseHole("top -3", emptyBread())).toEqual({ x: 2, y: 1 });
    expect(parseHole("k3", emptyBread())).toBeNull();
    expect(parseHole("e31", emptyBread())).toBeNull();
  });
});

describe("the checks", () => {
  const c = EXAMPLES.find((e) => e.id === "555-blinker")!.build();
  const nl = boardNetlist(c);
  const r = nl.parts.find((p) => p.ref === "R1")!;
  it("see that a strip shorts a part plugged in along it", () => {
    const b = { ...emptyBread(), places: { [r.key]: { x: 3, y: 0, rot: 1 as const, span: 4 } } };
    expect(checkBoard(nl, { ...b, places: { [r.key]: { x: 3, y: 3, rot: 1, span: 4 } } }).problems.map((p) => p.kind)).toEqual(["short"]);
    expect(checkBoard(nl, { ...b, places: { [r.key]: { x: 3, y: 3, rot: 0, span: 4 } } }).problems).toEqual([]);
  });
  it("see a lead in the middle gap", () => {
    expect(checkBoard(nl, { ...emptyBread(), places: { [r.key]: { x: 3, y: 8, rot: 0 } } }).problems.map((p) => p.kind)).toEqual(["outside"]);
  });
});

describe("automatic breadboard of every example", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s", (_id, e) => {
    const c = e.build();
    const nl = boardNetlist(c);
    const b = breadPlace(nl);
    const r = breadRoute(nl, b);
    const done = checkBoard(nl, { ...b, links: r.links });
    expect(done.problems.filter((p) => p.kind !== "mains").map((p) => p.text)).toEqual([]);
    expect(done.missing.filter((m) => !nl.mains.has(m.net))).toHaveLength(r.left);
    const low = done.waiting.filter((p) => ![...p.pins.values()].some((q) => nl.mains.has(q.net)));
    if (nl.parts.length <= 12) expect([r.left, low.length]).toEqual([0, 0]);
    expect(breadPlace(nl).places).toEqual(b.places);
  }, 30_000);
});

it("is kept in files and links, next to a perfboard", () => {
  const c = EXAMPLES.find((e) => e.id === "555-blinker")!.build() as Circuit;
  const nl = boardNetlist(c);
  const b = breadPlace(nl);
  const saved: Circuit = { ...c, breadboard: { ...b, links: breadRoute(nl, b).links } };
  expect(parseCircuit(JSON.parse(serialize(saved)).circuit).breadboard).toEqual(saved.breadboard);
  const back = fromShareHash(new URL(shareUrl(saved, "https://x.test/")).hash)!;
  expect(back.perfboard).toBeUndefined();
  expect(back.breadboard!.links).toHaveLength(saved.breadboard!.links.length);
  expect(checkBoard(boardNetlist(back), back.breadboard!).missing).toEqual([]);
  // sizes that aren't sold, and traces, are refused
  expect(parseCircuit({ ...saved, breadboard: { ...saved.breadboard, cols: 40 } } as unknown as Circuit).breadboard).toBeUndefined();
});

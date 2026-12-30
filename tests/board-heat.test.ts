import { describe, expect, it } from "vitest";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { breadPlace, breadRoute } from "../src/perfboard/bread";
import { checkBoard } from "../src/perfboard/check";
import { apart, heatedCaps, runsHot } from "../src/perfboard/heat";
import { boardNetlist } from "../src/perfboard/parts";
import { autoPlace } from "../src/perfboard/place";
import { routeRest } from "../src/perfboard/route";
import { boardHeat } from "../src/perfboard/stress";

/** 12 V into a 7805 with an electrolytic on each side, and a load of 10 Ω rated 5 W. */
function supply() {
  const b = new CircuitBuilder("7805");
  const v = b.add("vdc", 0, 100, { params: { V: "12" } });
  const c1 = b.add("electrolytic", 100, 100, { rot: 1, params: { C: "470u" } });
  const u = b.add("reg78", 200, 0);
  const c2 = b.add("electrolytic", 300, 100, { rot: 1, params: { C: "100u" } });
  const r = b.add("resistor", 400, 100, { rot: 1, params: { R: "10", prated: "5" } });
  const g = b.add("ground", 0, 300);
  b.wire([v, 0], [c1, 0]).wire([c1, 0], [u, 0]).wire([u, 1], [c2, 0]).wire([c2, 0], [r, 0]);
  b.wire([v, 1], [g, 0]).wire([c1, 1], [g, 0]).wire([u, 2], [g, 0]).wire([c2, 1], [g, 0]).wire([r, 1], [g, 0]);
  return structuredClone(b.c) as Circuit;
}

describe("heat on the board", () => {
  const c = supply();
  const nl = boardNetlist(c);
  it("knows the parts that get hot", () => {
    expect(nl.parts.filter(runsHot).map((p) => p.type).sort()).toEqual(["reg78", "resistor"]);
  });

  it("measures the gap between two bodies", () => {
    const box = (x: number, y: number) => ({ x1: x, y1: y, x2: x + 1, y2: y + 1 });
    expect(apart(box(0, 0), box(4, 0))).toBe(3);
    expect(apart(box(0, 0), box(4, 5))).toBe(5);
    expect(apart(box(0, 0), box(0.5, 0.5))).toBe(0);
  });

  it("keeps electrolytics away from them on a perfboard, still fully wired", () => {
    const b = autoPlace(nl, c);
    expect(heatedCaps(checkBoard(nl, b).placed, (p) => runsHot(p.part))).toEqual([]);
    expect(routeRest(nl, b).left).toBe(0);
  });

  it("does so on a breadboard as far as it can", () => {
    const b = breadPlace(nl);
    expect(breadRoute(nl, b).left).toBe(0);
    for (const x of heatedCaps(checkBoard(nl, b).placed, (p) => runsHot(p.part))) expect(x.gap).toBeGreaterThan(0.9);
  });

  it("warns when a part that sheds 1 W or more stands beside one, and names the numbers", () => {
    const b = autoPlace(nl, c);
    const key = (t: string) => nl.parts.find((p) => p.type === t)!.key;
    const at = b.places[key("reg78")];
    const near = { ...b, links: [], places: { ...b.places, [key("electrolytic")]: { x: at.x + 1, y: at.y + 3, rot: 0 as const } } };
    const u = c.parts.find((p) => p.type === "reg78")!;
    const says = (pAvg: number) => boardHeat(c, nl, near, checkBoard(nl, near), { parts: new Map([[u.id, { pAvg }]]), over: new Map(), from: "a test" } as never).warnings.map((w) => w.text).filter((t) => /electrolytic/.test(t));
    expect(says(3.5)[0]).toMatch(/turns 3\.5 W into heat right beside C1/);
    expect(says(0.4)).toEqual([]);
  });

  it("arranges every example with no electrolytic touching a hot part", () => {
    for (const e of EXAMPLES) {
      const x = e.build();
      const n = boardNetlist(x);
      if (!n.parts.some(runsHot)) continue;
      const close = heatedCaps(checkBoard(n, autoPlace(n, x)).placed, (p) => runsHot(p.part));
      expect(close.filter((q) => q.gap < 1.5).map((q) => `${e.id} ${q.hot.part.ref} ${q.cap.part.ref} ${q.gap}`)).toEqual([]);
    }
  });
});

describe("a resistor with no resistance", () => {
  const says = (R: string) => {
    const c = supply();
    c.parts.find((p) => p.type === "resistor")!.params.R = R;
    return generateNetlist(c).warnings.filter((w) => /plain wire/.test(w));
  };
  it("is pointed out, blank or 0, but not a name or a real value", () => {
    expect(says("")[0]).toMatch(/R1 has no resistance set/);
    expect(says("0 Ω")[0]).toMatch(/R1 has a resistance of 0/);
    for (const ok of ["1m", "{R}", "-5", "4k7"]) expect(says(ok)).toEqual([]);
  });
});

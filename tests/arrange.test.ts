import { describe, expect, it } from "vitest";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { extractNets } from "../src/model/nets";
import type { Circuit } from "../src/model/types";
import { arrange, itemsOf, type Arrangement } from "../src/store/arrange";

const where = (c: Circuit, ids: string[]) => ids.map((id) => c.parts.find((p) => p.id === id)!).map((p) => [p.x, p.y]);
const joined = (c: Circuit) => {
  const nets = new Map<string, string[]>();
  for (const [id, ns] of extractNets(c).pinNets) ns.forEach((n, i) => nets.set(n, [...(nets.get(n) ?? []), `${id}.${i}`]));
  return [...nets.values()].map((p) => p.sort().join()).sort();
};

function three() {
  const b = new CircuitBuilder("three");
  const r = [b.add("resistor", 0, 0), b.add("resistor", 110, 20), b.add("resistor", 300, 20)];
  b.wire([r[0], 1], [r[1], 0]).wire([r[1], 1], [r[2], 0]);
  b.add("ground", 330, 20);
  return { c: b.c, r };
}

describe("arranging parts", () => {
  it("lines up on the line most parts are on, and keeps the wires", () => {
    const { c, r } = three();
    const next = arrange(c, r, "row")!;
    expect(where(next, r)).toEqual([[0, 20], [110, 20], [300, 20]]);
    expect(joined(next)).toEqual(joined(c));
    // again changes nothing: no undo step
    expect(arrange(next, r, "row")).toBe(next);
  });

  it("spaces evenly between the first and the last", () => {
    const { c, r } = three();
    const next = arrange(c, r, "across")!;
    expect(where(next, r)).toEqual([[0, 0], [150, 20], [300, 20]]);
    expect(joined(next)).toEqual(joined(c));
  });

  it("leaves the same gap between equal parts, and room for their names", () => {
    const b = new CircuitBuilder("stack");
    const r = [0, 20, 40, 60, 80].map((y, k) => b.add("resistor", 30 * (k % 2), y));
    const ys = where(arrange(b.c, r, "down")!, r).map(([, y]) => y);
    expect(ys).toEqual([0, 50, 100, 150, 200]);
  });

  it("doesn't put parts on top of each other", () => {
    const b = new CircuitBuilder("stack");
    const r = [0, 50, 100].map((y) => b.add("resistor", 0, y));
    expect(where(arrange(b.c, r, "row")!, r)).toEqual([[0, 50], [80, 50], [160, 50]]);
  });

  it("leaves grounds and labels with what they mark, and moves a group as one", () => {
    const { c, r } = three();
    const ground = c.parts.find((p) => p.type === "ground")!.id;
    expect(itemsOf(c, [...r, ground])).toHaveLength(3);
    // the ground is on the pin of the last resistor, and goes along with it
    const next = arrange(c, [...r, ground], "column")!;
    const [last] = where(next, [r[2]]);
    expect(where(next, [ground])).toEqual([[last[0] + 30, last[1]]]);
    const grouped = { ...c, groups: [{ id: "g", parts: [r[0], r[1]], wires: [] }] };
    expect(itemsOf(grouped, r)).toHaveLength(2);
  });

  it("never changes a connection in the examples", { timeout: 120_000 }, () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let done = 0;
    let refused = 0;
    for (const ex of EXAMPLES) {
      const c = ex.build();
      const was = joined(c);
      for (const how of ["row", "column", "across", "down"] as Arrangement[]) {
        const near = c.parts[Math.floor(rnd() * c.parts.length)];
        const ids = [...c.parts].sort((a, b) => Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y)).slice(0, 2 + Math.floor(rnd() * 4)).map((p) => p.id);
        const next = arrange(c, ids, how);
        if (!next) refused++;
        else if (next !== c) {
          done++;
          expect(joined(next), `${ex.id} ${how}`).toEqual(was);
        }
      }
    }
    expect(done).toBeGreaterThan(40);
    expect(refused / (done + refused), `${refused} of ${done + refused} refused`).toBeLessThan(0.15);
  });
});

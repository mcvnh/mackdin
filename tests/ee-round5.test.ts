/** Findings of the electrical engineer's review of 2026-12-22 (round 5), each as a regression test. */
import { beforeAll, describe, expect, it } from "vitest";
import { partBox, routeWire } from "../src/editor/router";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import type { Circuit, Pt } from "../src/model/types";

// the store wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
let S: typeof import("../src/store/store");
beforeAll(async () => {
  S = await import("../src/store/store");
});

function drag(c: Circuit, id: string, d: Pt): Circuit {
  const out = structuredClone(c);
  const p = out.parts.find((x) => x.id === id)!;
  const before = new Map([[id, S.pinPositions(p)]]);
  p.x += d.x;
  p.y += d.y;
  S.reattachWires(out, before, new Set(), d);
  return out;
}

describe("EE-26: a message about an edit goes when the edit is undone", () => {
  it("undo clears it", () => {
    const st = () => S.useStore.getState();
    S.useStore.setState({ circuit: new CircuitBuilder("t").c, past: [], future: [], viewing: null });
    st().commit((d) => void (d.title = "joined"));
    st().showToast("Q1.C is now joined to V1.+. Undo to separate them.");
    st().undo();
    expect(st().toast).toBeNull();
  });
});

describe("EE-27: wires go round symbols when a part is moved", () => {
  const MARKERS = new Set(["note", "vprobe", "label", "port", "ground"]);
  /** the symbols each wire runs through, as "wire|part"; along an edge, or 4 units in, doesn't count */
  const through = (c: Circuit) =>
    c.wires.flatMap((w) =>
      c.parts.flatMap((p) => {
        if (MARKERS.has(p.type)) return [];
        const b = partBox(p);
        const hit = w.points.some((q, i) => {
          const a = w.points[i - 1];
          return i > 0 && Math.max(a.x, q.x) > b.x1 + 4 && Math.min(a.x, q.x) < b.x2 - 4 && Math.max(a.y, q.y) > b.y1 + 4 && Math.min(a.y, q.y) < b.y2 - 4;
        });
        return hit ? [{ key: `${w.id}|${p.id}`, w, p, b }] : [];
      }),
    );

  it("a source dragged up against its own wire gets the wire round it, not through it", () => {
    const c = EXAMPLES.find((e) => e.id === "rlc-bandpass")!.build();
    expect(through(c)).toEqual([]);
    expect(through(drag(c, c.parts.find((p) => p.name === "V1")!.id, { x: 0, y: -20 }))).toEqual([]);
  });

  it("over all examples, a rerouted wire keeps out of symbols wherever there is a way round", () => {
    const bad: string[] = [];
    for (const ex of EXAMPLES) {
      const c = ex.build();
      const before = new Set(through(c).map((t) => t.key));
      const old = new Map(c.wires.map((w) => [w.id, JSON.stringify(w.points)]));
      for (const p of c.parts)
        for (const n of [20, 40])
          for (const [x, y] of [[n, 0], [-n, 0], [0, n], [0, -n]]) {
            const out = drag(c, p.id, { x, y });
            for (const { key, w, p: over, b } of through(out)) {
              // it was there already, or the part was put on a wire that isn't its own
              if (before.has(key) || old.get(w.id) === JSON.stringify(w.points)) continue;
              const [from, to] = [w.points[0], w.points.at(-1)!];
              // the part was put over the wire's own end: no way round exists
              if ([from, to].some((e) => e.x > b.x1 && e.x < b.x2 && e.y > b.y1 && e.y < b.y2)) continue;
              if (routeWire(out, from, to, { ignoreWires: new Set([w.id]), aroundOnly: true })) bad.push(`${ex.id} ${p.name} ${x},${y} over ${over.name}`);
            }
          }
    }
    // 128 before the fix. The three left are branch wires whose joining point moved.
    expect(bad.length, bad.join("\n")).toBeLessThanOrEqual(3);
  }, 120_000);
});

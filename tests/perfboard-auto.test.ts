import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { LIMITS } from "../src/io/limits";
import { checkBoard } from "../src/perfboard/check";
import { boardNetlist } from "../src/perfboard/parts";
import { autoPlace } from "../src/perfboard/place";
import { routeRest } from "../src/perfboard/route";

describe("automatic layout of every example", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s", (_id, e) => {
    const c = e.build();
    const nl = boardNetlist(c);
    const b = autoPlace(nl, c);
    const placed = checkBoard(nl, b);
    const wrong = (k: typeof placed) => k.problems.filter((p) => p.kind !== "mains").map((p) => p.text);
    expect(wrong(placed)).toEqual([]);
    // only what is on the mains is left out
    for (const w of placed.waiting) expect([...w.pins.values()].some((p) => nl.mains.has(p.net))).toBe(true);
    const r = routeRest(nl, b);
    const done = checkBoard(nl, { ...b, links: r.links });
    expect(wrong(done)).toEqual([]);
    const open = done.missing.filter((m) => !nl.mains.has(m.net));
    expect(open).toHaveLength(r.left);
    for (const m of done.missing) if (nl.mains.has(m.net)) expect(done.netsAt.get(`${m.a.x},${m.a.y}`)).toContain(m.net);
    // examples of this size leave most of an account's space for one board to the circuit
    if (c.parts.length <= 25) expect(JSON.stringify({ ...b, links: r.links }).length).toBeLessThan(LIMITS.bytes / 3);
    // a small circuit is wired completely, and quickly enough to do it at once
    if (nl.parts.length <= 12) expect(r.left).toBe(0);
    // the same circuit, the same board
    expect(autoPlace(nl, c).places).toEqual(b.places);
  });
});

describe("route the rest", () => {
  it("keeps what the user drew, and goes round it", () => {
    const c = EXAMPLES.find((e) => e.id === "555-blinker")!.build();
    const nl = boardNetlist(c);
    const b = autoPlace(nl, c);
    // take three of its own traces as if they were drawn by hand, and route again from there
    const drawn = routeRest(nl, b).links.filter((l) => l.kind === "trace").slice(0, 3).map(({ auto: _, ...l }) => l);
    const r = routeRest(nl, { ...b, links: drawn });
    expect(r.links.filter((l) => !l.auto)).toEqual(drawn);
    const done = checkBoard(nl, { ...b, links: r.links });
    expect(done.problems).toEqual([]);
    expect(done.missing).toHaveLength(r.left);
    // nothing left to do: nothing changes
    expect(routeRest(nl, { ...b, links: r.links }).links).toEqual(r.links);
  });
});

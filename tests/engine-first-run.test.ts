import { expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";

// In a file of its own: it needs an engine that hasn't run anything yet.
it("a first run that fails is reported, and the next one works", async () => {
  // no node 0: ngspice can't solve it, and writes no results
  const bad = await runNetlist("floating\nV1 a b 1\nR1 c d 1k\nC1 e f 1u\n.op\n.end");
  expect(bad.ok).toBe(false);
  expect(bad.errors.length).toBeGreaterThan(0);
  const good = await runNetlist("divider\nV1 a 0 10\nR1 a b 1k\nR2 b 0 1k\n.op\n.end");
  expect(good.ok).toBe(true);
  expect(good.vectors.find((v) => v.name === "v(b)")?.re[0]).toBeCloseTo(5);
}, 10000);

import { expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

/** the count after each of `n` clock edges, from the nets that carry its bits or its one-of-many outputs */
async function counts(build: (b: NetBuilder) => void, n: number, T: number, read: (high: (net: string) => boolean) => number) {
  const b = new NetBuilder();
  b.part("vpulse", ["ck", "0"], { v1: "0", v2: "5", delay: `${T / 2}`, rise: "1u", fall: "1u", width: `${T / 2}`, period: `${T}` });
  build(b);
  b.c.analysis = { ...b.c.analysis, kind: "tran", tran: { step: `${T / 100}`, stop: `${(n + 1) * T}`, start: "0" } };
  const nl = generateNetlist(b.c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors).toEqual([]);
  const x = r.x!.re;
  expect(x.at(-1)).toBeCloseTo((n + 1) * T, 6);
  return Array.from({ length: n + 1 }, (_, k) => {
    const j = x.findIndex((t) => t >= (k + 0.3) * T);
    return read((net) => r.vectors.find((v) => v.name === `v(${net})`)!.re[j] > 2.5);
  });
}

// a slow clock makes the solver take long steps, and then a reset that undoes itself is hard to follow
const PERIODS = [1e-3, 0.5, 2];

it.each(PERIODS)("a 4017 counts to five with Q5 on its reset, clock period %d s", async (T) => {
  const q = Array.from({ length: 10 }, (_, k) => `q${k}`);
  const got = await counts((b) => void b.part("cd4017", ["ck", "0", "q5", ...q, "co"]), 11, T, (high) => q.findIndex(high));
  expect(got).toEqual([0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0, 1]);
});

it.each(PERIODS)("a binary counter counts to ten with an AND gate on its reset, clock period %d s", async (T) => {
  const q = ["q0", "q1", "q2", "q3"];
  const got = await counts(
    (b) => {
      b.part("counter4", ["ck", "", "rst", ...q, "co"]);
      b.part("and", ["q1", "q3", "rst"]);
    },
    12,
    T,
    (high) => q.reduce((s, net, k) => s + (high(net) ? 1 << k : 0), 0),
  );
  expect(got).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2]);
});

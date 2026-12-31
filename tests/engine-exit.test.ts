/** Mistakes on which ngspice ends itself, or waits for an answer: each is an error at once, that says where to look. */
import { describe, expect, it } from "vitest";
import { QuickSession } from "../src/board/quickSession";
import { runNetlist } from "../src/sim/engine";
import { LiveSession } from "../src/sim/liveSession";

const run = (line: string) => runNetlist(`* t\nV1 a 0 5\nR1 a 0 1k\n${line}\n.op\n.end`);
const MISTAKES: [string, RegExp][] = [
  ["B1 b 0 V=V(a)+\nR2 b 0 1k", /can't read the formula in “B1 b 0 V=V\(a\)\+”/],
  ["B1 b 0 V=foo(V(a))\nR2 b 0 1k", /no function called foo .*in “B1 b 0 V=foo/],
  ["R2 b 0 {(2}", /can't read the formula in “R2 b 0 \{\(2\}”/],
  ["R2 b 0 {foo(2)}", /no function called foo in “R2/],
  [".model DX D(Is=abc)\nD1 a 0 DX", /“abc” isn't defined in “.model DX/],
  [".param a={b} b={a}\nR2 b 0 {a}", /circle/],
  [".func f(x) {x*2}\nR2 b 0 {f(2,3)}", /different number of values/],
  [".subckt s a b\nR1 a b 1k", /\.subckt/],
  ["E2 c 0 POLY(1) a 0 0 2\nR9 c 0 1", /POLY/i],
];

describe("a mistake that ends ngspice", () => {
  it.each(MISTAKES)("%s", async (line, says) => {
    const t = performance.now();
    const r = await run(line);
    expect(r.ok).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(says);
    expect(r.errors[0]).not.toMatch(/exit\(1\)|YYparse|test\.cir/);
    expect(performance.now() - t).toBeLessThan(5000);
  });

  it.each([
    ["R2 b 0 abc", /can't read “R2 b 0 abc”: “abc” is neither a number nor a setting/],
    ["D1 a 0 NOPE", /can't read “D1 a 0 NOPE”: its model isn't defined/],
    ["V2 a 0 PULSE(", /can't read “V2 a 0 PULSE\(”/],
  ])("shows the line it can't read: %s", async (line, says) => {
    const r = await run(line);
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatch(says);
  });

  it.each([
    ["B1 b 0 V=V(a\nR2 b 0 1k", /bracket isn't closed in “B1 b 0 V=V\(a”/],
    ["B1 b 0 V=2*\n+ V(1\nR2 b 0 1k", /bracket isn't closed/],
    [`B1 b 0 V=${Array(20000).fill("V(a)").join("+")}\nR2 b 0 1k`, /./],
    ["B1 b 0 V=max(V(a),1,2)\nR2 b 0 1k", /each takes two/],
    ["R1 b 0 1k", /another part with that name/],
    [".step param x 1 2 3", /no such command/],
    ["S1 a 0 a 0 SX", /model isn't defined/],
    [".model MX NMOS\nD1 a 0 MX", /model isn't defined, or is of another kind/],
  ])("answers at once: %.60s", async (line, says) => {
    const r = await run(line);
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatch(says);
    expect((await run("R2 a 0 1k")).errors).toEqual([]);
  }, 20_000);

  it("leaves the next run a working simulator", async () => {
    await run("R2 b 0 {}");
    const r = await run("R2 a 0 1k");
    expect(r.errors).toEqual([]);
    expect(r.vectors.find((v) => v.name === "i(v1)")!.re[0]).toBeCloseTo(-0.01, 9);
  });

  it.each([["a live run", () => new LiveSession()], ["a board's run", () => new QuickSession()]] as const)("ends %s with the reason, and the next one starts", async (_, make) => {
    const s = make();
    const deck = (line: string) => `V1 a 0 5\nR1 a 0 1k\n${line}\n.tran 1u 1m\n.end`;
    await expect(s.open(deck("B1 b 0 V=V(a)+"), 1e-4)).rejects.toThrow(/can't read the formula in “B1 b 0/);
    await expect(s.open(deck("R2 b 0 {(2}"), 1e-4)).rejects.toThrow(/can't read the formula in “R2 b 0/);
    expect((await s.open(deck("R2 a 0 1k"), 1e-4)).points).toBeGreaterThan(1);
  });
});

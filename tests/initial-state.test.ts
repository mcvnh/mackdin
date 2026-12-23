import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { portsOf, registerComponent } from "../src/parts/user";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

/** Runs the circuit's own analysis; gives a reader for net voltages (the value at `t`, or the only one). */
async function run(c: Circuit) {
  const nl = generateNetlist(c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.errors, nl.text).toEqual([]);
  return (net: string, t = 0) => {
    const v = r.vectors.find((x) => x.name.toLowerCase() === `v(${net})`)!.re;
    const k = c.analysis.kind === "tran" ? r.x!.re.findIndex((x) => x >= t) : 0;
    return v[k];
  };
}
const tran = (c: Circuit, stop: string, step: string) => {
  c.analysis.kind = "tran";
  c.analysis.tran = { stop, step, start: "0" };
  return c;
};

describe("a capacitor's initial voltage", () => {
  it.each([
    ["capacitor", {}],
    ["electrolytic", { esr: "0.1" }],
    ["electrolytic", { esr: "0" }],
  ])("starts a transient run: %s %o discharges from 3 V", async (type, extra) => {
    const n = new NetBuilder();
    n.part("resistor", ["out", "0"], { R: "1k" });
    n.part(type, ["out", "0"], { C: "1u", ic: "3", ...extra });
    const v = await run(tran(n.c, "3m", "5u"));
    expect(v("out")).toBeCloseTo(3, 1);
    expect(v("out", 1e-3)).toBeCloseTo(3 / Math.E, 1);
  });

  it("0 V is a voltage too: the capacitor charges from empty, and without one it starts charged", async () => {
    const rc = (ic: string) => {
      const n = new NetBuilder();
      n.part("vdc", ["in", "0"], { V: "5" });
      n.part("resistor", ["in", "out"], { R: "1k" });
      n.part("capacitor", ["out", "0"], { C: "1u", ic });
      return tran(n.c, "3m", "5u");
    };
    const empty = await run(rc("0"));
    expect(empty("out")).toBeCloseTo(0, 1);
    expect(empty("out", 1e-3)).toBeCloseTo(5 * (1 - 1 / Math.E), 1);
    expect((await run(rc("")))("out")).toBeCloseTo(5, 3);
  });

  it("holds between two nets, neither of them ground", async () => {
    const n = new NetBuilder();
    n.part("vdc", ["in", "0"], { V: "5" });
    n.part("resistor", ["in", "a"], { R: "1k" });
    n.part("capacitor", ["a", "b"], { C: "1u", ic: "2" });
    n.part("resistor", ["b", "0"], { R: "1k" });
    const v = await run(tran(n.c, "2m", "5u"));
    expect(v("a") - v("b")).toBeCloseTo(2, 1);
  });

  it("leaves the operating point alone", async () => {
    const n = new NetBuilder();
    n.part("vdc", ["in", "0"], { V: "5" });
    n.part("resistor", ["in", "out"], { R: "1k" });
    n.part("capacitor", ["out", "0"], { C: "1u", ic: "2" });
    n.c.analysis.kind = "op";
    expect((await run(n.c))("out")).toBeCloseTo(5, 3);
  });

  it("works inside a component, set by the component's own setting, in transient runs only", async () => {
    const inner = new NetBuilder();
    inner.b.add("port", 0, 300, { params: { net: "p" } });
    inner.part("capacitor", ["p", "0"], { C: "1u", ic: "{V0}" });
    const type = registerComponent({ id: `ic${Date.now().toString(36)}`, rev: 1, name: "Charged", prefix: "U", description: "", ports: portsOf(inner.c).map(({ name, side }) => ({ name, side })), params: [{ key: "V0", default: "1" }], circuit: inner.c, updated: 1 });
    const n = new NetBuilder();
    n.part("resistor", ["out", "0"], { R: "1k" });
    n.part(type, ["out"], { V0: "4" });
    expect((await run(tran(n.c, "2m", "5u")))("out")).toBeCloseTo(4, 1);
    n.c.analysis.kind = "op";
    expect((await run(n.c))("out")).toBeCloseTo(0, 3);
  });
});

describe("an op-amp's input bias current", () => {
  /** how far 1 MΩ to ground at the + input of a follower moves */
  const shift = async (model: string) => {
    const n = new NetBuilder();
    n.part("vdc", ["vp", "0"], { V: "12" });
    n.part("vdc", ["0", "vn"], { V: "12" });
    n.part("resistor", ["in", "0"], { R: "1Meg" });
    n.part("opamp_ic", ["out", "in", "out", "vp", "vn"], { model });
    n.c.analysis.kind = "op";
    return (await run(n.c))("in");
  };
  // PNP inputs: https://www.ti.com/lit/gpn/lm358-n, "the direction of the input current is out of the IC"
  it.each(["LM358", "LM324"])("flows out of a %s, so the input rises", async (m) => expect(await shift(m)).toBeCloseTo(0.045, 3));
  it("flows into an LM741, so the input falls", async () => expect(await shift("LM741")).toBeCloseTo(-0.08, 3));
});

describe("headings that hold a time", () => {
  it("aren't set in capitals: µs would read MS", () => {
    const rule = /\.kv dt\.kv-head \{([^}]*)\}/.exec(readFileSync("src/styles.css", "utf8"))![1];
    expect(rule).not.toMatch(/uppercase/);
  });
});

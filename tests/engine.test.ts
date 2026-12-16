import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { generateNetlist } from "../src/model/netlist";
import { EXAMPLES, CircuitBuilder } from "../src/io/examples";
import { PARTS, defaultParams } from "../src/parts/library";

const vec = (r: Awaited<ReturnType<typeof runNetlist>>, name: string) => {
  const v = r.vectors.find((x) => x.name === name);
  if (!v) throw new Error(`missing ${name} in ${r.vectors.map((x) => x.name).join(", ")}`);
  return v;
};

describe("ngspice engine", () => {
  it("voltage divider .op", async () => {
    const r = await runNetlist("div\nV1 a 0 10\nR1 a b 1k\nR2 b 0 3k\n.op\n.end");
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("op");
    expect(vec(r, "v(b)").re[0]).toBeCloseTo(7.5, 6);
  });

  it("RC step reaches 63.2% at t = tau", async () => {
    const r = await runNetlist("rc\nV1 in 0 PULSE(0 1 0 1n 1n 1 2)\nR1 in out 1k\nC1 out 0 1u\n.tran 1u 5m\n.end");
    expect(r.kind).toBe("tran");
    const t = r.x!.re;
    const v = vec(r, "v(out)").re;
    const i = t.findIndex((x) => x >= 1e-3);
    expect(v[i]).toBeCloseTo(1 - Math.exp(-1), 2);
  });

  it("RC low-pass is -3 dB at 1/(2*pi*RC)", async () => {
    const r = await runNetlist("ac\nV1 in 0 DC 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n.ac lin 1 159.155 159.155\n.end");
    expect(r.kind).toBe("ac");
    const o = vec(r, "v(out)");
    const mag = Math.hypot(o.re[0], o.im![0]);
    expect(20 * Math.log10(mag)).toBeCloseTo(-3.01, 1);
  });

  it("reports parse errors instead of stale results", async () => {
    const r = await runNetlist("bad\nV1 a 0 1\nQ1 a a 0 NOPE\n.op\n.end");
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(/model/i);
  });

  it("simulates every part type", async () => {
    // each part between node "a" (driven by 1 V through 1k) and ground
    for (const d of PARTS) {
      if (!d.spice || d.type === "ground") continue;
      const b = new CircuitBuilder(d.type);
      b.add(d.type, 0, 0, { params: defaultParams(d) });
      const nl = generateNetlist(b.c, { analysis: "none" });
      const elementLines = nl.text.split("\n").slice(1, -1);
      const nets = new Set(elementLines.join(" ").match(/\bN\d{3}\b/g));
      const bias = [...nets].map((n, i) => `Rbias${i} ${n} 0 1k\nVbias${i} ${n}_s 0 1\nRbias_s${i} ${n}_s ${n} 1k`).join("\n");
      const r = await runNetlist(`${d.type}\n${elementLines.join("\n")}\n${bias}\n.op\n.end`);
      expect(r.errors, `${d.type}: ${r.errors.join("; ")}`).toEqual([]);
      expect(r.ok, d.type).toBe(true);
    }
  });

  it.each(EXAMPLES.map((e) => [e.id, e] as const))("example %s simulates", async (_id, ex) => {
    const c = ex.build();
    const nl = generateNetlist(c);
    const r = await runNetlist(nl.text);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.kind).toBe(c.analysis.kind);
    for (const p of nl.probes) expect(r.vectors.some((v) => v.name === p.vector), p.vector).toBe(true);
    if (ex.id === "opamp-inverting") {
      const out = vec(r, nl.probes.find((p) => p.label === "out")!.vector).re;
      expect(Math.max(...out)).toBeCloseTo(2, 1);
    }
    if (ex.id === "cmos-inverter") {
      const out = vec(r, nl.probes.find((p) => p.label === "out")!.vector).re;
      expect(out[0]).toBeGreaterThan(4.9);
      expect(out.at(-1)!).toBeLessThan(0.1);
    }
    if (ex.id === "led-switch") {
      const cur = Math.abs(vec(r, [...nl.currents.values()].find((v) => v.includes("@d"))!).re[0]);
      expect(cur).toBeGreaterThan(10e-3);
      expect(cur).toBeLessThan(20e-3);
    }
  });
});

describe("lamps and fuse example", () => {
  it("draws 0.83 A with the switch open and 1.25 A with it closed", async () => {
    const { fusesToBlow } = await import("../src/model/fuse");
    const c = EXAMPLES.find((e) => e.id === "lamps-fuse")!.build();
    const fuseCurrent = async () => {
      const nl = generateNetlist(c, { analysis: "op", saveCurrents: true });
      const r = await runNetlist(nl.text);
      const id = c.parts.find((p) => p.type === "fuse")!.id;
      const i = r.vectors.find((v) => v.name === nl.currents.get(id))!.re[0];
      return { i: Math.abs(i), blow: fusesToBlow(c.parts, { [id]: i }) };
    };
    const open = await fuseCurrent();
    expect(open.i).toBeCloseTo(10 / 12, 2);
    expect(open.blow).toEqual([]);
    c.parts.find((p) => p.type === "switch")!.params.state = "closed";
    const closed = await fuseCurrent();
    expect(closed.i).toBeCloseTo(15 / 12, 2);
    expect(closed.blow.length).toBe(1);
  });
});

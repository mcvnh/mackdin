import { describe, expect, it } from "vitest";
import { runTool, tidy, validateInput, describeCircuit, TOOLS, type ToolEnv } from "../src/ai/tools";
import { emptyCircuit, type Circuit } from "../src/model/types";
import { extractNets } from "../src/model/nets";
import { runNetlist } from "../src/sim/engine";
import { EXAMPLES } from "../src/io/examples";
import { useComponents } from "../src/io/components";
import type { ComponentDef } from "../src/model/types";

function env(start: Circuit = emptyCircuit()) {
  let c = start;
  const e: ToolEnv & { c(): Circuit } = {
    circuit: () => c,
    update: (n) => (c = n),
    simulate: (nl) => runNetlist(nl),
    c: () => c,
  };
  return e;
}

async function call(e: ToolEnv, name: string, input: Record<string, unknown> = {}) {
  const r = await runTool(name, input, e);
  if (r.isError) throw new Error(`${name} failed: ${r.content}`);
  return r.content;
}

/** Pins of real parts grouped by net, as sorted "R1.1" lists (ground net named GND). */
function groups(c: Circuit) {
  const nets = extractNets(c);
  const m = new Map<string, string[]>();
  for (const p of c.parts) {
    if (p.type === "ground") continue;
    (nets.pinNets.get(p.id) ?? []).forEach((n, i) => {
      const k = n === "0" ? "GND" : n;
      m.set(k, [...(m.get(k) ?? []), `${p.name}.${i + 1}`]);
    });
  }
  return [...m.entries()].map(([k, v]) => (k === "GND" ? `GND:${v.sort().join(",")}` : v.sort().join(","))).sort();
}

async function buildDivider(e: ToolEnv) {
  await call(e, "new_circuit", { title: "Divider" });
  await call(e, "add_part", { type: "vdc", params: { V: "10" } });
  await call(e, "add_part", { type: "resistor", params: { R: "1k" } });
  await call(e, "add_part", { type: "resistor", params: { R: "1k" } });
  await call(e, "add_part", { type: "vprobe", name: "out" });
  await call(e, "connect", { from: "V1.+", to: "R1.1" });
  await call(e, "connect", { from: "R1.2", to: "R2.1" });
  await call(e, "connect", { from: "R2.2", to: "GND" });
  await call(e, "connect", { from: "V1.-", to: "gnd" });
  await call(e, "connect", { from: "out.tip", to: "R2.1" });
}

describe("AI tools", () => {
  it("builds a voltage divider from parts and connections, and simulates it", async () => {
    const e = env();
    await buildDivider(e);
    expect(groups(e.c())).toEqual(["GND:R2.2,V1.2", "R1.1,V1.1", "R1.2,R2.1,out.1"].sort());
    await call(e, "set_analysis", { kind: "op" });
    const sim = await call(e, "run_simulation");
    expect(sim).toMatch(/out \(probe, v\(\w+\)\) = 5(\.00)? V/i);
  });

  it("describes the circuit with nets and unconnected pins", async () => {
    const e = env();
    await call(e, "add_part", { type: "resistor" });
    await call(e, "add_part", { type: "capacitor" });
    await call(e, "connect", { from: "R1.2", to: "C1.1" });
    const d = describeCircuit(e.c());
    expect(d).toMatch(/R1: resistor R=1k/);
    expect(d).toMatch(/Unconnected pins: .*R1\.1/);
    expect(d).toMatch(/Unconnected pins: .*C1\.2/);
  });

  it("gives the model useful errors for unknown parts, pins and parameters", async () => {
    const e = env();
    await call(e, "add_part", { type: "resistor" });
    expect((await runTool("add_part", { type: "flux_capacitor" }, e)).content).toMatch(/Unknown part type/);
    expect((await runTool("connect", { from: "R1.9", to: "GND" }, e)).content).toMatch(/has no pin "9".*1 \(1\)/);
    expect((await runTool("connect", { from: "X1.1", to: "GND" }, e)).content).toMatch(/No part named "X1"/);
    expect((await runTool("set_params", { part: "R1", params: { Q: "1" } }, e)).content).toMatch(/no parameter "Q"/);
    expect((await runTool("add_part", { type: "diode", params: { model: "nope" } }, e)).content).toMatch(/must be one of/);
    expect((await runTool("add_part", { type: "resistor", name: "R1" }, e)).content).toMatch(/already exists/);
    expect(e.c().parts).toHaveLength(1);
  });

  it("validates tool arguments against the schema", () => {
    expect(validateInput("connect", { from: "R1.1" })).toMatch(/Missing required argument "to"/);
    expect(validateInput("connect", { from: "R1.1", to: 3 })).toMatch(/must be a string/);
    expect(validateInput("add_part", { type: "resistor", rotation: 45 })).toMatch(/one of 0, 90, 180, 270/);
    expect(validateInput("add_part", { type: "resistor", params: { R: 5 } })).toMatch(/string values/);
    expect(validateInput("add_part", { type: "resistor", colour: "red" })).toMatch(/Unknown argument/);
    expect(validateInput("nope", {})).toMatch(/Unknown tool/);
    expect(validateInput("get_circuit", [])).toMatch(/JSON object/);
    for (const t of TOOLS) expect(t.input_schema.additionalProperties).toBe(false);
  });

  it("matches pin names loosely: minus signs, case and the overline in Q̅", async () => {
    const e = env();
    await call(e, "add_part", { type: "dff" });
    await call(e, "add_part", { type: "vdc" });
    await call(e, "connect", { from: "V1.-", to: "GND" });
    await call(e, "connect", { from: "U1.qbar", to: "U1.d" });
    expect(groups(e.c())).toContain("U1.1,U1.4");
  });

  it("disconnects, renames and removes", async () => {
    const e = env();
    await buildDivider(e);
    await call(e, "disconnect", { pin: "R1.1" });
    expect(groups(e.c()).some((g) => g.includes("R1.1") && g.includes("V1.1"))).toBe(false);
    await call(e, "set_params", { part: "R2", params: { R: "2k" }, name: "RL" });
    expect(e.c().parts.find((p) => p.name === "RL")?.params.R).toBe("2k");
    await call(e, "remove_part", { part: "RL" });
    expect(e.c().parts.some((p) => p.name === "RL")).toBe(false);
  });

  it("an RC low-pass built by the tools has its -3 dB point near 159 Hz", async () => {
    const e = env();
    await call(e, "new_circuit", { title: "RC" });
    await call(e, "add_part", { type: "vsin", params: { ac: "1" } });
    await call(e, "add_part", { type: "resistor", params: { R: "1k" } });
    await call(e, "add_part", { type: "capacitor", params: { C: "1u" } });
    await call(e, "add_part", { type: "vprobe", name: "out" });
    await call(e, "connect", { from: "V1.+", to: "R1.1" });
    await call(e, "connect", { from: "R1.2", to: "C1.1" });
    await call(e, "connect", { from: "C1.2", to: "GND" });
    await call(e, "connect", { from: "V1.-", to: "GND" });
    await call(e, "connect", { from: "out.tip", to: "C1.1" });
    await call(e, "set_analysis", { kind: "ac", sweep: "dec", points: "50", fstart: "1", fstop: "100k" });
    const sim = await call(e, "run_simulation");
    const m = /out \(probe.*-3 dB above ([\d.]+) Hz/i.exec(sim);
    expect(m, sim).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThan(140);
    expect(Number(m![1])).toBeLessThan(180);
  });

  it("works out noise, and says what makes it", async () => {
    const e = env();
    await call(e, "add_part", { type: "vsin", name: "V1", params: { ac: "1" } });
    await call(e, "add_part", { type: "resistor", name: "R1", params: { R: "1k" } });
    await call(e, "add_part", { type: "capacitor", name: "C1", params: { C: "1n" } });
    await call(e, "add_part", { type: "vprobe", name: "out" });
    await call(e, "connect", { from: "V1.+", to: "R1.1" });
    await call(e, "connect", { from: "R1.2", to: "C1.1" });
    await call(e, "connect", { from: "C1.2", to: "GND" });
    await call(e, "connect", { from: "V1.-", to: "GND" });
    await call(e, "connect", { from: "out.tip", to: "C1.1" });
    const early = await runTool("run_noise", {}, e);
    expect([early.isError, early.content]).toEqual([true, expect.stringContaining("set_analysis")]);
    await call(e, "set_analysis", { kind: "ac", sweep: "dec", points: "50", fstart: "1", fstop: "1G" });
    const text = await call(e, "run_noise", { output: "out", source: "V1" });
    // kT/C: 2.04 µV for 1 nF at 27 °C, whatever R is; 4.07 nV/√Hz for 1 kΩ
    expect(text).toMatch(/Noise at out.* 2\.0[34]\d* µV RMS/);
    expect(text).toMatch(/4\.07\d* nV\/√Hz at the output, 4\.07\d* nV\/√Hz referred to V1/);
    expect(text).toContain("R1 100.0 %");
    expect((await runTool("run_noise", { output: "nowhere" }, e)).content).toContain("Did you mean out?");
  });

  it("run_simulation starts a balanced oscillator, as the Run button does", async () => {
    const e = env();
    e.update(EXAMPLES.find((x) => x.id === "function-generator")!.build());
    const sim = await call(e, "run_simulation");
    expect(sim).toContain("started exactly balanced");
    expect(sim).toMatch(/square \(probe/);
  });

  it("tidy_layout keeps every connection and leaves no overlapping parts", async () => {
    const e = env();
    await buildDivider(e);
    const before = groups(e.c());
    await call(e, "tidy_layout");
    expect(groups(e.c())).toEqual(before);
    await call(e, "set_analysis", { kind: "op" });
    const sim = await call(e, "run_simulation");
    expect(sim).toMatch(/out \(probe, v\(\w+\)\) = 5(\.00)? V/i);
  });

  it("tidy never changes connections on any bundled example (it keeps the old layout if it can't)", () => {
    let tidied = 0;
    for (const ex of EXAMPLES) {
      const c = ex.build();
      const t = tidy(c);
      expect(groups(t), ex.title).toEqual(groups(c));
      if (t !== c) tidied++;
    }
    // most small and medium circuits should lay out cleanly
    expect(tidied).toBeGreaterThan(EXAMPLES.length / 3);
  });

  it("builds a common-emitter amplifier (a busier board), tidies it, and it amplifies", async () => {
    const e = env();
    await call(e, "new_circuit", { title: "CE amp" });
    const parts: [string, Record<string, string>, string?][] = [
      ["vdc", { V: "12" }, "VCC"],
      ["vsin", { amp: "10m", freq: "1k" }, "VIN"],
      ["resistor", { R: "47k" }, "RB1"],
      ["resistor", { R: "10k" }, "RB2"],
      ["resistor", { R: "4.7k" }, "RC"],
      ["resistor", { R: "1k" }, "RE"],
      ["capacitor", { C: "10u" }, "CIN"],
      ["capacitor", { C: "10u" }, "COUT"],
      ["capacitor", { C: "100u" }, "CE"],
      ["resistor", { R: "100k" }, "RL"],
      ["npn", {}, "Q1"],
    ];
    for (const [type, params, name] of parts) await call(e, "add_part", { type, params, name });
    await call(e, "add_part", { type: "vprobe", name: "vout" });
    const wires: [string, string][] = [
      ["VCC.+", "RB1.1"], ["VCC.+", "RC.1"], ["VCC.-", "GND"],
      ["RB1.2", "Q1.B"], ["RB2.1", "Q1.B"], ["RB2.2", "GND"],
      ["RC.2", "Q1.C"], ["Q1.E", "RE.1"], ["RE.2", "GND"], ["CE.1", "Q1.E"], ["CE.2", "GND"],
      ["VIN.+", "CIN.1"], ["CIN.2", "Q1.B"], ["VIN.-", "GND"],
      ["Q1.C", "COUT.1"], ["COUT.2", "RL.1"], ["RL.2", "GND"], ["vout.tip", "RL.1"],
    ];
    for (const [a, b] of wires) await call(e, "connect", { from: a, to: b });
    const before = groups(e.c());
    await call(e, "tidy_layout");
    expect(groups(e.c())).toEqual(before);
    await call(e, "set_analysis", { kind: "tran", step: "5u", stop: "5m" });
    const sim = await call(e, "run_simulation");
    const m = /vout \(probe[^:]*: [^,]+, (-?[\d.]+) (m?)V, (-?[\d.]+) (m?)V/.exec(sim);
    expect(m, sim).not.toBeNull();
    const v = (n: string, u: string) => Number(n) * (u === "m" ? 1e-3 : 1);
    // a 20 mV peak-to-peak input comes out much larger
    expect(v(m![3], m![4]) - v(m![1], m![2])).toBeGreaterThan(0.3);
  });

  it("finds the user's components and builds with them", async () => {
    const amp: ComponentDef = {
      id: "aitest", rev: 2, name: "Gain stage", prefix: "A", description: "Multiplies its input by G.",
      ports: [{ name: "in", side: "left", node: "i" }, { name: "out", side: "right", node: "o" }],
      params: [{ key: "G", default: "2" }],
      circuit: emptyCircuit(), spice: ".subckt gain i o params: G=2\nRin i 0 1Meg\nE1 o 0 i 0 {G}\n.ends gain", updated: 1,
    };
    useComponents.setState({ list: [amp] });
    const { registerComponent } = await import("../src/parts/user");
    registerComponent(amp);
    const e = env();
    expect(await call(e, "list_components")).toMatch(/user:aitest:2: Gain stage\. Multiplies its input by G\. Pins: in, out\. Params: G=2\./);
    await call(e, "new_circuit", { title: "Uses gain" });
    await call(e, "add_part", { type: "vdc", params: { V: "1.5" } });
    await call(e, "add_part", { type: "user:aitest:2", params: { G: "{gain}" } });
    await call(e, "add_part", { type: "vprobe", name: "out" });
    await call(e, "connect", { from: "V1.+", to: "A1.in" });
    await call(e, "connect", { from: "V1.-", to: "GND" });
    await call(e, "connect", { from: "out.tip", to: "A1.out" });
    await call(e, "set_analysis", { kind: "op", directives: ".param gain=4" });
    expect(describeCircuit(e.c())).toContain(`the user's component "Gain stage"`);
    expect(await call(e, "run_simulation")).toMatch(/out \(probe, v\(\w+\)\) = 6(\.00)? V/i);
    expect((await runTool("set_analysis", { kind: "op", directives: ".control\nquit\n.endc" }, e)).isError).toBe(true);
    expect((await runTool("add_part", { type: "user:nope:1" }, e)).content).toMatch(/list_components/);
    useComponents.setState({ list: [] });
  });
});

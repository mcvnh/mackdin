import { describe, expect, it } from "vitest";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { footprintOf, kicadNetlist, W_CUSTOM_FP, W_IDEAL, W_MAINS, W_PICK, W_SMD_ONLY } from "../src/model/kicad";
import type { Circuit, ComponentDef } from "../src/model/types";
import { componentType, registerComponent } from "../src/parts/user";

/** net name -> sorted "REF.pad" nodes */
function nets(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  let cur = "";
  for (const line of text.split("\n")) {
    const n = /\(net \(code "\d+"\) \(name "([^"]*)"\)/.exec(line);
    if (n) cur = n[1];
    const m = /\(node \(ref "([^"]+)"\) \(pin "([^"]+)"\)/.exec(line);
    if (m) (out[cur] ??= []).push(`${m[1]}.${m[2]}`);
  }
  for (const k in out) out[k].sort();
  return out;
}

const footprint = (text: string, ref: string) => new RegExp(`\\(comp \\(ref "${ref}"\\)\\s*\\(value "([^"]*)"\\)\\s*\\(footprint "([^"]*)"\\)`).exec(text)?.slice(1);

/** a balanced S-expression: every bracket outside strings closes */
function balanced(text: string): boolean {
  let depth = 0;
  let str = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (str) {
      if (ch === "\\") i++;
      else if (ch === '"') str = false;
    } else if (ch === '"') str = true;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) return false;
  }
  return depth === 0 && !str;
}

describe("KiCad netlist export", () => {
  it("places parts with footprints and pads numbered as the package wires them", () => {
    // 9 V supply -> R1 -> LED (A, K) -> ground, with an NPN across the LED
    const b = new CircuitBuilder("LED driver");
    const v = b.add("vdc", 0, 100, { params: { V: "9" } });
    const r = b.add("resistor", 100, 40, { params: { R: "470" } });
    const d = b.add("led", 200, 100, { rot: 1 });
    const q = b.add("npn", 300, 100);
    const g = b.add("ground", 0, 200);
    b.wire([v, 0], [r, 0]);
    b.wire([r, 1], [d, 0]);
    b.wire([d, 1], [g, 0]);
    b.wire([v, 1], [g, 0]);
    b.wire([q, 0], [d, 0]);
    b.wire([q, 2], [g, 0]);
    const res = kicadNetlist(b.c, { date: new Date(0) });
    expect(balanced(res.text)).toBe(true);
    expect(res.text).toContain('(export (version "E")');
    expect(res.parts).toBe(4);

    expect(footprint(res.text, "R1")).toEqual(["470", "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal"]);
    expect(footprint(res.text, "V1")?.[1]).toBe("Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical");
    expect(footprint(res.text, "Q1")).toEqual(["2N3904", "Package_TO_SOT_THT:TO-92_Inline"]);

    const n = nets(res.text);
    // LED: pad 1 is the cathode (to ground), pad 2 the anode; 2N3904 is E-B-C: collector is pad 3
    expect(n.GND).toEqual(["D1.1", "Q1.1", "V1.2"]);
    expect(Object.values(n)).toContainEqual(["D1.2", "Q1.3", "R1.2"]);
    expect(Object.values(n)).toContainEqual(["R1.1", "V1.1"]);
    // the base is on a net of its own
    expect(Object.values(n)).toContainEqual(["Q1.2"]);
  });

  it("names nets after labels and keeps pins of a DIP-8 in package order", () => {
    const b = new CircuitBuilder("555");
    const u = b.add("ne555", 200, 100);
    const lab = b.add("label", 400, 0, { params: { net: "OUT" } });
    b.wire([u, 2], [lab, 0]);
    const res = kicadNetlist(b.c);
    expect(footprint(res.text, "U1")).toEqual(["NE555", "Package_DIP:DIP-8_W7.62mm"]);
    expect(nets(res.text)["/OUT"]).toEqual(["U1.3"]);
  });

  it("replaces a series meter with a connection and leaves probes out", () => {
    const b = new CircuitBuilder("meter");
    const r1 = b.add("resistor", 0, 0);
    const a = b.add("ammeter", 150, 0);
    const r2 = b.add("resistor", 300, 0);
    const p = b.add("vprobe", 100, -60);
    b.wire([r1, 1], [a, 0]);
    b.wire([a, 1], [r2, 0]);
    b.wire([p, 0], [r1, 1]);
    const res = kicadNetlist(b.c);
    expect(res.parts).toBe(2);
    expect(Object.values(nets(res.text))).toContainEqual(["R1.2", "R2.1"]);
    expect(res.omitted.length).toBe(2);
    expect(res.warnings).toEqual([]);
  });

  it("warns about ideal blocks, mains and parts without a standard footprint", () => {
    const b = new CircuitBuilder("warn");
    b.add("vcvs", 0, 0);
    b.add("mains", 200, 0);
    b.add("relay", 400, 0);
    const res = kicadNetlist(b.c);
    const msgs = res.warnings.join("\n");
    expect(msgs).toContain(W_IDEAL);
    expect(msgs).toContain(W_MAINS);
    expect(msgs).toContain(W_PICK);
    expect(footprint(res.text, "K1")?.[1] ?? footprint(res.text, "R1")?.[1]).toMatch(/PinHeader_1x05/);
  });

  it("flattens a user component into its inside parts", () => {
    const ib = new CircuitBuilder("Divider");
    const pin = ib.add("port", 80, 100, { rot: 2, params: { net: "in" } });
    const r1 = ib.add("resistor", 150, 100, { params: { R: "{R}" } });
    const r2 = ib.add("resistor", 260, 140, { rot: 1, params: { R: "{R}" } });
    const out = ib.add("port", 320, 100, { params: { net: "out" } });
    const g = ib.add("ground", 260, 200);
    ib.wire([pin, 0], [r1, 0]);
    ib.wire([r1, 1], [r2, 0]);
    ib.wire([r2, 0], [out, 0]);
    ib.wire([r2, 1], [g, 0]);
    const def: ComponentDef = {
      id: "kicadtest",
      rev: 1,
      name: "Divider",
      prefix: "U",
      description: "",
      ports: [
        { name: "in", side: "left" },
        { name: "out", side: "right" },
      ],
      params: [{ key: "R", default: "1k" }],
      circuit: ib.c,
      updated: 1,
    };
    registerComponent(def);
    const b = new CircuitBuilder("Uses it");
    const v = b.add("vdc", 60, 160);
    const u = b.add(componentType(def), 220, 140, { params: { R: "4.7k" } });
    const lab = b.add("label", 400, 100, { params: { net: "mid" } });
    const gg = b.add("ground", 60, 260);
    b.wire([v, 0], [u, 0]);
    b.wire([u, 1], [lab, 0]);
    b.wire([v, 1], [gg, 0]);
    const c: Circuit = { ...b.c, components: { [componentType(def)]: def } };
    const res = kicadNetlist(c);
    expect(footprint(res.text, "U1_R1")?.[0]).toBe("4.7k");
    const n = nets(res.text);
    expect(n["/mid"]).toEqual(["U1_R1.2", "U1_R2.1"]);
    // the inside's ground is the board's ground
    expect(n.GND).toEqual(["U1_R2.2", "V1.2"]);
  });

  it("exports every example as a well-formed netlist", () => {
    for (const e of EXAMPLES) {
      const res = kicadNetlist(e.build());
      expect(balanced(res.text), e.title).toBe(true);
      const refs = [...res.text.matchAll(/\(comp \(ref "([^"]+)"\)/g)].map((m) => m[1].toUpperCase());
      expect(new Set(refs).size, e.title).toBe(refs.length);
    }
  });
});

describe("footprints and BOM", () => {
  it("SMD mode, a part's own footprint, and a grouped BOM", async () => {
    const { CircuitBuilder } = await import("../src/io/examples");
    const { kicadNetlist, bomCsv, PCB_FP, PCB_MPN } = await import("../src/model/kicad");
    const b = new CircuitBuilder("bom");
    const r1 = b.add("resistor", 0, 0, { params: { R: "10k" } });
    b.add("resistor", 0, 100, { params: { R: "10k" } });
    const q = b.add("npn", 200, 0);
    const smd = kicadNetlist(b.c, { mount: "smd" });
    expect(smd.table.find((t) => t.ref === "R1")!.footprint).toBe("Resistor_SMD:R_0805_2012Metric");
    expect(smd.text).toMatch(/\(ref "Q1"\)[\s\S]*SOT-23/);
    const p = b.c.parts.find((x) => x.id === r1)!;
    p.params[PCB_FP] = "Resistor_SMD:R_0603_1608Metric";
    p.params[PCB_MPN] = "RC0603";
    const res = kicadNetlist(b.c, { mount: "smd" });
    expect(res.table.find((t) => t.ref === "R1")!.footprint).toBe("Resistor_SMD:R_0603_1608Metric");
    expect(b.c.parts.find((x) => x.id === q)).toBeTruthy();
    const bom = bomCsv(kicadNetlist(b.c).table).trim().split("\n");
    expect(bom[0]).toBe("Reference,Value,Footprint,Quantity,Tolerance,Voltage,Power,MPN");
    expect(bom).toContain("R1,10 kΩ,R_0603_1608Metric,1,1%,,0.25 W,RC0603");
    expect(bom.some((l) => l.startsWith("R2,10 kΩ,R_Axial"))).toBe(true);
  });

  it("sizes parts from the simulation, packs dual op-amps and asks for heatsinks", () => {
    const b = new CircuitBuilder("sized");
    const r1 = b.add("resistor", 0, 0, { params: { R: "10" } });
    const reg = b.add("reg78", 100, 0);
    const c1 = b.add("electrolytic", 200, 0, { params: { C: "2200u", vrated: "35" } });
    const u1 = b.add("opamp_ic", 0, 200, { params: { model: "TL072" } });
    const u2 = b.add("opamp_ic", 200, 200, { params: { model: "TL072" } });
    b.wire([u1, 3], [u2, 3]).wire([u1, 4], [u2, 4]);
    const stress = new Map([
      [r1, { pAvg: 0.7 }],
      [reg, { pAvg: 4.5 }],
      [c1, { vMax: 20 }],
    ]);
    const res = kicadNetlist(b.c, { stress });
    const row = (ref: string) => res.table.find((t) => t.ref === ref)!;
    expect(row("R1").footprint).toMatch(/DIN0617/);
    expect(row("R1").power).toBe("2 W");
    expect(row("C1").footprint).toMatch(/CP_Radial_D16\.0mm/);
    expect(row("C1").value).toBe("2200 µF");
    expect(row("C1").voltage).toBe("35 V");
    expect(res.warnings.some((w) => /U1 dissipates 4\.5.*heatsink of \d+\.\d °C\/W/.test(w) || /dissipates 4\.5/.test(w))).toBe(true);
    // both TL072s on the same supplies: one package, unit B on pads 5, 6, 7
    const ops = res.table.filter((t) => t.value === "TL072");
    expect(ops).toHaveLength(1);
    expect(res.text).toMatch(/\(pin "7"\) \(pinfunction "out"\)/);
    expect(res.warnings.some((w) => /share one dual TL072/.test(w))).toBe(true);
  });

  it("gives each op-amp model its own package and pads", () => {
    const spec = (model: string, mount: "tht" | "smd", fp = "") => {
      const b = new CircuitBuilder("op");
      const id = b.add("opamp_ic", 0, 0, { params: { model, pcb_fp: fp } });
      const s = footprintOf(b.c.parts.find((p) => p.id === id)!, mount)!;
      return { fp: s.fp.split(":")[1].split("_")[0], pads: s.pads!.join(" "), warn: s.warn };
    };
    // pads for −, +, out, V+, V−
    expect(spec("LM741", "tht")).toEqual({ fp: "DIP-8", pads: "2 3 6 7 4", warn: undefined });
    expect(spec("LM358", "tht")).toEqual({ fp: "DIP-8", pads: "2 3 1 8 4", warn: undefined });
    expect(spec("TL072", "smd")).toEqual({ fp: "SOIC-8", pads: "2 3 1 8 4", warn: undefined });
    expect(spec("LM324", "tht")).toEqual({ fp: "DIP-14", pads: "2 3 1 4 11", warn: undefined });
    expect(spec("LM324", "smd")).toEqual({ fp: "SOIC-14", pads: "2 3 1 4 11", warn: undefined });
    for (const m of ["OPA333", "OPA356"]) {
      expect(spec(m, "smd")).toEqual({ fp: "SOIC-8", pads: "2 3 6 7 4", warn: undefined });
      expect(spec(m, "smd", "Package_TO_SOT_SMD:SOT-23-5")).toEqual({ fp: "SOT-23-5", pads: "4 3 1 5 2", warn: undefined });
    }
    expect(spec("AD8605", "smd")).toEqual({ fp: "SOT-23-5", pads: "4 3 1 5 2", warn: undefined });
    // no through-hole version exists, and a package it isn't made in needs a check
    expect(spec("AD8605", "tht")).toMatchObject({ fp: "SOT-23-5", warn: W_SMD_ONLY });
    expect(spec("AD8605", "smd", "Package_DIP:DIP-8_W7.62mm")).toMatchObject({ fp: "DIP-8", warn: W_CUSTOM_FP });
  });

  it("packs five LM324 amplifiers into two quads, and never packs singles", () => {
    const build = (model: string, n: number) => {
      const b = new CircuitBuilder("quad");
      const u = Array.from({ length: n }, (_, i) => b.add("opamp_ic", i * 200, 0, { params: { model } }));
      for (let i = 1; i < n; i++) b.wire([u[i - 1], 3], [u[i], 3]).wire([u[i - 1], 4], [u[i], 4]);
      return kicadNetlist(b.c, { mount: "smd" });
    };
    const quad = build("LM324", 5);
    expect(quad.table).toHaveLength(2);
    expect(quad.warnings.some((w) => /share one quad LM324 as units A, B, C and D/.test(w))).toBe(true);
    const pads = [...quad.text.matchAll(/\(ref "U1"\) \(pin "(\d+)"\)/g)].map((m) => +m[1]).sort((a, b) => a - b);
    expect(pads).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(build("OPA333", 2).table).toHaveLength(2);
  });
});

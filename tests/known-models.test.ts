import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { knownModels } from "../src/sim/knownModels";
import { MODEL_SETTINGS } from "../src/sim/modelSettings";

const diode = (model: string) => runNetlist(`* t\nV1 a 0 5\nR1 a b 1k\nD1 b 0 DX\n${model}\n.op\n.end`);
const drop = (model: string) => knownModels(`* t\n${model}\n.end`);

describe("the table of model settings", () => {
  it("is what the simulator lists itself", async () => {
    const { Simulation } = (await import("eecircuit-engine")) as unknown as { Simulation: new () => { start(): Promise<void>; setNetList(s: string): void; runSim(): Promise<unknown>; getInfo(): string } };
    const s = new Simulation();
    await s.start();
    for (const [device, known] of Object.entries(MODEL_SETTINGS)) {
      s.setNetList(`* t\nV1 a 0 1\nR1 a 0 1k\n.control\ndevhelp ${device}\n.endc\n.op\n.end`);
      await s.runSim();
      const list = /Model Parameters\n(.*?)(?:Instance Parameters|$)/s.exec(s.getInfo())![1];
      expect([...new Set([...list.matchAll(/^\s*\d+\s+(\S+)\s+(?:in|inout)\b/gm)].map((m) => m[1].toLowerCase()))].sort().join(" "), device).toBe(known);
    }
  });
});

describe("model settings the simulator doesn't know", () => {
  it("are left out and named, where they used to stop the simulator for good", async () => {
    const plain = await diode(".model DX D(Is=1e-14 N=1.1)");
    for (const m of [".model DX D(Is=1e-14 N=1.1 mfg=Acme type=Silicon Iave=200m Vpk=75)", ".model DX D(foo=3\n+ Is=1e-14 bar={2*3}\n* a remark\n+ N=1.1)", ".MODEL dx d is=1e-14 n=1.1 foo=3"]) {
      const r = await diode(m);
      expect(r.errors, m).toEqual([]);
      expect(r.vectors.find((v) => v.name === "v(b)")!.re[0], m).toBeCloseTo(plain.vectors.find((v) => v.name === "v(b)")!.re[0], 6);
      expect(r.warnings.join(), m).toMatch(/model dx has settings that the simulator doesn't know.*(foo|mfg)/i);
    }
    expect(plain.warnings.join()).not.toMatch(/settings/);
  });

  it("run for a transistor of any kind", async () => {
    for (const [line, model] of [
      ["J1 d 0 0 MX", ".model MX NJF(Beta=1m Vto=-2 Betatce=-.5 Alpha=2u Isr=1p Nr=2 Vk=100 mfg=Acme)"],
      ["Q1 d g 0 MX", ".model MX NPN(Bf=200 Vceo=40 Icrating=200m mfg=Acme)"],
      ["M1 d g 0 MX", ".model MX VDMOS(nchan Vto=2 Kp=5 Vds=30 Ron=10m Qg=5n mfg=Acme)"],
      ["M1 d g 0 0 MX", ".model MX NMOS(Vto=1 Kp=1m mfg=Acme)"],
    ]) {
      const r = await runNetlist(`* t\nV1 a 0 5\nV2 g 0 0.7\nR1 a d 1k\n${line}\n${model}\n.op\n.end`);
      expect(r.errors, model).toEqual([]);
      expect(r.vectors.find((v) => v.name === "v(d)")!.re[0], model).toBeLessThan(5.001);
      expect(r.warnings.join(), model).toMatch(/mfg/);
    }
  });

  it("leaves every other line, and models it can't judge, alone", () => {
    for (const m of [".model M1 NMOS(level=14 version=4.8 foo=1)", ".model A1 d_and(rise_delay=1n)", ".model D1 D(Is=1e-14 Cjo=4p Level=1)", ".model S SW(Ron=1 Roff=1Meg Vt=.5 Vh=0)", "* .model D1 D(foo=1)", ".model M VDMOS(pchan Vto=-2)"]) {
      expect(drop(m).dropped, m).toEqual([]);
      expect(drop(m).text).toBe(`* t\n${m}\n.end`);
    }
    expect(drop(".model D1 D(foo=1)\n\n+ Is=1n\nR1 a 0 1")).toMatchObject({ dropped: [{ model: "D1", settings: ["foo"] }], text: expect.stringMatching(/Is=1n\)?\s*\nR1 a 0 1/) });
  });
});

describe("model lines written in unusual ways", () => {
  const model = (line: string) => knownModels(`t\n${line}`).text.split("\n").slice(1).join(" ");
  it("keeps what follows a comment", () => {
    expect(model(".model DX D(Is=1n $ sat current\n+ N=2)")).toMatch(/Is=1n[\s\S]*N=2/);
    expect(knownModels("t\n.model DX D(Is=1n foo=1 $ sat current\n+ N=2)").text).toMatch(/D\(Is=1n N=2\)$/);
    for (const c of ["$ from Acme", "// from Acme", "; from Acme"]) expect(knownModels(`t\n.model DX D(Is=1n) ${c}`).dropped).toEqual([]);
  });
  it("leaves a model alone when a formula gives its level", () => {
    for (const l of ["Level={lv}", "level='14'", "LEVEL = lv"]) expect(knownModels(`t\n.model MX NMOS(${l} Vth0=1.5)`).dropped).toEqual([]);
  });
  it.each(["foo=2 * 3", "foo={1+{2}}", "foo=(1,2)", "foo=2*bar", "foo='a b'", "foo"])("takes out all of %s", (x) => {
    expect(model(`.model DX D(Is=1n ${x} N=2)`)).toBe(".model DX D(Is=1n N=2)");
    expect(model(`.model DX D(Is=1n N=2 ${x})`)).toBe(".model DX D(Is=1n N=2)");
    expect(model(`.model DX D Is=1n ${x} N=2`)).toBe(".model DX D Is=1n N=2");
  });
  it("is quick on long input", () => {
    const t = performance.now();
    knownModels(`t\n.model DX${" ".repeat(50000)}\n.model DY D(Is=1n\n${"* c\n".repeat(15000)}+ N=2)`);
    knownModels(`t\n.model DX D(${"foo=1 ".repeat(20000)})`);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

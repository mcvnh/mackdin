import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { withLoopGains } from "../src/sim/loopGain";
import { generateNetlist, TRAN_METHOD } from "../src/model/netlist";
import { emptyCircuit } from "../src/model/types";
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

  it("an off transistor passes no phantom current in a transient run", async () => {
    // GPIO-driven LED switch: with the trapezoidal default the collector node rang and showed ~0.3 mA while off
    const led =
      "led\nQ1 c b 0 QN\nR1 g b 1k\nR2 a vcc 150\nD1 a c DL\nV1 g 0 DC 0 PULSE(0 3.3 0 10n 10n 0.5m 1m)\nV2 vcc 0 DC 5\n" +
      ".model QN NPN(Is=6.734f Bf=416.4 Ne=1.259 Ise=6.734f Ikf=66.78m Br=0.7371 Nc=2 Rc=1 Cjc=3.638p Mjc=0.3085 Vjc=0.75 Fc=0.5 Cje=4.493p Mje=0.2593 Vje=0.75 Tr=239.5n Tf=301.2p Itf=0.4 Vtf=4 Xtf=2 Rb=10)\n" +
      ".model DL D(Is=1e-22 N=1.5 Rs=2 Cjo=20p Bv=5 Ibv=10u)\n.save all @d1[id]\n.tran 10u 10m\n";
    const r = await runNetlist(`${led}${TRAN_METHOD}\n.end`);
    const t = r.x!.re;
    const i = vec(r, "i(@d1[id])").re;
    let off = 0;
    let on = 0;
    t.forEach((x, k) => {
      const ph = x % 1e-3;
      if (ph > 0.55e-3 && ph < 0.95e-3) off = Math.max(off, Math.abs(i[k]));
      if (ph > 0.1e-3 && ph < 0.4e-3) on = Math.max(on, i[k]);
    });
    expect(on).toBeGreaterThan(15e-3);
    expect(off).toBeLessThan(1e-6);
  });

  it("transient netlists use Gear unless the user picks a method", () => {
    const c = emptyCircuit();
    expect(generateNetlist(c).text).toContain(TRAN_METHOD);
    c.analysis.extra = ".options method=trap";
    expect(generateNetlist(c).text).not.toContain(TRAN_METHOD);
    c.analysis.extra = "";
    c.analysis.kind = "ac";
    expect(generateNetlist(c).text).not.toContain(TRAN_METHOD);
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
    // a loop probe's result is worked out from runs of its own, as the app does
    const r = await withLoopGains(await runNetlist(nl.text), nl, runNetlist);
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

describe("switches", () => {
  const ex = () => EXAMPLES.find((e) => e.id === "button-relay")!.build();
  const lampCurrents = async (c: ReturnType<typeof ex>) => {
    const nl = generateNetlist(c, { analysis: "op", saveCurrents: true });
    const r = await runNetlist(nl.text);
    expect(r.ok).toBe(true);
    const lamps = c.parts.filter((p) => p.type === "lamp");
    return lamps.map((l) => Math.abs(r.vectors.find((v) => v.name === nl.currents.get(l.id))!.re[0]));
  };
  it("relay is on the NC side until the button is pressed", async () => {
    const c = ex();
    const [no, nc] = await lampCurrents(c);
    expect(no).toBeLessThan(1e-6);
    expect(nc).toBeCloseTo(5 / 12, 2);
    c.parts.find((p) => p.type === "button_no")!.params.pressed = "yes";
    const [no2, nc2] = await lampCurrents(c);
    expect(no2).toBeCloseTo(5 / 12, 2);
    expect(nc2).toBeLessThan(1e-6);
  });
  it("4-pin relay closes COM–NO only when the coil reaches pull-in, and has no NC contact", async () => {
    // coil driven by V1; contact switches 12 V into a 120 Ω load
    const drive = async (coilV: string) => {
      const b = new CircuitBuilder("relay4");
      const v1 = b.add("vdc", 0, 100, { params: { V: coilV } });
      const v2 = b.add("vdc", 300, 100, { params: { V: "12" } });
      const k = b.add("relay_spst", 150, 100, { params: { rcoil: "100", vpull: "3.75" } });
      const load = b.add("resistor", 300, 250, { rot: 1, params: { R: "120" } });
      const g = [b.add("ground", 0, 200), b.add("ground", 300, 350), b.add("ground", 400, 200)];
      b.wire([v1, 0], [k, 0]).wire([k, 1], [v1, 1]).wire([v1, 1], [g[0], 0]);
      b.wire([v2, 0], [k, 3]).wire([v2, 1], [g[2], 0]); // 12 V → COM
      b.wire([k, 2], [load, 0]).wire([load, 1], [g[1], 0]); // NO → load → ground
      const nl = generateNetlist(b.c, { analysis: "op", saveCurrents: true });
      expect(nl.errors).toEqual([]);
      expect(nl.text).not.toMatch(/_nc /);
      const r = await runNetlist(nl.text);
      expect(r.ok).toBe(true);
      return Math.abs(r.vectors.find((v) => v.name === nl.currents.get(load))!.re[0]);
    };
    expect(await drive("2")).toBeLessThan(1e-6);
    expect(await drive("5")).toBeCloseTo(12 / 120, 2);
    const { getDef, isRelay } = await import("../src/parts/library");
    expect(getDef("relay_spst").pins.map((p) => p.name)).toEqual(["A1", "A2", "NO", "COM"]);
    expect(isRelay("relay_spst") && isRelay("relay") && !isRelay("switch")).toBe(true);
  });
  it("relay pulls in only above its pull-in voltage, either polarity", async () => {
    const { relayEnergized } = await import("../src/parts/library");
    expect(relayEnergized({ rcoil: "100", vpull: "3.75" }, 0.03)).toBe(false);
    expect(relayEnergized({ rcoil: "100", vpull: "3.75" }, -0.05)).toBe(true);
  });
  it("double-click toggles SPST/SPDT and replaces only blown fuses", async () => {
    const { getDef } = await import("../src/parts/library");
    expect(getDef("spdt").toggle!({ pos: "A" })).toEqual({ pos: "B" });
    expect(getDef("switch").toggle!({ state: "open" })).toEqual({ state: "closed" });
    expect(getDef("fuse").toggle!({ state: "intact" })).toBeNull();
    expect(getDef("button_nc").press).toEqual({ pressed: "yes" });
  });
});

describe("current flow along wires", () => {
  const solve = async (id: string, tweak?: (c: ReturnType<(typeof EXAMPLES)[number]["build"]>) => void) => {
    const { wireFlows } = await import("../src/model/flow");
    const c = EXAMPLES.find((e) => e.id === id)!.build();
    tweak?.(c);
    const nl = generateNetlist(c, { analysis: "op", saveCurrents: true, pinCurrents: true });
    const r = await runNetlist(nl.text);
    expect(r.ok).toBe(true);
    const pinI: Record<string, number[]> = {};
    for (const [pid, vecs] of nl.pinVectors) pinI[pid] = vecs.map((v) => (v ? r.vectors.find((x) => x.name === v)!.re[0] : 0)); // a board's loose pins have no vector
    return { c, nl, pinI, flows: wireFlows(c, nl.nets, pinI) };
  };

  it("every part's pin currents sum to zero", async () => {
    for (const ex of EXAMPLES) {
      if (ex.build().analysis.kind === "ac") continue;
      const { c, pinI } = await solve(ex.id);
      // logic gates and the ideal op-amp have no supply pins: their output current comes from an implicit supply
      const implicitSupply = new Set(["not", "and", "nand", "or", "xor", "cd4511", "schmitt", "opamp", "vcvs", "vccs", "ccvs", "cccs"]);
      for (const [id, vals] of Object.entries(pinI)) {
        const part = c.parts.find((p) => p.id === id)!;
        if (implicitSupply.has(part.type)) continue;
        expect(Math.abs(vals.reduce((a, b) => a + b, 0)), `${ex.id}: ${part.name} (${part.type})`).toBeLessThan(1e-6);
      }
    }
  });

  it("current leaves the battery's + pin and splits between the lamps", async () => {
    const { c, nl, flows } = await solve("lamps-fuse");
    const v = c.parts.find((p) => p.type === "vdc")!;
    const plus = nl.nets.pinPos.get(v.id)![0];
    const seg = flows.find((f) => (f.a.x === plus.x && f.a.y === plus.y) || (f.b.x === plus.x && f.b.y === plus.y))!;
    const away = seg.a.x === plus.x && seg.a.y === plus.y ? seg.i : -seg.i; // positive: flowing away from + into the circuit
    expect(away).toBeCloseTo(10 / 12, 2);
    // KCL at every interior wire point: what flows in flows out (or into a pin there)
    const lamps = c.parts.filter((p) => p.type === "lamp");
    for (const l of lamps.slice(0, 2)) {
      const top = nl.nets.pinPos.get(l.id)![0];
      const into = flows
        .filter((f) => (f.b.x === top.x && f.b.y === top.y) || (f.a.x === top.x && f.a.y === top.y))
        .reduce((s, f) => s + (f.b.x === top.x && f.b.y === top.y ? f.i : -f.i), 0);
      expect(into).toBeCloseTo(5 / 12, 2);
    }
  });

  it("no current shows in an open branch", async () => {
    const { c, nl, flows } = await solve("lamps-fuse");
    const l3 = c.parts.filter((p) => p.type === "lamp")[2];
    const top = nl.nets.pinPos.get(l3.id)![0];
    const near = flows.filter((f) => (f.a.x === top.x && f.a.y === top.y) || (f.b.x === top.x && f.b.y === top.y));
    expect(near.length).toBeGreaterThan(0);
    for (const f of near) expect(Math.abs(f.i)).toBeLessThan(1e-6);
  });
});

describe("DC motor", () => {
  const build = () => EXAMPLES.find((e) => e.id === "dc-motor")!.build();
  const speed = async (c: ReturnType<typeof build>) => {
    const { motorNode } = await import("../src/parts/library");
    const nl = generateNetlist(c, { analysis: "op", saveCurrents: true });
    const r = await runNetlist(nl.text);
    expect(r.ok).toBe(true);
    const m = c.parts.find((p) => p.type === "motor")!;
    const w = r.vectors.find((v) => v.name === `v(${motorNode(nl.spiceNames.get(m.id)!).toLowerCase()})`)!.re[0];
    const i = r.vectors.find((v) => v.name === nl.currents.get(m.id))!.re[0];
    return { w, i };
  };
  it("runs at the no-load speed and current", async () => {
    const { w, i } = await speed(build());
    // ω = V·Ke / (Ra·B + Ke²), I = (V − Ke·ω) / Ra
    const wExpect = (12 * 0.019) / (2 * 3e-6 + 0.019 ** 2);
    expect(w).toBeCloseTo(wExpect, 0);
    expect(i).toBeCloseTo((12 - 0.019 * wExpect) / 2, 3);
  });
  it("slows down and draws more current under load", async () => {
    const c = build();
    c.parts.find((p) => p.type === "motor")!.params.tl = "20m";
    const { w, i } = await speed(c);
    expect(w).toBeCloseTo((12 * 0.019 - 2 * 0.02) / (2 * 3e-6 + 0.019 ** 2), -1);
    expect(i).toBeGreaterThan(1);
  });
  it("transient shows the start-up surge", async () => {
    const nl = generateNetlist(build());
    const r = await runNetlist(nl.text);
    expect(r.ok).toBe(true);
    const cur = r.vectors.find((v) => v.type === "current" && /rm1/.test(v.name))!;
    expect(Math.max(...cur.re.map(Math.abs))).toBeGreaterThan(4);
    expect(Math.abs(cur.re[cur.re.length - 1])).toBeLessThan(0.3);
  });
});

describe("group 1 and 2 parts", () => {
  type C = ReturnType<(typeof EXAMPLES)[number]["build"]>;
  const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
  const run = async (c: C, analysis: "main" | "op" = "main") => {
    const nl = generateNetlist(c, { analysis, saveCurrents: true });
    const r = await runNetlist(nl.text);
    expect(r.ok, r.errors.join("\n")).toBe(true);
    const cur = (name: string) => r.vectors.find((v) => v.name === nl.currents.get(c.parts.find((p) => p.name === name)!.id))!.re;
    const probe = (label: string) => r.vectors.find((v) => v.name === nl.probes.find((p) => p.label === label)!.vector)!.re;
    const ch = (name: string) => nl.channelVectors.get(c.parts.find((p) => p.name === name)!.id)!.map((v) => r.vectors.find((x) => x.name === v)!.re[0]);
    return { r, nl, cur, probe, ch, t: r.x?.re ?? [] };
  };
  const edges = (v: number[], level: number) => {
    let n = 0;
    for (let k = 1; k < v.length; k++) if ((v[k - 1] < level) !== (v[k] < level)) n++;
    return n;
  };

  it("battery terminal voltage sags under load", async () => {
    const { batteryVR } = await import("../src/parts/library");
    expect(batteryVR({ type: "pp3" })).toEqual({ v: 9, r: 1.5 });
    expect(batteryVR({ type: "custom", V: "6", rint: "0.5" })).toEqual({ v: 6, r: 0.5 });
    const { r } = await run(ex("regulators"), "op");
    const vbat = r.vectors.find((v) => v.name === "i(vbt1)")!.re[0];
    // 5 V into 100 Ω + 3.3 V into 330 Ω + the 3.3 V divider + ~5 mA quiescent ≈ 70 mA from the battery
    expect(Math.abs(vbat)).toBeGreaterThan(0.06);
    expect(Math.abs(vbat)).toBeLessThan(0.08);
  });

  it("night light: LED is off in daylight and on in the dark", async () => {
    const c = ex("night-light");
    const bright = (await run(c)).cur("D1")[0];
    c.parts.find((p) => p.type === "ldr")!.params.light = "0";
    const dark = (await run(c)).cur("D1")[0];
    expect(bright).toBeLessThan(1e-4);
    expect(dark).toBeGreaterThan(5e-3);
  });

  it("thermistor follows the beta equation and the alarm sounds when hot", async () => {
    const { ntcResistance, ldrResistance } = await import("../src/parts/library");
    expect(ntcResistance({ temp: "25", r25: "10k", beta: "3950" })).toBeCloseTo(10e3, 3);
    expect(ntcResistance({ temp: "50", r25: "10k", beta: "3950" })).toBeCloseTo(3588, -1);
    expect(ldrResistance({ light: "50", r10: "20k", gamma: "0.7", rdark: "1Meg" })).toBeCloseTo(20e3 * 10 ** -0.7, 0);
    const c = ex("temp-alarm");
    const cool = (await run(c)).cur("BZ1")[0];
    c.parts.find((p) => p.type === "thermistor")!.params.temp = "50";
    const hot = (await run(c)).cur("BZ1")[0];
    expect(Math.abs(cool)).toBeLessThan(1e-4);
    expect(Math.abs(hot)).toBeGreaterThan(0.02);
  });

  it("555 astable blinks at 1.44 / ((R1 + 2·R2)·C)", async () => {
    const { probe, t } = await run(ex("555-blinker"));
    const out = probe("out");
    const rises: number[] = [];
    for (let k = 1; k < out.length; k++) if (out[k - 1] < 4 && out[k] >= 4) rises.push(t[k]);
    expect(rises.length).toBeGreaterThanOrEqual(3);
    const period = (rises.at(-1)! - rises[1]) / (rises.length - 2);
    expect(1 / period).toBeCloseTo(1.44 / (67e3 * 10e-6), 0);
    // the timing capacitor swings between 1/3 and 2/3 of the battery voltage
    const cap = probe("cap").slice(Math.floor(out.length / 2));
    expect(Math.max(...cap)).toBeCloseTo((2 / 3) * 9, 0);
    expect(Math.min(...cap)).toBeCloseTo((1 / 3) * 9, 0);
  });

  it("7805 holds 5 V, LM317 sets 1.25·(1 + R2/R1), and the 7805 drops out below ~7 V", async () => {
    const c = ex("regulators");
    const { probe } = await run(c);
    expect(probe("5V")[0]).toBeCloseTo(5, 1);
    expect(probe("3V3")[0]).toBeCloseTo(1.25 * (1 + 390 / 240) + 50e-6 * 390, 1);
    const bt = c.parts.find((p) => p.type === "battery")!;
    bt.params.type = "custom";
    bt.params.V = "6";
    bt.params.rint = "0";
    expect((await run(c)).probe("5V")[0]).toBeLessThan(4.1);
  });

  it("slew rate: the LM741 ramps at ~0.5 V/µs, the TL072 is much faster", async () => {
    const { probe, t } = await run(ex("slew-rate"));
    const riseTime = (v: number[]) => {
      const t10 = t.find((_, k) => t[k] > 10e-6 && v[k] > -4)!;
      const t90 = t.find((_, k) => t[k] > 10e-6 && v[k] > 4)!;
      return t90 - t10;
    };
    expect(riseTime(probe("LM741"))).toBeGreaterThan(12e-6);
    expect(riseTime(probe("LM741"))).toBeLessThan(20e-6);
    expect(riseTime(probe("TL072"))).toBeLessThan(2e-6);
  });

  it("RGB LED: each colour's current follows its potentiometer", async () => {
    const { ch } = await run(ex("rgb-mix"));
    const [r, g, b] = ch("D1");
    expect(r).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(1e-3);
  });

  it("Schmitt trigger gives one clean edge per crossing; a plain inverter chatters", async () => {
    const { probe } = await run(ex("schmitt"));
    expect(edges(probe("schmitt"), 2.5)).toBe(4);
    expect(edges(probe("plain"), 2.5)).toBeGreaterThan(4);
  });
});

describe("relay-controlled cooling fan example", () => {
  const build = () => EXAMPLES.find((e) => e.id === "relay-fan")!.build();
  const solve = async (c: ReturnType<typeof build>) => {
    const { motorNode } = await import("../src/parts/library");
    const nl = generateNetlist(c, { analysis: "op", saveCurrents: true });
    const r = await runNetlist(nl.text);
    expect(r.ok).toBe(true);
    const cur = (type: string) => Math.abs(r.vectors.find((v) => v.name === nl.currents.get(c.parts.find((p) => p.type === type)!.id))!.re[0]);
    const m = c.parts.find((p) => p.type === "motor")!;
    const w = r.vectors.find((v) => v.name === `v(${motorNode(nl.spiceNames.get(m.id)!).toLowerCase()})`)!.re[0];
    return { w, motor: cur("motor"), sw: cur("switch"), fuse: cur("fuse") };
  };
  const close = (c: ReturnType<typeof build>) => (c.parts.find((p) => p.type === "switch")!.params.state = "closed");

  it("fan is off while the switch is open", async () => {
    const { w, motor } = await solve(build());
    expect(motor).toBeLessThan(1e-6);
    expect(Math.abs(w)).toBeLessThan(1);
  });

  it("closing the switch pulls in the relay and runs the fan; the switch carries only coil current", async () => {
    const c = build();
    close(c);
    const { w, motor, sw, fuse } = await solve(c);
    // 12.6 V battery; battery, fuse and contact add 25 mΩ to Ra = 0.4 Ω; blades load 0.12 N·m
    const ra = 0.425;
    const wExpect = (12.6 * 0.03 - ra * 0.12) / (ra * 20e-6 + 0.03 ** 2);
    expect(w).toBeCloseTo(wExpect, -1); // ≈ 360 rad/s ≈ 3,440 rpm
    expect(motor).toBeCloseTo((12.6 - 0.03 * wExpect) / ra, 1); // ≈ 4.2 A
    expect(sw).toBeCloseTo(12.6 / 90, 2); // coil current only
    expect(fuse).toBeCloseTo(motor + sw, 2);
    expect(fuse).toBeLessThan(25); // the 25 A fuse holds
  });

  it("transient shows the start-up surge settling toward the running current", async () => {
    const c = build();
    close(c);
    c.analysis.kind = "tran";
    const nl = generateNetlist(c);
    const r = await runNetlist(nl.text);
    expect(r.ok).toBe(true);
    const cur = r.vectors.find((v) => v.type === "current" && /rm1/.test(v.name))!;
    expect(Math.max(...cur.re.map(Math.abs))).toBeGreaterThan(20);
    expect(Math.abs(cur.re[cur.re.length - 1])).toBeLessThan(6);
  });
});

describe("digital parts", () => {
  /** SPICE for one part with its pins on the given nodes (plus the models it needs). */
  const partSpice = async (type: string, nets: string[], params: Record<string, string> = {}) => {
    const { getDef, defaultParams } = await import("../src/parts/library");
    const def = getDef(type);
    const models: string[] = [];
    const inst = { id: "u", type, name: "U1", x: 0, y: 0, rot: 0 as const, mirror: false, params: { ...defaultParams(def), ...params } };
    const lines = def.spice!(inst, nets, { model: (t) => void (models.includes(t) || models.push(t)), include() {}, error() {}, name: (p = def.prefix) => `${p}U1`, analysis: "tran" });
    return [...models, ...lines].join("\n");
  };
  const at = (r: Awaited<ReturnType<typeof runNetlist>>, node: string, t: number) => {
    const x = r.x!.re;
    const v = r.vectors.find((q) => q.name === `v(${node})`)!.re;
    const k = x.findIndex((q) => q >= t);
    return v[k < 0 ? v.length - 1 : k];
  };

  it.each([
    ["nor", [1, 0, 0, 0]],
    ["xnor", [1, 0, 0, 1]],
  ])("%s truth table", async (type, want) => {
    for (const [k, [a, b]] of [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ].entries()) {
      const r = await runNetlist(`${type}\n${await partSpice(type, ["a", "b", "y"])}\nVa a 0 ${a * 5}\nVb b 0 ${b * 5}\nRl y 0 10k\n.op\n.end`);
      expect(r.ok).toBe(true);
      expect(r.vectors.find((v) => v.name === "v(y)")!.re[0], `${type}(${a},${b})`).toBeCloseTo(want[k] * 5 * (10e3 / 10050), 1);
    }
  });

  it("D flip-flop with Q̅ fed back to D divides the clock by two", async () => {
    const ff = await partSpice("dff", ["qn", "clk", "q", "qn"]);
    const r = await runNetlist(`dff\n${ff}\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\n.tran 5u 8m\n.end`);
    expect(r.ok, r.errors.join()).toBe(true);
    // rising edges at 0.5, 1.5, 2.5 … ms toggle Q: high, low, high …
    const q = [1, 2, 3, 4, 5, 6].map((t) => at(r, "q", t * 1e-3) > 2.5);
    expect(q).toEqual([true, false, true, false, true, false]);
    expect(at(r, "qn", 1e-3)).toBeLessThan(0.5);
  });

  it("D flip-flop only changes on the rising edge", async () => {
    const ff = await partSpice("dff", ["d", "clk", "q", "qn"]);
    // D goes high at 0.2 ms, between clock edges; Q follows only at the 0.5 ms edge
    const r = await runNetlist(`dff\n${ff}\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\nVd d 0 PULSE(0 5 0.2m 1u 1u 10m 20m)\n.tran 5u 2m\n.end`);
    expect(r.ok, r.errors.join()).toBe(true);
    expect(at(r, "q", 0.4e-3)).toBeLessThan(0.5);
    expect(at(r, "q", 0.7e-3)).toBeGreaterThan(4.5);
  });

  it("4017 steps one output per clock, wraps after Q9, and resets", async () => {
    const outs = Array.from({ length: 10 }, (_, k) => `q${k}`);
    const ic = await partSpice("cd4017", ["clk", "en", "rst", ...outs, "co"]);
    const loads = [...outs, "co"].map((o) => `Rl_${o} ${o} 0 100k`).join("\n");
    // rising edges at 0.5, 1.5, … ms; reset pulse 12.2–12.4 ms
    const r = await runNetlist(`cd4017\n${ic}\n${loads}\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\nVe en 0 0\nVr rst 0 PULSE(0 5 12.2m 1u 1u 0.2m 100m)\n.tran 5u 13m\n.end`);
    expect(r.ok, r.errors.join()).toBe(true);
    const high = (t: number) => outs.filter((o) => at(r, o, t) > 2.5);
    expect(high(0.2e-3)).toEqual(["q0"]);
    for (let k = 1; k <= 11; k++) expect(high((k + 0.2) * 1e-3), `after ${k} edges`).toEqual([`q${k % 10}`]);
    // carry out: high for counts 0–4
    expect(at(r, "co", 3.2e-3)).toBeGreaterThan(2.5);
    expect(at(r, "co", 7.2e-3)).toBeLessThan(2.5);
    // reset at 12.2 ms (count was 1): back to Q0
    expect(high(12.3e-3)).toEqual(["q0"]);
  });

  it("4017 ignores the clock while EN is high", async () => {
    const outs = Array.from({ length: 10 }, (_, k) => `q${k}`);
    const ic = await partSpice("cd4017", ["clk", "en", "rst", ...outs, "co"]);
    const r = await runNetlist(`cd4017\n${ic}\nVc clk 0 PULSE(0 5 0.5m 1u 1u 0.5m 1m)\nVe en 0 5\nVr rst 0 0\n.tran 5u 4m\n.end`);
    expect(r.ok, r.errors.join()).toBe(true);
    expect(at(r, "q0", 3.8e-3)).toBeGreaterThan(2.5);
  });

  it("7-segment display lights the driven segments", async () => {
    const { seg7Lit } = await import("../src/parts/library");
    const segs = ["a", "b", "c", "d", "e", "f", "g"];
    const disp = await partSpice("seg7", [...segs, "0"]);
    // show a "1": only b and c driven through 330 Ω from 5 V
    const drive = segs.map((s) => `V${s} s${s} 0 ${s === "b" || s === "c" ? 5 : 0}\nR${s} s${s} ${s} 330`).join("\n");
    const r = await runNetlist(`seg7\n${disp}\n${drive}\n.save all @du1_a[id] @du1_b[id] @du1_c[id] @du1_d[id] @du1_e[id] @du1_f[id] @du1_g[id]\n.op\n.end`);
    expect(r.ok, r.errors.join()).toBe(true);
    const ch = segs.map((s) => r.vectors.find((v) => v.name === `i(@du1_${s}[id])`)!.re[0]);
    expect(ch[1]).toBeGreaterThan(5e-3);
    expect(seg7Lit({ irated: "20m" }, ch)).toBe("bc");
  });
});

describe("a transient run that stops early", () => {
  it("is flagged with the time it reached, not passed off as complete", async () => {
    // dV/dt ∝ V² runs away at t ≈ 1 ms, and ngspice gives up there ("timestep too small")
    const r = await runNetlist(["* runaway", "C1 a 0 1u", "B1 0 a I=1e-3*V(a)*V(a)", ".ic v(a)=1", ".tran 10u 5m", ".end"].join("\n"));
    expect(r.ok).toBe(true);
    expect(r.stoppedAt).toBeGreaterThan(0.9e-3);
    expect(r.stoppedAt).toBeLessThan(1.1e-3);
    expect(r.warnings[0]).toMatch(/stopped early, at 99\d µs of 5 ms/);
  });

  it("a run that reaches its stop time is not flagged", async () => {
    const r = await runNetlist(["* rc", "V1 a 0 1", "R1 a b 1k", "C1 b 0 1u", ".tran 10u 5m", ".end"].join("\n"));
    expect(r.stoppedAt).toBeUndefined();
  });
});

describe("LDO and split supply", () => {
  const opOf = async (c: CircuitBuilder["c"]) => {
    const nl = generateNetlist(c, { analysis: "op" });
    const r = await runNetlist(nl.text);
    expect(r.ok).toBe(true);
    return { nl, r };
  };
  it("AMS1117-3.3 makes 3.3 V from 5 V, drops out at 4 V in, and asks for an output capacitor", async () => {
    const b = new CircuitBuilder("ldo");
    const v = b.add("vdc", 0, 0, { params: { V: "5" } });
    const u = b.add("ldo", 100, -40);
    const r = b.add("resistor", 200, 0, { rot: 1, params: { R: "33" } });
    const g = b.add("ground", 100, 80);
    b.wire([v, 0], [u, 0]).wire([u, 1], [r, 0]).wire([u, 2], [g, 0]).wire([v, 1], [g, 0]).wire([r, 1], [g, 0]);
    const { nl, r: res } = await opOf(b.c);
    const out = nl.nets.pinNets.get(u)![1].toLowerCase();
    expect(vec(res, `v(${out})`).re[0]).toBeCloseTo(3.3, 1);
    expect(nl.warnings.some((w) => /no capacitor on OUT/.test(w))).toBe(true);
    b.c.parts.find((p) => p.id === v)!.params.V = "4";
    const low = await opOf(b.c);
    expect(vec(low.r, `v(${out})`).re[0]).toBeLessThan(3);
  });
  it("split supply gives +V and −V around COM", async () => {
    const b = new CircuitBuilder("split");
    const s = b.add("vsplit", 0, 0, { params: { V: "12" } });
    const r1 = b.add("resistor", 200, -200, { params: { R: "1k" } });
    const r2 = b.add("resistor", 200, 200, { params: { R: "1k" } });
    const [g0, g1, g2] = [b.add("ground", 100, 60), b.add("ground", 320, -140), b.add("ground", 320, 260)];
    b.wire([s, 0], [r1, 0]).wire([s, 2], [r2, 0]).wire([s, 1], [g0, 0]).wire([r1, 1], [g1, 0]).wire([r2, 1], [g2, 0]);
    const { nl, r } = await opOf(b.c);
    const [p, , n] = nl.nets.pinNets.get(s)!;
    expect(vec(r, `v(${p.toLowerCase()})`).re[0]).toBeCloseTo(12, 3);
    expect(vec(r, `v(${n.toLowerCase()})`).re[0]).toBeCloseTo(-12, 3);
  });
});

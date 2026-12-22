/** Relay coils, the flyback check, fuses over time and the temperature setting. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { timedTripMessage, tripsIn } from "../src/model/fuse";
import { eng } from "../src/model/units";
import { evalExpr } from "../src/results/expr";
import { runNetlist } from "../src/sim/engine";
import { sweepLabel, sweepTarget, TEMP_ID, TEMP_PART, sweepableParams, withValue } from "../src/sim/sweep";
import { parseCircuit } from "../src/io/persist";
import { NetBuilder } from "./build";

async function tran(b: NetBuilder, step: string, stop: string) {
  b.b.analysis({ kind: "tran", tran: { step, stop, start: "0" } });
  const nl = generateNetlist(b.c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  expect(r.stoppedAt).toBeUndefined();
  return { nl, r, y: (n: string) => r.vectors.find((v) => v.name === n)!.re, t: r.x!.re };
}

/** 12 V, a relay (90 Ω, pulls in at 7 V) and a transistor that is on from 1 ms to 11 ms. */
function driver(o: { q?: string; diode?: boolean; lcoil?: string; contact?: boolean } = {}) {
  const b = new NetBuilder();
  b.part("vdc", ["vcc", "0"], { V: "12" });
  b.part("relay_spst", ["vcc", "sw", ...(o.contact === false ? ["", ""] : ["out", "vcc"])], { rcoil: "90", vpull: "7", ...(o.lcoil !== undefined ? { lcoil: o.lcoil } : {}) });
  if (o.contact !== false) b.part("resistor", ["out", "0"], { R: "100" });
  b.part("vpulse", ["g", "0"], { delay: "1m", width: "10m", period: "100m" });
  if ((o.q ?? "npn") === "npn") {
    b.part("resistor", ["g", "b"], { R: "1k" });
    b.part("npn", ["sw", "b", "0"]);
  } else b.part(o.q!, ["sw", "g", "0"]);
  if (o.diode) b.part("diode", ["sw", "vcc"], { model: "D1N4001" });
  return b;
}
const flyback = (b: NetBuilder) => generateNetlist(b.c).warnings.filter((w) => /flyback/.test(w));

describe("relay coil", () => {
  it("without a flyback diode the coil kicks to hundreds of volts; with one it stays a diode drop above the supply", async () => {
    for (const q of ["npn", "nmos"]) {
      const bare = Math.max(...(await tran(driver({ q }), "20u", "20m")).y("v(sw)"));
      expect(bare).toBeGreaterThan(200);
      // no more than the energy in the coil can put on its winding's capacitance: I·√(L/C)
      expect(bare).toBeLessThan(12 + (12 / 90) * Math.sqrt(0.1 / 1e-9));
      expect(Math.max(...(await tran(driver({ q, diode: true }), "20u", "20m")).y("v(sw)"))).toBeLessThan(13.5);
    }
  });

  it("the contact closes as the current builds up: L/R · ln(1 / (1 − 7/12)) after switch-on, and also with nothing on it", async () => {
    const { y, t } = await tran(driver({ diode: true }), "20u", "20m");
    const at = t[y("v(out)").findIndex((v) => v > 6)] - 1e-3;
    expect(at).toBeGreaterThan(0.9e-3);
    expect(at).toBeLessThan(1.15e-3);
    await tran(driver({ diode: true, contact: false }), "20u", "20m");
  });

  it("an inductance of 0 gives the plain resistive coil", async () => {
    expect(Math.max(...(await tran(driver({ lcoil: "0" }), "20u", "20m")).y("v(sw)"))).toBeLessThan(12.1);
  });
});

describe("flyback check", () => {
  it("names the relay and the transistor, and is quiet once there is a diode", () => {
    expect(flyback(driver())).toHaveLength(1);
    expect(flyback(driver())[0]).toMatch(/^No flyback diode across K1's coil: when Q1 turns off/);
    expect(flyback(driver({ q: "nmos" }))).toHaveLength(1);
    expect(flyback(driver({ diode: true }))).toEqual([]);
    expect(flyback(driver({ lcoil: "0" }))).toEqual([]);
  });

  it("isn't fooled by a transistor that only shares the supply, behind a fuse and a switch", () => {
    const b = new NetBuilder();
    b.part("battery", ["bat", "0"]);
    b.part("fuse", ["bat", "f"]);
    b.part("switch", ["f", "vcc"], { state: "closed" });
    b.part("button_no", ["vcc", "k"]);
    b.part("relay_spst", ["k", "0", "", ""]);
    b.part("relay_spst", ["vcc", "low", "", ""]);
    b.part("button_no", ["low", "0"]);
    b.part("npn", ["vcc", "b", "e"]);
    expect(flyback(b)).toEqual([]);
  });
});

describe("fuse in a transient run", () => {
  const blowAt = async (over: number, speed: string, stop: string) => {
    const b = new NetBuilder();
    b.part("vdc", ["a", "0"], { V: String(10 * over) });
    b.part("fuse", ["a", "b"], { rating: "1", speed });
    b.part("resistor", ["b", "0"], { R: "10" });
    const { r, nl, y } = await tran(b, String(Number(stop) / 1000), stop);
    const [trip] = tripsIn(r, nl.spiceNames, b.c.parts);
    if (trip) expect(Math.abs(y(nl.currents.get(trip.id)!).at(-1)!)).toBeLessThan(1e-6);
    return trip;
  };
  it("carries its rated current for good", async () => {
    expect(await blowAt(1, "fast", "20")).toBeUndefined();
    expect(await blowAt(1, "slow", "100")).toBeUndefined();
  });
  it("blows sooner the bigger the overload, and a slow one later: −τ·ln(1 − 1.05/n²)", async () => {
    for (const [n, speed, tau, stop] of [[2, "fast", 0.5, "1"], [10, "fast", 0.5, "0.05"], [2, "slow", 10, "20"], [10, "slow", 10, "1"]] as const) {
      const trip = (await blowAt(n, speed, stop))!;
      const want = -tau * Math.log(1 - 1.05 / (n * n));
      // the latch adds up to a millisecond or so, and the resistance in series takes a little off
      expect(Math.abs(trip.t - want)).toBeLessThan(0.06 * want + 1.5e-3);
      expect(timedTripMessage(trip, eng)).toMatch(/^F1 blew [\d.]+ m?s into this run\.$/);
    }
  });
  it("a slow fuse survives a surge that blows a fast one", async () => {
    for (const [speed, blows] of [["fast", true], ["slow", false]] as const) {
      const b = new NetBuilder();
      b.part("vpulse", ["a", "0"], { v1: "8", v2: "50", delay: "10m", width: "50m", period: "10" });
      b.part("fuse", ["a", "b"], { rating: "1", speed });
      b.part("resistor", ["b", "0"], { R: "10" });
      const { r, nl } = await tran(b, "1m", "500m");
      expect(tripsIn(r, nl.spiceNames, b.c.parts).length > 0).toBe(blows);
    }
  });
});

describe("temperature", () => {
  const diode = (temp?: string, extra = "") => {
    const b = new NetBuilder();
    b.part("vdc", ["a", "0"], { V: "5" });
    b.part("resistor", ["a", "k"], { R: "4.3k" });
    b.part("diode", ["k", "0"]);
    b.b.analysis({ kind: "op", temp, extra });
    return b.c;
  };
  const vf = async (c: ReturnType<typeof diode>, analysis: "main" | "op" = "main") => (await runNetlist(generateNetlist(c, { analysis }).text)).vectors.find((v) => v.name === "v(k)")!.re[0];
  it("a diode drops about 2 mV less per degree, in live runs too, and the setting doesn't stay for the next run", async () => {
    const room = await vf(diode());
    for (const kind of ["main", "op"] as const) {
      const slope = ((await vf(diode("85"), kind)) - (await vf(diode("-40"), kind))) / 125;
      expect(slope).toBeGreaterThan(-2.6e-3);
      expect(slope).toBeLessThan(-1.4e-3);
    }
    expect(await vf(diode())).toBe(room);
    expect(await vf(diode("27"))).toBeCloseTo(room, 9);
  });
  it("refuses nonsense, and wins over a .temp in the extra directives with a warning", async () => {
    expect(generateNetlist(diode("hot")).errors.join()).toMatch(/Temperature: |hot/);
    expect(generateNetlist(diode("-300")).errors.join()).toMatch(/below absolute zero/);
    const both = generateNetlist(diode("85", ".temp 0"));
    expect(both.warnings.join()).toMatch(/85 °C, is used/);
    expect(both.text.match(/^\.temp.*$/gm)).toEqual([".temp 85"]);
    // alone, the directive works as before
    expect(generateNetlist(diode(undefined, ".temp 0")).text).toMatch(/^\.temp 0$/m);
  });
  it("can be swept like a part's value, and survives a file", () => {
    const c = diode("85");
    c.analysis = { ...c.analysis, kind: "dc", sweep: { on: true, part: TEMP_ID, param: "temp", values: "-40 27 85" } };
    const t = sweepTarget(c)!;
    expect(t.values).toEqual(["-40", "27", "85"]);
    expect(sweepLabel(TEMP_PART, sweepableParams(TEMP_PART)[0], "-40")).toBe("T=-40°C");
    expect(withValue(c, TEMP_ID, "temp", "-40").analysis.temp).toBe("-40");
    expect(parseCircuit(JSON.parse(JSON.stringify(c))).analysis.temp).toBe("85");
    expect(parseCircuit({ ...c, analysis: { ...c.analysis, temp: 5 as unknown as string } }).analysis.temp).toBeUndefined();
  });
});

it("an expression finds a probe by V(name), as the hint in the results panel writes it", async () => {
  const b = new NetBuilder();
  b.part("vdc", ["x", "0"], { V: "4" });
  b.part("resistor", ["x", "y"]);
  b.part("resistor", ["y", "0"]);
  b.b.analysis({ kind: "tran" });
  const r = await runNetlist(generateNetlist(b.c).text);
  expect(evalExpr("V(out)/V(in)", r, { "v(x)": "in", "v(y)": "out" })[0].re[0]).toBeCloseTo(0.5, 6);
});

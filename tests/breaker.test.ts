import { describe, expect, it } from "vitest";
import { runNetlist } from "../src/sim/engine";
import { defaultParams, getDef } from "../src/parts/library";
import { fusesToBlow } from "../src/model/fuse";
import type { EmitCtx } from "../src/parts/types";

function partSpice(type: string, name: string, nets: string[], params: Record<string, string> = {}, analysis: EmitCtx["analysis"] = "tran") {
  const def = getDef(type);
  const models: string[] = [];
  const inst = { id: name, type, name, x: 0, y: 0, rot: 0 as const, mirror: false, params: { ...defaultParams(def), ...params } };
  const lines = def.spice!(inst, nets, { model: (t) => void (models.includes(t) || models.push(t)), include() {}, error() {}, name: (p = def.prefix) => (name.startsWith(p) ? name : `${p}${name}`), analysis });
  return [...models, ...lines];
}

/** A 16 A type-B breaker feeding a load that draws `amps` from 220 V; returns the time it tripped (or null). */
async function tripTime(amps: number, stop: number, ac = false): Promise<number | null> {
  const src = ac ? "V1 l 0 DC 0 SIN(0 311.127 50)" : "V1 l 0 DC 220";
  const r = await runNetlist(["* breaker", src, ...partSpice("breaker", "CB1", ["l", "x"]), `R1 x 0 ${220 / amps}`, `.tran ${ac ? "0.5m" : "10m"} ${stop}`, ".end"].join("\n"));
  expect(r.ok, r.errors.join("\n")).toBe(true);
  expect(r.stoppedAt).toBeUndefined();
  const t = r.x!.re;
  const tr = r.vectors.find((v) => v.name === "v(rcb1_tr)")!.re;
  const k = tr.findIndex((v) => v > 0.5);
  return k < 0 ? null : t[k];
}

describe("circuit breaker", () => {
  it("carries a small overload but trips on a lasting one, sooner when it is bigger", async () => {
    expect(await tripTime(17, 120)).toBeNull(); // 1.06 × rating: holds
    const t2 = (await tripTime(32, 60))!; // 2 ×: about 20 s
    const t3 = (await tripTime(48, 60))!; // 3 ×: about 9 s
    expect(t2).toBeGreaterThan(15);
    expect(t2).toBeLessThan(30);
    expect(t3).toBeGreaterThan(5);
    expect(t3).toBeLessThan(t2);
  }, 60000);

  it("trips at once on a short circuit (type B: over 5 × rating)", async () => {
    const t = (await tripTime(200, 1))!;
    expect(t).toBeLessThan(0.05);
  }, 60000);

  it("heats on the RMS current of an AC load", async () => {
    // 32 A RMS from the 50 Hz mains trips like 32 A DC
    const t = (await tripTime(32, 40, true))!;
    expect(t).toBeGreaterThan(15);
    expect(t).toBeLessThan(30);
  }, 120000);

  it("once tripped it stays open: no current flows after the trip", async () => {
    const r = await runNetlist(["* breaker", "V1 l 0 DC 220", ...partSpice("breaker", "CB1", ["l", "x"]), "R1 x 0 1", ".tran 1m 0.5", ".end"].join("\n"));
    const i = r.vectors.find((v) => v.name === "i(vrcb1_s)")!.re;
    expect(Math.abs(i.at(-1)!)).toBeLessThan(1e-3);
  });

  it("in a live run it trips above 1.13 × its rating, and only when it is on", () => {
    const part = (state: string) => ({ id: "cb", type: "breaker", name: "CB1", x: 0, y: 0, rot: 0 as const, mirror: false, params: { ...defaultParams(getDef("breaker")), state } });
    expect(fusesToBlow([part("on")], { cb: 17 })).toEqual([]);
    expect(fusesToBlow([part("on")], { cb: 19 })).toMatchObject([{ name: "CB1", state: "tripped" }]);
    expect(fusesToBlow([part("off")], { cb: 19 })).toEqual([]);
  });
});

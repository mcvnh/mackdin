import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { runNetlist } from "../src/sim/engine";
import { snapshotAt } from "../src/sim/snapshot";

describe("transient playback", () => {
  it("shows the run's values at the chosen moment, interpolated between samples", async () => {
    const c = EXAMPLES.find((e) => e.id === "wipers")!.build();
    const nl = generateNetlist(c, { analysis: "main", saveCurrents: true });
    const r = await runNetlist(nl.text);
    expect(r.ok, r.errors.join("\n")).toBe(true);
    const wiper = c.parts.find((p) => p.name === "M1")!;
    const pump = c.parts.find((p) => p.name === "PUMP")!;

    // during the wash press the pump draws current and the wiper shaft is turning
    const during = snapshotAt(r, nl, c, 0.5);
    expect(Math.abs(during.partI[pump.id])).toBeGreaterThan(0.01);
    expect(during.nodeV["rm1_w"]).toBeGreaterThan(100);
    // two-pin parts get pin currents for the current-flow dots: in at one pin, out at the other
    expect(during.pinI![pump.id][0]).toBeCloseTo(-during.pinI![pump.id][1], 9);
    expect(during.pinI![wiper.id]).toBeUndefined();

    // after the wipes the blades are parked and the shaft is still
    const after = snapshotAt(r, nl, c, 7.5);
    expect(Math.abs(after.nodeV["rm1_w"])).toBeLessThan(1);

    // between two samples the value is interpolated
    const x = r.x!.re;
    const k = Math.floor(x.length / 2);
    const mid = (x[k] + x[k + 1]) / 2;
    const v = r.vectors.find((q) => q.name === "v(rm1_th)")!.re;
    expect(snapshotAt(r, nl, c, mid).nodeV["rm1_th"]).toBeCloseTo((v[k] + v[k + 1]) / 2, 9);
  });
});

import { describe, expect, it, beforeAll } from "vitest";
import { compressToEncodedURIComponent } from "lz-string";
import { defaultAnalysis } from "../src/model/types";
import { fromShareHash, parseCircuit, serialize, shareUrl } from "../src/io/persist";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";
import { defaultParams, PARTS } from "../src/parts/library";
import { sweepTarget, TEMP_ID } from "../src/sim/sweep";

beforeAll(() => {
  (globalThis as { window?: unknown }).window = { location: { href: "https://example.test/app" } };
});

describe("save and share", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s survives a share link round trip", (_id, ex) => {
    const c = ex.build();
    const url = shareUrl(c);
    const back = fromShareHash(new URL(url).hash)!;
    expect(back).not.toBeNull();
    // ids are regenerated, but the netlist must be identical
    expect(generateNetlist(back).text).toBe(generateNetlist(c).text);
    // a sweep goes on pointing at the same part
    const named = ({ parts, analysis: a }: typeof c) => (a.sweep ? { ...a, sweep: { ...a.sweep, part: parts.find((p) => p.id === a.sweep!.part)?.name } } : a);
    expect(named(back)).toEqual(named(c));
  });
  it("survives a file round trip", () => {
    const c = EXAMPLES[0].build();
    expect(parseCircuit(JSON.parse(serialize(c)))).toEqual(c);
  });
  it("rejects garbage and drops unknown parts", () => {
    expect(() => parseCircuit({ nope: 1 })).toThrow();
    const c = parseCircuit({ parts: [{ id: "a", type: "flux-capacitor" }], wires: [] });
    expect(c.parts).toEqual([]);
    expect(fromShareHash("#c=not-valid")).toBeNull();
  });
});

describe("a part sweep in a share link", () => {
  const board = () =>
    parseCircuit({
      title: "Divider",
      // ids that don't match the order of the parts, one of them looking like a link's own
      parts: [
        { id: "p2", type: "resistor", name: "R1", params: { R: "10k" } },
        { id: "k7x", type: "resistor", name: "R2", params: { R: "20k" } },
        { id: "p0", type: "resistor", name: "R3", params: { R: "30k" } },
      ],
      wires: [],
    });
  const share = (c: ReturnType<typeof board>) => fromShareHash(new URL(shareUrl(c)).hash)!;

  it("still sweeps the same parts, and temperature, when opened", () => {
    const c = board();
    c.analysis.sweep = {
      on: true, part: "p2", param: "R", values: "10k ±5%",
      more: [{ part: "k7x", param: "R", values: "20k ±5%" }, { part: "p0", param: "R", values: "30k ±5%" }, { part: TEMP_ID, param: "temp", values: "0 50" }],
    };
    const dims = (x: typeof c) => sweepTarget(x)!.dims.map((d) => [d.part.name, d.param.key, d.values]);
    expect(dims(c).map((d) => d[0])).toEqual(["R1", "R2", "R3", "Temperature"]);
    const before = structuredClone(c.analysis);
    const back = share(c);
    expect(dims(back)).toEqual(dims(c));
    expect(c.analysis).toEqual(before);
    // sharing the opened copy again changes nothing
    expect(shareUrl(back)).toBe(shareUrl(c));
  });

  it("doesn't move the sweep of a deleted part to another part", () => {
    const c = board();
    c.analysis.sweep = { on: true, part: "p1", param: "R", values: "1k 2k" };
    expect(sweepTarget(c)).toBeNull();
    expect(sweepTarget(share(c))).toBeNull();
  });
});

describe("analysis settings from a link or file", () => {
  const link = (a: unknown) => `#c=${compressToEncodedURIComponent(JSON.stringify({ t: "x", p: [], w: [], a }))}`;
  const defaults = defaultAnalysis();

  it("wrong types become the defaults, so the editor can always draw them", () => {
    for (const a of [null, 5, "tran", [], { tran: null }, { dc: 5 }, { ac: [] }, { extra: {} }, { kind: "__proto__" }, { ac: { sweep: {} } }, { tran: { stop: {} } }, { temp: {} }, { sweep: 1 }])
      expect(fromShareHash(link(a))!.analysis, JSON.stringify(a)).toEqual(defaults);
    expect(fromShareHash(link({ sweep: { on: true, part: 1, param: {}, more: [null, { values: [] }] } }))!.analysis.sweep).toEqual({
      on: true, part: "1", param: "", values: "",
      more: [{ part: "", param: "", values: "" }, { part: "", param: "", values: "" }],
    });
  });

  it("numbers are read as text, and full settings come back unchanged", () => {
    expect(fromShareHash(link({ tran: { stop: 5 } }))!.analysis.tran).toEqual({ ...defaults.tran, stop: "5" });
    const full = {
      kind: "ac",
      tran: { step: "1u", stop: "1m", start: "0" },
      ac: { sweep: "lin", points: "9", fstart: "2", fstop: "3k" },
      dc: { source: "V1", start: "1", stop: "2", step: "0.1" },
      extra: ".ic v(a)=1\n",
      temp: "85",
      sweep: { on: true, part: "p1", param: "r", values: "1k 2k", more: [{ part: "p2", param: "c", values: "1n" }] },
    };
    expect(fromShareHash(link(full))!.analysis).toEqual(full);
  });
});

describe("circuit notes", () => {
  const ecm = () => EXAMPLES.find((e) => e.id === "ecm")!.build();

  it("are saved, shared and opened again", () => {
    const c = ecm();
    expect(c.notes).toMatch(/^An engine control module/);
    expect(parseCircuit(JSON.parse(serialize(c))).notes).toBe(c.notes);
    expect(fromShareHash(new URL(shareUrl(c)).hash)!.notes).toBe(c.notes);
  });

  it("are left out when blank or not text, and capped in length", () => {
    const base = { title: "t", parts: [], wires: [] };
    expect(parseCircuit({ ...base, notes: "  \n " }).notes).toBeUndefined();
    expect(parseCircuit({ ...base, notes: 42 }).notes).toBeUndefined();
    expect("notes" in parseCircuit(base)).toBe(false);
    expect(parseCircuit({ ...base, notes: "x".repeat(9000) }).notes).toHaveLength(5000);
  });
});

describe("parts with settings missing from a link or file", () => {
  const link = (type: string, params?: unknown) =>
    fromShareHash(`#c=${compressToEncodedURIComponent(JSON.stringify({ t: "x", p: [[type, "X1", 0, 0, 0, 0, params]], w: [], a: { kind: "op" } }))}`)!;

  it.each(PARTS.map((d) => [d.type, d] as const))("%s gets its defaults, and simulates as a new one does", (type, def) => {
    const full = link(type, defaultParams(def));
    for (const params of [undefined, null, {}]) {
      const c = link(type, params);
      expect(c.parts[0].params).toEqual(defaultParams(def));
      expect(generateNetlist(c).text).toBe(generateNetlist(full).text);
    }
  });
  it("keeps the settings that are given, blank ones too", () => {
    const { params } = link("led", { color: "green", irated: "" }).parts[0];
    expect(params).toMatchObject({ color: "green", irated: "", imax: "30m" });
  });
  it("fills in the parts inside a component", () => {
    const inner = { title: "", parts: [{ id: "a", type: "led", name: "D1", x: 0, y: 0, rot: 0, mirror: false, params: {} }], wires: [], analysis: defaultAnalysis() };
    const def = { id: "missing-inside", rev: 1, name: "Lamp", prefix: "U", ports: [], params: [{ key: "gain", default: "7" }], circuit: inner };
    const c = parseCircuit({ title: "", parts: [{ id: "u", type: "user:missing-inside:1", name: "U1", x: 0, y: 0 }], wires: [], components: { x: def } });
    expect(c.parts[0].params).toEqual({ gain: "7" });
    expect(Object.values(c.components!)[0].circuit.parts[0].params.irated).toBe("20m");
  });
  it("drops a part named after something every object has", () => {
    expect(link("constructor", {}).parts).toEqual([]);
    expect(link("toString", {}).parts).toEqual([]);
  });
});

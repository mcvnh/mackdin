import { describe, expect, it, beforeAll } from "vitest";
import { fromShareHash, parseCircuit, serialize, shareUrl } from "../src/io/persist";
import { EXAMPLES } from "../src/io/examples";
import { generateNetlist } from "../src/model/netlist";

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
    expect(back.analysis).toEqual(c.analysis);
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

import { describe, expect, it } from "vitest";
import {
  LIBRARY_KEY,
  StorageFullError,
  deleteSaved,
  duplicateSaved,
  exportAll,
  getSaved,
  importText,
  listSaved,
  renameSaved,
  saveCircuit,
} from "../src/io/library";
import { serialize } from "../src/io/persist";
import { EXAMPLES } from "../src/io/examples";

/** In-memory stand-in for localStorage. */
const memory = (quota = Infinity) => {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > quota) throw new DOMException("full", "QuotaExceededError");
      m.set(k, v);
    },
  };
};
const ex = (i: number) => EXAMPLES[i].build();

describe("circuit library (browser storage)", () => {
  it("saves new circuits and lists them newest first", async () => {
    const s = memory();
    const a = saveCircuit(ex(0), null, s);
    await new Promise((r) => setTimeout(r, 2));
    const b = saveCircuit(ex(1), null, s);
    const list = listSaved(s);
    expect(list.map((e) => e.id)).toEqual([b.id, a.id]);
    expect(list[0]).toMatchObject({ title: EXAMPLES[1].title, parts: ex(1).parts.length, wires: ex(1).wires.length });
  });

  it("saving again with the same id overwrites, and the entry moves to the top", () => {
    const s = memory();
    const a = saveCircuit(ex(0), null, s);
    saveCircuit(ex(1), null, s);
    const changed = { ...ex(0), title: "Edited filter", parts: ex(0).parts.slice(1) };
    const again = saveCircuit(changed, a.id, s);
    expect(again.id).toBe(a.id);
    expect(again.created).toBe(a.created);
    const list = listSaved(s);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ id: a.id, title: "Edited filter", parts: ex(0).parts.length - 1 });
    expect(getSaved(a.id, s)!.circuit.title).toBe("Edited filter");
  });

  it("renames, duplicates and deletes", () => {
    const s = memory();
    const a = saveCircuit(ex(0), null, s);
    renameSaved(a.id, "  My filter  ", s);
    expect(getSaved(a.id, s)).toMatchObject({ title: "My filter", circuit: { title: "My filter" } });
    const copy = duplicateSaved(a.id, s)!;
    expect(copy.id).not.toBe(a.id);
    expect(copy.title).toBe("My filter (copy)");
    deleteSaved(a.id, s);
    expect(listSaved(s).map((e) => e.id)).toEqual([copy.id]);
  });

  it("exports everything and imports it into another browser without losing circuits", () => {
    const s = memory();
    for (const i of [0, 1, 2]) saveCircuit(ex(i), null, s);
    const file = exportAll(s);
    const other = memory();
    saveCircuit(ex(3), null, other);
    expect(importText(file, other)).toHaveLength(3);
    expect(listSaved(other)).toHaveLength(4);
    // importing the same file again adds copies with new ids instead of overwriting
    expect(importText(file, other)).toHaveLength(3);
    const ids = listSaved(other).map((e) => e.id);
    expect(new Set(ids).size).toBe(7);
    expect(getSaved(ids[0], other)!.circuit.parts.length).toBeGreaterThan(0);
  });

  it("imports a single downloaded circuit file", () => {
    const s = memory();
    expect(importText(serialize(ex(2)), s)).toHaveLength(1);
    expect(listSaved(s)[0].title).toBe(EXAMPLES[2].title);
  });

  it("imports files exported when the app was called OpenCircuits", () => {
    const s = memory();
    const old = (text: string) => text.replace('"mackdin/1"', '"opencircuit/1"').replace('"mackdin-library/1"', '"opencircuit-library/1"');
    expect(importText(old(serialize(ex(2))), s)).toHaveLength(1);
    const mine = memory();
    const a = saveCircuit(ex(0), null, mine);
    const other = memory();
    const [b] = importText(old(exportAll(mine)), other);
    expect(getSaved(b.id, other)!.circuit.parts).toEqual(a.circuit.parts);
  });

  it("rejects files that aren't circuits and survives corrupt storage", () => {
    const s = memory();
    expect(() => importText("not json", s)).toThrow(/JSON/);
    expect(() => importText(JSON.stringify({ hello: 1 }), s)).toThrow(/MackDin/);
    s.m.set(LIBRARY_KEY, "{broken");
    expect(listSaved(s)).toEqual([]);
    s.m.set(LIBRARY_KEY, JSON.stringify({ circuits: [{ id: "x", circuit: { nope: true } }, { id: "y", circuit: ex(0) }] }));
    expect(listSaved(s).map((e) => e.id)).toEqual(["y"]);
  });

  it("reports a full browser storage clearly", () => {
    const s = memory(100);
    expect(() => saveCircuit(ex(0), null, s)).toThrow(StorageFullError);
  });
});

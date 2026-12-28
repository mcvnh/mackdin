import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CircuitBuilder } from "../src/io/examples";
import { fromShareHash, parseCircuit, serialize, shareUrl } from "../src/io/persist";
import { generateNetlist } from "../src/model/netlist";
import { noteColors, noteLines, noteSize } from "../src/parts/note";
import { partBox, routeWire } from "../src/editor/router";

// the store reads browser storage and the colour scheme when it loads
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});

let useStore: typeof import("../src/store/store").useStore;
let clip: typeof import("../src/ui/clipboard");
beforeAll(async () => {
  ({ useStore } = await import("../src/store/store"));
  clip = await import("../src/ui/clipboard");
});

/** Battery, two resistors in series and ground: four parts, four wires. */
function divider() {
  const b = new CircuitBuilder("divider");
  const bat = b.add("vdc", 0, 100);
  const r1 = b.add("resistor", 100, 0);
  const r2 = b.add("resistor", 100, 200);
  const g = b.add("ground", 0, 250);
  b.wire([bat, 0], [r1, 0]).wire([r1, 1], [r2, 1]).wire([r2, 0], [bat, 1]).wire([bat, 1], [g, 0]);
  return b.c;
}

const st = () => useStore.getState();
const ids = () => st().circuit.parts.map((p) => p.id);

describe("groups", () => {
  beforeEach(() => st().loadCircuit(divider()));

  it("groups the selection with the wires between its parts", () => {
    const [, r1, r2] = ids();
    st().select([r1, r2], []);
    st().groupSelection();
    const g = st().circuit.groups!;
    expect(g).toHaveLength(1);
    expect(g[0].parts).toEqual([r1, r2]);
    // the wire from R1 to R2 joins the group; wires to the battery don't
    expect(g[0].wires).toEqual([st().circuit.wires[1].id]);
    expect(st().selWires).toEqual(g[0].wires);
  });

  it("selects a group whole, unless asked for one part", () => {
    const [bat, r1, r2] = ids();
    st().select([r1, r2], []);
    st().groupSelection();
    st().select([r1], []);
    expect(new Set(st().selParts)).toEqual(new Set([r1, r2]));
    st().select([r1], [], false, { single: true });
    expect(st().selParts).toEqual([r1]);
    // a shift-click adds or removes the whole group
    st().select([bat], []);
    st().select([r2], [], true);
    expect(new Set(st().selParts)).toEqual(new Set([bat, r1, r2]));
    st().select([r1], [], true);
    expect(st().selParts).toEqual([bat]);
  });

  it("merges groups that are grouped again, and ungroups in one undo step each", () => {
    const [bat, r1, r2, gnd] = ids();
    st().select([r1, r2], []);
    st().groupSelection();
    st().select([bat, gnd], []);
    st().groupSelection();
    expect(st().circuit.groups).toHaveLength(2);
    st().select([r1, bat], []);
    st().groupSelection();
    expect(st().circuit.groups).toHaveLength(1);
    expect(new Set(st().circuit.groups![0].parts)).toEqual(new Set([bat, r1, r2, gnd]));
    st().ungroupSelection();
    expect(st().circuit.groups).toBeUndefined();
    st().undo();
    expect(st().circuit.groups).toHaveLength(1);
  });

  it("forgets deleted members, and a group left with one member", () => {
    const [bat, r1] = ids();
    st().select([bat, r1], []);
    st().groupSelection();
    // the wire between them is a member too
    expect(st().circuit.groups![0].wires).toHaveLength(1);
    st().select([r1], st().circuit.groups![0].wires, false, { single: true });
    st().deleteSelection();
    expect(st().circuit.groups).toBeUndefined();
  });

  it("pastes copies as a new group of their own", () => {
    const [, r1, r2] = ids();
    st().select([r1, r2], []);
    st().groupSelection();
    st().copy();
    st().paste();
    const groups = st().circuit.groups!;
    expect(groups).toHaveLength(2);
    expect(new Set(groups[1].parts)).toEqual(new Set(st().selParts));
    expect(groups[1].parts.some((id) => groups[0].parts.includes(id))).toBe(false);
    expect(groups[1].wires).toHaveLength(1);
  });

  it("keeps groups through files, share links and the system clipboard", () => {
    const [, r1, r2] = ids();
    st().select([r1, r2], []);
    st().groupSelection();
    const c = st().circuit;
    const fromFile = parseCircuit(JSON.parse(serialize(c)));
    expect(fromFile.groups).toEqual(c.groups);
    const fromLink = fromShareHash(new URL(shareUrl(c, "https://example.test/")).hash)!;
    expect(fromLink.groups).toHaveLength(1);
    expect(fromLink.groups![0].parts.map((id) => fromLink.parts.find((p) => p.id === id)!.name)).toEqual(["R1", "R2"]);
    st().copy();
    expect(clip.decodeClip(clip.encodeClip(st().clipboard!))!.groups).toEqual(c.groups);
    // copied in a tab still running the app under its old name
    const old = clip.encodeClip(st().clipboard!).replace(clip.CLIP_PREFIX, "opencircuits-clipboard:");
    expect(clip.decodeClip(old)!.groups).toEqual(c.groups);
  });

  it("drops group members a file doesn't have", () => {
    const c = divider();
    const file = { ...c, groups: [{ id: "g1", parts: [c.parts[0].id, "nope"], wires: [] }, { id: "g2", parts: [c.parts[1].id, c.parts[2].id], wires: ["gone"] }] };
    expect(parseCircuit(file).groups).toEqual([{ id: "g2", parts: [c.parts[1].id, c.parts[2].id], wires: [] }]);
  });
});

describe("group names", () => {
  beforeEach(() => st().loadCircuit(divider()));
  const group = () => st().circuit.groups![0];

  it("names a group, keeps the name through merging, and clears it", () => {
    const [bat, r1, r2, gnd] = ids();
    st().select([r1, r2], []);
    st().groupSelection();
    st().renameGroup(group().id, "  Divider   chain ");
    expect(group().name).toBe("Divider chain");
    st().select([bat, gnd], []);
    st().groupSelection();
    st().select([r1, bat], []);
    st().groupSelection();
    expect(st().circuit.groups).toHaveLength(1);
    expect(group().name).toBe("Divider chain");
    st().renameGroup(group().id, "");
    expect(group().name).toBeUndefined();
    st().undo();
    expect(group().name).toBe("Divider chain");
  });

  it("keeps the name in files, share links, the clipboard and pasted copies", () => {
    const [, r1, r2] = ids();
    st().select([r1, r2], []);
    st().groupSelection();
    st().renameGroup(group().id, "Divider");
    const c = st().circuit;
    expect(parseCircuit(JSON.parse(serialize(c))).groups![0].name).toBe("Divider");
    expect(fromShareHash(new URL(shareUrl(c, "https://example.test/")).hash)!.groups![0].name).toBe("Divider");
    st().copy();
    expect(clip.decodeClip(clip.encodeClip(st().clipboard!))!.groups![0].name).toBe("Divider");
    st().paste();
    expect(st().circuit.groups!.map((g) => g.name)).toEqual(["Divider", "Divider"]);
  });
});

describe("notes on the board", () => {
  it("wraps long lines at spaces and sizes the card to the text", () => {
    const long = "The divider halves the battery voltage, so the output sits at about 4.5 V with no load.";
    const lines = noteLines(`Title\n${long}`);
    expect(lines[0]).toBe("Title");
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.every((l) => l.length <= 44)).toBe(true);
    expect(lines.slice(1).join(" ")).toBe(long);
    const small = noteSize("Hi");
    const big = noteSize(`Title\n${long}`);
    expect(big.w).toBeGreaterThan(small.w);
    expect(big.h).toBeGreaterThan(small.h);
    expect(big.w % 10 + big.h % 10).toBe(0);
  });

  it("takes its own colors, with readable text on the background, and nothing but #rrggbb", () => {
    expect(noteColors({ text: "x" })).toEqual({ bg: undefined, text: undefined });
    expect(noteColors({ bg: "#FECACA" })).toEqual({ bg: "#fecaca", text: "#111827" });
    expect(noteColors({ bg: "#1f2937" })).toEqual({ bg: "#1f2937", text: "#ffffff" });
    expect(noteColors({ bg: "#1f2937", color: "#b91c1c" })).toEqual({ bg: "#1f2937", text: "#b91c1c" });
    // circuits come from links: a value that could load something is ignored
    expect(noteColors({ bg: "url(https://example.com/x)", color: "red" })).toEqual({ bg: undefined, text: undefined });
    const c = divider();
    c.parts.push({ id: "n1", type: "note", name: "1", x: 0, y: -100, rot: 0, mirror: false, params: { text: "Hi", bg: "#bfdbfe", color: "#1d4ed8" } });
    const back = fromShareHash(new URL(shareUrl(c, "https://example.test/")).hash)!;
    expect(back.parts.find((p) => p.type === "note")!.params).toMatchObject({ bg: "#bfdbfe", color: "#1d4ed8" });
  });

  it("is saved with the circuit but left out of the netlist and of wire routing", () => {
    const c = divider();
    const plain = generateNetlist(c);
    expect(plain.text).toContain("R1");
    c.parts.push({ id: "n1", type: "note", name: "1", x: 0, y: -100, rot: 0, mirror: false, params: { text: "Battery: 9 V" } });
    const withNote = generateNetlist(c);
    expect(withNote.text).toBe(plain.text);
    expect(withNote.warnings).toEqual(plain.warnings);
    expect(parseCircuit(JSON.parse(serialize(c))).parts.find((p) => p.id === "n1")!.params.text).toBe("Battery: 9 V");
    // a note sits from its top-left corner, sized by its text, whatever its rotation
    const b = partBox({ ...c.parts.at(-1)!, rot: 1 });
    expect(b).toEqual({ x1: 0, y1: -100, x2: noteSize("Battery: 9 V").w, y2: -100 + noteSize("Battery: 9 V").h });
    // a wire straight through the note stays straight
    const at = { x: -40, y: -90 };
    expect(routeWire(c, at, { x: 200, y: -90 })).toEqual([at, { x: 200, y: -90 }]);
  });
});

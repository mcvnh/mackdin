import { describe, expect, it } from "vitest";
import { CircuitBuilder, EXAMPLES } from "../src/io/examples";
import { fromShareHash, parseCircuit, serialize, shareUrl } from "../src/io/persist";
import { FOOTPRINT_PRESETS, kicadNetlist, physicalNetlist } from "../src/model/kicad";
import type { BoardLink, Circuit, Pt } from "../src/model/types";
import { PARTS } from "../src/parts/library";
import { at, checkBoard } from "../src/perfboard/check";
import { emptyBoard, holeName, holesAlong } from "../src/perfboard/layout";
import { boardNetlist, putAt } from "../src/perfboard/parts";
import { shapeOf } from "../src/perfboard/shapes";

const link = (id: string, kind: BoardLink["kind"], ...points: [number, number][]): BoardLink => ({ id, kind, points: points.map(([x, y]) => ({ x, y })) });

/** A 9 V header, a resistor and an LED in a loop. */
function ledLoop() {
  const b = new CircuitBuilder("LED");
  const v = b.add("vdc", 0, 100, { params: { V: "9" } });
  const r = b.add("resistor", 100, 40, { params: { R: "470" } });
  const d = b.add("led", 200, 100, { rot: 1 });
  const g = b.add("ground", 0, 200);
  b.wire([v, 0], [r, 0]);
  b.wire([r, 1], [d, 0]);
  b.wire([d, 1], [g, 0]);
  b.wire([v, 1], [g, 0]);
  const c = structuredClone(b.c) as Circuit;
  const key = (type: string) => `/${c.parts.find((p) => p.type === type)!.id}`;
  c.perfboard = {
    ...emptyBoard(12, 10),
    // V1: + at (0,0), − at (0,1). R1 at row 0, holes 2 and 6. LED: anode is pad 2
    places: { [key("vdc")]: { x: 0, y: 0, rot: 1 }, [key("resistor")]: { x: 2, y: 0, rot: 0 }, [key("led")]: { x: 6, y: 3, rot: 3 } },
  };
  return { c, key };
}
const check = (c: Circuit) => checkBoard(boardNetlist(c), c.perfboard!);

describe("shapes", () => {
  it("cover every pad of every footprint the rules choose", () => {
    const seen = new Set<string>();
    for (const def of PARTS) {
      const models = def.params.find((p) => p.key === "model")?.options?.map((o) => o.value) ?? [""];
      for (const model of models) {
        const params = { ...Object.fromEntries(def.params.map((p) => [p.key, p.default])), ...(model ? { model } : {}) };
        const c: Circuit = { ...new CircuitBuilder("x").c, parts: [{ id: "a", type: def.type, name: "A1", x: 0, y: 0, rot: 0, mirror: false, params }] };
        for (const p of physicalNetlist(c, { handSoldered: true }).parts) {
          seen.add(p.spec.fp);
          const s = shapeOf(p.spec.fp, p.pins.map((q) => q.pad));
          expect(s.unknown, p.spec.fp).toBeUndefined();
          const pads = new Set(s.pads.map((q) => q.n));
          for (const q of p.pins) expect(pads.has(q.pad), `${p.spec.fp} pad ${q.pad}`).toBe(true);
        }
      }
    }
    expect(seen.size).toBeGreaterThan(15);
  });

  it("have a hole of their own for every pad, inside their room", () => {
    for (const fp of [...Object.values(FOOTPRINT_PRESETS).flat(), "Diode_THT:Diode_Bridge_Vishay_KBL", "Package_DIP:DIP-14_W7.62mm", "Button_Switch_THT:SW_PUSH_6mm"]) {
      const s = shapeOf(fp);
      expect(new Set(s.pads.map(at)).size, fp).toBe(s.pads.length);
      for (const p of s.pads) {
        expect(Number.isInteger(p.x) && Number.isInteger(p.y), fp).toBe(true);
        expect(p.x > s.room.x1 && p.x < s.room.x2 && p.y > s.room.y1 && p.y < s.room.y2, fp).toBe(true);
      }
    }
  });

  it("follow KiCad's pads", () => {
    const pads = (fp: string, span?: number) => shapeOf(fp, [], span).pads.map((p) => `${p.n}@${p.x},${p.y}`).join(" ");
    expect(pads("Package_DIP:DIP-8_W7.62mm")).toBe("1@0,0 2@0,1 3@0,2 4@0,3 5@3,3 6@3,2 7@3,1 8@3,0");
    expect(pads("Diode_THT:Diode_Bridge_DIP-4_W7.62mm_P5.08mm")).toBe("1@0,0 2@0,2 3@3,2 4@3,0");
    expect(pads("Potentiometer_THT:Potentiometer_Bourns_3386P_Vertical")).toBe("1@0,0 2@1,-1 3@0,-2");
    const r = "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal";
    expect(pads(r)).toBe("1@0,0 2@4,0");
    expect(pads(r, 6)).toBe("1@0,0 2@6,0");
    expect(pads(r, 1)).toBe("1@0,0 2@4,0".replace("4", String(shapeOf(r).span!.min)));
  });

  it("put surface-mount chips on a breakout board and draw unknown footprints as a header", () => {
    expect(shapeOf("Package_SO:SOIC-8_3.9x4.9mm_P1.27mm")).toMatchObject({ adapter: true, look: "dip" });
    expect(shapeOf("My_Lib:Thing", ["1", "2", "3"])).toMatchObject({ unknown: true });
    expect(shapeOf("My_Lib:Thing", ["1", "2", "3"]).pads).toHaveLength(3);
  });
});

describe("checking a layout", () => {
  it("lists what is still to connect, until it is", () => {
    const { c } = ledLoop();
    const a = check(c);
    expect(a.waiting).toEqual([]);
    expect(a.problems).toEqual([]);
    expect(a.missing).toHaveLength(3);
    const led = a.placed.find((p) => p.part.type === "led")!;
    const hole = (n: string): Pt => led.pads.find((p) => p.n === n)!;
    c.perfboard!.links = [
      link("a", "trace", [0, 0], [2, 0]),
      link("b", "trace", [6, 0], [hole("2").x, hole("2").y]),
      link("c", "trace", [0, 1], [0, 5], [6, 5], [hole("1").x, hole("1").y]),
    ];
    // the anode is above the cathode, so neither trace runs through the other lead
    expect([hole("2"), hole("1")].map(at)).toEqual(["6,2", "6,3"]);
    const done = check(c);
    expect(done.missing).toEqual([]);
    expect(done.problems).toEqual([]);
    expect(done.linkNets.get("c")).toEqual(["GND"]);
  });

  it("finds a short circuit, but lets jumpers pass over", () => {
    const { c } = ledLoop();
    c.perfboard!.links = [link("a", "trace", [0, 0], [0, 1])];
    expect(check(c).problems).toMatchObject([{ kind: "short" }]);
    // a trace joins every hole it passes; a jumper only its ends
    c.perfboard!.links = [link("a", "trace", [1, 0], [7, 0])];
    expect(check(c).problems).toMatchObject([{ kind: "short" }]);
    c.perfboard!.links = [link("a", "jumper", [1, 0], [7, 0])];
    expect(check(c).problems).toEqual([]);
  });

  it("finds shared holes, parts in each other's way, covered wire ends and parts off the board", () => {
    const { c, key } = ledLoop();
    c.perfboard!.links = [link("a", "jumper", [2, 0], [9, 9])];
    expect(check(c).problems.map((p) => p.kind)).toEqual(["hole"]);
    c.perfboard!.links = [link("a", "jumper", [4, 0], [9, 9])];
    expect(check(c).problems.map((p) => p.kind)).toEqual(["covered"]);
    c.perfboard!.links = [];
    c.perfboard!.places[key("led")] = { x: 4, y: 1, rot: 3 };
    expect(check(c).problems.map((p) => p.kind)).toContain("overlap");
    c.perfboard!.places[key("led")] = { x: 40, y: 1, rot: 3 };
    expect(check(c).problems.map((p) => p.kind)).toEqual(["outside"]);
  });

  it("keeps a part's place when it is renamed, and drops it when it is deleted", () => {
    const { c, key } = ledLoop();
    c.parts = c.parts.map((p) => ({ ...p, name: p.type === "led" ? "LAMP" : p.name }));
    expect(check(c).placed.map((p) => p.part.ref)).toContain("LAMP");
    const led = key("led");
    c.parts = c.parts.filter((p) => p.type !== "led");
    expect(check(c).placed).toHaveLength(2);
    expect(parseCircuit(c).perfboard!.places[led]).toBeUndefined();
  });

  it("keeps mains off the board, on through a fuse but not through a transformer", () => {
    const b = new CircuitBuilder("mains");
    const m = b.add("mains", 0, 100);
    const f = b.add("fuse", 100, 40);
    const t = b.add("transformer", 220, 100);
    const r = b.add("resistor", 400, 100, { rot: 1 });
    const g = b.add("ground", 0, 300);
    b.wire([m, 0], [f, 0]);
    b.wire([f, 1], [t, 0]);
    b.wire([m, 1], [g, 0]);
    b.wire([t, 1], [g, 0]);
    b.wire([t, 2], [r, 0]);
    b.wire([t, 3], [r, 1]);
    const nl = boardNetlist(b.c);
    const net = (type: string, pad: string) => nl.parts.find((p) => p.type === type)!.pins.get(pad)!.net;
    expect(nl.mains.has(net("fuse", "2"))).toBe(true);
    expect(nl.mains.has("GND")).toBe(true);
    expect(nl.mains.has(net("resistor", "1"))).toBe(false);
    expect(checkBoard(nl, emptyBoard()).problems[0].kind).toBe("mains");
  });
});

describe("saving a layout", () => {
  it("survives a file and a share link", () => {
    const { c } = ledLoop();
    c.perfboard!.links = [{ ...link("a", "trace", [0, 0], [2, 0]), auto: true }, link("b", "jumper", [1, 5], [8, 7])];
    expect(parseCircuit(JSON.parse(serialize(c))).perfboard).toEqual(c.perfboard);
    const back = fromShareHash(new URL(shareUrl(c, "https://x.test/")).hash)!;
    const [a, b] = [check(c), check(back)];
    expect(b.placed.map((p) => [p.part.ref, p.place])).toEqual(a.placed.map((p) => [p.part.ref, p.place]));
    expect(back.perfboard!.links.map(({ id: _, ...l }) => l)).toEqual(c.perfboard!.links.map(({ id: _, ...l }) => l));
    const { perfboard: _, ...plain } = c;
    expect("perfboard" in parseCircuit(plain)).toBe(false);
  });

  it("drops what is malformed", () => {
    const { c, key } = ledLoop();
    const k = key("led");
    const load = (perfboard: unknown) => parseCircuit({ ...c, perfboard }).perfboard;
    for (const bad of [null, 3, "x", {}, { cols: 1e9, rows: 5 }, { cols: "9", rows: 9 }, { cols: 9.5, rows: 9 }]) expect(load(bad)).toBeUndefined();
    const b = load({
      cols: 10,
      rows: 10,
      places: { [k]: { x: 1, y: 1, rot: 7, span: -4 }, "/nobody": { x: 1, y: 1 }, __proto__: { x: 1, y: 1 }, [`${k}/x`]: { x: "1", y: 1 }, [`${k}/y`]: null },
      links: [null, link("d", "trace", [0, 0], [3, 3]), link("e", "jumper", [0, 0], [0, 0]), { id: "f", kind: "glue", points: [] }, link("g", "trace", [0, 0], [1e9, 0]), link("h", "trace", [0, 0], [0, 4]), link("h", "trace", [2, 0], [2, 4])],
    })!;
    expect(b.places).toEqual({ [k]: { x: 1, y: 1, rot: 0 } });
    expect(b.links.map((l) => l.id)).toEqual(["h", "h_2"]);
  });

  it("names holes as they are read off a board", () => {
    expect([0, 25, 26, 51, 52].map((x) => holeName({ x, y: 0 }))).toEqual(["A1", "Z1", "AA1", "AZ1", "BA1"]);
    expect(holesAlong([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }]).map(at)).toEqual(["0,0", "1,0", "2,0", "2,1"]);
  });
});

describe("the parts to place", () => {
  it("are those of the KiCad export, in every example", () => {
    for (const e of EXAMPLES) {
      const c = e.build();
      const nl = boardNetlist(c);
      expect(nl.parts.map((p) => p.ref), e.id).toEqual(kicadNetlist(c).table.map((r) => r.ref));
      expect(new Set(nl.parts.flatMap((p) => p.keys)).size, e.id).toBe(nl.parts.flatMap((p) => p.keys).length);
      for (const p of nl.parts) expect(putAt(p, { x: 0, y: 0, rot: 0 }).shape.unknown, `${e.id} ${p.fp}`).toBeUndefined();
    }
  });
});

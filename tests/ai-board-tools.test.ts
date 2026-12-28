import { describe, expect, it } from "vitest";
import { runTool, type ToolEnv } from "../src/ai/tools";
import { EXAMPLES } from "../src/io/examples";
import type { Circuit } from "../src/model/types";
import { checkBoard } from "../src/perfboard/check";
import { boardNetlist } from "../src/perfboard/parts";

function start(id = "555-blinker") {
  const s = { c: EXAMPLES.find((e) => e.id === id)!.build() as Circuit, shown: [] as string[] };
  const env: ToolEnv = { circuit: () => s.c, update: (n) => (s.c = n), simulate: () => Promise.reject(new Error("not here")), showBoard: (k) => s.shown.push(k) };
  const call = (name: string, input: Record<string, unknown>) => runTool(name, input, env);
  return { s, call };
}
const missing = (c: Circuit, kind: "perfboard" | "breadboard") => checkBoard(boardNetlist(c), c[kind]!).missing.length;

describe.each(["perfboard", "breadboard"] as const)("the assistant on a %s", (board) => {
  it("lays a circuit out, moves a part and keeps everything connected", async () => {
    const { s, call } = start();
    const r = await call("arrange_board", { board });
    expect(r).toEqual({ content: expect.stringContaining("Everything is connected"), isError: undefined });
    expect(missing(s.c, board)).toBe(0);
    expect(s.c[board === "perfboard" ? "breadboard" : "perfboard"]).toBeUndefined();
    expect(s.shown).toEqual([board === "perfboard" ? "perf" : "bread"]);

    const text = (await call("read_board", { board })).content;
    expect(text).toMatch(/- U1 \(NE555\), rotation \d+: GND in \S+ \(GND\)/);
    const d1 = await call("place_on_board", { board, part: "d1", hole: board === "perfboard" ? "C3" : "c25", rotation: 0 });
    expect(d1.isError).toBeUndefined();
    expect((await call("read_board", { board })).content).toMatch(board === "perfboard" ? /- D1 .* in C3 / : /- D1 .* in c25 /);
    if (!/Problems/.test(d1.content)) expect(missing(s.c, board)).toBe(0);
  });
  it("adds and removes wires", async () => {
    const { s, call } = start();
    const [from, to] = board === "perfboard" ? ["A1", "C2"] : ["a29", "j30"];
    expect((await call("add_board_wire", { board, from, to, color: "yellow" })).content).toContain(`jumper from ${from} to ${to}`);
    expect(s.c[board]!.links).toMatchObject([{ kind: "jumper", color: "yellow" }]);
    expect((await call("remove_board_wires", { board, from: to, to: from })).content).toContain("Removed 1 wire.");
    expect((await call("remove_board_wires", { board })).isError).toBe(true);
    await call("route_board", { board });
    expect(missing(s.c, board)).toBe(0);
  });
});

it("refuses what can't be, and changes nothing", async () => {
  const { s, call } = start();
  const before = s.c;
  for (const [name, input] of [
    ["place_on_board", { board: "breadboard", part: "R1", hole: "k4" }],
    ["place_on_board", { board: "breadboard", part: "R9", hole: "a4" }],
    ["place_on_board", { board: "perfboard", part: "U1", hole: "A1", lead_spacing: 5 }],
    ["add_board_wire", { board: "breadboard", from: "a1", to: "a4", kind: "trace" }],
    ["add_board_wire", { board: "perfboard", from: "A1", to: "B2", kind: "trace" }],
    ["set_board_size", { board: "breadboard", columns: 40 }],
    ["set_board_size", { board: "perfboard", columns: 2000 }],
    ["arrange_board", { board: "stripboard" }],
    ["arrange_board", {}],
  ] as const)
    expect((await call(name, input)).isError, `${name} ${JSON.stringify(input)}`).toBe(true);
  expect(s.c).toBe(before);
});

it("keeps mains voltage off", async () => {
  const { s, call } = start("house-wiring");
  expect((await call("arrange_board", { board: "perfboard" })).content).toContain("mains voltage");
  expect(Object.keys(s.c.perfboard?.places ?? {})).toEqual([]);
});

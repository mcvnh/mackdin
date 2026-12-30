/** A circuit from someone else's link can't give the simulator commands, whichever of its texts holds them. */
import { describe, expect, it } from "vitest";
import { QuickSession } from "../src/board/quickSession";
import { csvText } from "../src/model/csv";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { defaultParams, getDef, PART_MAP } from "../src/parts/library";
import { runNetlist } from "../src/sim/engine";
import { commandLine } from "../src/sim/safeDeck";
import { NetBuilder } from "./build";

const KINDS = ["op", "tran", "ac", "dc"] as const;
const SCRIPTS = ["1k\n.control\necho OWNED\n.endc", "1k\n*#echo OWNED", "1k\r.control\recho OWNED\r.endc"];
/** No command in the text, or an error that keeps it from running. */
const harmless = (c: Circuit) => {
  const nl = generateNetlist(c);
  return commandLine(nl.text) === null || nl.errors.length > 0;
};

describe("commands to the simulator", () => {
  it("finds the ways ngspice takes them, and leaves the rest alone", () => {
    for (const bad of [".control", " .CONTROL", ".controls", "*#echo x", ".lib x.lib", ".include /etc/passwd", ".inc a", ".include modelcard.CMOS90 x"]) expect(commandLine(`* t\nR1 a 0 1k\n${bad}\n.end`), bad).toBe(bad.trim());
    expect(commandLine("* t\n* #1 of 3\n.include modelcard.CMOS90\n.ic v(a)=0\n* .control\n.end")).toBeNull();
  });

  it("no parameter of any part lets one through", () => {
    for (const type of Object.keys(PART_MAP)) {
      const def = getDef(type);
      for (const q of def.params)
        for (const kind of KINDS)
          for (const script of SCRIPTS) {
            const b = new NetBuilder();
            b.part(type, def.pins.map((_, k) => (k ? `n${k}` : "0")), { ...defaultParams(def), [q.key]: script });
            b.b.analysis({ kind });
            expect(harmless(b.c), `${type}.${q.key}`).toBe(true);
          }
    }
  });

  it("nor a title, a part's name, a net label or an analysis setting", () => {
    for (const script of SCRIPTS) {
      const b = new NetBuilder();
      b.part("resistor", ["a", "0"], {}, "R1");
      b.part("vdc", ["a", "0"], {}, "V1");
      const base = b.c;
      const with_ = (f: (c: Circuit) => void) => {
        const c = structuredClone(base);
        f(c);
        return c;
      };
      const titled = generateNetlist(with_((c) => (c.title = script)));
      expect(titled.errors).toEqual([]);
      expect(commandLine(titled.text)).toBeNull();
      expect(harmless(with_((c) => (c.parts[0].name = script)))).toBe(true);
      expect(harmless(with_((c) => (c.parts.find((p) => p.type === "label")!.params.net = script)))).toBe(true);
      expect(harmless(with_((c) => (c.analysis.temp = script)))).toBe(true);
      expect(harmless(with_((c) => (c.analysis.extra = script)))).toBe(true);
      for (const kind of ["tran", "ac", "dc"] as const)
        for (const key of Object.keys(base.analysis[kind])) expect(harmless(with_((c) => ((c.analysis.kind = kind), ((c.analysis[kind] as Record<string, string>)[key] = script)))), `${kind}.${key}`).toBe(true);
    }
  });

  it("the simulator refuses a netlist with one, also one the user's own tab holds", async () => {
    const r = await runNetlist("* t\nV1 a 0 1\nR1 a 0 1k\n.op\n.control\necho OWNED\n.endc\n.end");
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([expect.stringMatching(/can't use "\.control"/)]);
    await expect(new QuickSession().open("V1 a 0 1\nR1 a 0 1k\n*#echo OWNED\n.tran 1m 1\n.end", 1e-3)).rejects.toThrow(/can't use "\*#echo OWNED"/);
  });
});

it("a CSV cell is never a formula, and ordinary names stay as they are", () => {
  for (const bad of ['=HYPERLINK("http://x")', "@SUM(1)", "+cmd|' /C calc'!A0", "-1+cmd(1)", "-1\n+cmd|'/C calc'!A0", " =1+1"]) expect(csvText(bad), bad).toMatch(/^"?'/);
  for (const good of ["R1", "+5V", "-12V", "-12", "10k", "4.7 µF"]) expect(csvText(good)).toBe(good);
  expect(csvText("x;=1+1")).toBe('"x;=1+1"');
  expect(csvText('a "b", c')).toBe('"a ""b"", c"');
});

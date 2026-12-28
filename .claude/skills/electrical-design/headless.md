# Check a circuit and its layouts without a browser

Vitest only picks up files under `tests/`. Write a temporary `tests/scratch-layout.test.ts`, run it, then **delete it**. Don't overwrite an existing file.

```ts
import { expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { breadPlace, breadRoute } from "../src/perfboard/bread";
import { checkBoard } from "../src/perfboard/check";
import { holeName } from "../src/perfboard/layout";
import { boardNetlist } from "../src/perfboard/parts";
import { autoPlace } from "../src/perfboard/place";
import { routeRest } from "../src/perfboard/route";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

it("scratch", async () => {
  // pins in the order of the part's `pins` in src/parts/library.ts; "0" is ground, "" is open
  const n = new NetBuilder();
  n.part("vdc", ["vcc", "0"], { V: "5" });
  n.part("resistor", ["vcc", "out"], { R: "1k" });
  n.part("resistor", ["out", "0"], { R: "2k" });
  n.b.analysis({ kind: "op" });

  const net = generateNetlist(n.c);
  console.log(net.text);
  console.dir(await runNetlist(net.text), { depth: 4 });

  const nl = boardNetlist(n.c);
  for (const kind of ["bread", "perf"] as const) {
    const b = kind === "bread" ? breadPlace(nl) : autoPlace(nl, n.c);
    const r = kind === "bread" ? breadRoute(nl, b) : routeRest(nl, b);
    const board = { ...b, links: r.links };
    const done = checkBoard(nl, board);
    console.log(kind, `${b.cols}x${b.rows}`, "left:", r.left);
    for (const p of done.placed) console.log(p.part.ref, p.part.value, p.pads.map((q) => `${q.n}:${q.net ?? "nc"}@${holeName(q, b)}`).join(" "));
    for (const l of board.links) console.log(l.kind, done.linkNets.get(l.id), l.points.map((p) => holeName(p, b)).join(" -> "));
    expect(done.problems.map((p) => p.text)).toEqual([]);
    expect(done.waiting.map((p) => p.ref)).toEqual([]);
    expect(done.missing).toEqual([]);
  }
});
```

```bash
pnpm exec vitest run tests/scratch-layout.test.ts --reporter=default --silent=false
```

Without those two flags, the output of a passing test can be hidden.

- For a built-in circuit, use `EXAMPLES.find((e) => e.id === "555-blinker")!.build()` from `src/io/examples.ts` in place of the builder.
- To check a layout made by hand, set `places` and `links` yourself and call `checkBoard`. `places` is keyed by `BoardPart.key`; `x`, `y` is the hole of pad 1, counted from 0 at the top left; `rot` is quarter turns clockwise; `span` is the lead spacing in holes. `parseHole("e12", board)` turns a hole name into a point.
- `checkBoard` knows connections and fit, not heat. For power and current see `boardHeat` in `src/perfboard/stress.ts`, and `tests/perfboard-stress.test.ts` for how to feed it a transient run.

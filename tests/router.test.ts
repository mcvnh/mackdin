/** Wires go across or down, never at a slant, also to a pin that is off the grid. */
import { expect, it } from "vitest";
import { routeWire } from "../src/editor/router";
import { emptyCircuit, toWorld, type PartInstance, type Rot } from "../src/model/types";
import { STEPPER } from "../src/parts/stepper";
import { defaultParams, getDef } from "../src/parts/library";

it("routes squarely to every pin of a stepper, however it is turned", () => {
  const def = getDef(STEPPER);
  for (const rot of [0, 1, 2, 3] as Rot[])
    for (const mirror of [false, true]) {
      const m: PartInstance = { id: "m", type: STEPPER, name: "M1", x: 300, y: 300, rot, mirror, params: defaultParams(def) };
      const c = { ...emptyCircuit(), parts: [m] };
      for (const pin of def.pins)
        for (const to of [{ x: 100, y: 100 }, { x: 520, y: 310 }, { x: 300, y: 540 }, { x: 105, y: 335 }])
          for (const back of [false, true]) {
            const [a, b] = back ? [to, toWorld(pin, m)] : [toWorld(pin, m), to];
            const w = routeWire(c, a, b)!;
            expect([w[0], w.at(-1)]).toEqual([a, b]);
            for (let i = 1; i < w.length; i++) expect(w[i].x === w[i - 1].x || w[i].y === w[i - 1].y, `${pin.name} ${rot} ${mirror}: ${JSON.stringify(w)}`).toBe(true);
          }
    }
});

/** Builds circuits for tests from net names instead of wires: each pin gets a net label on it. */
import { CircuitBuilder } from "../src/io/examples";
import type { Circuit } from "../src/model/types";
import { getDef } from "../src/parts/library";
import { BOARD_PINS } from "../src/parts/esp32";

export class NetBuilder {
  b = new CircuitBuilder("test");
  private n = 0;
  /** Place a part with its pins on these nets, in pin order ("0" is ground, "" leaves the pin open). */
  part(type: string, nets: string[], params: Record<string, string> = {}, name?: string): string {
    const id = this.b.add(type, 400 * this.n++, 0, { params, name });
    if (nets.length !== getDef(type).pins.length) throw new Error(`${type} has ${getDef(type).pins.length} pins`);
    nets.forEach((net, k) => {
      if (!net) return;
      const at = this.b.pin([id, k]);
      if (net === "0") this.b.add("ground", at.x, at.y);
      else this.b.add("label", at.x, at.y, { params: { net } });
    });
    return id;
  }
  get c(): Circuit {
    return this.b.c;
  }
}

/** A board with some pins on named nets, by GPIO number or name. */
export function withBoard(pins: Record<string, string>, params: Record<string, string> = {}, more?: (b: NetBuilder) => void): { c: Circuit; id: string } {
  const b = new NetBuilder();
  const nets = BOARD_PINS.map((q) => pins[q.name] ?? "");
  const id = b.part("esp32", nets, params, "U1");
  more?.(b);
  return { c: b.c, id };
}

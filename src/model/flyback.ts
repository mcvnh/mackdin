/**
 * Design check: a relay coil switched by a transistor with nothing to take its current when the
 * transistor turns off. The coil then throws a spike far above the supply, which kills the transistor.
 */
import type { NetResult } from "./nets";
import type { Circuit } from "./types";

/** Parts that carry a supply on: what is on their other side is still the supply. */
const FEEDS = new Set(["fuse", "breaker", "switch", "ammeter", "loop_probe"]);
const SUPPLIES = new Set(["vdc", "battery", "vsplit", "mains", "vsin"]);
/** pin whose net each transistor switches: collector or drain */
const SWITCHES = new Set(["npn", "pnp", "nmos", "pmos", "phototransistor", "optocoupler"]);
/** Anything here on the switched net gives the current somewhere to go (or might, so say nothing). */
const CLAMPS = new Set(["diode", "schottky", "zener", "bridge"]);

export function flybackWarnings(c: Circuit, nets: NetResult): string[] {
  const relays = c.parts.filter((p) => p.type === "relay" || p.type === "relay_spst");
  if (!relays.length) return [];
  const pins = (id: string) => nets.pinNets.get(id) ?? [];
  const rails = new Set(["0"]);
  for (const p of c.parts) if (SUPPLIES.has(p.type)) for (const n of pins(p.id)) rails.add(n);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of c.parts) {
      if (!FEEDS.has(p.type)) continue;
      const [a, b] = pins(p.id);
      if (rails.has(a) !== rails.has(b)) {
        rails.add(a).add(b);
        grew = true;
      }
    }
  }
  const out: string[] = [];
  for (const k of relays) {
    const coil = pins(k.id).slice(0, 2);
    if (Number(k.params.lcoil) === 0 && k.params.lcoil.trim() !== "") continue;
    for (const [i, net] of coil.entries()) {
      if (rails.has(net)) continue;
      const q = c.parts.find((p) => SWITCHES.has(p.type) && pins(p.id)[["optocoupler"].includes(p.type) ? 2 : 0] === net);
      if (!q) continue;
      const other = coil[1 - i];
      const guarded = c.parts.some((p) => {
        const on = pins(p.id);
        if (!on.includes(net) || p.id === k.id) return false;
        // a component of the user's may hold the diode (a ULN2003 does)
        if (CLAMPS.has(p.type) || p.type.startsWith("user:")) return true;
        return (p.type === "resistor" || p.type === "capacitor") && on.includes(other);
      });
      if (guarded) continue;
      out.push(`No flyback diode across ${k.name}'s coil: when ${q.name} turns off, the coil drives ${q.name} to hundreds of volts and destroys it. Put a diode such as a 1N4001 across the coil, with its cathode on the supply side.`);
      break;
    }
  }
  return out;
}

/**
 * The colours of the NeoPixel strips, message by message. At 800 kHz every bit would be two stops of the
 * simulation, so the pin goes high for as long as the bits take. The circuit itself then says which strips hear
 * it: a resistor or a level shifter in between works as it does on a real board.
 */
import type { NetlistResult } from "../model/netlist";
import type { Circuit, PartInstance } from "../model/types";
import { I_COLOUR, NEOPIXEL, PIXEL_MIN_V, PIXEL_PINS, pixelCount, pixelSource } from "../parts/neopixel";

export interface Pixels {
  id: string;
  /** red, green and blue of each LED, 0 to 255 */
  rgb: Uint8Array<ArrayBuffer>;
}
type Volt = (net: string) => number;

/** Of its supply: below the first DIN is low, and from the second on it is high, as nearly all strips take it. */
const LOW = 0.3;
const HIGH = 0.5;

export class PixelStrips {
  private shown = new Map<string, Uint8Array<ArrayBuffer>>();
  private changed = new Set<string>();
  /** strips whose DIN was low just before the message */
  private ready = new Set<string>();

  private strips(c: Circuit, nl: NetlistResult, volt: Volt) {
    return c.parts
      .filter((p) => p.type === NEOPIXEL && nl.nets.pinNets.has(p.id))
      .map((p) => {
        const pins = nl.nets.pinNets.get(p.id)!;
        const gnd = volt(pins[PIXEL_PINS.gnd]);
        return { p, pins, vcc: volt(pins[PIXEL_PINS.vcc]) - gnd, din: volt(pins[PIXEL_PINS.din]) - gnd, dout: volt(pins[PIXEL_PINS.dout]) - gnd };
      });
  }

  /** The pin is low, just before a message. */
  listen(c: Circuit, nl: NetlistResult, volt: Volt) {
    this.ready = new Set(this.strips(c, nl, volt).filter((s) => s.din <= LOW * Math.max(s.vcc, PIXEL_MIN_V)).map((s) => s.p.id));
  }

  /** The pin has been high for as long as this message takes. True when a strip shows something else now. */
  send(gpio: number, bytes: Uint8Array, c: Circuit, nl: NetlistResult, volt: Volt, note: (key: string, text: string) => void): boolean {
    const all = this.strips(c, nl, volt);
    const hears = all.filter((s) => this.ready.has(s.p.id) && s.din >= HIGH * Math.max(s.vcc, PIXEL_MIN_V));
    this.ready.clear();
    const heard = new Set<string>();
    let changed = false;
    /** each strip takes the colours of its own LEDs and hands on the rest */
    const take = (s: (typeof all)[number], data: Uint8Array) => {
      if (heard.has(s.p.id)) return;
      heard.add(s.p.id);
      if (s.vcc < PIXEL_MIN_V) return note(`pix-off-${s.p.id}`, `${s.p.name} stays dark: it needs 5 V between 5V and GND, and has ${Math.max(0, s.vcc).toFixed(1)} V.`);
      const n = pixelCount(s.p);
      changed = this.show(s.p, data.slice(0, 3 * n)) || changed;
      const rest = data.slice(3 * n);
      if (rest.length) for (const q of all) if (q.pins[PIXEL_PINS.din] === s.pins[PIXEL_PINS.dout]) take(q, rest);
    };
    for (const s of hears) take(s, bytes);
    if (hears.length) return changed;
    const wrong = all.find((s) => s.dout > 1);
    if (wrong) note("pix-end", `${wrong.p.name} gets the data at DOUT, its far end. Connect the pin to DIN.`);
    else note(`pix-none-${gpio}`, all.length ? `No strip hears GPIO ${gpio}. Connect it to a strip's DIN. The strip and the board need the same GND, and a high level must reach half the strip's supply.` : `There is no NeoPixel strip in the circuit to hear GPIO ${gpio}.`);
    return changed;
  }

  /** The data comes as green, red, blue. LEDs it doesn't reach keep their colours. */
  private show(p: PartInstance, data: Uint8Array): boolean {
    const rgb = new Uint8Array(3 * pixelCount(p));
    const was = this.shown.get(p.id);
    if (was) rgb.set(was.subarray(0, rgb.length));
    for (let k = 0; k + 2 < data.length; k += 3) rgb.set([data[k + 1], data[k], data[k + 2]], k);
    if (was?.length === rgb.length && rgb.every((v, k) => v === was[k])) return false;
    this.shown.set(p.id, rgb);
    this.changed.add(p.id);
    return true;
  }

  /** Strips without power forget their colours. True when one did. */
  watch(c: Circuit, nl: NetlistResult, volt: Volt): boolean {
    if (!this.shown.size) return false;
    const on = new Set(this.strips(c, nl, volt).filter((s) => s.vcc >= PIXEL_MIN_V - 0.3).map((s) => s.p.id));
    const off = [...this.shown.keys()].filter((id) => !on.has(id));
    for (const id of off) {
      this.shown.delete(id);
      this.changed.add(id);
    }
    return off.length > 0;
  }

  /** The current of each strip's LEDs, by the source in the netlist that sets it. */
  private loads(c: Circuit, nl: NetlistResult): Map<string, number> {
    // no more LEDs than the strip has now: an edit can have cut it
    const of = (p: PartInstance) => ((this.shown.get(p.id)?.subarray(0, 3 * pixelCount(p)) ?? new Uint8Array(0)).reduce((s, v) => s + v, 0) / 255) * I_COLOUR;
    return new Map(c.parts.filter((p) => p.type === NEOPIXEL && nl.spiceNames.has(p.id)).map((p) => [pixelSource(nl.spiceNames.get(p.id)!).toLowerCase(), of(p)]));
  }

  alters = (c: Circuit, nl: NetlistResult) => [...this.loads(c, nl)].map(([source, amps]) => `alter ${source} = ${amps.toPrecision(6)}`);

  /** The deck of a new run, with the strips as they are. */
  dress(deck: string, c: Circuit, nl: NetlistResult): string {
    if (!this.shown.size) return deck;
    const loads = this.loads(c, nl);
    return deck
      .split("\n")
      .map((l) => {
        const [el, a, b] = l.split(" ", 3);
        const v = loads.get(el.toLowerCase());
        return v === undefined ? l : `${el} ${a} ${b} ${v.toPrecision(6)}`;
      })
      .join("\n");
  }

  /** The strips that have changed since the last time. */
  news(): Pixels[] {
    const out = [...this.changed].map((id) => ({ id, rgb: this.shown.get(id) ?? new Uint8Array(0) }));
    this.changed.clear();
    return out;
  }
}

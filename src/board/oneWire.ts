/**
 * DS18B20 sensors on a 1-Wire bus, by the data sheet's commands: a reset, which sensor is meant, then what it
 * should do. Bytes go lowest bit first, and a sensor can only pull the wire low, so when several answer at
 * once the wire carries the AND of them.
 */
import type { NetlistResult } from "../model/netlist";
import { parseSpice } from "../model/units";
import type { Circuit, PartInstance } from "../model/types";
import { DS18B20, DS_PINS } from "../parts/ds18b20";
import type { Ask } from "./protocol";

const V_MIN = 3;
/** The weakest pull-up that works with a real one (Ω). */
const PULL_MAX = 10_500;

export function crc8(data: ArrayLike<number>): number {
  let crc = 0;
  for (let k = 0; k < data.length; k++) {
    crc ^= data[k];
    for (let j = 0; j < 8; j++) crc = crc & 1 ? (crc >> 1) ^ 0x8c : crc >> 1;
  }
  return crc;
}

/** The sensor's own number: made from its name, so it stays the same when the circuit is shared. */
export function romOf(p: PartInstance): Uint8Array {
  const rom = new Uint8Array(8);
  rom[0] = 0x28;
  let h = 0x811c9dc5;
  for (let k = 1; k < 7; k++) {
    for (const ch of `${k}${p.name}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    rom[k] = h >>> 24;
  }
  rom[7] = crc8(rom.subarray(0, 7));
  return rom;
}

class Sensor {
  /** what the next byte is: a command for all, a number, a command for this one, or settings */
  private next: "none" | "rom" | "match" | "command" | "settings" = "none";
  private got: number[] = [];
  /** what it sends, and how many bits of it are gone */
  private out: number[] = [];
  private sent = 0;
  /** 85 °C until it has measured, then the alarm limits and the resolution */
  private raw = 85 * 16;
  private set = [0x4b, 0x46, 0x7f];
  /** a measurement: done at this time (s), with this result */
  private doing: { until: number; raw: number } | null = null;
  /** the wire says whether it is done */
  private tells = false;

  /** its number, which stays when it is renamed */
  readonly rom: Uint8Array;

  constructor(private p: PartInstance, rom: Uint8Array) {
    this.rom = rom;
  }

  update(p: PartInstance) {
    this.p = p;
  }

  reset() {
    this.next = "rom";
    this.got = [];
    this.out = [];
    this.tells = false;
  }

  private settle(now: number) {
    if (!this.doing || now < this.doing.until) return;
    this.raw = this.doing.raw;
    this.doing = null;
  }

  private send(bytes: number[]) {
    this.out = bytes;
    this.sent = 0;
    this.next = "none";
  }

  take(v: number, now: number) {
    this.settle(now);
    if (this.next === "rom") {
      this.next = v === 0xcc ? "command" : v === 0x55 ? "match" : "none";
      if (v === 0x33) this.send([...this.rom]);
    } else if (this.next === "match") {
      this.got.push(v);
      if (this.got.length < 8) return;
      this.next = this.rom.every((b, k) => b === this.got[k]) ? "command" : "none";
      this.got = [];
    } else if (this.next === "command") {
      this.next = "none";
      if (v === 0x44) {
        const bits = (this.set[2] >> 5) & 3;
        const t = Math.min(125, Math.max(-55, parseSpice(this.p.params.temp ?? "22") || 0));
        // fewer bits: quicker, and the lowest ones are 0
        this.doing = { until: now + 0.75 / 2 ** (3 - bits), raw: Math.round(t * 16) & ~((1 << (3 - bits)) - 1) };
        this.tells = true;
      } else if (v === 0xbe) {
        const data = [this.raw & 255, (this.raw >> 8) & 255, ...this.set, 0xff, 0x0c, 0x10];
        this.send([...data, crc8(data)]);
      } else if (v === 0x4e) this.next = "settings";
    } else if (this.next === "settings") {
      // the resolution's other bits are fixed
      this.set[this.got.length] = this.got.length === 2 ? (v & 0x60) | 0x1f : v;
      this.got.push(v);
      if (this.got.length === 3) this.next = "none";
    }
  }

  /** The next bit it puts on the wire: 1 leaves it alone. */
  bit(now: number): number {
    this.settle(now);
    if (this.tells) return this.doing ? 0 : 1;
    if (this.sent >= 8 * this.out.length) return 1;
    const b = (this.out[this.sent >> 3] >> (this.sent & 7)) & 1;
    this.sent++;
    return b;
  }
}

type Volt = (net: string) => number;

export class OneWireSensors {
  private sensors = new Map<string, Sensor>();
  private roms = new Map<string, Uint8Array>();

  /** Without power a sensor forgets what it measured and how it was set. */
  watch(c: Circuit, nl: NetlistResult, volt: Volt) {
    for (const id of this.sensors.keys()) {
      const pins = c.parts.some((p) => p.id === id) ? nl.nets.pinNets.get(id) : undefined;
      if (!pins || volt(pins[DS_PINS.vdd]) - volt(pins[DS_PINS.gnd]) < V_MIN) this.sensors.delete(id);
    }
  }

  /** the ones that saw the wire low, at the end of the reset pulse */
  private called = new Set<string>();

  /** v: whether a sensor is there, for a reset. data: what was read, or the numbers of all that are there. */
  answer(w: NonNullable<Ask["wire"]>, net: string | undefined, now: number, c: Circuit, nl: NetlistResult, volt: Volt, note: (key: string, text: string) => void): { v: number; data?: Uint8Array } {
    const all = c.parts
      .filter((p) => p.type === DS18B20 && nl.nets.pinNets.get(p.id)?.[DS_PINS.dq] === net)
      .map((p) => {
        const pins = nl.nets.pinNets.get(p.id)!;
        const gnd = volt(pins[DS_PINS.gnd]);
        return { p, vdd: volt(pins[DS_PINS.vdd]) - gnd, dq: volt(pins[DS_PINS.dq]) - gnd };
      });
    if (w.op === "low") {
      this.called = new Set(all.filter((s) => s.dq < 0.8).map((s) => s.p.id));
      return { v: 0 };
    }
    const awake = all.filter(({ p, vdd }) => {
      if (vdd >= V_MIN) return true;
      // without power it forgets what it measured
      this.sensors.delete(p.id);
      note(`ds-off-${p.id}`, `${p.name} can't answer: it needs 3.3 V between VDD and GND, and has ${Math.max(0, vdd).toFixed(1)} V.`);
      return false;
    });
    const there = awake.map(({ p }) => {
      const rom = this.roms.get(p.id) ?? romOf(p);
      this.roms.set(p.id, rom);
      const s = this.sensors.get(p.id) ?? new Sensor(p, rom);
      s.update(p);
      this.sensors.set(p.id, s);
      return s;
    });
    if (w.op === "reset") {
      const up = awake.filter((s) => s.dq > 0.7 * s.vdd && this.called.has(s.p.id));
      if (awake.length && !up.length) note("ds-pull", `Nothing pulls the wire of ${awake[0].p.name} up. Put 4.7 kΩ from DQ to VDD.`);
      else if (up.length && !pulled(c, nl, net!)) note("ds-weak", `${up[0].p.name}'s wire has only the board's own pull-up of about 45 kΩ. It works here, but a real sensor needs 4.7 kΩ from DQ to VDD.`);
      awake.forEach((s, k) => up.includes(s) && there[k].reset());
      this.called.clear();
      return { v: up.length ? 1 : 0 };
    }
    if (w.op === "scan") return { v: 0, data: Uint8Array.from(there.filter((_, k) => awake[k].dq > 0.7 * awake[k].vdd).flatMap((s) => [...s.rom])) };
    if (w.op === "write") {
      for (const v of w.data) for (const s of there) s.take(v, now);
      return { v: 0 };
    }
    const data = new Uint8Array(Math.ceil(w.bits / 8));
    for (let k = 0; k < w.bits; k++) if (there.map((s) => s.bit(now)).every((b) => b)) data[k >> 3] |= 1 << (k & 7);
    return { v: 0, data };
  }
}

/** Is there a proper pull-up on the wire: a resistor, or a module's own? */
const pulled = (c: Circuit, nl: NetlistResult, net: string) =>
  c.parts.some((p) => (p.type === "resistor" ? parseSpice(p.params.R ?? "") <= PULL_MAX : p.type === DS18B20 && p.params.pull === "yes") && nl.nets.pinNets.get(p.id)?.includes(net));

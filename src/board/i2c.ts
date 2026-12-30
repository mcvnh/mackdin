/**
 * The I2C bus of a simulated board, message by message: which modules are on the two wires, whether they
 * could answer there (power, pull-ups, ground), and what they do with the bytes. The wires themselves don't
 * move: at 400 kHz every bit would be a stop of the simulation.
 */
import type { NetlistResult } from "../model/netlist";
import type { Circuit, PartInstance } from "../model/types";
import { I2C_PINS, I2C_TYPES, i2cAddress, LCD, lcdNeeds5V, MPU, OLED } from "../parts/i2c";

import { Lcd1602 } from "./hd44780";

/** What MicroPython's OSError carries. */
export const ENODEV = 19;
export const ETIMEDOUT = 116;
/** Least supply the modules work from (V). */
const V_MIN = 2.7;

export interface Transfer {
  /** nets of the board's two pins, or undefined when nothing is on them */
  scl: string | undefined;
  sda: string | undefined;
  addr: number;
  write: Uint8Array;
  read: number;
}
export interface Screen {
  id: string;
  on: boolean;
  /** 128×64 (an LCD uses the top left of it), a bit for each pixel, by rows, the leftmost first */
  bits: Uint8Array<ArrayBuffer>;
}

interface Device {
  write(b: Uint8Array): void;
  read(n: number, p: PartInstance): Uint8Array;
  screen?(): Omit<Screen, "id">;
}

/** Commands of the SSD1306 that come with bytes of their own, and how many. */
const EXTRA: Record<number, number> = { 0x20: 1, 0x21: 2, 0x22: 2, 0x81: 1, 0x8d: 1, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1 };

export class Ssd1306 implements Device {
  /** eight pages of 128 columns; the lowest bit of a byte is the highest pixel */
  private ram = new Uint8Array(1024);
  private mode = 2;
  private cols = [0, 127];
  private pages = [0, 7];
  private col = 0;
  private page = 0;
  private lit = false;
  private pump = false;
  private inverse = false;
  private all = false;
  private remapped = false;
  private flipped = false;
  private pending: number[] = [];

  write(b: Uint8Array) {
    let k = 0;
    while (k < b.length) {
      const control = b[k++];
      // more: another control byte follows after one byte
      const more = (control & 0x80) !== 0;
      const end = more ? Math.min(k + 1, b.length) : b.length;
      for (; k < end; k++) control & 0x40 ? this.data(b[k]) : this.command(b[k]);
    }
  }

  read(n: number) {
    // its status: bit 6 is set while the display is off
    return new Uint8Array(n).fill(this.lit ? 0 : 0x40);
  }

  private data(v: number) {
    this.ram[this.page * 128 + this.col] = v;
    if (this.mode === 2) this.col = (this.col + 1) % 128;
    else if (this.mode === 0) {
      if (this.col++ < this.cols[1]) return;
      this.col = this.cols[0];
      this.page = this.page >= this.pages[1] ? this.pages[0] : this.page + 1;
    } else {
      if (this.page++ < this.pages[1]) return;
      this.page = this.pages[0];
      this.col = this.col >= this.cols[1] ? this.cols[0] : this.col + 1;
    }
    this.col &= 127;
    this.page &= 7;
  }

  private command(v: number) {
    this.pending.push(v);
    const [c, a, b] = this.pending;
    if (this.pending.length <= (EXTRA[c] ?? 0)) return;
    this.pending = [];
    if (c === 0x20) this.mode = Math.min(2, a & 3);
    else if (c === 0x21) [this.cols, this.col] = [[a & 127, b & 127], a & 127];
    else if (c === 0x22) [this.pages, this.page] = [[a & 7, b & 7], a & 7];
    else if (c === 0x8d) this.pump = (a & 4) !== 0;
    else if (c === 0xa0 || c === 0xa1) this.remapped = c === 0xa1;
    else if (c === 0xc0 || c === 0xc8) this.flipped = c === 0xc8;
    else if (c === 0xa4 || c === 0xa5) this.all = c === 0xa5;
    else if (c === 0xa6 || c === 0xa7) this.inverse = c === 0xa7;
    else if (c === 0xae || c === 0xaf) this.lit = c === 0xaf;
    else if (this.mode !== 2) return;
    else if (c <= 0x0f) this.col = (this.col & 0x70) | c;
    else if (c <= 0x1f) this.col = ((c & 7) << 4) | (this.col & 15);
    else if (c >= 0xb0 && c <= 0xb7) this.page = c & 7;
  }

  screen() {
    const bits = new Uint8Array(1024);
    for (let row = 0; row < 64; row++)
      for (let col = 0; col < 128; col++) {
        const v = this.all || ((this.ram[(row >> 3) * 128 + col] >> (row & 7)) & 1) !== Number(this.inverse);
        if (!v) continue;
        // the module is mounted so that both directions reversed show the picture upright
        const x = this.remapped ? col : 127 - col;
        const y = this.flipped ? row : 63 - row;
        bits[y * 16 + (x >> 3)] |= 0x80 >> (x & 7);
      }
    return { on: this.lit && this.pump, bits };
  }
}

export class Lm75 implements Device {
  private at = 0;
  /** configuration, and the two alarm temperatures */
  private regs = [new Uint8Array(2), new Uint8Array([0]), new Uint8Array([0x4b, 0]), new Uint8Array([0x50, 0])];

  write(b: Uint8Array) {
    if (!b.length) return;
    this.at = b[0] & 3;
    if (this.at) this.regs[this.at].set(b.slice(1, 1 + this.regs[this.at].length));
  }

  read(n: number, p: PartInstance) {
    const t = Math.min(127.875, Math.max(-128, Number(p.params.temp) || 0));
    // eleven bits at the top, in steps of 0.125 °C
    const v = (Math.round(t * 8) << 5) & 0xffff;
    this.regs[0].set([v >> 8, v & 0xff]);
    const r = this.regs[this.at];
    return Uint8Array.from({ length: n }, (_, k) => r[k % r.length]);
  }
}

/**
 * An MPU-6050 at rest: what it measures is gravity, by its tilt, and how fast it turns around Z.
 * Registers and scales are those of its register map (RM-MPU-6000A).
 */
export class Mpu6050 implements Device {
  private at = 0;
  private regs = new Uint8Array(128);

  constructor() {
    this.reset();
  }

  private reset() {
    this.regs.fill(0);
    this.regs[0x6b] = 0x40; // asleep
    this.regs[0x75] = 0x68; // WHO_AM_I, whatever its address
  }

  write(b: Uint8Array) {
    if (!b.length) return;
    this.at = b[0] & 127;
    for (const v of b.slice(1)) {
      const r = this.at;
      this.at = (r + 1) & 127;
      // what it measures, and who it is, can't be written
      if ((r >= 0x3a && r <= 0x60) || r === 0x75) continue;
      if (r === 0x6b && v & 0x80) this.reset();
      else this.regs[r] = v;
    }
  }

  read(n: number, p: PartInstance) {
    // asleep it keeps its last values: zeros, when it never was awake
    if (!(this.regs[0x6b] & 0x40)) this.measure(p);
    return Uint8Array.from({ length: n }, () => {
      const v = this.regs[this.at];
      this.at = (this.at + 1) & 127;
      return v;
    });
  }

  private measure(p: PartInstance) {
    const of = (key: string) => Number(p.params[key]) || 0;
    const roll = (of("roll") * Math.PI) / 180;
    const pitch = (of("pitch") * Math.PI) / 180;
    const g = 16384 >> ((this.regs[0x1c] >> 3) & 3);
    const dps = 131 / (1 << ((this.regs[0x1b] >> 3) & 3));
    this.set(0x3b, -Math.sin(pitch) * g);
    this.set(0x3d, Math.sin(roll) * Math.cos(pitch) * g);
    this.set(0x3f, Math.cos(roll) * Math.cos(pitch) * g);
    this.set(0x41, (25 - 36.53) * 340); // 25 °C
    this.set(0x47, of("spin") * dps);
    this.regs[0x3a] = 1; // new data is there
  }

  private set(r: number, v: number) {
    const w = Math.max(-32768, Math.min(32767, Math.round(v))) & 0xffff;
    this.regs[r] = w >> 8;
    this.regs[r + 1] = w & 0xff;
  }
}

/** At this supply (V) nobody can read what is on an LCD. */
const tooFaint = (p: PartInstance, supply: number) => lcdNeeds5V(p) && supply < 4.2;

export class I2cBus {
  private devices = new Map<string, Device>();
  private changed = new Set<string>();

  /** volt: the voltage of a net now. Returns the bytes read, or the number of the error. */
  transfer(t: Transfer, c: Circuit, nl: NetlistResult, gnd: string, vdd: number, volt: (net: string) => number, note: (key: string, text: string) => void): Uint8Array | number {
    if (t.scl === undefined || t.sda === undefined) return ENODEV;
    const base = volt(gnd);
    const here = c.parts.filter((p) => I2C_TYPES.has(p.type));
    const at = here.map((p) => ({ p, pins: nl.nets.pinNets.get(p.id)!, k: I2C_PINS[p.type] }));
    const swapped = at.find(({ pins, k }) => pins[k.scl] === t.sda && pins[k.sda] === t.scl);
    if (swapped) note("i2c-swap", `${swapped.p.name}'s SCL and SDA are swapped: its SCL is on the pin the code uses as sda.`);
    const mine = at.filter(({ p, pins, k }) => pins[k.scl] === t.scl && pins[k.sda] === t.sda && i2cAddress(p) === t.addr);
    const powered = ({ pins, k }: (typeof at)[number]) => volt(pins[k.vcc]) - volt(pins[k.gnd]) >= V_MIN && Math.abs(volt(pins[k.gnd]) - base) < 0.3;
    // its pull-ups then hold the bus low, too
    const asleep = at.filter((d) => d.pins[d.k.scl] === t.scl && !powered(d));
    for (const { p } of asleep) note(`i2c-off-${p.id}`, `${p.name} can't answer: it needs 3.3 V on VCC, and the same GND as the board.`);
    if (Math.min(volt(t.scl), volt(t.sda)) - base < 0.75 * vdd) {
      if (!asleep.length) note("i2c-low", "An I2C wire isn't high while nothing is sent. Both need a pull-up to 3.3 V, and nothing that holds them low.");
      return ETIMEDOUT;
    }
    const awake = mine.filter(powered);
    if (!awake.length) return ENODEV;
    if (awake.length > 1) note("i2c-twice", `${awake.map(({ p }) => p.name).join(" and ")} have the same I2C address: give one of them another.`);
    let got: Uint8Array = new Uint8Array(0);
    for (const { p, pins, k } of awake) {
      const d = this.device(p);
      if (d instanceof Lcd1602) {
        d.faint = tooFaint(p, volt(pins[k.vcc]) - volt(pins[k.gnd]));
        if (d.faint) note(`lcd-faint-${p.id}`, `${p.name} answers, but it is made for 5 V: at this supply its text is too faint to read.`);
      }
      if (t.write.length) d.write(t.write);
      if (t.read) got = d.read(t.read, p);
      if (d.screen && t.write.length) this.changed.add(p.id);
    }
    return got;
  }

  private device(p: PartInstance): Device {
    let d = this.devices.get(p.id);
    if (!d) this.devices.set(p.id, (d = p.type === OLED ? new Ssd1306() : p.type === LCD ? new Lcd1602() : p.type === MPU ? new Mpu6050() : new Lm75()));
    return d;
  }

  /** Modules without power forget everything. */
  watch(c: Circuit, nl: NetlistResult, volt: (net: string) => number) {
    for (const id of this.devices.keys()) {
      const p = c.parts.find((q) => q.id === id);
      const pins = p && nl.nets.pinNets.get(id);
      const supply = pins && I2C_TYPES.has(p.type) ? volt(pins[I2C_PINS[p.type].vcc]) - volt(pins[I2C_PINS[p.type].gnd]) : 0;
      if (supply >= V_MIN) {
        const d = this.devices.get(id);
        if (d instanceof Lcd1602 && d.faint !== tooFaint(p!, supply)) {
          d.faint = !d.faint;
          this.changed.add(id);
        }
        continue;
      }
      this.devices.delete(id);
      this.changed.add(id);
    }
  }

  /** The displays that have changed since the last time. */
  screens(): Screen[] {
    const out = [...this.changed].map((id) => ({ id, ...(this.devices.get(id)?.screen?.() ?? { on: false, bits: new Uint8Array(1024) }) }));
    this.changed.clear();
    return out;
  }
}

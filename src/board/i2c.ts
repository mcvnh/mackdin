/**
 * The I2C bus of a simulated board, message by message: which modules are on the two wires, whether they
 * could answer there (power, pull-ups, ground), and what they do with the bytes. The wires themselves don't
 * move: at 400 kHz every bit would be a stop of the simulation.
 */
import type { NetlistResult } from "../model/netlist";
import type { Circuit, PartInstance } from "../model/types";
import { BME, I2C_PINS, I2C_TYPES, i2cAddress, INA, INA_PINS, LCD, lcdNeeds5V, MPU, OLED, RTC } from "../parts/i2c";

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

/** What a device can see of the circuit while it is spoken to. */
interface Around {
  /** the voltage of one of its pins against its GND (V) */
  volt(pin: number): number;
  /** the simulation's time (s) */
  now: number;
}

interface Device {
  write(b: Uint8Array, p: PartInstance, around: Around): void;
  read(n: number, p: PartInstance, around: Around): Uint8Array;
  /** it has a battery: without power it goes on, and only stops answering */
  battery?: boolean;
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

/** An INA219: a voltmeter across a shunt and another at its end. Registers and scales are those of its data sheet (SBOS448G). */
export class Ina219 implements Device {
  private at = 0;
  /** configuration, shunt voltage, bus voltage, power, current, calibration: 16 bits each */
  private regs = [0x399f, 0, 0, 0, 0, 0];

  write(b: Uint8Array, _p: PartInstance, around: Around) {
    if (!b.length) return;
    this.at = b[0];
    if (b.length < 3) return;
    const v = (b[1] << 8) | b[2];
    if (this.at === 5) this.regs[5] = v & 0xfffe;
    if (this.at !== 0) return;
    if (v & 0x8000) this.regs = [0x399f, 0, 0, 0, 0, 0];
    else this.regs[0] = v;
    // modes 1 to 3 measure once, when they are written
    if (this.mode >= 1 && this.mode <= 3) this.measure(around);
  }

  read(n: number, _p: PartInstance, around: Around) {
    if (this.mode > 4) this.measure(around);
    const v = this.regs[this.at] ?? 0;
    // the power register: whoever reads it has the measurement
    if (this.at === 3) this.regs[2] &= ~2;
    return Uint8Array.from({ length: n }, (_, k) => (k % 2 ? v & 0xff : (v >> 8) & 0xff));
  }

  private get mode() {
    return this.regs[0] & 7;
  }

  private measure(around: Around) {
    const [config] = this.regs;
    const most = 4000 << ((config >> 11) & 3);
    if (this.mode & 1) this.regs[1] = Math.max(-most, Math.min(most, Math.round((around.volt(INA_PINS.plus) - around.volt(INA_PINS.minus)) / 10e-6))) & 0xffff;
    let bus = this.regs[2] >> 3;
    if (this.mode & 2) bus = Math.max(0, Math.min(config & 0x2000 ? 8000 : 4000, Math.round(around.volt(INA_PINS.minus) / 4e-3)));
    const shunt = (this.regs[1] << 16) >> 16;
    const current = Math.trunc((shunt * this.regs[5]) / 4096);
    const power = Math.trunc((Math.abs(current) * bus) / 5000);
    const over = Math.abs(current) > 32767 || power > 65535;
    this.regs[4] = current & 0xffff;
    this.regs[3] = power & 0xffff;
    // bit 1: a new measurement is there; bit 0: current or power is out of range
    this.regs[2] = (bus << 3) | 2 | Number(over);
  }
}

const bcd = (v: number) => (Math.floor(v / 10) << 4) | (v % 10);
const unbcd = (v: number) => (v >> 4) * 10 + (v & 15);
/** Hours as the chip keeps them: 24 of them, or 12 with a bit for the afternoon. */
const hours = (h: number, twelve: boolean) => (twelve ? 0x40 | (h >= 12 ? 0x20 : 0) | bcd(h % 12 || 12) : bcd(h));
const unhours = (v: number) => (v & 0x40 ? (unbcd(v & 0x1f) % 12) + (v & 0x20 ? 12 : 0) : unbcd(v & 0x3f));

/** A date and time typed in, as if in UTC (ms), or null. Years 2000 to 2099. */
export function clockTime(text: string): number | null {
  const m = /^\s*(20\d\d)-(\d\d?)-(\d\d?)(?:[ T]+(\d\d?):(\d\d)(?::(\d\d))?)?\s*$/.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0));
  const t = Date.UTC(y, mo - 1, d, h, mi, s);
  // 31 February and 25 o'clock don't exist
  return new Date(t).getUTCMonth() === mo - 1 && h < 24 && mi < 60 && s < 60 ? t : null;
}

/** A DS3231: registers and rules are those of its data sheet (19-5170). */
export class Ds3231 implements Device {
  battery = true;
  private at = 0;
  /** all but the time: alarms, control, status, aging */
  private regs = new Uint8Array(19);
  /** its time (ms, as if in UTC) at a moment of the simulation (s) */
  private base = 0;
  private since = 0;
  /** what to add to the date's own day of the week: the user numbers the days */
  private shift = 0;
  private twelve = false;
  /** the last second its alarms were compared with */
  private seen = 0;
  private set = "";
  /** day, month and year as they were written, while they are no date: 31 February, on the way to 31 January */
  private odd: Uint8Array | null = null;

  /** The time it starts with, when it is asked for the first time or the user changes it. */
  private start(p: PartInstance, sim: number) {
    const set = `${p.params.start} ${p.params.start === "set" ? p.params.time : ""}`;
    if (set === this.set) return;
    // a time that was set is that of the start of the run, or of the moment it is changed
    this.since = this.set || !["set", "lost"].includes(p.params.start) ? sim : 0;
    this.set = set;
    const here = new Date();
    const now = Date.UTC(here.getFullYear(), here.getMonth(), here.getDate(), here.getHours(), here.getMinutes(), here.getSeconds());
    const lost = p.params.start === "lost";
    this.base = lost ? Date.UTC(2000, 0, 1) : ((p.params.start === "set" ? clockTime(p.params.time ?? "") : null) ?? now);
    this.odd = null;
    this.twelve = false;
    // 1 is Monday; a clock that was never set starts at day 1, though that was a Saturday
    this.shift = lost ? -5 : 0;
    this.regs.fill(0);
    this.regs[0x0e] = 0x1c;
    this.regs[0x0f] = lost ? 0x88 : 0x08;
    this.seen = Math.floor(this.base / 1000);
  }

  private time(now: number) {
    return this.base + Math.floor(now - this.since + 1e-9) * 1000;
  }
  private dow(t: number) {
    return ((((new Date(t).getUTCDay() + 6 + this.shift) % 7) + 7) % 7) + 1;
  }

  /** The nineteen registers now. */
  private registers(now: number): Uint8Array {
    this.alarms(now);
    const t = this.time(now);
    const d = new Date(t);
    const years = d.getUTCFullYear() - 2000;
    const out = this.regs.slice();
    out.set([bcd(d.getUTCSeconds()), bcd(d.getUTCMinutes()), hours(d.getUTCHours(), this.twelve), this.dow(t), bcd(d.getUTCDate()), bcd(d.getUTCMonth() + 1) | (years >= 100 ? 0x80 : 0), bcd(years % 100)]);
    if (this.odd) out.set(this.odd, 4);
    out[0x11] = 25;
    return out;
  }

  /** Raise the flags of the alarms that came by since the last time. */
  private alarms(now: number) {
    const to = Math.floor(this.time(now) / 1000);
    // a day of seconds is enough: later ones are the same alarms again
    for (let s = Math.max(this.seen + 1, to - 86400); s <= to; s++) {
      const d = new Date(s * 1000);
      const day = (r: number) => (r & 0x40 ? (r & 15) === this.dow(s * 1000) : unbcd(r & 0x3f) === d.getUTCDate());
      // the top bit of each leaves that part out of the comparison
      const match = (r: number, same: boolean) => (this.regs[r] & 0x80) !== 0 || same;
      const later = (r: number) => match(r, unbcd(this.regs[r] & 0x7f) === d.getUTCMinutes()) && match(r + 1, unhours(this.regs[r + 1] & 0x7f) === d.getUTCHours()) && match(r + 2, day(this.regs[r + 2]));
      if (match(7, unbcd(this.regs[7] & 0x7f) === d.getUTCSeconds()) && later(8)) this.regs[0x0f] |= 1;
      if (d.getUTCSeconds() === 0 && later(0x0b)) this.regs[0x0f] |= 2;
    }
    this.seen = to;
  }

  write(b: Uint8Array, p: PartInstance, { now }: Around) {
    this.start(p, now);
    if (!b.length) return;
    this.at = b[0] % 19;
    if (b.length < 2) return;
    const r = this.registers(now);
    const old = r.slice();
    let clock = false;
    let seconds = false;
    for (const v of b.slice(1)) {
      const k = this.at;
      this.at = (k + 1) % 19;
      if (k <= 6) {
        r[k] = v;
        clock = true;
        seconds ||= k === 0;
      } else if (k === 0x0f) {
        // its flags can only be cleared
        this.regs[k] = (v & 0x08) | (this.regs[k] & v & 0x83);
      } else if (k === 0x0e) this.regs[k] = v & ~0x20;
      else if (k < 0x11) this.regs[k] = v;
    }
    if (!clock) return;
    this.twelve = (r[2] & 0x40) !== 0;
    const part = seconds ? 0 : now - this.since - Math.floor(now - this.since + 1e-9);
    const [year, month, date] = [2000 + unbcd(r[6]) + (r[5] & 0x80 ? 100 : 0), unbcd(r[5] & 0x1f), unbcd(r[4] & 0x3f)];
    const real = [Math.min(12, Math.max(1, month)), 1];
    real[1] = Math.min(new Date(Date.UTC(year, real[0], 0)).getUTCDate(), Math.max(1, date));
    this.odd = real[0] === month && real[1] === date ? null : r.slice(4, 7);
    const t = Date.UTC(year, real[0] - 1, real[1], unhours(r[2]), unbcd(r[1] & 0x7f), unbcd(r[0] & 0x7f));
    const day = r[3] !== old[3] ? r[3] & 7 : old[3];
    this.base = t;
    // writing the seconds starts a new second
    this.since = now - part;
    this.shift = day - 1 - ((new Date(t).getUTCDay() + 6) % 7);
    this.seen = Math.floor(t / 1000);
  }

  read(n: number, p: PartInstance, { now }: Around) {
    this.start(p, now);
    // all from the same moment, so that a second can't turn between two bytes
    const r = this.registers(now);
    return Uint8Array.from({ length: n }, () => {
      const v = r[this.at];
      this.at = (this.at + 1) % 19;
      return v;
    });
  }
}

/** Calibration of the simulated BME280: typical numbers, in the chip's own units. */
const CAL = { T: [27504, 26435, -1000], P: [36477, -10685, 3024, 2855, 140, -7, 15500, -14600, 6000], H: [75, 370, 0, 313, 50, 30] };

/** Bosch's formulas from raw numbers to real ones (data sheet BST-BME280-DS001, 8.1), with the fine temperature t. */
export const bmeFine = (adc: number) => {
  const [t1, t2, t3] = CAL.T;
  return Math.trunc((adc / 16384 - t1 / 1024) * t2 + (adc / 131072 - t1 / 8192) ** 2 * t3);
};
export function bmePressure(adc: number, t: number): number {
  const [p1, p2, p3, p4, p5, p6, p7, p8, p9] = CAL.P;
  let a = t / 2 - 64000;
  const b = ((a * a * p6) / 32768 + a * p5 * 2) / 4 + p4 * 65536;
  a = (1 + ((p3 * a * a) / 524288 + p2 * a) / 524288 / 32768) * p1;
  const p = ((1048576 - adc - b / 4096) * 6250) / a;
  return p + ((p9 * p * p) / 2147483648 + (p * p8) / 32768 + p7) / 16;
}
export function bmeHumidity(adc: number, t: number): number {
  const [h1, h2, h3, h4, h5, h6] = CAL.H;
  const x = t - 76800;
  const h = (adc - (h4 * 64 + (h5 / 16384) * x)) * ((h2 / 65536) * (1 + (h6 / 67108864) * x * (1 + (h3 / 67108864) * x)));
  return h * (1 - (h1 * h) / 524288);
}
/** The raw number below 2^bits that a formula turns into the value: up says that it rises with it. */
function rawFor(value: number, bits: number, f: (adc: number) => number, up = true): number {
  let [lo, hi] = [0, 2 ** bits - 1];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (f(mid) < value === up) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && Math.abs(f(lo - 1) - value) < Math.abs(f(lo) - value) ? lo - 1 : lo;
}

export class Bme280 implements Device {
  private at = 0;
  private regs = new Uint8Array(256);
  /** when the measurement that is under way will be ready (s) */
  private ready: number | null = null;
  /** humidity's setting takes hold only with the next write to 0xF4 */
  private humidity = 0;

  constructor() {
    this.reset();
  }

  private reset() {
    const r = this.regs.fill(0);
    const word = (at: number, v: number) => r.set([v & 0xff, (v >> 8) & 0xff], at);
    [...CAL.T, ...CAL.P].forEach((v, k) => word(0x88 + 2 * k, v));
    const [h1, h2, h3, h4, h5, h6] = CAL.H;
    r[0xa1] = h1;
    word(0xe1, h2);
    r.set([h3, h4 >> 4, (h4 & 15) | ((h5 & 15) << 4), h5 >> 4, h6 & 0xff], 0xe3);
    r[0xd0] = 0x60;
    r[0xf7] = r[0xfa] = r[0xfd] = 0x80;
    this.ready = null;
    this.humidity = 0;
  }

  private get mode() {
    return this.regs[0xf4] & 3;
  }

  /** Finish a measurement whose time is over; in normal mode it then keeps on measuring. */
  private update(p: PartInstance, now: number) {
    if (this.ready !== null && now >= this.ready - 1e-9) {
      this.ready = null;
      this.measure(p);
      if (this.mode !== 3) this.regs[0xf4] &= ~3;
    } else if (this.ready === null && this.mode === 3) this.measure(p);
    this.regs[0xf3] = this.ready === null ? 0 : 8;
  }

  private measure(p: PartInstance) {
    const of = (key: string, min: number, max: number) => Math.max(min, Math.min(max, Number(p.params[key]) || 0));
    const c = this.regs[0xf4];
    const t = rawFor(of("temp", -40, 85) * 5120, 20, bmeFine);
    const fine = bmeFine(t);
    const long = (at: number, v: number) => this.regs.set([v >> 12, (v >> 4) & 0xff, (v & 15) << 4], at);
    // what is switched off gives a fixed number
    long(0xfa, c >> 5 ? t : 0x80000);
    long(0xf7, (c >> 2) & 7 ? rawFor(of("press", 300, 1100) * 100, 20, (a) => bmePressure(a, fine), false) : 0x80000);
    const h = this.humidity ? rawFor(of("hum", 0, 100), 16, (a) => bmeHumidity(a, fine)) : 0x8000;
    this.regs.set([h >> 8, h & 0xff], 0xfd);
  }

  write(b: Uint8Array, p: PartInstance, { now }: Around) {
    this.update(p, now);
    if (!b.length) return;
    this.at = b[0];
    // a register and its value, in turns
    for (let k = 0; k + 1 < b.length; k += 2) {
      const [r, v] = [b[k], b[k + 1]];
      if (r === 0xe0 && v === 0xb6) this.reset();
      else if (r === 0xf2 || r === 0xf5) this.regs[r] = v;
      else if (r === 0xf4) {
        this.regs[r] = v;
        this.humidity = this.regs[0xf2] & 7;
        // its typical time: 1 ms, and 2 ms for each sample of each quantity
        const samples = (n: number) => (n ? 1 << (Math.min(n, 5) - 1) : 0);
        const [ts, ps, hs] = [v >> 5, (v >> 2) & 7, this.humidity].map(samples);
        this.ready = this.mode ? now + (1 + 2 * ts + (ps && 2 * ps + 0.5) + (hs && 2 * hs + 0.5)) * 1e-3 : null;
      }
    }
  }

  read(n: number, p: PartInstance, { now }: Around) {
    this.update(p, now);
    return Uint8Array.from({ length: n }, () => {
      const v = this.regs[this.at];
      this.at = (this.at + 1) & 0xff;
      return v;
    });
  }
}

/** What each module is to the bus. */
const MAKE: Record<string, () => Device> = {
  [OLED]: () => new Ssd1306(),
  [LCD]: () => new Lcd1602(),
  [MPU]: () => new Mpu6050(),
  [INA]: () => new Ina219(),
  [RTC]: () => new Ds3231(),
  [BME]: () => new Bme280(),
};

/** At this supply (V) nobody can read what is on an LCD. */
const tooFaint = (p: PartInstance, supply: number) => lcdNeeds5V(p) && supply < 4.2;

export class I2cBus {
  private devices = new Map<string, Device>();
  private changed = new Set<string>();

  /** volt: the voltage of a net now, and now: the simulation's time. Returns the bytes read, or the number of the error. */
  transfer(t: Transfer, c: Circuit, nl: NetlistResult, gnd: string, vdd: number, volt: (net: string) => number, note: (key: string, text: string) => void, now: number): Uint8Array | number {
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
      const around = { now, volt: (pin: number) => volt(pins[pin]) - volt(pins[k.gnd]) };
      if (p.type === RTC && p.params.start === "set" && clockTime(p.params.time ?? "") === null) note(`clock-${p.id}`, `${p.name} can't read its date and time "${(p.params.time ?? "").slice(0, 30)}", so it runs on the computer's. Write it as 2027-01-31 18:30:00.`);
      if (t.write.length) d.write(t.write, p, around);
      if (t.read) got = d.read(t.read, p, around);
      if (d.screen && t.write.length) this.changed.add(p.id);
    }
    return got;
  }

  private device(p: PartInstance): Device {
    let d = this.devices.get(p.id);
    if (!d) this.devices.set(p.id, (d = (MAKE[p.type] ?? (() => new Lm75()))()));
    return d;
  }

  /** Modules without power forget everything, unless they have a battery. */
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
      if (p && this.devices.get(id)!.battery) continue;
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

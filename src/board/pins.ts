/** The state a program has put a board's pins in, and what that is in ngspice. */
import type { NetlistResult } from "../model/netlist";
import type { Circuit } from "../model/types";
import { boardOf, GND_PINS, GPIO_PINS, onUsb, PIN_3V3, PIN_5V, PIN_EN, pinElements, R_DRIVE, R_FLOAT, R_PULL, V_HIGH, V_LOW, VDD } from "../parts/esp32";
import type { Drive, PinOp, Pull } from "./protocol";

/** How a board is wired in the netlist that runs now. */
export interface Wiring {
  /** its name in the netlist: "U1" */
  name: string;
  /** the net of each GPIO that has something on it */
  nets: Map<number, string>;
  gnd: string;
  /** the net of EN, when something is on it */
  en: string | null;
  /** the net of 3V3 when the board's supply is simulated, null when it is simply there */
  vdd: string | null;
}

export function wiringOf(c: Circuit, nl: NetlistResult): Wiring | null {
  const board = boardOf(c);
  const pins = board && nl.nets.pinNets.get(board.id);
  const name = board && nl.spiceNames.get(board.id);
  if (!pins || !name) return null;
  const loose = (k: number) => nl.nets.dangling.has(pins[k]);
  return {
    name,
    nets: new Map([...GPIO_PINS].filter(([, k]) => !loose(k)).map(([g, k]) => [g, pins[k]])),
    gnd: pins[GND_PINS.find((k) => !loose(k)) ?? GND_PINS[0]],
    en: loose(PIN_EN) ? null : pins[PIN_EN],
    vdd: onUsb(board) && loose(PIN_3V3) && loose(PIN_5V) ? null : pins[PIN_3V3],
  };
}

interface PinState {
  drive: Drive;
  pull: Pull;
  pwm: { freq: number; duty: number; from: number } | null;
  /** the analog output's share of the supply */
  dac?: number;
}
const EDGE = 1e-7;

/**
 * A pin's source and resistor. Times are in the run's own time, which began at `origin`.
 *
 * A steady level is a sine without a swing. ngspice no longer looks at a source's DC value once it has
 * pulsed, and a pulse from 3.3 V to 3.3 V would leave it waiting for corners that belong to that pulse: it
 * then steps over the edges of a PWM that comes after it.
 */
function electrical(s: PinState, origin: number, vdd: number): { r: number; pulse?: number[]; v: number } {
  const steady = (r: number, v: number) => ({ r, v });
  if (s.pwm) {
    const T = 1 / s.pwm.freq;
    const on = T * s.pwm.duty;
    // closer to always on or off than its edges are long
    if (on < 3 * EDGE || on > T - 3 * EDGE) return steady(R_DRIVE, on < T / 2 ? 0 : vdd);
    // after a restart it began in the past: within the last period, or ngspice smears its next edge
    const from = s.pwm.from - origin;
    return { r: R_DRIVE, v: 0, pulse: [0, vdd, from < 0 ? from % T : from, EDGE, EDGE, on - EDGE, T] };
  }
  if (s.dac !== undefined) return steady(R_DRIVE, s.dac * vdd);
  if (s.drive !== 2) return steady(R_DRIVE, s.drive ? vdd : 0);
  if (s.pull) return steady(R_PULL, s.pull === 2 ? vdd : 0);
  return steady(R_FLOAT, 0);
}

export class PinBank {
  /** the chip's supply (V): what a high pin gives, and what the thresholds follow */
  vdd = VDD;
  private states = new Map<number, PinState>();
  /** the last digital level read from each pin: it holds between the two thresholds */
  private levels = new Map<number, 0 | 1>();

  /** the resistance ngspice has for each pin, as far as known: most changes leave it, and each command costs time */
  private ohms = new Map<number, number>();

  /** until when ngspice may still wait for a corner of the PWM a pin had before (s) */
  private stale = new Map<number, number>();

  /** Every pin an open input, as after a reset. */
  reset(t: number) {
    for (const g of this.states.keys()) this.leave(g, t);
    this.states.clear();
    this.waiting.clear();
    this.levels.clear();
  }

  private leave(gpio: number, t: number) {
    const pwm = this.states.get(gpio)?.pwm;
    if (pwm) this.stale.set(gpio, t + 1 / pwm.freq);
  }

  /**
   * The next corner after `t` that ngspice would step over, or Infinity. It looks for a source's next corner
   * only once the last one it knew has passed, so for one period after a PWM is changed the host stops there.
   */
  corner(t: number): number {
    let next = Infinity;
    for (const [g, until] of this.stale) {
      const pwm = this.states.get(g)?.pwm;
      if (t > until) this.stale.delete(g);
      if (t > until || !pwm) continue;
      const T = 1 / pwm.freq;
      for (const at of [pwm.from, pwm.from + T * pwm.duty]) next = Math.min(next, at + Math.max(0, Math.floor((t - at) / T) + 1) * T);
    }
    return next;
  }

  /** duties that wait for the next period of their PWM, as the ESP32's do: a change never makes a false pulse */
  private waiting = new Map<number, { op: PinOp & { kind: "pwm" }; at: number }>();

  /** When the first of them is due (s). */
  due(): number {
    return Math.min(Infinity, ...[...this.waiting.values()].map((w) => w.at));
  }

  /** Set the duties due by `t`; the pins that changed. */
  apply(t: number): number[] {
    const now = [...this.waiting].filter(([, w]) => w.at <= t).map(([g]) => g);
    for (const g of now) {
      const { op } = this.waiting.get(g)!;
      this.waiting.delete(g);
      const { pwm } = this.states.get(g)!;
      this.leave(g, t);
      this.states.set(g, { drive: 2, pull: 0, pwm: { ...pwm!, duty: op.duty } });
    }
    return now;
  }

  /** Put a pin in another state at `t`. False when nothing changes yet. */
  set(op: PinOp, t: number): boolean {
    this.waiting.delete(op.gpio);
    const was = this.of(op.gpio);
    if (op.kind === "pin" && !was.pwm && was.dac === undefined && was.drive === op.drive && was.pull === op.pull) return false;
    if (op.kind === "pwm" && was.pwm?.freq === op.freq) {
      const { from, duty } = was.pwm;
      if (duty === op.duty) return false;
      const T = 1 / op.freq;
      // just before the period starts, so a pulse that isn't wanted doesn't begin. From always on, right at it
      this.waiting.set(op.gpio, { op, at: from + Math.ceil((t - from) / T + 1e-6) * T - (duty >= 1 ? 0 : 2e-7) });
      return false;
    }
    if (op.kind === "dac" && was.dac === op.share) return false;
    this.leave(op.gpio, t);
    if (op.kind === "dac") this.states.set(op.gpio, { drive: 2, pull: 0, pwm: null, dac: op.share });
    else this.states.set(op.gpio, op.kind === "pin" ? { drive: op.drive, pull: op.pull, pwm: null } : { drive: 2, pull: 0, pwm: { freq: op.freq, duty: op.duty, from: t + EDGE } });
    return true;
  }

  private of(gpio: number): PinState {
    return this.states.get(gpio) ?? { drive: 2, pull: 0, pwm: null };
  }

  /** ngspice commands that put these pins in their state, for a run that goes on. */
  alters(w: Wiring, gpios: Iterable<number>, origin: number): string[] {
    const out: string[] = [];
    for (const g of gpios) {
      if (!w.nets.has(g)) continue;
      const e = pinElements(w.name, g);
      const { r, pulse, v } = electrical(this.of(g), origin, this.vdd);
      const source = `alter @${e.source.toLowerCase()}`;
      if (this.ohms.get(g) !== r) out.push(`alter ${e.res.toLowerCase()} = ${r}`);
      this.ohms.set(g, r);
      out.push(pulse ? `${source}[pulse] = [ ${pulse.join(" ")} ]` : `${source}[sin] = [ ${v} 0 1 ]`);
    }
    return out;
  }

  /** The deck of a new run, with the pins as they are. */
  dress(deck: string, w: Wiring, origin: number): string {
    this.stale.clear();
    this.ohms.clear();
    const own = new Map<string, string>();
    for (const g of w.nets.keys()) {
      if (!this.states.has(g)) continue;
      const e = pinElements(w.name, g);
      const { r, pulse, v } = electrical(this.of(g), origin, this.vdd);
      own.set(e.source.toLowerCase(), pulse ? `PULSE(${pulse.join(" ")})` : `DC ${v}`);
      own.set(e.res.toLowerCase(), String(r));
      this.ohms.set(g, r);
    }
    if (!own.size) return deck;
    return deck
      .split("\n")
      .map((l) => {
        const [el, a, b] = l.split(" ", 3);
        const v = own.get(el.toLowerCase());
        return v === undefined ? l : `${el} ${a} ${b} ${v}`;
      })
      .join("\n");
  }

  /** The supply is `v` now: the pins that follow it. A change too small to matter is left alone. */
  supply(v: number, t: number): number[] {
    if (Math.abs(v - this.vdd) < 0.02 * VDD) return [];
    this.vdd = v;
    const out = [...this.states].filter(([, s]) => s.pwm || s.dac || s.drive === 1 || (s.drive === 2 && s.pull === 2)).map(([g]) => g);
    for (const g of out) this.leave(g, t);
    return out;
  }

  /** Voltage on a pin with nothing on it. */
  open(gpio: number, t: number): number {
    const s = this.of(gpio);
    if (s.pwm) return ((((t - s.pwm.from) * s.pwm.freq) % 1) + 1) % 1 < s.pwm.duty ? this.vdd : 0;
    if (s.dac !== undefined) return s.dac * this.vdd;
    return s.drive === 1 || (s.drive === 2 && s.pull === 2) ? this.vdd : 0;
  }

  /** True when nothing decides a pin's level: it isn't driven or pulled. */
  adrift(gpio: number): boolean {
    const s = this.of(gpio);
    return s.drive === 2 && !s.pull && !s.pwm && s.dac === undefined;
  }

  /** The voltage at which a pin that reads `l` starts to read the other level. */
  flips(l: 0 | 1): number {
    return ((l ? V_LOW : V_HIGH) * this.vdd) / VDD;
  }

  level(gpio: number, v: number): 0 | 1 {
    const k = this.vdd / VDD;
    const l = v >= V_HIGH * k ? 1 : v <= V_LOW * k ? 0 : (this.levels.get(gpio) ?? 0);
    this.levels.set(gpio, l);
    return l;
  }
}

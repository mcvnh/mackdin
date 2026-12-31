/**
 * One channel of a motor driver: an H-bridge that sends current through a motor either way. The L298N
 * switches with bipolar transistors, which lose about 2 V, the TB6612 with MOSFETs, which lose little.
 * Each half has a gate that follows its inputs with a short delay, and conducts only past the middle:
 * that is the dead time which keeps the two halves from being on together.
 */
import { softRamp } from "./regulator";
import type { PartDef } from "./types";

export const HBRIDGE = "hbridge";
/** IN1, IN2, EN, VS, GND, OUT1, OUT2 */
export const HB_PINS = { vs: 3, gnd: 4, out1: 5, out2: 6 };

interface Driver {
  label: string;
  short: string;
  /** the most one motor may take for long (A) */
  amps: number;
  /** its supply (V): the least it works from here, and the most it takes */
  min: number;
  max: number;
  /** an input above this is high (V) */
  high: number;
  /** what it takes for itself (A) */
  own: number;
}
export const DRIVERS: Record<string, Driver> = {
  L298N: { label: "L298N (up to 46 V, 2 A)", short: "L298N", amps: 2, min: 4.8, max: 46, high: 1.9, own: 0.013 },
  TB6612: { label: "TB6612FNG (up to 13.5 V, 1.2 A)", short: "TB6612", amps: 1.2, min: 2.5, max: 13.5, high: 1.65, own: 0.0015 },
};
export const driverOf = (params: Record<string, string>): Driver => DRIVERS[params.model] ?? DRIVERS.L298N;

/** How long the outputs take to follow the inputs (s). */
const DELAY = 0.5e-6;
/** The L298N's transistors, upper and lower: a fixed drop (V) and a resistance (Ω), 1.35 V and 1.2 V at 1 A. */
const SAT = [
  { v: 0.7, r: 0.65 },
  { v: 0.7, r: 0.5 },
];
/** Each of the TB6612's MOSFETs: 0.5 Ω for the two in series. */
const R_MOS = 0.25;

export const hbridge: PartDef = {
  type: HBRIDGE,
  title: "Motor driver (H-bridge)",
  category: "ICs",
  prefix: "B",
  keywords: ["h-bridge", "h bridge", "motor driver", "l298n", "l298", "tb6612", "tb6612fng", "drv8833", "l293d", "dc motor", "reverse", "direction", "pwm", "robot", "esp32"],
  description:
    "Drives a DC motor either way from two pins of a microcontroller. Put the motor between OUT1 and OUT2, and the motor's supply on VS. IN1 high and IN2 low turns it one way, IN1 low and IN2 high the other. PWM on EN sets the speed. This is one of the two channels of an L298N or TB6612FNG module. The L298N loses about 2 V at 1 A and gets hot; with EN low it lets the motor run out, and with both inputs the same it brakes. The TB6612 loses about 0.5 V at 1 A; with its EN (the pin marked PWM) low it brakes, and with both inputs low it lets the motor run out. EN left open is on for the L298N, as with the jumper on its module, and off for the TB6612. Flyback diodes are included. The chip's own logic supply isn't drawn: the L298N's 5 V, and the TB6612's VCC and STBY.",
  pins: [
    { name: "IN1", x: -60, y: -20 },
    { name: "IN2", x: -60, y: 0 },
    { name: "EN", x: -60, y: 20 },
    { name: "VS", x: 0, y: -60 },
    { name: "GND", x: 0, y: 60 },
    { name: "OUT1", x: 60, y: -30 },
    { name: "OUT2", x: 60, y: 30 },
  ],
  box: { x: -60, y: -60, w: 120, h: 120 },
  symbol: {
    paths: [
      "M-40 -40H40V40H-40Z M0 -60V-40 M0 40V60",
      "M-60 -20H-40 M-60 0H-40 M-60 20H-40 M40 -30H60 M40 30H60",
      // the H: a switch in each arm, the motor's connections in the middle
      "M-10 -18H18 M-10 -18V-13 M-10 -7V7 M-10 13V18 M18 -18V-13 M18 -7V7 M18 13V18 M-10 18H18 M-10 -7L-6 -14 M-10 13L-6 6 M18 -7L22 -14 M18 13L22 6",
    ],
    texts: [
      { x: -31, y: -18, t: "IN1", size: 6 },
      { x: -31, y: 2, t: "IN2", size: 6 },
      { x: -33, y: 22, t: "EN", size: 6 },
      { x: 0, y: -32, t: "VS", size: 6 },
      { x: 0, y: 37, t: "GND", size: 6 },
      { x: 30, y: -28, t: "OUT1", size: 5.5 },
      { x: 30, y: 32, t: "OUT2", size: 5.5 },
    ],
  },
  params: [{ key: "model", label: "Chip", default: "L298N", kind: "select", options: Object.entries(DRIVERS).map(([value, d]) => ({ value, label: d.label })) }],
  sparePins: ["EN"],
  summary: (v) => driverOf(v).short,
  spice: (i, n, c) => {
    const d = driverOf(i.params);
    const mos = d.short === "TB6612";
    const b = c.name("B");
    const [in1, in2, en, vs, g, ...outs] = n;
    const is = (net: string) => `(V(${net},${g}) > ${d.high})`;
    const on = `(V(${vs},${g}) > ${d.min})`;
    c.model(".model OC_HBD D(Is=1n N=1.3 Rs=80m)");
    const lines = [`R${b}_i1 ${in1} ${g} 200k`, `R${b}_i2 ${in2} ${g} 200k`, `R${b}_en ${en} ${b}_pu 200k`, `V${b}_pu ${b}_pu ${g} ${mos ? 0 : 3.3}`, `B${b}_q ${vs} ${g} I=${d.own}*tanh(V(${vs},${g})/2)`];
    outs.forEach((out, k) => {
      const [own, other] = k ? [in2, in1] : [in1, in2];
      const up = mos ? `${on} && ${is(own)} && !${is(other)} && ${is(en)}` : `${on} && ${is(own)} && ${is(en)}`;
      const down = mos ? `${on} && (${is(own)} || ${is(other)}) && !(${is(own)} && !${is(other)} && ${is(en)})` : `${on} && !${is(own)} && ${is(en)}`;
      [up, down].forEach((when, low) => {
        const gate = `${b}_g${k}${low}`;
        const [from, to] = low ? [out, g] : [vs, out];
        lines.push(`${gate} 0 ${gate}d I=(((${when}) ? 1 : 0)-V(${gate}d))*1m`, `C${gate} ${gate}d 0 ${DELAY * 1e-3}`);
        const open = softRamp(`2*V(${gate}d)-1`, 0.02);
        const s = SAT[low];
        lines.push(`${b}_s${k}${low} ${from} ${to} I=${open}*${mos ? `V(${from},${to})/${R_MOS}` : `${softRamp(`V(${from},${to})-${s.v}`, 0.02)}/${s.r}`}`);
      });
      lines.push(`D${b}_u${k} ${out} ${vs} OC_HBD`, `D${b}_d${k} ${g} ${out} OC_HBD`, `R${b}_z${k} ${out} ${g} 100k`);
    });
    return lines;
  },
};

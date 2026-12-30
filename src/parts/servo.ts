/**
 * A hobby servo (SG90 size): the length of each pulse on its signal wire says which angle to go to.
 * Defaults: Tower Pro's SG90 at 4.8 V: 0.1 s for 60°, 1.8 kg·cm of stall torque. Its currents are
 * usual measured ones, about 200 mA moving freely and 650 mA stalled; the data sheet gives none.
 */
import { parseSpice } from "../model/units";
import type { NetResult } from "../model/nets";
import type { Circuit } from "../model/types";
import { boardOf, GND_PINS, GPIO_PINS, PIN_3V3 } from "./esp32";
import type { PartDef, Symbol } from "./types";

export const SERVO = "servo";
const GND = 0;
const VPLUS = 1;
const SIG = 2;
/** The supply its speed and torque are given for, and the most it takes (V). */
const V_RATED = 4.8;
export const SERVO_MAX_V = 6;
/** Its electronics and motor need about this much (V). */
const V_WORKS = 3.6;
/** What it takes at rest, moving freely, and stalled (A). */
const I_REST = 6e-3;
const I_MOVE = 0.2;
const I_STALL = 0.65;

/** SPICE node whose voltage is the horn's angle in degrees (s: the servo's SPICE name). */
export const servoNode = (s: string) => `${s}_th`;

const HORN = { x: 8, y: 0, r: 17 };

/** The body, with its horn at an angle: 0° points right, 180° left, and 90° up. */
export function servoSym(angle: number): Symbol {
  const a = (Math.min(180, Math.max(0, angle)) * Math.PI) / 180;
  const at = (r: number, off = 0) => `${(HORN.x + r * Math.cos(a) + off * Math.sin(a)).toFixed(1)} ${(HORN.y - r * Math.sin(a) + off * Math.cos(a)).toFixed(1)}`;
  return {
    paths: ["M-20 -25H36V30H-20Z", "M-40 -20H-20 M-40 0H-20 M-40 20H-20", `M${at(-3, 4)}L${at(HORN.r, 2)}L${at(HORN.r, -2)}L${at(-3, -4)}Z`],
    circles: [{ cx: HORN.x, cy: HORN.y, r: 2, fill: true }],
    texts: [
      { x: -13, y: -18, t: "SIG", size: 5 },
      { x: -14, y: 2, t: "V+", size: 5 },
      { x: -13, y: 22, t: "GND", size: 5 },
      { x: 14, y: 25, t: "SERVO", size: 6 },
    ],
  };
}

const num = (v: string | undefined, d: number, lo: number, hi: number) => {
  const x = parseSpice(v ?? "");
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d;
};

export const servo: PartDef = {
  type: SERVO,
  title: "Servo motor (SG90)",
  category: "Passive",
  prefix: "R",
  keywords: ["servo", "sg90", "mg90", "mg996", "rc servo", "actuator", "angle", "robot", "arm", "pwm", "esp32"],
  description:
    "A small hobby servo. Send its signal wire a pulse about 50 times a second: the length of the pulse is the angle, 0.5 ms for 0° up to 2.5 ms for 180°. From an ESP32 board that is PWM(Pin(18), freq=50) with duty_ns(500000) to duty_ns(2500000). It turns at a limited speed, slower with a lower supply or a load, and stops where it is when the pulses stop. Power it from 5 V, never from the board's 3V3 pin: it takes about 0.2 A while it moves and 0.65 A when something blocks it. The horn turns in Running mode and in transient runs. In Steady mode there are no pulses, so it rests at its start angle.",
  pins: [
    { name: "GND", x: -40, y: 20 },
    { name: "V+", x: -40, y: 0 },
    { name: "SIG", x: -40, y: -20 },
  ],
  box: { x: -40, y: -25, w: 76, h: 55 },
  symbol: servoSym(90),
  params: [
    { key: "start", label: "Start angle", default: "90", unit: "°", help: "where the horn stands before the first pulse" },
    { key: "pmin", label: "Pulse for 0°", default: "500u", unit: "s" },
    { key: "pmax", label: "Pulse for 180°", default: "2.5m", unit: "s" },
    { key: "speed", label: "Time for 60°", default: "0.1", unit: "s", help: "at 4.8 V with no load, as data sheets give it" },
    { key: "stall", label: "Stall torque", default: "0.18", unit: "N·m", help: "at 4.8 V. 1 kg·cm is 0.098 N·m" },
    { key: "load", label: "Load torque", default: "0", unit: "N·m", help: "against its movement. At the stall torque it no longer turns" },
  ],
  summary: () => "",
  spice: (i, n, c) => {
    const s = c.name("R");
    const [g, vp, sig] = [n[GND], n[VPLUS], n[SIG]];
    const p = i.params;
    const start = num(p.start, 90, 0, 180);
    // widths in ms, as the timing capacitor counts them: 1 V for each ms
    const lo = num(p.pmin, 5e-4, 1e-4, 5e-3) * 1e3;
    let hi = num(p.pmax, 2.5e-3, 1e-4, 5e-3) * 1e3;
    if (hi - lo < 0.05) {
      c.error(`${i.name}: the pulse for 180° must be longer than the one for 0°.`);
      hi = lo + 0.05;
    }
    const speed = 60 / num(p.speed, 0.1, 0.01, 10);
    const load = num(p.load, 0, 0, 1e3) / num(p.stall, 0.18, 1e-4, 1e3);
    const th = servoNode(s);
    const [on, high, late, ramp, held, move] = ["on", "in", "dl", "rp", "hd", "mv"].map((k) => `${s}_${k}`);
    const tran = c.analysis === "tran" && !c.inside;
    const lines = [
      // the signal input, and the supply through a 0 V source that measures its current
      `${s} ${sig} ${g} 100k`,
      `V${s}_s ${vp} ${s}_v 0`,
      // 1 when the supply is enough to work
      `B${s}_on ${on} 0 V=0.5*(1+tanh(8*(V(${s}_v,${g})-${V_WORKS})))`,
      // it stops, and takes its full current, once the load is more than its torque at this supply
      `B${s}_i ${s}_v ${g} I=V(${on})*(${I_REST}+abs(V(${move}))*${I_MOVE}+${((I_STALL - I_MOVE) * Math.min(1, load)).toPrecision(4)})+V(${s}_v,${g})*1u`,
    ];
    if (!tran) return [...lines, `V${s}_mv ${move} 0 0`, `V${s}_th ${th} 0 ${start}`];
    const first = lo + ((hi - lo) * start) / 180;
    c.model(`.ic v(${th})=${start} v(${held})=${first.toPrecision(5)} v(${ramp})=0 v(${late})=0`);
    return [
      ...lines,
      // the pulse as 0 or 1, and the same 50 µs late: what comes after its end is timed with that
      `B${s}_in ${high} 0 V=0.5*(1+tanh(20*(V(${sig},${g})-1.5)))*V(${on})`,
      `R${s}_dl ${high} ${late} 1k`,
      `C${s}_dl ${late} 0 50n`,
      // the timing capacitor fills during the pulse; right after it, the result is copied, then it is emptied.
      // A pulse too short to be one (under 0.3 ms, as from a PWM left at its usual frequency) is forgotten
      `C${s}_rp ${ramp} 0 1u`,
      `B${s}_rp ${ramp} 0 I=-1m*V(${high})*0.5*(1-tanh(10*(V(${ramp})-6)))+V(${ramp})*(1-V(${high}))*0.5*(1-tanh(40*(V(${late})-0.3)))`,
      `C${s}_hd ${held} 0 1u`,
      `B${s}_hd ${held} 0 I=0.5*(V(${held})-V(${ramp}))*(1-V(${high}))*0.5*(1+tanh(40*(V(${late})-0.5)))*0.5*(1+tanh(40*(V(${ramp})-0.3)))`,
      `R${s}_hd ${held} 0 1G`,
      // which way it has to turn, and how hard: flat out until 2° away
      `B${s}_mv ${move} 0 V=V(${on})*tanh((min(180,max(0,(V(${held})-${lo})*${(180 / (hi - lo)).toPrecision(6)}))-V(${th}))/2)`,
      // the angle follows, as fast as the supply and the load allow
      `C${s}_th ${th} 0 1`,
      `R${s}_th ${th} 0 1G`,
      `B${s}_th 0 ${th} I=${speed.toPrecision(5)}*max(0,V(${s}_v,${g})/${V_RATED}-${load.toPrecision(4)})*V(${move})`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

/** Ways to wire a servo that don't work, though nothing in the circuit says so. */
export function servoWarnings(c: Circuit, nets: NetResult): string[] {
  const out: string[] = [];
  const board = boardOf(c);
  const pins = board && nets.pinNets.get(board.id);
  for (const s of c.parts.filter((q) => q.type === SERVO)) {
    const on = nets.pinNets.get(s.id)!;
    if (!pins || !board) continue;
    if (on[VPLUS] === pins[PIN_3V3] && !nets.dangling.has(on[VPLUS]))
      out.push(`${s.name} is powered from ${board.name}'s 3V3 pin: that is too little voltage for a servo, and its current can restart the board. Use the 5V pin for one small servo, or a 5 V supply of its own.`);
    const driven = [...GPIO_PINS.values()].some((k) => pins[k] === on[SIG]) && !nets.dangling.has(on[SIG]);
    if (driven && !nets.dangling.has(on[GND]) && !GND_PINS.some((k) => pins[k] === on[GND]))
      out.push(`${s.name}'s GND isn't connected to ${board.name}'s GND. The signal needs both on the same ground, also when the servo has a supply of its own.`);
  }
  return out;
}

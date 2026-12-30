/**
 * An HC-SR04 distance sensor. After a 10 µs pulse on TRIG it sends out a burst of ultrasound, and holds
 * ECHO high for as long as the sound takes to come back.
 *
 * Times follow the module's data sheet (10 µs trigger, eight cycles at 40 kHz, 38 ms when nothing comes
 * back); ECHO rises about 0.45 ms after the trigger, as measured on real ones. Sound: 343 m/s, at 20 °C.
 */
import type { NetlistResult } from "../model/netlist";
import type { Circuit } from "../model/types";
import { parseSpice } from "../model/units";
import type { NetResult } from "../model/nets";
import { boardOf, PIN_3V3 } from "./esp32";
import type { PartDef } from "./types";

export const SONAR = "sonar";
/** The usual model on 3.3 V never answers, and nothing else would say why. */
export function sonarWarnings(c: Circuit, nets: NetResult): string[] {
  const board = boardOf(c);
  const v33 = board && nets.pinNets.get(board.id)?.[PIN_3V3];
  if (!v33 || nets.dangling.has(v33)) return [];
  return c.parts
    .filter((p) => p.type === SONAR && p.params.model !== "HC-SR04P" && nets.pinNets.get(p.id)?.[SONAR_PINS.vcc] === v33)
    .map((p) => `${p.name} is an HC-SR04 on 3.3 V, and it needs 5 V to answer. Power it from ${board.name}'s 5V pin, with a divider of 1 kΩ and 2 kΩ on ECHO, or choose the HC-SR04P, which works at 3.3 V.`);
}

export const SONAR_PINS = { vcc: 0, trig: 1, echo: 2, gnd: 3 };
export const SOUND = 343;
/** Farthest it hears (cm), and how long ECHO is high when nothing comes back (ms). */
export const SONAR_MAX = 400;
export const NO_ECHO = 38;
/** From the end of the trigger to ECHO (ms). */
const BURST = 0.45;

const X = [-30, -10, 10, 30];
const NAMES = ["VCC", "TRIG", "ECHO", "GND"];

/** How far away the object is (cm); null when nothing is in range. */
export function sonarDistance(params: Record<string, string>): number | null {
  const d = parseSpice(params.d ?? "");
  if (params.object === "no" || !(d <= SONAR_MAX)) return null;
  return Math.max(2, d);
}
/** How long ECHO is high for that distance (ms): there and back. */
export const echoTime = (cm: number | null) => (cm === null ? NO_ECHO : ((2 * cm) / 100 / SOUND) * 1e3);

export const sonar: PartDef = {
  type: SONAR,
  title: "Distance sensor (HC-SR04)",
  category: "Sensors",
  prefix: "U",
  keywords: ["hc-sr04", "hcsr04", "ultrasonic", "ultrasound", "sonar", "distance", "range", "echo", "parking", "robot", "esp32"],
  description:
    "Measures the distance to an object, 2 cm to 4 m, by ultrasound. Give TRIG a pulse of 10 µs, then measure how long ECHO stays high: 58 µs for each centimetre. In MicroPython, time_pulse_us measures it. Drag the distance slider while the program runs. When nothing is in range ECHO stays high for 38 ms. ECHO is as high as the supply: at 5 V it needs two resistors (1 kΩ and 2 kΩ) before a 3.3 V board. The HC-SR04P works from 3.3 V and connects directly.",
  pins: NAMES.map((name, k) => ({ name, x: X[k], y: 40 })),
  box: { x: -45, y: -25, w: 90, h: 65 },
  symbol: {
    paths: ["M-45 -25H45V25H-45Z", ...X.map((x) => `M${x} 25V40`)],
    circles: [
      { cx: -25, cy: -5, r: 14 },
      { cx: -25, cy: -5, r: 9 },
      { cx: 25, cy: -5, r: 14 },
      { cx: 25, cy: -5, r: 9 },
    ],
    texts: [...X.map((x, k) => ({ x, y: 21, t: NAMES[k], size: 5.5 })), { x: 0, y: -16, t: "SR04", size: 6 }],
  },
  params: [
    { key: "d", label: "Distance", default: "50", unit: "cm", kind: "range", min: 2, max: SONAR_MAX },
    { key: "object", label: "Object", default: "yes", kind: "select", options: [{ value: "yes", label: "In front of it" }, { value: "no", label: "Nothing in range" }] },
    { key: "model", label: "Model", default: "HC-SR04", kind: "select", options: [{ value: "HC-SR04", label: "HC-SR04 (5 V)" }, { value: "HC-SR04P", label: "HC-SR04P (3 to 5.5 V)" }] },
  ],
  // under it are its wires; the slider says the distance
  summary: () => "",
  spice: (i, n, c) => {
    const s = c.name("U");
    const { vcc, trig, echo, gnd } = SONAR_PINS;
    const [v, g] = [n[vcc], n[gnd]];
    const [on, tg, tm, busy, out, tick] = ["on", "tg", "tm", "bz", "ec", "os"].map((k) => `${s}_${k}`);
    const works = i.params.model === "HC-SR04P" ? 2.8 : 4.2;
    const lines = [
      `V${s}_s ${v} ${s}_v 0`,
      `B${s}_on ${on} 0 V=0.5*(1+tanh(10*(V(${s}_v,${g})-${works})))`,
      `R${s}_t ${n[trig]} ${g} 100k`,
      // ECHO drives through 200 Ω
      `B${s}_o ${s}_o ${g} V=V(${out})*V(${s}_v,${g})`,
      `R${s}_o ${s}_o ${n[echo]} 200`,
    ];
    // 2 mA at rest, 15 mA while it measures
    if (c.analysis !== "tran" || c.inside) return [...lines, `B${s}_i ${s}_v ${g} I=2m*V(${on})`, `V${s}_ec ${out} 0 0`];
    const from = BURST;
    const to = BURST + echoTime(sonarDistance(i.params));
    const end = BURST + NO_ECHO + 2;
    // its clock counts 1 V for each ms, and stands at the end while the sensor rests
    c.model(`.ic v(${tm})=${end} v(${tg})=0 v(${out})=0 v(${tick})=0`);
    const past = (at: string) => `0.5*(1+tanh(2000*(V(${tm})-${at})))`;
    return [
      ...lines,
      `B${s}_i ${s}_v ${g} I=V(${on})*(2m+13m*V(${busy}))`,
      // the trigger counts after about 6 µs, and not while a measurement runs
      `B${s}_tg ${s}_ti 0 V=0.5*(1+tanh(10*(V(${n[trig]},${g})-1.5)))*V(${on})`,
      `R${s}_tg ${s}_ti ${tg} 1k`,
      `C${s}_tg ${tg} 0 5n`,
      `C${s}_tm ${tm} 0 1n`,
      `B${s}_tm ${tm} 0 I=3.3m*V(${tm})*0.5*(1+tanh(60*(V(${tg})-0.7)))*(1-V(${out}))-1u*0.5*(1-tanh(50*(V(${tm})-${end})))*0.5*(1-tanh(60*(V(${tg})-0.7)))`,
      `B${s}_bz ${busy} 0 V=0.5*(1-tanh(50*(V(${tm})-${to.toPrecision(7)})))`,
      // ECHO, through 1 µs: its edges then make the simulator take short steps. Low while the trigger winds the
      // clock back, which passes the times it is high at
      `B${s}_ec ${s}_ei 0 V=V(${on})*${past(String(from))}*(1-${past(to.toPrecision(7))})*0.5*(1-tanh(60*(V(${tg})-0.65)))`,
      `R${s}_ec ${s}_ei ${out} 1k`,
      `C${s}_ec ${out} 0 1n`,
      // nothing on the wires tells the simulator when ECHO will change, so a long step could miss it. This
      // swings while a measurement runs, to keep the steps short
      `B${s}_os 0 ${tick} I=V(${busy})*15.7u*cos(${((2 * Math.PI) / 0.4).toPrecision(6)}*V(${tm}))`,
      `C${s}_os ${tick} 0 1n`,
      `R${s}_os ${tick} 0 1Meg`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

/** The nets that carry an ECHO: its own, and those behind one resistor, as in the divider down to 3.3 V. */
export function echoNets(c: Circuit, nl: NetlistResult): Set<string> {
  const out = new Set<string>();
  for (const p of c.parts) if (p.type === SONAR) out.add(nl.nets.pinNets.get(p.id)?.[SONAR_PINS.echo] ?? "");
  const own = new Set(out);
  for (const p of c.parts) {
    const [a, b] = (p.type === "resistor" && nl.nets.pinNets.get(p.id)) || [];
    if (own.has(a)) out.add(b);
    if (own.has(b)) out.add(a);
  }
  for (const none of ["", "0"]) out.delete(none);
  return out;
}

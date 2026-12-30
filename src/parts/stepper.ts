/**
 * The 28BYJ-48 stepper motor with its ULN2003 driver board: four coils that pull a rotor round, a quarter of
 * its period at a time, and a gear that makes 2048 such steps one turn of the shaft.
 *
 * Data sheet: 5 V, 50 Ω for each coil, 5.625°/64 for a half step (4096 to a turn). The time the current takes
 * in a coil and the friction are chosen so that it follows about 500 full steps a second, as real ones do
 * without a ramp.
 */
import type { PartDef, Symbol } from "./types";

export const STEPPER = "stepper";
export const STEPPER_PINS = { in: [0, 1, 2, 3], vcc: 4, gnd: 5 };
export const STEPPER_MAX_V = 6;
/** Turns of the rotor's field for one turn of the shaft. */
const PERIODS = 512;
const R_COIL = 50;
/** What a switch of the ULN2003 keeps of the supply (V), and the input that turns it on. */
const V_SAT = 0.8;
const V_ON = 2;
/** Time constant of the current in a coil (s). */
const TAU = 6e-4;
/** Speed of the field (rad/s) that a coil's 1 A keeps up against the friction. */
const PULL = 18_000;

/** SPICE node whose voltage is the shaft's angle in degrees, over any number of turns. */
export const stepperNode = (s: string) => `${s}_th`;

const Y = [-45, -25, -5, 15];
const SHAFT = { x: 20, y: 0, r: 22 };

/** The motor, with a mark on its shaft at an angle: 0° points up, and it grows clockwise. */
export function stepperSym(angle: number): Symbol {
  const a = (angle * Math.PI) / 180;
  const at = (r: number, off = 0) => `${(SHAFT.x + r * Math.sin(a) + off * Math.cos(a)).toFixed(1)} ${(SHAFT.y - r * Math.cos(a) + off * Math.sin(a)).toFixed(1)}`;
  return {
    paths: ["M-45 -55H55V55H-45Z", ...Y.map((y) => `M-60 ${y}H-45`), "M-60 45H-45 M0 -70V-55", `M${at(4, -3)}L${at(17)}L${at(4, 3)}Z`],
    circles: [
      { cx: SHAFT.x, cy: SHAFT.y, r: SHAFT.r },
      { cx: SHAFT.x, cy: SHAFT.y, r: 3, fill: true },
    ],
    texts: [...Y.map((y, k) => ({ x: -36, y: y + 2, t: `IN${k + 1}`, size: 5.5 })), { x: -35, y: 47, t: "GND", size: 5.5 }, { x: 0, y: -47, t: "5V", size: 5.5 }, { x: 20, y: 38, t: "28BYJ-48", size: 6 }],
  };
}

export const stepper: PartDef = {
  type: STEPPER,
  title: "Stepper motor with driver (28BYJ-48)",
  category: "Passive",
  prefix: "R",
  keywords: ["stepper", "step motor", "28byj-48", "28byj", "uln2003", "motor", "robot", "gear", "esp32"],
  description:
    "A small geared stepper motor on its ULN2003 driver board. Turn on IN1 to IN4 one after the other, and the shaft moves on by a step each time: 2048 steps are one turn. The opposite order turns it back. With two inputs on at a time it is stronger, and with one and two in turn it makes half steps, 4096 to a turn. Wait at least 2 ms after each step: quicker than that it can't follow, and stands still or loses steps. Power it from 5 V: each coil that is on takes about 85 mA, also while it stands still. The inputs take the 3.3 V of an ESP32 board's pins. The shaft turns in Running mode and in transient runs.",
  pins: [...Y.map((y, k) => ({ name: `IN${k + 1}`, x: -60, y })), { name: "5V", x: 0, y: -70 }, { name: "GND", x: -60, y: 45 }],
  box: { x: -60, y: -70, w: 115, h: 125 },
  symbol: stepperSym(0),
  params: [],
  summary: () => "",
  spice: (_, n, c) => {
    const s = c.name("R");
    const g = n[STEPPER_PINS.gnd];
    const ins = STEPPER_PINS.in.map((k) => n[k]);
    const [x, y, w, full, th] = [`${s}_x`, `${s}_y`, `${s}_w`, `${s}_f`, stepperNode(s)];
    const coil = (k: number) => `${s}_c${k}`;
    const tran = c.analysis === "tran" && !c.inside;
    // a node whose voltage follows a sum of currents, as the coils' current follows their voltage
    const slow = (k: string) => [`R${s}_${k} ${s}_${k} 0 1`, ...(tran ? [`C${s}_${k} ${s}_${k} 0 ${TAU}`] : [])];
    c.model(`.model STEPPERSW SW(VT=${V_ON} VH=0.1 RON=1 ROFF=1G)`);
    // few expressions, as ngspice works each of them out at every step in time: the rest are switches and
    // controlled sources
    const lines = [
      `V${s}_s ${n[STEPPER_PINS.vcc]} ${s}_v 0`,
      // the current a coil settles at, 1 V for 1 A, and which coils get it
      `B${s}_f ${full} 0 V=0.5*(V(${s}_v,${g})-${V_SAT}+sqrt((V(${s}_v,${g})-${V_SAT})^2+0.01))/${R_COIL}`,
      ...ins.flatMap((net, k) => [
        // 2.7 kΩ into the base, after two diode drops: about 0.7 mA at 3.3 V
        `${k ? `R${s}_n${k}` : s} ${net} ${g} 4.7k`,
        `S${s}_${k} ${full} ${coil(k)} ${net} ${g} STEPPERSW`,
        `R${s}_c${k} ${coil(k)} 0 100k`,
      ]),
      // the supply feels all of them. Opposite coils pull against each other: there the difference counts
      ...ins.map((_, k) => `G${s}_i${k} 0 ${s}_i ${coil(k)} 0 1`),
      ...slow("i"),
      `G${s}_i ${s}_v ${g} ${s}_i 0 1`,
      `R${s}_v ${s}_v ${g} 1Meg`,
    ];
    if (!tran) return [...lines, `V${s}_th ${th} 0 0`];
    const field = `${((PERIODS * Math.PI) / 180).toPrecision(8)}*V(${th})`;
    c.model(`.ic v(${x})=1 v(${y})=0 v(${th})=0`);
    return [
      ...lines,
      `G${s}_p 0 ${s}_p ${coil(0)} ${coil(2)} 1`,
      ...slow("p"),
      `G${s}_q 0 ${s}_q ${coil(1)} ${coil(3)} 1`,
      ...slow("q"),
      // the rotor's direction (x, y) turns towards the coils' field, against friction. IN1 to IN4 pull a quarter
      // turn apart. As a direction it stays exact, however many turns it makes
      `B${s}_w ${w} 0 V=${PULL}*(V(${x})*V(${s}_q)-V(${y})*V(${s}_p))`,
      `C${s}_x ${x} 0 1`,
      `B${s}_x 0 ${x} I=-V(${w})*V(${y})+200*V(${x})*(1-V(${x})^2-V(${y})^2)`,
      `C${s}_y ${y} 0 1`,
      `B${s}_y 0 ${y} I=V(${w})*V(${x})+200*V(${y})*(1-V(${x})^2-V(${y})^2)`,
      // the shaft goes with it through the gear, and is held to it, so small errors never add up
      `C${s}_th ${th} 0 1`,
      `B${s}_th 0 ${th} I=(V(${w})+2000*(V(${y})*cos(${field})-V(${x})*sin(${field})))*${(180 / (PERIODS * Math.PI)).toPrecision(8)}`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

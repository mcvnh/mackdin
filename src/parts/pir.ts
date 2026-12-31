/** A PIR motion sensor (HC-SR501): its output goes high when something warm moves, and stays so for a while. */
import { parseSpice } from "../model/units";
import type { PartDef } from "./types";

export const PIR = "pir";
export const PIR_PINS = { vcc: 0, out: 1, gnd: 2 };
/** The least it works from (V): it makes its own 3.3 V. */
const V_ON = 4.5;
const R_OUT = 1e3;

/** How long the output stays high after the last movement (s). */
const holdOf = (params: Record<string, string>) => {
  const t = parseSpice(params.hold ?? "3");
  return t > 0 ? Math.max(1e-3, t) : 3;
};

export const pir: PartDef = {
  type: PIR,
  title: "Motion detector (PIR)",
  category: "Sensors",
  prefix: "B",
  keywords: ["pir", "hc-sr501", "hcsr501", "sr501", "motion", "movement", "presence", "alarm", "infrared", "security light", "esp32"],
  description:
    "An HC-SR501: OUT goes to 3.3 V when someone moves in front of it, and back to 0 V a while after the last movement. Hold the mouse on it to move, or set Movement in the properties panel. It needs 4.5 to 20 V on VCC, so connect that to 5V, not to 3V3. OUT suits an ESP32's input directly, but can't drive a load: it comes through 1 kΩ. The real one has a knob for the time, from about 3 s to 5 minutes, and another for the distance. It also needs up to a minute after power-up before it can be trusted; this one works at once. It has the jumper set so that each movement starts the time again.",
  pins: [
    { name: "VCC", x: -20, y: 40 },
    { name: "OUT", x: 0, y: 40 },
    { name: "GND", x: 20, y: 40 },
  ],
  box: { x: -30, y: -30, w: 60, h: 70 },
  symbol: {
    paths: ["M-30 -30H30V30H-30Z M-20 30V40 M0 30V40 M20 30V40", "M-18 8A18 18 0 0 1 18 8Z", "M-9 8V-7.6 M0 8V-10 M9 8V-7.6 M-16 0H16"],
    texts: [
      { x: -19, y: 26, t: "VCC", size: 5.5 },
      { x: 0, y: 26, t: "OUT", size: 5.5 },
      { x: 20, y: 26, t: "GND", size: 5.5 },
      { x: 0, y: -19, t: "PIR", size: 6.5 },
    ],
  },
  params: [
    { key: "motion", label: "Movement", default: "no", kind: "select", options: [{ value: "no", label: "Nothing moves" }, { value: "yes", label: "Someone moves (held)" }] },
    { key: "hold", label: "Stays on for", default: "3", unit: "s", help: "after the last movement" },
  ],
  summary: (v) => (v.motion === "yes" ? "movement" : ""),
  press: { motion: "yes" },
  spice: (i, n, c) => {
    const b = c.name("B");
    const [vcc, out, g] = n;
    const moves = i.params.motion === "yes" ? 1 : 0;
    const on = `(V(${vcc},${g}) > ${V_ON - 0.5})`;
    const drive = `R${b}_o ${b}_o ${out} ${R_OUT}`;
    const own = `R${b}_v ${vcc} ${g} 100k`;
    if (c.analysis !== "tran" && !c.inside) return [`${b} ${b}_o ${g} V=${on} ? ${moves * 3.3} : 0`, drive, own];
    // a capacitor that movement fills at once, and that takes the set time to fall to half
    return [`${b}_q 0 ${b}_t I=(${on} && ${moves} > 0) ? (1-V(${b}_t))*10m : 0`, `C${b}_t ${b}_t 0 1u`, `R${b}_t ${b}_t 0 ${(holdOf(i.params) / 1e-6 / Math.LN2).toPrecision(6)}`, `${b} ${b}_o ${g} V=(${on} && V(${b}_t) > 0.5) ? 3.3 : 0`, drive, own];
  },
};

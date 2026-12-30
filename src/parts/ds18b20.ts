/**
 * DS18B20: a thermometer on a 1-Wire bus, where many can share one pin. What it answers is in
 * src/board/oneWire.ts; to the circuit it is a small load, and on a module also a pull-up.
 */
import type { PartDef } from "./types";

export const DS18B20 = "ds18b20";
/** In the order of the bare sensor's legs, seen from its flat side. */
export const DS_PINS = { gnd: 0, dq: 1, vdd: 2 };

const X = [-20, 0, 20];
const NAMES = ["GND", "DQ", "VDD"];

export const ds18b20: PartDef = {
  type: DS18B20,
  title: "Temperature sensor (DS18B20)",
  category: "Sensors",
  prefix: "U",
  keywords: ["ds18b20", "ds18x20", "dallas", "1-wire", "onewire", "one wire", "temperature", "thermometer", "probe", "waterproof", "sensor", "esp32"],
  description:
    "A thermometer that needs one pin of the board, and shares it: each sensor has a number of its own, so many can be on the same wire. In MicroPython, ds18x20.DS18X20(onewire.OneWire(Pin(4))) reads them: scan(), convert_temp(), then 750 ms later read_temp(). Read sooner, it gives the old value, and that is 85 °C right after power-up. Connect VDD to 3V3, and put 4.7 kΩ from DQ to 3V3: one for the whole wire. Drag its slider while the program runs. The messages are simulated whole: on a scope the wire shows the board's reset pulses only.",
  pins: NAMES.map((name, k) => ({ name, x: X[k], y: 40 })),
  box: { x: -30, y: -25, w: 60, h: 65 },
  symbol: {
    paths: ["M-28 25V0A28 24 0 0 1 28 0V25Z", ...X.map((x) => `M${x} 25V40`)],
    texts: [...X.map((x, k) => ({ x, y: 21, t: NAMES[k], size: 5.5 })), { x: 0, y: 3, t: "DS18B20", size: 7 }],
  },
  params: [
    { key: "temp", label: "Temperature", default: "22", unit: "°C", kind: "range", min: -55, max: 125 },
    { key: "pull", label: "Pull-up on DQ", default: "no", kind: "select", options: [{ value: "no", label: "None (bare sensor or probe)" }, { value: "yes", label: "4.7 kΩ, on a module" }] },
  ],
  summary: () => "",
  spice: (i, n, c) => {
    const s = c.name("U");
    const { vdd, dq, gnd } = DS_PINS;
    return [
      `V${s}_s ${n[vdd]} ${s}_v 0`,
      // under 1 mA while it measures
      `R${s}_v ${s}_v ${n[gnd]} 4.7k`,
      i.params.pull === "yes" ? `R${s}_p ${s}_v ${n[dq]} 4.7k` : `R${s}_p ${n[dq]} ${n[gnd]} 1Meg`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

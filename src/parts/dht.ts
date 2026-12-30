/**
 * DHT22 and DHT11: temperature and humidity over one wire. What they answer is in src/board/dht.ts; to the circuit
 * they are a small load and, on the usual module, a pull-up.
 */
import type { PartInstance } from "../model/types";
import type { PartDef } from "./types";

export const DHT = "dht";
export const DHT_PINS = { vcc: 0, data: 1, gnd: 2 };
export const isDht11 = (p: PartInstance) => p.params.model === "DHT11";

const X = [-20, 0, 20];
const NAMES = ["VCC", "DATA", "GND"];

export const dht: PartDef = {
  type: DHT,
  title: "Temperature and humidity sensor (DHT22)",
  category: "Sensors",
  prefix: "U",
  keywords: ["dht22", "dht11", "am2302", "humidity", "temperature", "weather", "sensor", "esp32"],
  description:
    "Measures temperature and humidity and sends them over one wire. In MicroPython, dht.DHT22(Pin(4)) reads it: measure(), then temperature() and humidity(). Connect DATA to a pin of the board and VCC to 3V3. DATA needs a pull-up: the usual module with three pins has one of 10 kΩ, the bare sensor needs one of its own. A DHT22 can be read every 2 s, a DHT11 every second and only in whole degrees. Drag the sliders while the program runs. The answer is simulated as one message: on a scope the wire shows the board's start pulse only.",
  pins: NAMES.map((name, k) => ({ name, x: X[k], y: 40 })),
  box: { x: -30, y: -35, w: 60, h: 75 },
  symbol: {
    paths: ["M-30 -35H30V25H-30Z", ...X.map((x) => `M${x} 25V40`), ...[-24, -16, -8, 0].map((y) => `M-20 ${y}H20`)],
    texts: [...X.map((x, k) => ({ x, y: 21, t: NAMES[k], size: 5.5 })), { x: 0, y: 11, t: "DHT", size: 7 }],
  },
  params: [
    { key: "temp", label: "Temperature", default: "22", unit: "°C", kind: "range", min: -40, max: 80 },
    { key: "hum", label: "Humidity", default: "50", unit: "%", kind: "range", min: 0, max: 100 },
    { key: "model", label: "Model", default: "DHT22", kind: "select", options: [{ value: "DHT22", label: "DHT22 (AM2302)" }, { value: "DHT11", label: "DHT11" }] },
    { key: "pull", label: "Pull-up on DATA", default: "yes", kind: "select", options: [{ value: "yes", label: "10 kΩ, on the module" }, { value: "no", label: "None (bare sensor)" }] },
  ],
  // under it are its wires; the sliders say the rest
  summary: () => "",
  spice: (i, n, c) => {
    const s = c.name("U");
    const { vcc, data, gnd } = DHT_PINS;
    return [
      `V${s}_s ${n[vcc]} ${s}_v 0`,
      // about 1 mA
      `R${s}_v ${s}_v ${n[gnd]} 3.3k`,
      i.params.pull === "no" ? `R${s}_p ${n[data]} ${n[gnd]} 1G` : `R${s}_p ${s}_v ${n[data]} 10k`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

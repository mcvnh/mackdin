/**
 * A strip of WS2812B LEDs ("NeoPixel"): each has a small chip that takes its colour from a stream of bits on one
 * wire and hands the rest on. What the strip shows is worked out in src/board/pixels.ts. To the circuit it is a
 * load on the supply that follows its colours.
 */
import type { PartInstance } from "../model/types";
import type { PartDef } from "./types";

export const NEOPIXEL = "neopixel";
export const PIXEL_PINS = { gnd: 0, vcc: 1, din: 2, dout: 3 };
/** Least and most supply (V), from the WS2812B's data sheet. */
export const PIXEL_MIN_V = 3.5;
export const PIXEL_MAX_V = 5.3;
/** What one colour of one LED takes at its brightest, and what one chip takes by itself (A). */
export const I_COLOUR = 20e-3;
const I_CHIP = 1e-3;

export const pixelCount = (p: PartInstance) => Math.min(64, Math.max(1, Math.round(Number(p.params.count)) || 8));

/** The voltage source whose value is the current of the lit LEDs (A). s: the strip's SPICE name. */
export const pixelSource = (s: string) => `V${s}_lv`;

/** Where the LEDs go on the symbol, eight in a row. */
export const PIXEL_WINDOW = { x: -44, y: -27, w: 88, h: 44 };
export function pixelCells(count: number) {
  const cols = Math.min(8, count);
  const rows = Math.ceil(count / 8);
  const { x, y, w, h } = PIXEL_WINDOW;
  const step = Math.min(w / cols, h / rows, 14);
  const [x0, y0] = [x + (w - cols * step) / 2, y + (h - rows * step) / 2];
  return { size: step * 0.8, at: Array.from({ length: count }, (_, k) => ({ x: x0 + ((k % 8) + 0.1) * step, y: y0 + ((k >> 3) + 0.1) * step })) };
}

const NAMES = ["GND", "5V", "DIN", "DOUT"];
const X = [-30, -10, 10, 30];

export const neopixel: PartDef = {
  type: NEOPIXEL,
  title: "NeoPixel strip (WS2812B)",
  category: "Semiconductors",
  prefix: "U",
  keywords: ["neopixel", "ws2812", "ws2812b", "sk6812", "rgb", "led strip", "addressable", "pixel", "matrix", "ring", "colour", "color", "esp32"],
  description:
    "A strip of colour LEDs that an ESP32 board sets one by one through a single wire. Connect DIN to one of the board's pins, best through 330 Ω, and use NeoPixel from the module neopixel in the code. Each LED takes up to 60 mA when it is fully white, so power eight or more white ones from a 5 V supply of their own, with its ground connected to the board's. DOUT goes to the DIN of the next strip. The data sheet asks for 3.5 V on DIN when the strip has 5 V. Most strips also work with the board's 3.3 V, and here they do. The colours show while a program runs. The data is simulated message by message: on a scope each message is one long pulse.",
  pins: NAMES.map((name, k) => ({ name, x: X[k], y: 50 })),
  box: { x: -50, y: -35, w: 100, h: 85 },
  symbol: {
    paths: ["M-50 -35H50V35H-50Z", ...X.map((x) => `M${x} 35V50`)],
    texts: [...X.map((x, k) => ({ x, y: 30, t: NAMES[k], size: 6 }))],
  },
  params: [{ key: "count", label: "LEDs", default: "8", kind: "select", options: ["1", "4", "8", "16", "24", "32", "64"].map((value) => ({ value, label: value })) }],
  // the last strip hands its data on to nothing
  sparePins: ["DOUT"],
  // under it are its wires, and the LEDs can be counted
  summary: () => "",
  spice: (i, n, c) => {
    const s = c.name("U");
    const [g, v, din, dout] = [n[PIXEL_PINS.gnd], n[PIXEL_PINS.vcc], n[PIXEL_PINS.din], n[PIXEL_PINS.dout]];
    return [
      `V${s}_s ${v} ${s}_v 0`,
      `${pixelSource(s)} ${s}_l 0 0`,
      // nothing below about 3 V
      `B${s}_i ${s}_v ${g} I=(${(I_CHIP * pixelCount(i)).toPrecision(4)}+V(${s}_l))*0.5*(1+tanh(4*(V(${s}_v,${g})-3)))`,
      `R${s}_di ${din} ${g} 1Meg`,
      `R${s}_do ${dout} ${g} 10k`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

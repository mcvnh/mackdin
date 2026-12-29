/**
 * Modules an ESP32 talks to over I2C: a display and a temperature sensor. Here is what they are to the
 * circuit: a load on the supply and a pull-up on each wire of the bus. What they answer is in src/board/i2c.ts.
 */
import type { EmitCtx, PartDef } from "./types";
import type { PartInstance } from "../model/types";

export const OLED = "oled";
export const LM75 = "lm75";
export const I2C_TYPES: ReadonlySet<string> = new Set([OLED, LM75]);
/** The pins of each, by what they are for. */
export const I2C_PINS: Record<string, { gnd: number; vcc: number; scl: number; sda: number }> = {
  [OLED]: { gnd: 0, vcc: 1, scl: 2, sda: 3 },
  [LM75]: { gnd: 0, vcc: 1, scl: 2, sda: 3 },
};
/** Its address on the bus. */
export const i2cAddress = (p: PartInstance) => parseInt(p.params.addr ?? "", 16) || (p.type === OLED ? 0x3c : 0x48);

/** load and pull-ups (Ω) */
const module = (load: number, pull: number) => (i: PartInstance, n: string[], c: EmitCtx) => {
  const nm = c.name("U");
  const { gnd, vcc, scl, sda } = I2C_PINS[i.type];
  return [`R${nm}_vcc ${n[vcc]} ${n[gnd]} ${load}`, `R${nm}_scl ${n[vcc]} ${n[scl]} ${pull}`, `R${nm}_sda ${n[vcc]} ${n[sda]} ${pull}`];
};

const NAMES = ["GND", "VCC", "SCL", "SDA"];
const X = [-30, -10, 10, 30];
/** Where the picture goes on the display's symbol. */
export const SCREEN = { x: -38, y: -27, w: 76, h: 38 };

const address = (options: string[]) => ({ key: "addr", label: "I2C address", default: options[0], kind: "select" as const, options: options.map((value) => ({ value, label: value })) });

export const oled: PartDef = {
  type: OLED,
  title: "OLED display 128×64 (SSD1306, I2C)",
  category: "ICs",
  prefix: "U",
  keywords: ["oled", "display", "screen", "ssd1306", "i2c", "lcd", "graphics", "text", "esp32"],
  description:
    "A small display that an ESP32 board writes text and pictures on over I2C. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VCC to 3V3. In the code, SSD1306_I2C from the module ssd1306 draws on it. The module has its own 4.7 kΩ pull-ups. The picture shows while a program runs. The bus is simulated message by message: its wires stay high, so you won't see clock pulses on a scope.",
  pins: NAMES.map((name, k) => ({ name, x: X[k], y: 50 })),
  box: { x: -45, y: -40, w: 90, h: 90 },
  symbol: {
    paths: ["M-45 -40H45V35H-45Z", `M${SCREEN.x - 2} ${SCREEN.y - 2}h${SCREEN.w + 4}v${SCREEN.h + 4}h${-SCREEN.w - 4}z`, ...X.map((x) => `M${x} 35V50`)],
    texts: [...X.map((x, k) => ({ x, y: 31, t: NAMES[k], size: 6 })), { x: 0, y: -32, t: "SSD1306", size: 6 }],
  },
  params: [address(["0x3C", "0x3D"])],
  summary: () => "",
  // about 10 mA with a third of its pixels lit
  spice: module(330, 4700),
};

export const lm75: PartDef = {
  type: LM75,
  title: "Temperature sensor (LM75A, I2C)",
  category: "Sensors",
  prefix: "U",
  keywords: ["temperature", "sensor", "lm75", "lm75a", "i2c", "thermometer", "digital", "esp32"],
  description:
    "A digital temperature sensor on a small module, read by an ESP32 board over I2C. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VCC to 3V3. Its register 0 holds the temperature in steps of 0.125 °C. Drag the temperature slider while the program runs. The module has its own 10 kΩ pull-ups. The bus is simulated message by message: its wires stay high, so you won't see clock pulses on a scope.",
  pins: NAMES.map((name, k) => ({ name, x: X[k], y: 40 })),
  box: { x: -40, y: -20, w: 80, h: 60 },
  symbol: {
    paths: ["M-40 -20H40V25H-40Z", ...X.map((x) => `M${x} 25V40`)],
    texts: [...X.map((x, k) => ({ x, y: 21, t: NAMES[k], size: 6 })), { x: 0, y: -2, t: "LM75A", size: 9 }],
  },
  params: [{ key: "temp", label: "Temperature", default: "25", unit: "°C", kind: "range", min: -40, max: 125 }, address(["0x48", "0x49", "0x4A", "0x4B", "0x4C", "0x4D", "0x4E", "0x4F"])],
  // under it are its wires; the slider says the temperature
  summary: () => "",
  spice: module(13e3, 10e3),
};

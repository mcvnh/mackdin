/**
 * Modules an ESP32 talks to over I2C: two displays, a temperature sensor and a motion sensor. Here is what they are to the
 * circuit: a load on the supply and a pull-up on each wire of the bus. What they answer is in src/board/i2c.ts.
 */
import type { EmitCtx, PartDef } from "./types";
import type { PartInstance } from "../model/types";

export const OLED = "oled";
export const LM75 = "lm75";
export const LCD = "lcd1602";
export const MPU = "mpu6050";
export const I2C_TYPES: ReadonlySet<string> = new Set([OLED, LM75, LCD, MPU]);
/** The pins of each, by what they are for. */
export const I2C_PINS: Record<string, { gnd: number; vcc: number; scl: number; sda: number }> = {
  [OLED]: { gnd: 0, vcc: 1, scl: 2, sda: 3 },
  [LM75]: { gnd: 0, vcc: 1, scl: 2, sda: 3 },
  [MPU]: { vcc: 0, gnd: 1, scl: 2, sda: 3 },
  // in the order on its backpack
  [LCD]: { gnd: 0, vcc: 1, sda: 2, scl: 3 },
};
/** Its address on the bus. */
export const i2cAddress = (p: PartInstance) => parseInt(p.params.addr ?? "", 16) || { [OLED]: 0x3c, [LCD]: 0x27, [MPU]: 0x68 }[p.type] || 0x48;
/** An LCD made for 5 V, as most are: at 3.3 V its text is too faint to read. */
export const lcdNeeds5V = (p: PartInstance) => p.params.supply === "5";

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

const LCD_NAMES = ["GND", "VCC", "SDA", "SCL"];
/** Where an LCD's text goes on its symbol: 16 characters of 6 by 9 dots, without the last gaps. */
export const LCD_SCREEN = { x: -66.5, y: -27, dot: 1.4, w: 133, h: 23.8 };

export const lcd: PartDef = {
  type: LCD,
  title: "LCD 16×2 (HD44780, I2C)",
  category: "ICs",
  prefix: "U",
  keywords: ["lcd", "1602", "lcd1602", "16x2", "hd44780", "pcf8574", "display", "screen", "text", "character", "i2c", "backpack", "esp32"],
  description:
    "Two lines of 16 characters that an ESP32 board writes over I2C, through the small board (PCF8574) on the display's back. In the code, I2cLcd from the module i2c_lcd writes on it. Displays for 3.3 V go on 3V3. Most kits have the 5 V kind: on 3V3 its text is too faint to read, and on 5V its pull-ups put 5 V on the board's pins, which damages them, so put a level shifter in the two wires. The text shows while a program runs. The bus is simulated message by message: its wires stay high, so you won't see clock pulses on a scope.",
  pins: LCD_NAMES.map((name, k) => ({ name, x: X[k], y: 50 })),
  box: { x: -80, y: -45, w: 160, h: 95 },
  symbol: {
    paths: ["M-80 -45H80V35H-80Z", `M-72 -33H72V3H-72Z`, ...X.map((x) => `M${x} 35V50`)],
    texts: [...X.map((x, k) => ({ x, y: 31, t: LCD_NAMES[k], size: 6 })), { x: 0, y: 14, t: "LCD 16×2", size: 6 }],
  },
  params: [
    { key: "supply", label: "Made for", default: "3.3", kind: "select", options: [{ value: "3.3", label: "3.3 V" }, { value: "5", label: "5 V (most kits)" }] },
    address(["0x27", "0x3F", "0x26", "0x25", "0x24", "0x23", "0x22", "0x21", "0x20"]),
  ],
  summary: () => "",
  // about 25 mA, most of it for the backlight
  spice: (i, n, c) => module(lcdNeeds5V(i) ? 200 : 130, 4700)(i, n, c),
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

const MPU_NAMES = ["VCC", "GND", "SCL", "SDA"];

export const mpu6050: PartDef = {
  type: MPU,
  title: "Motion sensor (MPU-6050, I2C)",
  category: "Sensors",
  prefix: "U",
  keywords: ["mpu6050", "mpu-6050", "gy-521", "accelerometer", "gyroscope", "gyro", "imu", "motion", "tilt", "angle", "level", "acceleration", "i2c", "esp32"],
  description:
    "An accelerometer and a gyroscope on a small module (GY-521), read by an ESP32 board over I2C. Tilt it with its sliders: it is at rest otherwise, so its acceleration is only gravity, 1 g, spread over three axes. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VCC to 3V3. It sleeps after power-up: write 0 to register 0x6B first. The acceleration is in registers 0x3B to 0x40, the turning rate in 0x43 to 0x48. The simulated one has no noise and no offset, which a real one has. Its FIFO, its interrupt pin and its motion processor (DMP) aren't simulated.",
  pins: MPU_NAMES.map((name, k) => ({ name, x: X[k], y: 40 })),
  box: { x: -40, y: -20, w: 80, h: 60 },
  symbol: {
    paths: ["M-40 -20H40V25H-40Z", ...X.map((x) => `M${x} 25V40`)],
    texts: [...X.map((x, k) => ({ x, y: 21, t: MPU_NAMES[k], size: 6 })), { x: 0, y: -2, t: "MPU-6050", size: 9 }],
  },
  params: [
    { key: "roll", label: "Tilt sideways (around X)", default: "0", unit: "°", kind: "range", min: -180, max: 180 },
    { key: "pitch", label: "Tilt forward (around Y)", default: "0", unit: "°", kind: "range", min: -90, max: 90 },
    { key: "spin", label: "Turning (around Z)", default: "0", unit: "°/s", kind: "range", min: -500, max: 500 },
    address(["0x68", "0x69"]),
  ],
  summary: () => "",
  // about 5 mA with its light
  spice: module(660, 4700),
};

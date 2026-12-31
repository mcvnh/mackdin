/**
 * Modules an ESP32 talks to over I2C: two displays, sensors for the weather, motion and current, and a clock. Here is what they
 * are to the circuit: a load on the supply and a pull-up on each wire of the bus. What they answer is in src/board/i2c.ts.
 */
import type { EmitCtx, PartDef } from "./types";
import type { PartInstance } from "../model/types";
import { parseSpice } from "../model/units";

export const OLED = "oled";
export const LM75 = "lm75";
export const LCD = "lcd1602";
export const MPU = "mpu6050";
export const INA = "ina219";
export const RTC = "ds3231";
export const BME = "bme280";
export const I2C_TYPES: ReadonlySet<string> = new Set([OLED, LM75, LCD, MPU, INA, RTC, BME]);
/** The pins of each, by what they are for. */
export const I2C_PINS: Record<string, { gnd: number; vcc: number; scl: number; sda: number }> = {
  [OLED]: { gnd: 0, vcc: 1, scl: 2, sda: 3 },
  [LM75]: { gnd: 0, vcc: 1, scl: 2, sda: 3 },
  [MPU]: { vcc: 0, gnd: 1, scl: 2, sda: 3 },
  [INA]: { vcc: 0, gnd: 1, scl: 2, sda: 3 },
  [RTC]: { gnd: 0, vcc: 1, scl: 2, sda: 3 },
  [BME]: { vcc: 0, gnd: 1, scl: 2, sda: 3 },
  // in the order on its backpack
  [LCD]: { gnd: 0, vcc: 1, sda: 2, scl: 3 },
};
/** Its address on the bus. */
export const i2cAddress = (p: PartInstance) => parseInt(p.params.addr ?? "", 16) || { [OLED]: 0x3c, [LCD]: 0x27, [MPU]: 0x68, [INA]: 0x40, [RTC]: 0x68, [BME]: 0x76 }[p.type] || 0x48;
/** An LCD made for 5 V, as most are: at 3.3 V its text is too faint to read. */
export const lcdNeeds5V = (p: PartInstance) => p.params.supply === "5";

/** The two ends of an INA219's shunt, and the most they take against GND (V). */
export const INA_PINS = { minus: 4, plus: 5 };
export const INA_MAX_V = 26;
export const shuntOf = (p: PartInstance) => {
  const r = parseSpice(p.params.shunt ?? "");
  return r > 0 ? r : 0.1;
};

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

const INA_X = [-30, -10, 10, 30];

export const ina219: PartDef = {
  type: INA,
  title: "Current sensor (INA219, I2C)",
  category: "Sensors",
  prefix: "U",
  keywords: ["ina219", "current", "sensor", "power", "voltage", "ammeter", "wattmeter", "power meter", "shunt", "battery", "i2c", "esp32"],
  description:
    "Measures the current through a wire, and the voltage at its end, for an ESP32 board to read over I2C. Put it in the plus wire of a load: the supply on VIN+, the load on VIN−. The current runs through a 0.1 Ω shunt, so up to 3.2 A can be read. VIN+ and VIN− take up to 26 V, whatever its own supply is. Connect SCL and SDA to two of the board's pins, such as 22 and 21, VCC to 3V3, and GND to the ground of the board and of the load. Register 1 holds the voltage across the shunt in steps of 10 µV, register 2 the voltage at VIN− in steps of 4 mV from bit 3 up. Registers 3 and 4 hold power and current once register 5, the calibration, is written. The simulated one measures at the moment it is read; a real one averages over half a millisecond, which matters with PWM.",
  pins: [...["VCC", "GND", "SCL", "SDA"].map((name, k) => ({ name, x: INA_X[k], y: 40 })), { name: "VIN−", x: 50, y: -10 }, { name: "VIN+", x: -50, y: -10 }],
  box: { x: -50, y: -30, w: 100, h: 70 },
  symbol: {
    paths: ["M-40 -30H40V25H-40Z", "M-50 -10H-14V-14H14V-6H-14V-10 M14 -10H50", ...INA_X.map((x) => `M${x} 25V40`)],
    texts: [...["VCC", "GND", "SCL", "SDA"].map((t, k) => ({ x: INA_X[k], y: 21, t, size: 6 })), { x: -28, y: -14, t: "VIN+", size: 6 }, { x: 28, y: -14, t: "VIN−", size: 6 }, { x: 0, y: 8, t: "INA219", size: 9 }],
  },
  params: [{ key: "shunt", label: "Shunt", default: "0.1", unit: "Ω" }, address(["0x40", "0x41", "0x44", "0x45"])],
  summary: () => "",
  // the chip takes 0.7 mA, and its VIN− pin is 320 kΩ to ground
  spice: (i, n, c) => {
    const lines = module(4700, 10e3)(i, n, c);
    const nm = lines[0].slice(1).split("_vcc")[0];
    return [...lines, `R${nm}_sh ${n[INA_PINS.plus]} ${n[INA_PINS.minus]} ${shuntOf(i)}`, `R${nm}_in ${n[INA_PINS.minus]} ${n[1]} 320k`];
  },
};

export const ds3231: PartDef = {
  type: RTC,
  title: "Clock (DS3231, I2C)",
  category: "ICs",
  prefix: "U",
  keywords: ["ds3231", "rtc", "clock", "real-time clock", "time", "date", "calendar", "alarm", "battery", "ds1307", "zs-042", "i2c", "esp32"],
  description:
    "A clock that knows the date and the time, for an ESP32 board to read over I2C. Its battery keeps it running while the power is off. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VCC to 3V3. Registers 0 to 6 hold the seconds, minutes, hours, day of the week, date, month and year, each as two decimal digits (BCD). Write them to set it. A module with a new battery starts at 1 January 2000, and bit 7 of register 0x0F says that its time can't be trusted. Its two alarms set their flags in that register. Its SQW and 32K outputs aren't simulated. It shares address 0x68 with the MPU-6050: set that one to 0x69 to use both. The time runs with the simulation's, which can be slower than real time.",
  pins: NAMES.map((name, k) => ({ name, x: X[k], y: 40 })),
  box: { x: -40, y: -20, w: 80, h: 60 },
  symbol: {
    paths: ["M-40 -20H40V25H-40Z", ...X.map((x) => `M${x} 25V40`), "M-25 -13A9 9 0 1 0 -24.9 -13 M-25 -10V-4H-20"],
    texts: [...X.map((x, k) => ({ x, y: 21, t: NAMES[k], size: 6 })), { x: 9, y: -2, t: "DS3231", size: 9 }],
  },
  params: [
    {
      key: "start",
      label: "Time at the start",
      default: "now",
      kind: "select",
      options: [
        { value: "now", label: "This computer's time" },
        { value: "set", label: "The time below" },
        { value: "lost", label: "Never set (new battery)" },
      ],
    },
    { key: "time", label: "Date and time", default: "2027-01-01 12:00:00", kind: "text", help: "for “The time below”: year-month-day hours:minutes:seconds" },
  ],
  summary: () => "",
  // about 2 mA, most of it for the light on the module
  spice: module(1800, 4700),
};

const BME_NAMES = ["VIN", "GND", "SCL", "SDA"];

export const bme280: PartDef = {
  type: BME,
  title: "Weather sensor (BME280, I2C)",
  category: "Sensors",
  prefix: "U",
  keywords: ["bme280", "bmp280", "bosch", "weather", "temperature", "humidity", "pressure", "barometer", "altitude", "altimeter", "i2c", "esp32"],
  description:
    "Temperature, humidity and air pressure from one small module, read by an ESP32 board over I2C. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VIN to 3V3. Drag its sliders while the program runs. It sleeps after power-up: write to registers 0xF2 and then 0xF4 to start it, and give it about 10 ms for a measurement. What it gives are raw numbers. A driver works out the real ones with the calibration that each chip carries in its registers 0x88 to 0xA1 and 0xE1 to 0xE7. The example has a small driver, and the usual ones for MicroPython work too. Its filter isn't simulated, and it has no noise. A BMP280 is the same without humidity.",
  pins: BME_NAMES.map((name, k) => ({ name, x: X[k], y: 40 })),
  box: { x: -40, y: -20, w: 80, h: 60 },
  symbol: {
    paths: ["M-40 -20H40V25H-40Z", ...X.map((x) => `M${x} 25V40`)],
    texts: [...X.map((x, k) => ({ x, y: 21, t: BME_NAMES[k], size: 6 })), { x: 0, y: -2, t: "BME280", size: 9 }],
  },
  params: [
    { key: "temp", label: "Temperature", default: "22", unit: "°C", kind: "range", min: -40, max: 85 },
    { key: "hum", label: "Humidity", default: "45", unit: "%", kind: "range", min: 0, max: 100 },
    { key: "press", label: "Air pressure", default: "1013", unit: "hPa", kind: "range", min: 300, max: 1100 },
    address(["0x76", "0x77"]),
  ],
  summary: () => "",
  // at most 0.7 mA while it measures
  spice: module(6800, 10e3),
};

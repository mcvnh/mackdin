/**
 * The ESP32-DevKitC V4: its pins, how it is drawn, and what each connected pin is in SPICE. The code that
 * drives the pins is in src/board/; here every pin is a plain input, as on a board that runs no program.
 *
 * Pin order, names and functions: Espressif's ESP32-DevKitC V4 user guide. Electrical values: the
 * ESP32 series datasheet v5.3, table 5-3 (levels, 45 kΩ pulls), and MicroPython's default drive
 * strength (20 mA, 30 Ω).
 */
import type { NetResult } from "../model/nets";
import type { Circuit, PartInstance } from "../model/types";
import { REG_DIODE, regGm, regPass } from "./regulator";
import type { EmitCtx, PartDef, Symbol } from "./types";

export const ESP32 = "esp32";
export const VDD = 3.3;
/** Resistance of a pin that drives, of the internal pulls, and of a pin that does neither (Ω). */
export const R_DRIVE = 30;
export const R_PULL = 45e3;
export const R_FLOAT = 1e9;
/** Digital levels: low below, high above, and in between it stays what it was. */
export const V_LOW = 0.25 * VDD;
export const V_HIGH = 0.75 * VDD;
/** The chip restarts when its supply falls under this (its brown-out detector's usual setting). */
export const V_BROWNOUT = 2.43;
/** EN: the chip is off below, on above (VIL_nRST and VIH_nRST). */
export const EN_OFF = 0.6;
export const EN_ON = 0.75 * VDD;
/** Most a pin may carry, and the voltages it takes (absolute maximum). */
export const PIN_MAX_A = 0.04;
export const PIN_MAX_V = 3.6;
export const PIN_MIN_V = -0.3;
/** Most the 5V pin should get (V). */
export const V5_MAX = 6;
/** Longest program, in bytes: half of what an account board may take (src/io/limits.ts). */
export const MAX_CODE = 16 * 1024;

type Kind = "gpio" | "in" | "flash" | "gnd" | "3v3" | "5v" | "en";
export interface BoardPin {
  name: string;
  kind: Kind;
  gpio?: number;
  /** what it does while the board starts */
  boot?: string;
}
const io = (gpio: number, boot?: string): BoardPin => ({ name: String(gpio), kind: "gpio", gpio, ...(boot ? { boot } : {}) });
const input = (gpio: number): BoardPin => ({ name: String(gpio), kind: "in", gpio });
const flash = (gpio: number, name: string): BoardPin => ({ name, kind: "flash", gpio });
/** three pins, one net on the board; every pin of a part has a name of its own */
const gnd = (name: string): BoardPin => ({ name, kind: "gnd" });

/** Header J2, from the antenna down to the USB socket (KiCad pads 1 to 19). */
const LEFT: BoardPin[] = [
  { name: "3V3", kind: "3v3" },
  { name: "EN", kind: "en" },
  input(36),
  input(39),
  input(34),
  input(35),
  io(32),
  io(33),
  io(25),
  io(26),
  io(27),
  io(14),
  io(12, "must be low while the board starts, or it doesn't: no pull-up on it"),
  gnd("GND"),
  io(13),
  flash(9, "D2"),
  flash(10, "D3"),
  flash(11, "CMD"),
  { name: "5V", kind: "5v" },
];
/** Header J3, from the antenna down (KiCad pads 38 to 20). */
const RIGHT: BoardPin[] = [
  gnd("GND2"),
  io(23),
  io(22),
  io(1),
  io(3),
  io(21),
  gnd("GND3"),
  io(19),
  io(18),
  io(5, "high while the board starts"),
  io(17),
  io(16),
  io(4),
  io(0, "low while the board starts puts it in download mode"),
  io(2, "must be low or open to load a program over USB"),
  io(15, "low while the board starts silences its messages"),
  flash(8, "D1"),
  flash(7, "D0"),
  flash(6, "CLK"),
];
export const BOARD_PINS: BoardPin[] = [...LEFT, ...RIGHT];
/** The footprint's pad for each pin, in the part's pin order. */
export const BOARD_PADS: string[] = BOARD_PINS.map((_, i) => String(i < 19 ? i + 1 : 57 - i));

const index = (kind: Kind) => BOARD_PINS.flatMap((q, i) => (q.kind === kind ? [i] : []));
export const GND_PINS = index("gnd");
export const PIN_3V3 = index("3v3")[0];
export const PIN_5V = index("5v")[0];
export const PIN_EN = index("en")[0];
/** GPIO number -> pin index */
export const GPIO_PINS = new Map(BOARD_PINS.flatMap((q, i) => (q.gpio !== undefined && q.kind !== "flash" ? [[q.gpio, i] as const] : [])));
export const inputOnly = (gpio: number) => BOARD_PINS[GPIO_PINS.get(gpio) ?? -1]?.kind === "in";
/** GPIOs with an analog input: ADC1 and ADC2. */
/** the analog outputs */
export const DAC_GPIOS = [25, 26];
export const ADC_GPIOS = new Set([36, 39, 32, 33, 34, 35, 4, 0, 2, 15, 13, 12, 14, 27, 25, 26]);
/** GPIOs the board's USB serial port uses. */
export const SERIAL_GPIOS = new Set([1, 3]);

const X = 70;
const BODY = 50;
const y = (k: number) => -90 + 10 * k;

const symbol: Symbol = {
  paths: [`M${-BODY} -115H${BODY}V105H${-BODY}Z`, ...LEFT.map((_, k) => `M${-X} ${y(k)}H${-BODY}M${BODY} ${y(k)}H${X}`), "M-18 -111V-101H-10V-111H-2V-101H6V-111H14V-101H20", "M-9 105V97H9V105"],
  texts: [
    ...LEFT.map((q, k) => ({ x: -BODY + 3 + 1.7 * q.name.length, y: y(k) + 2, t: q.name, size: 5.5 })),
    ...RIGHT.map((q, k) => {
      const t = q.kind === "gnd" ? "GND" : q.name;
      return { x: BODY - 3 - 1.7 * t.length, y: y(k) + 2, t, size: 5.5 };
    }),
    { x: 0, y: -6, t: "ESP32", size: 10 },
    { x: 0, y: 5, t: "DevKitC V4", size: 6 },
  ],
};

export const STARTER = `from machine import Pin
import time

led = Pin(2, Pin.OUT)

while True:
    led.on()
    time.sleep(0.5)
    led.off()
    time.sleep(0.5)
`;

export const boardOf = (c: Pick<Circuit, "parts">): PartInstance | undefined => c.parts.find((q) => q.type === ESP32);
/** The circuit has a board with something to run. */
export const hasProgram = (c: Pick<Circuit, "parts">) => !!boardOf(c)?.params.code?.trim();

const USB_DIODE = ".model OC_USB D(Is=1n N=0.63 Rs=0.2)";

/** Names of a pin's source and resistor in the netlist, and of the node between them. */
export const pinElements = (name: string, gpio: number) => ({ source: `V${name}_d${gpio}`, res: `R${name}_d${gpio}`, node: `${name}_d${gpio}` });

/**
 * Each connected GPIO is a voltage source behind a resistor: 0 or 3.3 V behind 30 Ω when it drives,
 * behind 45 kΩ when it is pulled, and behind 1 GΩ when it floats. BoardHost changes the two while the
 * circuit runs. Pins with nothing on them make no SPICE at all, to keep the circuit quick.
 */
function spice(i: PartInstance, n: string[], c: EmitCtx): string[] {
  if (c.inside) c.error("A programmable board can't be inside a component: put it on the schematic itself.");
  const nm = c.name("U");
  const loose = (k: number) => c.loose?.(n[k]) ?? false;
  const usb = i.params.usb !== "no";
  const grounds = GND_PINS.filter((k) => !loose(k));
  const g = n[grounds[0] ?? GND_PINS[0]];
  const out: string[] = [];
  // the three GND pins are one piece of copper
  GND_PINS.forEach((k) => {
    if (n[k] !== g) out.push(`R${nm}_g${k} ${n[k]} ${g} 10m`);
  });
  const pins = [...GPIO_PINS].filter(([, k]) => !loose(k));
  for (const [gpio, k] of pins) {
    const e = pinElements(nm, gpio);
    out.push(`${e.source} ${e.node} ${g} DC 0`, `${e.res} ${e.node} ${n[k]} ${R_FLOAT}`);
  }
  const rails = !usb || !loose(PIN_3V3) || !loose(PIN_5V);
  const vdd = rails ? n[PIN_3V3] : `${nm}_vdd`;
  if (rails) {
    const v5 = n[PIN_5V];
    c.model(REG_DIODE);
    c.model(USB_DIODE);
    // USB feeds 5V through a Schottky diode (a BAT760: 0.32 V at 100 mA); an AMS1117 feeds 3V3 from it: 1.1 V of dropout, 800 mA at most
    if (usb) out.push(`V${nm}_usb ${nm}_usb ${g} 5`, `D${nm}_usb ${nm}_usb ${v5} OC_USB`);
    // about 5 mA for the regulator itself, which also keeps an open 5V pin from floating
    out.push(`R${nm}_q ${v5} ${g} 1k`);
    out.push(...regPass(`B${nm}_reg`, v5, vdd, g, String(VDD), "1.1", "0.8", regGm(VDD), true));
    // what the chip itself takes, about 50 mA with its radio off, and what its pins give out
    out.push(`B${nm}_iq ${vdd} ${g} I=0.05*tanh(V(${vdd},${g}))`);
    if (pins.length) out.push(`B${nm}_io ${vdd} ${g} I=-(${pins.map(([gpio]) => `i(${pinElements(nm, gpio).source})*V(${pinElements(nm, gpio).node},${g})`).join("+")})/${VDD}`);
  } else if (!loose(PIN_EN)) out.push(`V${nm}_vdd ${vdd} ${g} ${VDD}`);
  // EN has a 10 kΩ pull-up on the board
  if (!loose(PIN_EN)) out.push(`R${nm}_en ${n[PIN_EN]} ${vdd} 10k`);
  return out;
}

export const esp32: PartDef = {
  type: ESP32,
  title: "ESP32 board (DevKitC)",
  category: "ICs",
  prefix: "U",
  keywords: ["esp32", "microcontroller", "mcu", "micropython", "python", "code", "program", "devkit", "devkitc", "arduino", "gpio", "iot", "nodemcu", "wroom"],
  description:
    "An ESP32-DevKitC V4 you program in MicroPython. Double-click it to open its code, then press Run code: the program sets and reads the pins while the circuit runs, so a button on the schematic reaches the code, and an LED follows it. It has digital pins with pull-ups and pull-downs, analog inputs, PWM, I2C, NeoPixel strips, interrupts, timers, SPI, analog outputs, time and print(). Wi-Fi, Bluetooth and Arduino C++ aren't simulated. Pins work at 3.3 V: 5 V on one would damage a real board. GPIO 34, 35, 36 and 39 are inputs only, and the pins marked CLK, CMD and D0 to D3 belong to the board's flash memory. In Steady mode and in the other analyses the code doesn't run and every pin is an open input.",
  pins: [...LEFT.map((q, k) => ({ name: q.name, x: -X, y: y(k) })), ...RIGHT.map((q, k) => ({ name: q.name, x: X, y: y(k) }))],
  box: { x: -X, y: -115, w: 2 * X, h: 220 },
  symbol,
  params: [
    { key: "code", label: "Program", default: STARTER, kind: "code" },
    { key: "usb", label: "USB power", default: "yes", kind: "select", options: [{ value: "yes", label: "Plugged in (feeds 5V and 3V3)" }, { value: "no", label: "Not plugged in" }] },
  ],
  summary: () => "",
  sparePins: true,
  skipLoose: true,
  spice,
};

/** The pin where a supply gives its voltage. */
const SUPPLY_OUT: Record<string, number> = { vdc: 0, battery: 0, vsplit: 0, reg78: 1, lm317: 1, ldo: 1 };

/** Wiring mistakes around the board that the simulation wouldn't show, or would show without saying why. */
export function boardWarnings(c: Circuit, nets: NetResult): string[] {
  const out: string[] = [];
  for (const b of c.parts.filter((q) => q.type === ESP32)) {
    const on = nets.pinNets.get(b.id)!;
    const loose = (k: number) => nets.dangling.has(on[k]);
    const used = BOARD_PINS.flatMap((_, k) => (loose(k) ? [] : [k]));
    if (!used.length) {
      out.push(`${b.name} isn't connected to anything.`);
      continue;
    }
    if (GND_PINS.every(loose)) out.push(`${b.name} has no GND connected: wire one of its GND pins to the circuit's ground, or its pins have no return path.`);
    if (b.params.usb === "no" && loose(PIN_3V3) && loose(PIN_5V)) out.push(`${b.name} has no power: plug in its USB, or feed its 5V or 3V3 pin.`);
    if (onUsb(b))
      for (const k of [PIN_5V, PIN_3V3]) {
        const by = c.parts.find((q) => SUPPLY_OUT[q.type] !== undefined && !loose(k) && nets.pinNets.get(q.id)?.[SUPPLY_OUT[q.type]] === on[k]);
        if (by) out.push(`${b.name} gets power from its USB and from ${by.name} on ${BOARD_PINS[k].name}: a real board or its supply can be damaged by two at once. Set its USB power to "Not plugged in", or take ${by.name} away.`);
      }
    const strap = on[GPIO_PINS.get(12)!];
    if (c.parts.some((q) => q.type === "resistor" && nets.pinNets.get(q.id)?.includes(strap) && nets.pinNets.get(q.id)?.includes(on[PIN_3V3]))) out.push(`${b.name} GPIO 12 has a pull-up: a real board then doesn't start, because the pin must be low at power-up. Use another pin.`);
    const mem = used.filter((k) => BOARD_PINS[k].kind === "flash").map((k) => BOARD_PINS[k].name);
    if (mem.length) out.push(`${b.name} ${mem.join(", ")} ${mem.length > 1 ? "are" : "is"} wired to the board's flash memory: nothing else can use ${mem.length > 1 ? "them" : "it"}.`);
    const serial = used.map((k) => BOARD_PINS[k].gpio ?? -1).filter((q) => SERIAL_GPIOS.has(q));
    if (serial.length) out.push(`${b.name} GPIO ${serial.join(" and ")} ${serial.length > 1 ? "are" : "is"} the USB serial port on a real board: print() and loading a program use ${serial.length > 1 ? "them" : "it"} too.`);
  }
  return out;
}

/** Bytes a program takes, as they count towards MAX_CODE. */
export const codeSize = (code: string) => new TextEncoder().encode(code).length;

/** Is the board plugged in to USB? */
export const onUsb = (b: PartInstance) => b.params.usb !== "no";

/** A USB port's usual limit (A). */
export const USB_MAX_A = 0.5;
/** What the board takes for itself, with its radio off (A). */
export const BOARD_OWN_A = 0.055;

/** The most current in any of its pins, from the current into each one (A); pins with nothing on them have none. */
export function busiestPin(pinI: number[] | undefined): { name: string; i: number } | null {
  let best: { name: string; i: number } | null = null;
  pinI?.forEach((i, k) => {
    if (BOARD_PINS[k]?.gpio !== undefined && Number.isFinite(i) && Math.abs(i) > (best?.i ?? 0)) best = { name: BOARD_PINS[k].name, i: Math.abs(i) };
  });
  return best;
}


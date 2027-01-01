/**
 * Power in each part, and parts driven past their rating (a resistor or a regulator getting too hot,
 * an LED with too much current, a lamp on too high a voltage).
 */
import type { Circuit, PartInstance } from "./types";
import { extractNets } from "./nets";
import { eng, parseSpice } from "./units";
import { centreTapModel, CT, isTransformer } from "../parts/centreTap";
import { AMS1117, is78L, REG78, reg78Limit, transformerModel, varistorModel } from "../parts/library";
import { opampStresses } from "./opamp";
import { BOARD_OWN_A, BOARD_PINS, busiestPin, ESP32, GND_PINS, onUsb, PIN_3V3, PIN_5V, PIN_MAX_A, PIN_MAX_V, PIN_MIN_V, USB_MAX_A, V5_MAX } from "../parts/esp32";
import { HC595, HC595_ALL_A, HC595_GND, HC595_MAX_V, HC595_OUT, HC595_PIN_A, HC595_VCC } from "../parts/shiftRegister";
import { DHT, DHT_PINS } from "../parts/dht";
import { DS18B20, DS_PINS } from "../parts/ds18b20";
import { I2C_PINS, INA, INA_MAX_V, INA_PINS } from "../parts/i2c";
import { SONAR, SONAR_PINS } from "../parts/sonar";
import { driverOf, HB_PINS, HBRIDGE } from "../parts/hbridge";
import { PIR, PIR_PINS } from "../parts/pir";
import { TL431, TL431_MAX_A, TL431_MAX_V, TL431_PINS } from "../parts/tl431";
import { NEOPIXEL, PIXEL_MAX_V, PIXEL_PINS } from "../parts/neopixel";
import { SERVO, SERVO_MAX_V } from "../parts/servo";
import { STEPPER, STEPPER_MAX_V, STEPPER_PINS } from "../parts/stepper";
import { BJT_MAX, POWER_MOS } from "../parts/models";

/** Power taken by a two-pin part, from its live pin voltages and current (W, always ≥ 0). */
export function partPower(pinNets: string[] | undefined, nodeV: Record<string, number> | undefined, i: number | undefined): number | undefined {
  if (!pinNets || pinNets.length !== 2 || !nodeV || i === undefined) return undefined;
  const v = (n: string) => (n === "0" ? 0 : nodeV[n.toLowerCase()]);
  const a = v(pinNets[0]);
  const b = v(pinNets[1]);
  if (a === undefined || b === undefined) return undefined;
  return Math.abs((a - b) * i);
}

/**
 * Power dissipated in any part from its pin voltages and the current into each pin: Σ V·I over the
 * pins. The pin currents sum to zero, so the reference doesn't matter. Used for transistors,
 * regulators and ICs, whose power two-pin V·I can't give.
 */
export function pinPower(pinNets: string[] | undefined, nodeV: Record<string, number> | undefined, pinI: number[] | undefined): number | undefined {
  if (!pinNets || !nodeV || !pinI || pinI.length !== pinNets.length) return undefined;
  let p = 0;
  for (let k = 0; k < pinNets.length; k++) {
    const v = pinNets[k] === "0" ? 0 : nodeV[pinNets[k].toLowerCase()];
    if (v === undefined || !Number.isFinite(pinI[k])) return undefined;
    p += v * pinI[k];
  }
  return Math.abs(p);
}

/** Power in a part: two-pin V·I, or Σ V·I over its pins when pin currents were measured. */
export function dissipation(pinNets: string[] | undefined, nodeV: Record<string, number> | undefined, i: number | undefined, pinI: number[] | undefined): number | undefined {
  if (pinNets?.length === 2) return partPower(pinNets, nodeV, i);
  return pinPower(pinNets, nodeV, pinI);
}

/**
 * The one set of assumptions for heat, used by the ratings, the junction readout and the PCB
 * warnings: air at 40 °C (inside a case), a junction at 125 °C at most, and no heatsink.
 */
export const T_AIR = 40;
export const T_JUNCTION = 125;
/** Junction to air with no heatsink (°C/W). */
export const THETA_JA: Record<string, number> = { "TO-220": 62, "TO-92": 200, "SOT-223": 90, "DIP-8": 100, "SOT-23": 300, "SOIC-8": 160 };

/** A package, and the power that brings its junction to T_JUNCTION. */
const inPackage = (pkg: string, thetaJa?: number) => ({ pkg, max: (T_JUNCTION - T_AIR) / (thetaJa ?? THETA_JA[pkg]), ...(thetaJa ? { thetaJa } : {}) });

/** Parts that are limited by heat in their package. Model names pick a power package. */
const mosPackage = (p: PartInstance) => {
  const pkg = POWER_MOS[p.params.model ?? ""]?.pkg;
  // the AO34xx SOT-23s: the datasheet's 125 °C/W, on a board with some copper
  if (pkg === "SOT-23") return inPackage(pkg, 125);
  return inPackage(pkg ?? "TO-92");
};

const PACKAGES: Record<string, (p: PartInstance) => { pkg: string; max: number; thetaJa?: number }> = {
  npn: (p) => (/TIP|BD1|2N3055|D44/i.test(p.params.model ?? "") ? inPackage("TO-220") : inPackage("TO-92")),
  pnp: (p) => (/TIP|BD1|MJ2955|D45/i.test(p.params.model ?? "") ? inPackage("TO-220") : inPackage("TO-92")),
  nmos: mosPackage,
  pmos: mosPackage,
  reg78: (p) => (is78L(p.params.model) ? inPackage("TO-92") : inPackage("TO-220")),
  lm317: () => inPackage("TO-220"),
  ldo: () => inPackage("SOT-223"),
  opamp_ic: () => inPackage("DIP-8"),
  ne555: () => inPackage("DIP-8"),
  comparator: () => inPackage("DIP-8"),
  tl431: () => inPackage("TO-92"),
  // the L298N's own case with no heatsink, though its module has one; the TB6612 on a board with some copper
  hbridge: (p) => (driverOf(p.params).short === "L298N" ? inPackage("Multiwatt-15", 35) : inPackage("SSOP-24", 92)),
};

/** The package a heat-limited part comes in, and the power it sheds without a heatsink. */
export function packageOf(p: PartInstance): { pkg: string; max: number; thetaJa?: number } | null {
  return PACKAGES[p.type]?.(p) ?? null;
}

export interface Overload {
  /** what is over its limit, e.g. "0.81 W" */
  actual: string;
  /** the limit, e.g. "0.25 W rating" */
  limit: string;
  /** a sentence for warnings */
  message: string;
}

/**
 * Average forward current of the built-in diodes, from their datasheets (the 1N4148's differs by
 * maker, 150 to 200 mA: the lower one).
 */
export const DIODE_IAV: Record<string, number> = { D1N4148: 0.15, D1N4001: 1, D1N4007: 1, D1N5819: 1 };

/** Diodes are rated for their average current: a rectifier's RMS is far higher, and fine. */
export const ratedByAverage = (p: PartInstance) => p.type === "diode" || p.type === "schottky";

/** A resistor's power rating (W): ¼ W unless it is given one, also when what is typed isn't a number above zero (`bad`). */
export function resistorRating(params: Record<string, string>): { max: number; bad: boolean } {
  const typed = params.prated?.trim();
  const max = parseSpice(typed || "250m");
  return max > 0 ? { max, bad: false } : { max: 0.25, bad: true };
}

/** The part's limit, when it has one: max power (resistor, lamp, Zener) or max current (LED, diode, inductor). */
export function ratingOf(p: PartInstance): { kind: "power" | "current" | "voltage"; max: number } | null {
  if (p.type === "resistor") return { kind: "power", max: resistorRating(p.params).max };
  // a lamp tolerates a little over-voltage; 20% over its wattage shortens its life a lot
  if (p.type === "lamp") return { kind: "power", max: 1.2 * (parseSpice(p.params.P ?? "5") || 5) };
  if (p.type === "zener") return { kind: "power", max: parseSpice(p.params.prated ?? "500m") || 0.5 };
  if (ratedByAverage(p)) {
    const i = DIODE_IAV[p.params.model ?? ""];
    return i ? { kind: "current", max: i } : null;
  }
  if (p.type === "inductor") {
    const i = parseSpice(p.params.irated ?? "");
    return i > 0 ? { kind: "current", max: i } : null;
  }
  if (p.type === "led") return { kind: "current", max: parseSpice(p.params.imax ?? "30m") || 0.03 };
  if (p.type === "optocoupler") return { kind: "current", max: parseSpice(p.params.ifmax ?? "50m") || 0.05 };
  if (p.type === "varistor") return { kind: "power", max: varistorModel(p.params).pmax };
  if (p.type === "speaker") return { kind: "power", max: parseSpice(p.params.prated ?? "1") || 1 };
  if (p.type === "electrolytic") return { kind: "voltage", max: parseSpice(p.params.vrated ?? "25") || 25 };
  // a transformer: the secondary's rated RMS current, VA / Vs (only when it's given by its rating)
  if (isTransformer(p.type)) {
    const m = p.type === CT ? centreTapModel(p.params) : transformerModel(p.params);
    return m.isRated ? { kind: "current", max: m.iSecRated } : null;
  }
  const pk = packageOf(p);
  if (pk) return { kind: "power", max: pk.max };
  return null;
}

/** The highest and lowest value of a stress voltage. */
export interface StressRange {
  max: number;
  min: number;
  /** a regulator's output: IN − OUT at the moment it was lowest */
  other?: number;
  /** a run: the share of the time below the stress's min (0 to 1) */
  lowFor?: number;
  /** a run: the share of the time above the stress's max (0 to 1) */
  highFor?: number;
}

/**
 * A voltage a part must keep within: V(pins[0]) − V(pins[1]) at most max (a diode's reverse voltage,
 * a regulator's input), or at least min (a regulator's output).
 */
export interface Stress {
  pins: [number, number];
  /** a second pair: the lower of the two voltages is the one judged (both an op-amp's inputs, not one) */
  also?: [number, number];
  max?: number;
  min?: number;
  /**
   * a regulator's: its output, judged by min, and its headroom, only shown beside what it needs.
   * An op-amp's: its inputs, judged while it has a supply, and that supply, which may never be enough
   */
  role?: "output" | "headroom" | "inputs" | "supply";
  need?: number;
  /** the finding in its own words, instead of "has <value> <what>, over <max>: <advice>" */
  say?: (r: StressRange) => { limit: string; message: string };
  /** what the voltage is, for messages: "reverse voltage" */
  what: string;
  /** what to do about it */
  advice: string;
}

/** Repetitive peak reverse voltage (VRRM) of the built-in diode models. */
export const VRRM: Record<string, number> = { D1N4148: 100, D1N4001: 50, D1N4007: 1000, D1N5819: 40 };

/** The small-signal MOSFETs' limits (the power ones are with their models). Makers rate the BS250 at 180 to 230 mA: the lower one. */
const SMALL_MOS: Record<string, { vds: number; vgs: number; idCont: number }> = { M2N7000: { vds: 60, vgs: 20, idCont: 0.2 }, MBS250: { vds: 45, vgs: 20, idCont: 0.18 } };

/** A transistor model's name on its datasheet: Q2N3904 → 2N3904, MBS250 → BS250. */
const transistorName = (model: string) => model.replace(/^[QM](?=2N|BS)/, "");

/**
 * The most a transistor's collector or drain may carry, for the models whose datasheet says (a generic
 * one has no limit). A bipolar's is judged on its peak. A MOSFET's is for a continuous current, which
 * is a matter of heat, so its RMS counts: short pulses may go well over it.
 */
function transistorLimit(p: PartInstance): { max: number; pin: string; peak: boolean } | null {
  const model = p.params.model ?? "";
  const bjt = p.type === "npn" || p.type === "pnp" ? BJT_MAX[model] : undefined;
  if (bjt) return { max: bjt.ic, pin: "collector", peak: true };
  const mos = p.type === "nmos" || p.type === "pmos" ? (POWER_MOS[model] ?? SMALL_MOS[model]) : undefined;
  return mos ? { max: mos.idCont, pin: "drain", peak: false } : null;
}

function transistorOverload(p: PartInstance, iRms: number | undefined, iPeak: number | undefined): Overload | null {
  const lim = transistorLimit(p);
  const i = Math.abs((lim?.peak ? iPeak : iRms) ?? 0);
  if (!lim || !(i > lim.max)) return null;
  const max = eng(lim.max, "A");
  return {
    actual: eng(i, "A"),
    limit: `${max} maximum ${lim.pin} current`,
    message: `${p.name}'s ${lim.pin} carries ${eng(i, "A", 3)}, over the ${max} a ${transistorName(p.params.model)} is rated for: use a bigger transistor, or draw less current.`.replace(/ a (?=IR|AO)/, " an "),
  };
}

/** An output this far under its rated voltage is out of regulation (datasheets allow it 1 to 2 %, all told). */
const REG_LOW = 0.98;
/** A dip shorter than this share of the time is the loop answering a load step, not a dropout. */
const REG_DIP = 0.01;

export const isRegulator = (p: PartInstance) => p.type === "reg78" || p.type === "ldo" || p.type === "lm317";

/** A linear regulator's rated output (for the LM317, OUT − ADJ), dropout and current limit, as its model uses them. */
function regulatorOf(p: PartInstance): { vset: number; drop: number; ilim: number } {
  const v = p.params;
  if (p.type === "reg78") return { vset: REG78[v.model] ?? 5, drop: 2, ilim: reg78Limit(v) };
  if (p.type === "lm317") return { vset: parseSpice(v.vref ?? "") || 1.25, drop: 1.5, ilim: parseSpice(v.ilim ?? "") || 1.5 };
  const drop = parseSpice(v.dropout ?? "");
  return { vset: AMS1117[v.model] ?? 3.3, drop: drop >= 0 ? drop : 1.1, ilim: parseSpice(v.ilim ?? "") || 1 };
}

/** The voltages a board's pins take. */
function boardStresses(p: PartInstance): Stress[] {
  return BOARD_PINS.flatMap((q, k): Stress[] => {
    if (q.kind === "5v")
      return [
        {
          pins: [k, GND_PINS[0]],
          max: V5_MAX,
          what: "on 5V",
          advice: "",
          say: (r) => ({ limit: `about ${V5_MAX} V on 5V`, message: `${p.name}'s 5V pin has ${eng(r.max, "V", 3)} on it. It is meant for 5 V: the regulator behind it turns the rest into heat, and the capacitors there are rated for 10 V. Bring the voltage down to 5 V first.` }),
        },
        {
          pins: [GND_PINS[0], k],
          max: -PIN_MIN_V,
          what: "below GND on 5V",
          advice: "",
          say: (r) => ({ limit: "0 V on 5V", message: `${p.name}'s 5V pin is ${eng(r.max, "V", 3)} below its GND: the supply is the wrong way round. A real board would be damaged.` }),
        },
      ];
    if (q.gpio === undefined && q.kind !== "3v3" && q.kind !== "en") return [];
    const pin = q.gpio === undefined || q.kind === "flash" ? q.name : `GPIO ${q.gpio}`;
    const end = "A real board would be damaged.";
    return [
      {
        pins: [k, GND_PINS[0]],
        max: PIN_MAX_V,
        what: `on ${pin}`,
        advice: "",
        say: (r) => ({ limit: `${PIN_MAX_V} V on ${pin}`, message: `${p.name}'s ${pin} has ${eng(r.max, "V", 3)} on it, over the ${PIN_MAX_V} V it takes. ${end} Its pins work at 3.3 V: use a voltage divider or a level shifter.` }),
      },
      {
        pins: [GND_PINS[0], k],
        max: -PIN_MIN_V,
        what: `below GND on ${pin}`,
        advice: "",
        say: (r) => ({ limit: `${PIN_MIN_V} V on ${pin}`, message: `${p.name}'s ${pin} is ${eng(r.max, "V", 3)} below its GND, and it takes 0.3 V at most. ${end} Clamp it with a diode, or keep the signal above ground.` }),
      },
    ];
  });
}

/** A 74HC595 whose outputs, one or all together, carry more than its data sheet allows. */
function registerOverload(p: PartInstance, pinI: number[]): Overload | null {
  const at = (k: number) => Math.abs(pinI[k] || 0);
  const all = Math.max(at(HC595_VCC), at(HC595_GND));
  const one = Math.max(...pinI.slice(HC595_OUT).map((_, k) => at(HC595_OUT + k)));
  const advice = "use bigger series resistors, or switch the load with transistors.";
  if (one > HC595_PIN_A) return { actual: eng(one, "A", 3), limit: `${eng(HC595_PIN_A, "A")} an output`, message: `One output of ${p.name} carries ${eng(one, "A", 3)}, over the ${eng(HC595_PIN_A, "A")} a 74HC595's output can take: ${advice}` };
  if (all > HC595_ALL_A) return { actual: eng(all, "A", 3), limit: `${eng(HC595_ALL_A, "A")} for the whole chip`, message: `${p.name}'s outputs carry ${eng(all, "A", 3)} together, over the ${eng(HC595_ALL_A, "A")} a whole 74HC595 can take: ${advice}` };
  return null;
}

/** A motor driver whose motor takes more than one channel may give. */
function driverOverload(p: PartInstance, pinI: number[]): Overload | null {
  const { short, amps } = driverOf(p.params);
  const i = Math.max(Math.abs(pinI[HB_PINS.out1] || 0), Math.abs(pinI[HB_PINS.out2] || 0));
  if (!(i > amps)) return null;
  return { actual: eng(i, "A", 3), limit: `${eng(amps, "A")} for one motor`, message: `${p.name} gives its motor ${eng(i, "A", 3)}, over the ${eng(amps, "A")} one channel of the ${short} can give for long. Use a bigger driver, or a motor that takes less; a stalled motor takes the most.` };
}

/** Modules and sensors: the most supply they take (V), and how to say which pins to swap. */
const SUPPLY_MAX: Record<string, { gnd: number; vcc: number; max: number; pins: string }> = {
  ...Object.fromEntries(Object.entries(I2C_PINS).map(([type, k]) => [type, { gnd: k.gnd, vcc: k.vcc, max: 5.5, pins: "VCC and GND" }])),
  [DHT]: { ...DHT_PINS, max: 5.5, pins: "VCC and GND" },
  [SONAR]: { ...SONAR_PINS, max: 5.5, pins: "VCC and GND" },
  [DS18B20]: { gnd: DS_PINS.gnd, vcc: DS_PINS.vdd, max: 6, pins: "VDD and GND" },
};

/** A board's pin that carries too much, from the current into each of its pins. */
export function boardOverload(p: PartInstance, pinI: number[] | undefined): Overload | null {
  if (p.type === HC595 && pinI) return registerOverload(p, pinI);
  if (p.type === HBRIDGE && pinI) return driverOverload(p, pinI);
  if (p.type === TL431 && pinI) {
    const i = Math.abs(pinI[TL431_PINS.k] || 0);
    if (i > TL431_MAX_A) return { actual: eng(i, "A", 3), limit: `${eng(TL431_MAX_A, "A")} cathode current`, message: `${p.name} draws ${eng(i, "A", 3)} through its cathode, over the ${eng(TL431_MAX_A, "A")} a TL431 can take: use a bigger resistor in front of it.` };
  }
  if (p.type !== ESP32 || !pinI) return null;
  // current out of 5V and 3V3 together comes from the USB socket
  const given = -[PIN_5V, PIN_3V3].reduce((s, k) => s + Math.min(0, pinI[k] || 0), 0);
  const usb = given + BOARD_OWN_A;
  if (onUsb(p) && usb > USB_MAX_A) return { actual: eng(usb, "A", 3), limit: `${eng(USB_MAX_A, "A")} from USB`, message: `${p.name} takes ${eng(usb, "A", 3)} from USB, ${eng(given, "A", 3)} of it for what is on its 5V and 3V3 pins. That is more than the ${eng(USB_MAX_A, "A")} a USB port usually has: give the load a supply of its own.` };
  const worst = busiestPin(pinI);
  if (!worst || worst.i <= PIN_MAX_A) return null;
  const actual = eng(worst.i, "A", 3);
  return { actual, limit: `${eng(PIN_MAX_A, "A")} a pin`, message: `${p.name}'s pin ${worst.name} carries ${actual}, over the ${eng(PIN_MAX_A, "A")} a pin can give or take: put a resistor in series, or drive the load through a transistor.` };
}

/** The voltages a part must stay within. */
/** The reverse voltage nearly every LED is rated for (V). */
const LED_REVERSE_V = 5;

export function stressesOf(p: PartInstance): Stress[] {
  const model = p.params.model ?? "";
  const vrrm = VRRM[model];
  if ((p.type === "diode" || p.type === "schottky") && vrrm)
    return [{ pins: [1, 0], max: vrrm, what: "reverse voltage", advice: `a ${model.replace(/^D/, "")} is rated for ${vrrm} V: use a higher-voltage diode (a 1N4004 takes 400 V).` }];
  if (p.type === "led") return [{ pins: [1, 0], max: LED_REVERSE_V, what: "on it the wrong way round", advice: "it stays dark, and a real LED can be damaged. Its anode (the flat side of the triangle) goes to the more positive side: select it and choose Swap connections." }];
  const mos = POWER_MOS[model] ?? SMALL_MOS[model];
  if ((p.type === "nmos" || p.type === "pmos") && mos) {
    // pins D, G, S; a P-channel's voltages are the other way round
    const [a, b] = p.type === "nmos" ? [0, 2] : [2, 0];
    const name = transistorName(model);
    const gate = { max: mos.vgs, what: "between its gate and source", advice: `the ${name}'s gate takes ±${mos.vgs} V: clamp it with a Zener, or drive it with less.` };
    return [
      { pins: [a, b], max: mos.vds, what: "between its drain and source", advice: `the ${name} is rated for ${mos.vds} V. If it switches a coil, put a flyback diode across the coil. Otherwise clamp the voltage, or use a higher-voltage MOSFET.` },
      { pins: [1, 2], ...gate },
      { pins: [2, 1], ...gate },
    ];
  }
  const bjt = BJT_MAX[model];
  if ((p.type === "npn" || p.type === "pnp") && bjt)
    // pins C, B, E; a PNP's voltage is the other way round
    return [
      {
        pins: p.type === "npn" ? [0, 2] : [2, 0],
        max: bjt.vceo,
        what: "between its collector and emitter",
        advice: `the ${transistorName(model)} is rated for ${bjt.vceo} V. If it switches a coil, put a flyback diode across the coil. Otherwise use a higher-voltage transistor.`,
      },
    ];
  if (p.type === "bridge" && vrrm)
    return [{ pins: [2, 3], max: vrrm, what: "reverse voltage on its diodes", advice: `its ${model.replace(/^D/, "")} diodes are rated for ${vrrm} V: use a higher-voltage bridge.` }];
  if (p.type === "opamp_ic") return opampStresses(p);
  if (p.type === ESP32) return boardStresses(p);
  if (p.type === HBRIDGE) {
    const { short, max } = driverOf(p.params);
    return [
      { pins: [HB_PINS.vs, HB_PINS.gnd], max, what: "on its supply", advice: `the ${short} takes ${max} V at most.` },
      { pins: [HB_PINS.gnd, HB_PINS.vs], max: 0.5, what: "on its supply the wrong way round", advice: "swap VS and GND: its diodes short the supply, and a real one would burn out." },
    ];
  }
  if (p.type === PIR)
    return [
      { pins: [PIR_PINS.vcc, PIR_PINS.gnd], max: 20, what: "on its supply", advice: "an HC-SR501 takes 4.5 to 20 V." },
      { pins: [PIR_PINS.gnd, PIR_PINS.vcc], max: 0.5, what: "on its supply the wrong way round", advice: "swap VCC and GND." },
    ];
  if (p.type === TL431)
    return [
      { pins: [TL431_PINS.k, TL431_PINS.a], max: TL431_MAX_V, what: "from cathode to anode", advice: `a TL431 takes ${TL431_MAX_V} V at most.` },
      { pins: [TL431_PINS.a, TL431_PINS.k], max: 0.5, what: "the wrong way round", advice: "swap K and A: this way it is only a diode, and regulates nothing." },
    ];
  if (p.type === HC595)
    return [
      { pins: [HC595_VCC, HC595_GND], max: HC595_MAX_V, what: "on its supply", advice: `a 74HC595 works from 2 to ${HC595_MAX_V} V.` },
      { pins: [HC595_GND, HC595_VCC], max: 0.5, what: "on its supply the wrong way round", advice: "swap VCC and GND: a real chip would burn out." },
    ];
  if (p.type === NEOPIXEL)
    return [
      { pins: [PIXEL_PINS.vcc, PIXEL_PINS.gnd], max: PIXEL_MAX_V, what: "on its supply", advice: `WS2812B LEDs take ${PIXEL_MAX_V} V at most.` },
      { pins: [PIXEL_PINS.gnd, PIXEL_PINS.vcc], max: 0.5, what: "on its supply the wrong way round", advice: "swap 5V and GND: a real strip would burn out." },
    ];
  const supply = SUPPLY_MAX[p.type];
  if (supply)
    return [
      { pins: [supply.vcc, supply.gnd], max: supply.max, what: "on its supply", advice: `it takes ${supply.max} V at most, and a real one would be destroyed.` },
      { pins: [supply.gnd, supply.vcc], max: 0.5, what: "on its supply the wrong way round", advice: `swap ${supply.pins}: a real one would be destroyed.` },
      ...(p.type === INA
        ? [
            ...[[INA_PINS.plus, INA_PINS.minus], [INA_PINS.minus, INA_PINS.plus]].map((pins) => ({ pins: pins as [number, number], max: 0.5, what: "across its shunt", advice: "it reads up to 0.32 V there, and the shunt gets too hot: use a smaller one, or less current." })),
            ...Object.values(INA_PINS).flatMap((pin) => [
            { pins: [pin, supply.gnd] as [number, number], max: INA_MAX_V, what: "on its VIN pins", advice: `an INA219 measures up to ${INA_MAX_V} V.` },
            { pins: [supply.gnd, pin] as [number, number], max: 0.5, what: "below GND on its VIN pins", advice: "put it in the plus wire, and join its GND to the load's." },
          ]),
          ]
        : []),
    ];
  if (p.type === STEPPER)
    return [
      { pins: [STEPPER_PINS.vcc, STEPPER_PINS.gnd], max: STEPPER_MAX_V, what: "on its supply", advice: `the 5 V motor gets too hot over ${STEPPER_MAX_V} V.` },
      { pins: [STEPPER_PINS.gnd, STEPPER_PINS.vcc], max: 0.5, what: "on its supply the wrong way round", advice: "swap 5V and GND: the driver would burn out." },
    ];
  if (p.type === SERVO)
    return [
      { pins: [1, 0], max: SERVO_MAX_V, what: "on its supply", advice: `small servos take ${SERVO_MAX_V} V at most.` },
      { pins: [0, 1], max: 0.5, what: "on its supply the wrong way round", advice: "swap V+ and GND: a real servo would burn out." },
    ];
  if (isRegulator(p)) {
    const { vset, drop, ilim } = regulatorOf(p);
    const adj = p.type === "lm317";
    const vinMax = adj ? 40 : p.type === "ldo" ? 15 : 35;
    return [
      adj
        ? { pins: [0, 1], max: vinMax, what: "from IN to OUT", advice: "the LM317 takes 40 V across it at most." }
        : { pins: [0, 2], max: vinMax, what: "on its input", advice: `the input is rated for ${vinMax} V at most.` },
      {
        pins: adj ? [1, 0] : [2, 0],
        max: 0.5,
        what: "of reverse voltage on its input",
        advice: "",
        say: (r) => ({
          limit: "reversed input",
          message: `${p.name}'s input is reversed: IN is ${eng(r.max, "V", 3)} below ${adj ? "OUT" : "GND"}. A real one conducts backwards and is usually destroyed. Turn the supply round, or add a diode in series.`,
        }),
      },
      { pins: [0, 1], role: "headroom", need: drop, what: "of headroom from IN to OUT", advice: "" },
      {
        // the output, not the headroom, shows it: a regulator out of headroom holds IN − OUT at its dropout
        pins: [1, 2],
        role: "output",
        min: vset * REG_LOW,
        what: "at its output",
        advice: "",
        say: (r) => {
          const out = adj ? "OUT − ADJ" : "its output";
          const falls = `${out} is ${eng(r.min, "V", 3)} at its lowest instead of ${eng(vset, "V", 3)}`;
          // out of headroom the pass element sits just above its dropout; with more than that across it, the limit holds the output down
          return r.other !== undefined && r.other > drop + 0.1
            ? { limit: `${eng(ilim, "A")} current limit`, message: `${p.name} is in current limit: ${falls}, because the load asks for more than the ${eng(ilim, "A")} it can give. Lighten the load, or use a bigger regulator.` }
            : { limit: `${eng(vset, "V", 3)} output`, message: `${p.name} drops out of regulation: ${falls}. IN must stay ${eng(drop, "V")} above OUT: use a bigger reservoir capacitor or a higher input voltage.` };
        },
      },
    ];
  }
  return [];
}

/** The first stress a part is outside of, from the highest and lowest value of each stress voltage. */
export function stressOverload(p: PartInstance, range: StressRange[]): Overload | null {
  const ss = stressesOf(p);
  for (let k = 0; k < ss.length; k++) {
    const st = ss[k];
    const r = range[k];
    if (!r) continue;
    // an op-amp's supply is too low when it never gets there, not while it ramps up; its inputs may stray for a moment
    if (st.role === "supply") {
      if (r.max > 0.5 && r.max < st.min!) return { actual: eng(r.max, "V"), ...st.say!(r) };
      continue;
    }
    if (st.role === "inputs" && r.highFor !== undefined && r.highFor < REG_DIP) continue;
    if (st.max !== undefined && r.max > st.max && st.say) return { actual: eng(r.max, "V"), ...st.say(r) };
    if (st.max !== undefined && r.max > st.max)
      return { actual: eng(r.max, "V"), limit: `${eng(st.max, "V")} rating`, message: `${p.name} has ${eng(r.max, "V", 3)} ${st.what}, over ${eng(st.max, "V")}: ${st.advice}` };
    // (an unpowered regulator has no range: −∞ to ∞)
    if (st.min !== undefined && r.min < st.min && r.max > -1e9 && !(r.lowFor !== undefined && r.lowFor < REG_DIP) && st.say) return { actual: eng(r.min, "V"), ...st.say(r) };
  }
  return null;
}

/** Each stress voltage of a part at one moment (live operating point). */
export function stressValues(p: PartInstance, pinNets: string[] | undefined, nodeV: Record<string, number> | undefined): StressRange[] {
  if (!pinNets || !nodeV) return [];
  const v = (k: number) => (pinNets[k] === "0" ? 0 : nodeV[pinNets[k]?.toLowerCase()]);
  return stressesOf(p).map((st) => {
    const a = v(st.pins[0]);
    const diff = ([j, k]: [number, number]) => (v(j) ?? NaN) - (v(k) ?? NaN);
    const d = st.also ? Math.min(diff(st.pins), diff(st.also)) : diff(st.pins);
    if (!Number.isFinite(d) || (st.role && !powered(p, v))) return { max: -Infinity, min: Infinity };
    if (st.role !== "output") return { max: d, min: d };
    return { max: d, min: d, other: (v(0) ?? NaN) - (a ?? NaN) };
  });
}

/**
 * A regulator only "drops out" when its input is on: with IN within a volt of its ground (or ADJ)
 * pin, there's nothing to regulate yet (a supply at t = 0, an unpowered board). The same goes for an
 * op-amp and its supply pins.
 */
export function powered(p: PartInstance, v: (k: number) => number | undefined): boolean {
  if (p.type === "opamp_ic") return (v(3) ?? 0) - (v(4) ?? 0) > 1;
  if (!isRegulator(p)) return true;
  const vin = v(0);
  const ref = v(2);
  return vin !== undefined && ref !== undefined && vin - ref > 1;
}

/** Voltage from a part's first pin to its second, from live node voltages. */
export function partVoltage(pinNets: string[] | undefined, nodeV: Record<string, number> | undefined): number | undefined {
  if (!pinNets || pinNets.length < 2 || !nodeV) return undefined;
  const v = (n: string) => (n === "0" ? 0 : nodeV[n.toLowerCase()]);
  const a = v(pinNets[0]);
  const b = v(pinNets[1]);
  return a === undefined || b === undefined ? undefined : a - b;
}

/** an electrolytic tolerates about a volt of reverse bias before its oxide layer breaks down */
const REVERSE_OK = 1;

/** What a part is over, from its power, its current (RMS; a diode's average), its voltage and, over a run, its peak current. */
export function overloadOf(p: PartInstance, power: number | undefined, i: number | undefined, v?: number, iPeak = i): Overload | null {
  return mergeOverloads(mergeOverloads(ratingOverload(p, power, i, v), transistorOverload(p, i, iPeak)), saturation(p, iPeak));
}

/** The current an inductor's core saturates at, when it is given. */
export function saturationOf(p: PartInstance): number | null {
  const i = p.type === "inductor" ? parseSpice(p.params.isat ?? "") : NaN;
  return i > 0 ? i : null;
}

/** An inductor past its saturation current. The peak counts, however short: the core has no time to average. */
function saturation(p: PartInstance, iPeak: number | undefined): Overload | null {
  const max = saturationOf(p);
  if (max === null || iPeak === undefined || !(Math.abs(iPeak) > max)) return null;
  const actual = eng(Math.abs(iPeak), "A");
  return { actual: `${actual} peak`, limit: `${eng(max, "A")} saturation current`, message: `${p.name}'s current reaches ${actual}, over its ${eng(max, "A")} saturation current: a real core loses inductance there and the current climbs much faster than shown, because the simulation keeps the inductance constant. Use an inductor with a higher saturation current, or lower the peak.` };
}

function ratingOverload(p: PartInstance, power: number | undefined, i: number | undefined, v?: number): Overload | null {
  const r = ratingOf(p);
  if (!r) return null;
  if (r.kind === "voltage") {
    if (v === undefined) return null;
    if (v < -REVERSE_OK)
      return { actual: `${eng(v, "V")}`, limit: "reverse bias", message: `${p.name} is reverse biased (${eng(v, "V")} on its + lead): an electrolytic capacitor can heat up and burst. Turn it round.` };
    if (v > r.max) return { actual: eng(v, "V"), limit: `${eng(r.max, "V")} rating`, message: `${p.name} has ${eng(v, "V")} across it, over its ${eng(r.max, "V")} rating: use a higher-voltage capacitor.` };
    return null;
  }
  if (r.kind === "power") {
    if (power === undefined || !(power > r.max)) return null;
    const pk = packageOf(p);
    if (pk) {
      const limit = `the ~${eng(pk.max, "W", 3)} a ${pk.pkg} sheds without a heatsink (${T_JUNCTION} °C junction in ${T_AIR} °C air)`;
      return { actual: eng(power, "W"), limit, message: `${p.name} dissipates ${eng(power, "W")}, over ${limit}: it would overheat. Add a heatsink, or drop less voltage across it.` };
    }
    if (p.type === "zener")
      return { actual: eng(power, "W"), limit: `${eng(r.max, "W")} rating`, message: `${p.name} dissipates ${eng(power, "W")}, over its ${eng(r.max, "W")} rating: it would overheat. Use a bigger Zener, or put less current through it.` };
    if (p.type === "varistor")
      return { actual: eng(power, "W"), limit: `${eng(r.max, "W")} average`, message: `${p.name} takes ${eng(power, "W")} on average, over the ${eng(r.max, "W")} it can shed: it overheats and can catch fire. It is for short surges only, so choose one whose varistor voltage is well above the supply's peak.` };
    const rated = p.type === "lamp" ? `${eng(r.max / 1.2, "W")} lamp` : `${eng(r.max, "W")} rating`;
    return { actual: eng(power, "W"), limit: rated, message: `${p.name} takes ${eng(power, "W")}, over its ${rated}: it would overheat${p.type === "lamp" ? " and burn out" : ""}.` };
  }
  if (i === undefined || !(Math.abs(i) > r.max)) return null;
  if (isTransformer(p.type))
    return {
      actual: eng(Math.abs(i), "A"),
      limit: `${eng(r.max, "A")} rated secondary current`,
      message: `${p.name}'s secondary carries ${eng(Math.abs(i), "A")} RMS, over the ${eng(r.max, "A")} its ${eng(transformerModel(p.params).va, "VA")} rating allows: it would overheat. Use a bigger transformer, or draw less current.`,
    };
  if (ratedByAverage(p))
    return { actual: eng(Math.abs(i), "A"), limit: `${eng(r.max, "A")} average rating`, message: `${p.name} carries ${eng(Math.abs(i), "A")} on average, over the ${eng(r.max, "A")} a ${(p.params.model ?? "").replace(/^D/, "")} is rated for: use a bigger diode.` };
  if (p.type === "inductor")
    return { actual: eng(Math.abs(i), "A"), limit: `${eng(r.max, "A")} rating`, message: `${p.name} carries ${eng(Math.abs(i), "A")}, over its ${eng(r.max, "A")} rating: it would overheat, or saturate and lose inductance. Use a bigger one.` };
  return { actual: eng(Math.abs(i), "A"), limit: `${eng(r.max, "A")} maximum`, message: `${p.name} carries ${eng(Math.abs(i), "A")}, over its ${eng(r.max, "A")} maximum: add or increase its series resistor.` };
}

/** What a varistor takes in during a run: more energy than its datasheet allows for one surge can crack it. */
export function surgeOverload(p: PartInstance, joules: number | undefined): Overload | null {
  if (p.type !== "varistor" || joules === undefined) return null;
  const { energy } = varistorModel(p.params);
  if (!(joules > energy)) return null;
  return { actual: eng(joules, "J"), limit: `${eng(energy, "J")} for one surge`, message: `${p.name} takes in ${eng(joules, "J")} during the run, over the ${eng(energy, "J")} it is rated for in one surge: it can crack or fail short. Use a bigger disc.` };
}

/** Every part over its rating, from live operating-point values. */
export function overloads(
  c: Circuit,
  live: { nodeV: Record<string, number>; partI: Record<string, number>; pinI?: Record<string, number[]> } | null | undefined,
): Map<string, Overload> {
  const out = new Map<string, Overload>();
  if (!live) return out;
  const rated = c.parts.filter((p) => ratingOf(p) || saturationOf(p) || stressesOf(p).length);
  if (!rated.length) return out;
  const nets = extractNets(c);
  for (const p of rated) {
    const i = live.partI[p.id];
    const pins = nets.pinNets.get(p.id);
    const o = overloadOf(p, dissipation(pins, live.nodeV, i, live.pinI?.[p.id]), i, partVoltage(pins, live.nodeV));
    // a regulator with no input yet isn't "dropping out": only judge headroom once IN is powered
    const st = stressOverload(p, stressValues(p, pins, live.nodeV));
    const merged = mergeOverloads(mergeOverloads(o, st), boardOverload(p, live.pinI?.[p.id]));
    if (merged) out.set(p.id, merged);
  }
  return out;
}

/** Two findings on one part, as one. */
export function mergeOverloads(a: Overload | null, b: Overload | null): Overload | null {
  if (!a || !b) return a ?? b;
  return { actual: `${a.actual}, ${b.actual}`, limit: `${a.limit}; ${b.limit}`, message: `${a.message} ${b.message}` };
}

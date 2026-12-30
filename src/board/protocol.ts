/**
 * What the program's sandbox and the simulation say to each other. The sandbox runs somebody's code, so
 * everything from it is checked here before it is used: numbers in range, and nothing else gets through.
 */
import { ADC_GPIOS, DAC_GPIOS, GPIO_PINS, inputOnly } from "../parts/esp32";

/** 0 and 1 drive the pin, 2 lets go of it */
export type Drive = 0 | 1 | 2;
/** 0 none, 1 down, 2 up (as machine.Pin numbers them) */
export type Pull = 0 | 1 | 2;

export type PinOp = { at: number; gpio: number } & ({ kind: "pin"; drive: Drive; pull: Pull } | { kind: "pwm"; freq: number; duty: number } | { kind: "dac"; share: number });

export const WIRE_OPS = ["low", "reset", "write", "read", "scan"] as const;
export type WireOp = (typeof WIRE_OPS)[number];

/** The program has stopped until the simulation is `wait` µs further. */
export interface Ask {
  ops: PinOp[];
  /** µs of simulated time since the last answer */
  wait: number;
  /** a GPIO to read at the end of it, or null */
  read: number | null;
  analog: boolean;
  /** a message on the I2C bus, at the end of it */
  bus: { scl: number; sda: number; addr: number; write: Uint8Array; read: number } | null;
  /** a message to NeoPixel strips: with no data the pin is low before it, with data it has just been high for its length */
  pixels: { gpio: number; data: Uint8Array } | null;
  /** a DHT sensor: at the end of the start pulse, or for the answer after it */
  dht: { gpio: number; start: boolean } | null;
  /** 1-Wire: the end of a reset pulse, the answer to it, bytes to send, bits to read, or the numbers of all sensors */
  wire: { gpio: number; op: WireOp; data: Uint8Array; bits: number } | null;
  /** input(): it waits for a line, after this prompt */
  input: string | null;
  /** GPIOs whose changes end the wait early, and are told with every answer */
  watch: number[];
  /** lines printed */
  out: string[];
  /** memory Python has taken (bytes) */
  mem: number;
}
/** The program is over. */
export interface End extends Omit<Ask, "wait" | "read" | "analog" | "bus" | "pixels" | "dht" | "wire" | "input" | "watch"> {
  end: true;
  error: string | null;
}
/** t: µs since the program started. v: 0 or 1, or volts when the read was analog, or the error of an I2C message (0: none), whose data comes in hex. */
export interface Answer {
  t: number;
  v: number;
  data?: string;
  /** what the user typed for input() */
  line?: string;
  /** changes of the watched GPIOs since the last answer: [GPIO, new level, µs since the program started] */
  edges?: [number, 0 | 1, number][];
}

export const MAX_LINE = 200;
export const MAX_LINES = 1000;
/** Most printed lines and pin changes in one message. */
const MAX_BATCH = 256;
/** A day: longer sleeps are cut to it. */
export const MAX_WAIT = 86_400e6;
/** The highest PWM frequency: above it the simulation takes far too long (docs/development/esp32-plan.md). */
export const MAX_PWM = 20_000;

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && v >= lo && v <= hi;
const isDrive = (v: unknown): v is Drive => v === 0 || v === 1 || v === 2;

function parseOp(raw: unknown, wait: number): PinOp | null {
  if (!Array.isArray(raw)) return null;
  const [at, kind, gpio, a, b] = raw as unknown[];
  if (!num(at, 0, wait) || !num(gpio, 0, 39) || !GPIO_PINS.has(gpio)) return null;
  if (kind === "pin" && isDrive(a) && isDrive(b)) return inputOnly(gpio) && (a !== 2 || b !== 0) ? null : { at, gpio, kind, drive: a, pull: b };
  if (kind === "pwm" && num(a, 1, MAX_PWM) && num(b, 0, 1) && !inputOnly(gpio)) return { at, gpio, kind, freq: a, duty: b };
  if (kind === "dac" && num(a, 0, 1) && DAC_GPIOS.includes(gpio)) return { at, gpio, kind, share: a };
  return null;
}

/** Most bytes in one message on a bus, each way. */
const MAX_BYTES = 4200;
const isOut = (v: unknown): v is number => num(v, 0, 39) && GPIO_PINS.has(v) && !inputOnly(v);

function parseHex(hex: unknown): Uint8Array | undefined {
  if (typeof hex !== "string" || hex.length > 2 * MAX_BYTES || !/^(?:[0-9a-f]{2})*$/.test(hex)) return undefined;
  return Uint8Array.from({ length: hex.length / 2 }, (_, k) => parseInt(hex.slice(2 * k, 2 * k + 2), 16));
}

function parseBus(raw: unknown): Ask["bus"] | undefined {
  if (raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  const [scl, sda, addr, hex, read] = raw as unknown[];
  if (!isOut(scl) || !isOut(sda) || !num(addr, 0, 127) || !Number.isInteger(addr) || !num(read, 0, MAX_BYTES) || !Number.isInteger(read)) return undefined;
  const write = parseHex(hex);
  return write && { scl, sda, addr, read, write };
}

function parsePixels(raw: unknown): Ask["pixels"] | undefined {
  if (raw === null) return null;
  if (!Array.isArray(raw) || !isOut(raw[0])) return undefined;
  const data = parseHex(raw[1]);
  return data && { gpio: raw[0], data };
}

function parseDht(raw: unknown): Ask["dht"] | undefined {
  if (raw === null) return null;
  return Array.isArray(raw) && isOut(raw[0]) && typeof raw[1] === "boolean" ? { gpio: raw[0], start: raw[1] } : undefined;
}

function parseWire(raw: unknown): Ask["wire"] | undefined {
  if (raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  const [gpio, op, hex, bits] = raw as unknown[];
  const data = parseHex(hex);
  if (!isOut(gpio) || !WIRE_OPS.includes(op as WireOp) || !data || !num(bits, 0, 8 * MAX_BYTES) || !Number.isInteger(bits)) return undefined;
  return { gpio, op: op as WireOp, data, bits };
}

/** A message from the sandbox, or null when it isn't one it could honestly send. */
export function parseAsk(raw: unknown): Ask | End | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (!Array.isArray(m.ops) || !Array.isArray(m.out) || m.ops.length > MAX_BATCH || m.out.length > MAX_BATCH) return null;
  const end = m.end === true;
  const wait = end ? MAX_WAIT : m.wait;
  if (!num(wait, 0, MAX_WAIT) || !num(m.mem, 0, Number.MAX_SAFE_INTEGER)) return null;
  const ops: PinOp[] = [];
  for (const o of m.ops) {
    const op = parseOp(o, wait);
    if (!op || op.at < (ops.at(-1)?.at ?? 0)) return null;
    ops.push(op);
  }
  const out: string[] = [];
  for (const l of m.out) {
    if (typeof l !== "string") return null;
    out.push(l.slice(0, MAX_LINE));
  }
  if (end) {
    if (m.error !== null && typeof m.error !== "string") return null;
    return { end: true, ops, out, mem: m.mem, error: m.error === null ? null : m.error.slice(0, 4000) };
  }
  if (m.read !== null && !(num(m.read, 0, 39) && GPIO_PINS.has(m.read))) return null;
  if (typeof m.analog !== "boolean" || (m.analog && !ADC_GPIOS.has(m.read as number))) return null;
  const bus = parseBus(m.bus);
  const pixels = parsePixels(m.pixels);
  const dht = parseDht(m.dht);
  const wire = parseWire(m.wire);
  if (bus === undefined || pixels === undefined || dht === undefined || wire === undefined) return null;
  if (m.input !== null && typeof m.input !== "string") return null;
  if (!Array.isArray(m.watch) || m.watch.length > GPIO_PINS.size || !m.watch.every((g) => typeof g === "number" && GPIO_PINS.has(g))) return null;
  return { ops, watch: m.watch as number[], wait, read: m.read as number | null, analog: m.analog, bus, pixels, dht, wire, input: m.input === null ? null : m.input.slice(0, MAX_LINE), out, mem: m.mem };
}

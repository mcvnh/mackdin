/** A thumb joystick on its module (KY-023): a potentiometer for each direction, and a button under the stick. */
import { parseSpice } from "../model/units";
import type { PartDef, Symbol } from "./types";

export const JOYSTICK = "joystick";
const PINS = ["GND", "+5V", "VRX", "VRY", "SW"];
const pinY = (k: number) => -40 + 20 * k;
const TOTAL = 10e3;
const MID = { x: 14, y: 0 };

/** Where the stick is, −1 to 1. */
const at = (v: string | undefined) => {
  const x = parseSpice(v ?? "0");
  return Number.isFinite(x) ? Math.max(-1, Math.min(1, x / 100)) : 0;
};

export function joystickSym(params: Record<string, string>): Symbol {
  const [x, y] = [MID.x + 12 * at(params.x), MID.y + 12 * at(params.y)];
  const down = params.pressed === "yes";
  return {
    paths: ["M-40 -50H50V50H-40Z", ...PINS.map((_, k) => `M-60 ${pinY(k)}H-40`), `M${MID.x - 27} ${MID.y}h4 M${MID.x + 23} ${MID.y}h4 M${MID.x} ${MID.y - 27}v4 M${MID.x} ${MID.y + 23}v4`],
    circles: [
      { cx: MID.x, cy: MID.y, r: 29 },
      { cx: Number(x.toFixed(1)), cy: Number(y.toFixed(1)), r: down ? 11 : 13 },
      ...(down ? [{ cx: Number(x.toFixed(1)), cy: Number(y.toFixed(1)), r: 6, fill: true }] : []),
    ],
    texts: PINS.map((t, k) => ({ x: -28, y: pinY(k) + 2, t, size: 5.5 })),
  };
}

export const joystick: PartDef = {
  type: JOYSTICK,
  title: "Joystick (KY-023)",
  category: "Switches",
  prefix: "R",
  keywords: ["joystick", "thumbstick", "ky-023", "ky023", "gamepad", "analog stick", "xy", "potentiometer", "robot", "esp32"],
  description:
    "A thumb stick: two 10 kΩ potentiometers, one for each direction, and a button under it. VRX and VRY give half the supply in the middle, less to the left and up, more to the right and down. Connect the pin marked +5V to 3V3 with an ESP32, whose inputs take 3.3 V at most. Pressing the stick connects SW to GND, and the module has no pull-up there: use Pin.PULL_UP. Move it with its sliders, and hold it on the canvas to press it. A real one is a few per cent off in the middle, so leave a dead zone in your program.",
  pins: PINS.map((name, k) => ({ name, x: -60, y: pinY(k) })),
  box: { x: -60, y: -50, w: 110, h: 100 },
  symbol: joystickSym({}),
  params: [
    { key: "x", label: "Left to right", default: "0", unit: "%", kind: "range", min: -100, max: 100 },
    { key: "y", label: "Up to down", default: "0", unit: "%", kind: "range", min: -100, max: 100 },
    { key: "pressed", label: "Stick", default: "no", kind: "select", options: [{ value: "no", label: "Released" }, { value: "yes", label: "Pressed (held)" }] },
  ],
  summary: () => "",
  sparePins: ["VRX", "VRY", "SW"],
  press: { pressed: "yes" },
  spice: (i, n, c) => {
    const s = c.name("R");
    const [g, vcc, vrx, vry, sw] = n;
    const pot = (k: string, out: string, v: string | undefined) => {
      const low = Math.min(TOTAL - 1, Math.max(1, (TOTAL * (1 + at(v))) / 2));
      return [`${s}_${k}a ${vcc} ${out} ${TOTAL - low}`, `${s}_${k}b ${out} ${g} ${low}`];
    };
    return [...pot("x", vrx, i.params.x), ...pot("y", vry, i.params.y), `${s}_sw ${sw} ${g} ${i.params.pressed === "yes" ? "0.1" : "1G"}`];
  },
};

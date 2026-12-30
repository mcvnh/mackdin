/**
 * A rotary encoder on its module (KY-040): two contacts to GND that close and open once for each click of the
 * knob, one a quarter of the way before the other, and a push button under the knob. Its position is a level
 * to set, but the shaft goes there click by click, so a program sees every pulse on the way.
 */
import { parseSpice } from "../model/units";
import type { PartDef, Symbol } from "./types";

export const ENCODER = "encoder";
const PINS = ["CLK", "DT", "SW", "+", "GND"];
/** Clicks in one turn. */
const CLICKS = 20;
/** How quickly the knob is turned (clicks/s). */
const SPEED = 40;
/** Longest step in time that misses none of its pulses, which last 10 ms (s). */
export const ENCODER_STEP = 2e-3;
/** The module's pull-ups (Ω). */
const PULL = "10k";
const R_ON = 0.1;
const pinY = (k: number) => -40 + 20 * k;
const KNOB = { x: 12, y: 0, r: 26 };

const position = (v: Record<string, string>) => {
  const x = Math.round(parseSpice(v.pos ?? "0"));
  return Number.isFinite(x) ? x : 0;
};

export function encoderSym(params: Record<string, string>): Symbol {
  const a = (position(params) * 2 * Math.PI) / CLICKS;
  const tip = (r: number) => `${(KNOB.x + r * Math.sin(a)).toFixed(1)} ${(KNOB.y - r * Math.cos(a)).toFixed(1)}`;
  return {
    paths: ["M-40 -50H50V50H-40Z", ...PINS.map((_, k) => `M-60 ${pinY(k)}H-40`), `M${tip(12)}L${tip(23)}`],
    circles: [
      { cx: KNOB.x, cy: KNOB.y, r: KNOB.r },
      { cx: KNOB.x, cy: KNOB.y, r: params.pressed === "yes" ? 7 : 9, fill: params.pressed === "yes" },
    ],
    texts: PINS.map((t, k) => ({ x: -29, y: pinY(k) + 2, t, size: 5.5 })),
  };
}

export const encoder: PartDef = {
  type: ENCODER,
  title: "Rotary encoder (KY-040)",
  category: "Switches",
  prefix: "R",
  keywords: ["rotary encoder", "encoder", "ky-040", "ky040", "ec11", "knob", "quadrature", "menu", "volume", "esp32"],
  description:
    "A knob that turns without an end, in clicks. At each click CLK and DT go low and high again, one just before the other. Clockwise, CLK goes first, and the other way DT does. So when CLK falls, DT still high means clockwise. Connect + to 3V3, as it feeds the pull-ups of CLK and DT. Pressing the knob connects SW to GND, and SW has no pull-up on the module: use Pin.PULL_UP. Turn it with its slider, and hold it on the canvas to press it. It turns in Running mode and in transient runs. Real contacts bounce for a few milliseconds, and these don't.",
  pins: PINS.map((name, k) => ({ name, x: -60, y: pinY(k) })),
  box: { x: -60, y: -50, w: 110, h: 100 },
  symbol: encoderSym({}),
  params: [
    { key: "pos", label: "Position", default: "0", unit: "clicks", kind: "range", min: -50, max: 50, help: "clockwise is up. 20 clicks are a turn" },
    { key: "pressed", label: "Knob", default: "no", kind: "select", options: [{ value: "no", label: "Released" }, { value: "yes", label: "Pressed (held)" }] },
  ],
  summary: () => "",
  sparePins: ["SW", "+"],
  press: { pressed: "yes" },
  spice: (i, n, c) => {
    const s = c.name("R");
    const [clk, dt, sw, vcc, g] = n;
    const lines = [`${s} ${vcc} ${clk} ${PULL}`, `${s}_dt ${vcc} ${dt} ${PULL}`, `${s}_sw ${sw} ${g} ${i.params.pressed === "yes" ? R_ON : "1G"}`];
    // it rests between two pulses, where both contacts are open
    if (c.analysis !== "tran" || c.inside) return [...lines, `${s}_c1 ${clk} ${g} 1G`, `${s}_c2 ${dt} ${g} 1G`];
    const th = `${s}_th`;
    const pos = position(i.params);
    // closed for four tenths of a click, DT two tenths later than CLK
    c.model(`.model OC_ENCODER SW(Ron=${R_ON} Roff=1G Vt=${Math.cos(0.4 * Math.PI).toFixed(4)} Vh=0.05)`);
    c.model(`.ic v(${th})=${pos}`);
    const contact = (k: number, net: string, middle: number) => [`B${s}_a${k} ${s}_a${k} 0 V=cos(${(2 * Math.PI).toPrecision(9)}*(V(${th})-${middle}))`, `S${s}_${k} ${net} ${g} ${s}_a${k} 0 OC_ENCODER`];
    return [...lines, ...contact(1, clk, 0.4), ...contact(2, dt, 0.6), `C${s}_th ${th} 0 1`, `B${s}_th 0 ${th} I=${SPEED}*tanh(20*(${pos}-V(${th})))`];
  },
};

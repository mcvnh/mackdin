/**
 * A 74HC595: eight outputs behind three wires. Unlike the other logic parts it has its supply pins, since what goes
 * wrong with one is mostly there: 3.3 V signals into a chip at 5 V, and too much current for the whole chip.
 */
import type { PartDef } from "./types";

export const HC595 = "hc595";
/** SER, SRCLK, RCLK, SRCLR, OE, VCC, GND, QA to QH, QH' */
export const HC595_PADS = ["14", "11", "12", "10", "13", "16", "8", "15", "1", "2", "3", "4", "5", "6", "7", "9"];
export const HC595_VCC = 5;
export const HC595_GND = 6;
/** Most supply it is made for (V), and the least it works from here. */
export const HC595_MAX_V = 6;
export const HC595_OUT = 7;
/** The most current one output takes, and all of them together (A). */
export const HC595_PIN_A = 0.035;
export const HC595_ALL_A = 0.07;
const V_ON = 1.5;
/** An output's resistance (Ω): at 4.5 V and 6 mA it loses about 0.3 V. */
const R_OUT = 50;

/** Far enough apart for a resistor on each output, in a straight line. */
const outY = (k: number) => -120 + 30 * k;
const Q = ["QA", "QB", "QC", "QD", "QE", "QF", "QG", "QH", "QH'"];
const LEFT: [string, number][] = [["SER", -120], ["SRCLK", -90], ["RCLK", -60], ["SRCLR̅", 0], ["OE̅", 30]];

export const hc595: PartDef = {
  type: HC595,
  title: "Shift register (74HC595)",
  category: "Logic",
  prefix: "B",
  keywords: ["74hc595", "hc595", "595", "shift register", "serial", "parallel", "latch", "port expander", "shiftout", "output expander", "esp32", "register"],
  description:
    "Gives a microcontroller eight more outputs for three pins. On each rising edge of SRCLK it takes the bit on SER into QA's place and moves the others one along; a rising edge of RCLK then shows all eight at once on QA to QH. The first bit sent ends up at QH. Connect OE̅ to ground (high switches the outputs off) and SRCLR̅ to VCC (low clears it). QH' goes to SER of the next chip. It works from 2 to 6 V. An input is high above about half of VCC; the data sheet asks for 70%, so run it from the board's 3V3, not from 5V. All outputs together may take 70 mA. The real chip powers up with random outputs, this one with all of them low.",
  pins: [...LEFT.map(([name, y]) => ({ name, x: -40, y })), { name: "VCC", x: 0, y: -150 }, { name: "GND", x: 0, y: 150 }, ...Q.map((name, k) => ({ name, x: 40, y: outY(k) }))],
  box: { x: -40, y: -150, w: 80, h: 300 },
  symbol: {
    paths: ["M-28 -135H28V135H-28Z M0 -150V-135 M0 135V150", LEFT.map(([, y]) => `M-40 ${y}H-28`).join(" "), Q.map((_, k) => `M28 ${outY(k)}H40`).join(" "), "M-28 -95L-22 -90L-28 -85 M-28 -65L-22 -60L-28 -55"],
    texts: [
      ...LEFT.map(([t, y]) => ({ x: t.endsWith("CLK") ? -11 : -16, y: y + 2, t, size: 5 })),
      ...Q.map((t, k) => ({ x: 20, y: outY(k) + 2, t, size: 5 })),
      { x: 0, y: -127, t: "VCC", size: 5 },
      { x: 0, y: 132, t: "GND", size: 5 },
      { x: -8, y: 90, t: "74HC595", size: 6 },
    ],
  },
  params: [],
  sparePins: Q,
  summary: () => "",
  spice: (_i, n, c) => {
    const b = c.name("B");
    const [ser, sck, rck, clr, oe, vcc, gnd] = n;
    const out = n.slice(7);
    const hi = (net: string) => `(V(${net},${gnd}) > 0.5*V(${vcc},${gnd}))`;
    const on = `(V(${vcc},${gnd}) > ${V_ON})`;
    // each bit is kept on a 1 nF capacitor, which only takes current while it loads (see the flip-flops in library.ts)
    const latch = (name: string, when: string, value: string, reset: string) => [`${name} 0 ${name}d I=(${reset}) ? (-V(${name}d)) : ((${when}) ? (((${value}) ? 1 : 0)-V(${name}d)) : 0)`, `C${name} ${name}d 0 1n`, `R${name} ${name}d 0 1T`];
    const bit = (name: string) => `(V(${name}d) > 0.5)`;
    const cleared = `!${on} || !${hi(clr)}`;
    const lines: string[] = [];
    for (let k = 0; k < 8; k++) {
      lines.push(...latch(`${b}_m${k}`, `!${hi(sck)}`, k ? bit(`${b}_s${k - 1}`) : hi(ser), cleared));
      lines.push(...latch(`${b}_s${k}`, hi(sck), bit(`${b}_m${k}`), cleared));
      // clearing empties the shift register only: the outputs wait for RCLK
      lines.push(...latch(`${b}_n${k}`, `!${hi(rck)}`, bit(`${b}_s${k}`), `!${on}`));
      lines.push(...latch(`${b}_o${k}`, hi(rck), bit(`${b}_n${k}`), `!${on}`));
    }
    out.forEach((net, k) => {
      const v = bit(k < 8 ? `${b}_o${k}` : `${b}_s7`);
      const live = k < 8 ? `${on} && !${hi(oe)}` : on;
      // its current comes from VCC, or goes to GND
      lines.push(`${b}_u${k} ${vcc} ${net} I=(${live} && ${v}) ? V(${vcc},${net})/${R_OUT} : 0`, `${b}_d${k} ${net} ${gnd} I=(${live} && !${v}) ? V(${net},${gnd})/${R_OUT} : 0`, `R${b}_z${k} ${net} ${gnd} 100Meg`);
    });
    [ser, sck, rck, clr, oe].forEach((net, k) => lines.push(`R${b}_i${k} ${net} ${gnd} 1G`));
    return [...lines, `R${b}_v ${vcc} ${gnd} 1Meg`];
  },
};

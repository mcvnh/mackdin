/**
 * Chips of combinational logic: a 7-segment decoder, a 3-to-8 decoder, an adder, and an analog multiplexer.
 * Like the gates they have no supply pins, and levels that change smoothly, so the solver can follow them.
 */
import { parseSpice } from "../model/units";
import { hi, latch, sig } from "./logicSpice";
import type { PartDef, ParamDef } from "./types";

/** pins down each side of the chip, as [name, y]; an overline marks the ones that act when low */
type Side = [string, number][];

const VDD: ParamDef = { key: "vdd", label: "Logic high", default: "5", unit: "V" };

function chip(left: Side, right: Side, top: number, bottom: number, mark: string, markY = bottom - 8): Pick<PartDef, "pins" | "box" | "symbol"> {
  return {
    pins: [...left.map(([name, y]) => ({ name, x: -40, y })), ...right.map(([name, y]) => ({ name, x: 40, y }))],
    box: { x: -40, y: top, w: 80, h: bottom - top },
    symbol: {
      paths: [`M-25 ${top}H25V${bottom}H-25Z`, left.map(([, y]) => `M-40 ${y}H-25`).join(" "), right.map(([, y]) => `M25 ${y}H40`).join(" ")],
      texts: [
        ...left.map(([t, y]) => ({ x: -15, y: y + 2, t, size: 5 })),
        ...right.map(([t, y]) => ({ x: 15, y: y + 2, t, size: 5 })),
        { x: 0, y: markY, t: mark, size: 6 },
      ],
    },
  };
}

const vddOf = (params: Record<string, string>) => parseSpice(params.vdd) || 5;
/** an open input reads low, or high through a resistor inside the chip */
const pullDown = (name: string, net: string) => `R${name} ${net} 0 1G`;
const pullUp = (name: string, net: string, vdd: number) => [`V${name}h ${name}h 0 ${vdd}`, `R${name} ${net} ${name}h 1Meg`];
/** a node that holds `expr`, from 0 to 1 */
const level = (name: string, expr: string) => `${name} ${name} 0 V=${expr}`;
/** a 50 Ω output at vdd × `expr` */
const output = (name: string, net: string, vdd: number, expr: string) => [level(name, `${vdd}*(${expr})`), `R${name} ${name} ${net} 50`];
/** a node that holds the binary number on these levels (each from 0 to 1, lowest bit first) */
const number = (name: string, bits: string[]) => level(name, bits.map((x, b) => `${1 << b}*${x}`).join("+"));
/**
 * 1 while the number on a node is one of `list`, else 0. A lookup of one voltage: with a product of all the bits
 * for each number, ngspice spends most of a run on their derivatives.
 */
const isOneOf = (node: string, list: number[], max: number) => `pwl(V(${node}),${Array.from({ length: max + 1 }, (_, k) => [k - 0.3, k + 0.3].map((x) => `${x},${list.includes(k) ? 1 : 0}`)).flat().join(",")})`;

/* ----------------------------- CD4511 ----------------------------- */

export const CD4511 = "cd4511";
const LE = 6;
/** The segments of 0 to 9 as the CD4511 draws them: its 6 has no top bar and its 9 no bottom one. */
export const CD4511_DIGITS = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "cdefg", "abc", "abcdefg", "abcfg"];
/** With LE tied low or open the chip only decodes; otherwise it can hold a digit. */
export const holdsDigit = (nets: string[] | undefined, loose?: (net: string) => boolean) => !!nets && nets[LE] !== "0" && !loose?.(nets[LE]);

export const cd4511: PartDef = {
  type: CD4511,
  title: "7-segment decoder (CD4511)",
  category: "Logic",
  prefix: "B",
  keywords: ["4511", "cd4511", "hef4511", "74hc4511", "7447", "7448", "bcd", "seven segment", "7 segment", "display driver", "digit", "decoder"],
  description:
    "Shows a binary number from 0 to 9 on a 7-segment display with a common cathode. The number is on D C B A, and A is the 1s bit. Put a resistor in series with each segment. 10 to 15 leave the display dark. LT̅ low lights every segment as a test, and BL̅ low makes it dark; both may stay open. While LE is high the chip holds the digit it had; leave LE open or on ground to follow the inputs. As on the real chip, 6 has no top bar and 9 no bottom one.",
  ...chip(
    [["A", -60], ["B", -40], ["C", -20], ["D", 0], ["LT̅", 20], ["BL̅", 40], ["LE", 60]],
    [..."abcdefg"].map((s, k) => [s, -60 + 20 * k]),
    -70, 80, "4511",
  ),
  params: [VDD],
  sparePins: ["LT̅", "BL̅", "LE", ..."abcdefg"],
  spice: (i, n, c) => {
    const vdd = vddOf(i.params);
    const b = c.name("B");
    const lines: string[] = [];
    const held = holdsDigit(n, c.loose);
    const bits = [0, 1, 2, 3].map((k) => {
      lines.push(pullDown(`${b}_i${k}`, n[k]));
      if (!held) return sig(n[k], vdd);
      lines.push(...latch(`${b}_l${k}`, `!${hi(n[LE], vdd)}`, `${hi(n[k], vdd)} ? 1 : 0`));
      return `V(${b}_l${k}d)`;
    });
    lines.push(number(`${b}_n`, bits), ...pullUp(`${b}_lt`, n[4], vdd), ...pullUp(`${b}_bl`, n[5], vdd), pullDown(`${b}_le`, n[LE]));
    lines.push(level(`${b}_t`, sig(n[4], vdd)), level(`${b}_d`, sig(n[5], vdd)));
    [..."abcdefg"].forEach((s, k) => {
      const digits = CD4511_DIGITS.flatMap((d, j) => (d.includes(s) ? [j] : []));
      // the lamp test wins over blanking
      lines.push(...output(`${b}_s${s}`, n[7 + k], vdd, `1-V(${b}_t)*(1-V(${b}_d)*${isOneOf(`${b}_n`, digits, 15)})`));
    });
    return lines;
  },
};

/* ----------------------------- 74HC138 ----------------------------- */

const eight = (name: (k: number) => string): Side => Array.from({ length: 8 }, (_, k) => [name(k), -70 + 20 * k]);

export const hc138: PartDef = {
  type: "hc138",
  title: "3-to-8 decoder (74HC138)",
  category: "Logic",
  prefix: "B",
  keywords: ["74hc138", "hc138", "138", "decoder", "demultiplexer", "demux", "address decoder", "one of eight", "chip select"],
  description:
    "Pulls one of its eight outputs low: the one whose number is on C B A, where A is the 1s bit. The others stay high. Use it to select one of several chips, or one row of a display. It works only while E1̅ and E2̅ are low and E3 is high, which is also what they read when left open; otherwise every output is high. With the signal on E1̅ it is a demultiplexer: the chosen output follows the signal.",
  ...chip([["A", -70], ["B", -50], ["C", -30], ["E1̅", 10], ["E2̅", 30], ["E3", 50]], eight((k) => `Y${k}̅`), -80, 90, "74HC138"),
  params: [VDD],
  sparePins: ["E1̅", "E2̅", "E3", ...Array.from({ length: 8 }, (_, k) => `Y${k}̅`)],
  spice: (i, n, c) => {
    const vdd = vddOf(i.params);
    const b = c.name("B");
    return [
      ...[0, 1, 2].map((k) => pullDown(`${b}_i${k}`, n[k])),
      number(`${b}_n`, [0, 1, 2].map((k) => sig(n[k], vdd))),
      pullDown(`${b}_e1`, n[3]),
      pullDown(`${b}_e2`, n[4]),
      ...pullUp(`${b}_e3`, n[5], vdd),
      level(`${b}_en`, `(1-${sig(n[3], vdd)})*(1-${sig(n[4], vdd)})*${sig(n[5], vdd)}`),
      ...Array.from({ length: 8 }, (_, k) => output(`${b}_y${k}`, n[6 + k], vdd, `1-V(${b}_en)*${isOneOf(`${b}_n`, [k], 7)}`)).flat(),
    ];
  },
};

/* ----------------------------- CD4051 ----------------------------- */

export const cd4051: PartDef = {
  type: "cd4051",
  title: "Analog multiplexer (CD4051)",
  category: "Logic",
  prefix: "B",
  keywords: ["4051", "cd4051", "74hc4051", "multiplexer", "mux", "demultiplexer", "demux", "analog switch", "selector", "channel", "adc", "sensors"],
  description:
    "An electronic selector switch with eight positions. It joins COM to one of the channels CH0 to CH7: the one whose number is on C B A, where A is the 1s bit. The signal may be analog and go either way, so one analog input of a microcontroller can read eight sensors, or one output can feed eight places. The switch has some resistance, about 125 Ω at 5 V. INH high opens every channel; it may stay open. Keep signals between 0 V and the supply: a real chip's protection diodes conduct beyond that, which isn't simulated.",
  ...chip([["COM", -70], ["A", -10], ["B", 10], ["C", 30], ["INH", 70]], eight((k) => `CH${k}`), -80, 90, "4051"),
  params: [VDD, { key: "ron", label: "On resistance", default: "125", unit: "Ω" }],
  sparePins: ["INH", ...Array.from({ length: 8 }, (_, k) => `CH${k}`)],
  spice: (i, n, c) => {
    const vdd = vddOf(i.params);
    const ron = Math.max(parseSpice(i.params.ron) || 125, 1e-3);
    const b = c.name("B");
    return [
      pullDown(`${b}_com`, n[0]),
      ...[0, 1, 2].map((k) => pullDown(`${b}_i${k}`, n[1 + k])),
      number(`${b}_n`, [0, 1, 2].map((k) => sig(n[1 + k], vdd))),
      pullDown(`${b}_inh`, n[4]),
      level(`${b}_on`, `1-${sig(n[4], vdd)}`),
      ...Array.from({ length: 8 }, (_, k) => [
        `${b}_ch${k} ${n[5 + k]} ${n[0]} I=V(${b}_on)*${isOneOf(`${b}_n`, [k], 7)}*(V(${n[5 + k]})-V(${n[0]}))/${ron}`,
        pullDown(`${b}_ch${k}`, n[5 + k]),
      ]).flat(),
    ];
  },
};

/* ----------------------------- 74HC283 ----------------------------- */

const four = (l: string, top: number, step = 20): Side => [0, 1, 2, 3].map((k) => [`${l}${k}`, top + step * k]);

export const hc283: PartDef = {
  type: "hc283",
  title: "4-bit adder (74HC283)",
  category: "Logic",
  prefix: "B",
  keywords: ["74hc283", "hc283", "283", "cd4008", "adder", "full adder", "half adder", "sum", "carry", "arithmetic", "alu", "subtract"],
  description:
    "Adds two binary numbers from 0 to 15. A3 A2 A1 A0 is the first and B3 B2 B1 B0 the second; A0 and B0 are the 1s bits. S3 S2 S1 S0 is the sum, and COUT is 1 when it is 16 or more. CIN adds one more: connect it to COUT of another adder for longer numbers. To subtract B, invert its four bits and set CIN to 1. Open inputs read 0.",
  ...chip([...four("A", -80), ...four("B", 10), ["CIN", 90]], [...four("S", -80), ["COUT", 90]], -90, 100, "74HC283", 30),
  params: [VDD],
  sparePins: [..."0123"].flatMap((k) => [`A${k}`, `B${k}`, `S${k}`]).concat("CIN", "COUT"),
  spice: (i, n, c) => {
    const vdd = vddOf(i.params);
    const b = c.name("B");
    const lines = n.slice(0, 9).flatMap((net, k) => [pullDown(`${b}_i${k}`, net), level(`${b}_i${k}`, sig(net, vdd))]);
    let carry = `V(${b}_i8)`;
    for (let k = 0; k < 4; k++) {
      const [x, y] = [`V(${b}_i${k})`, `V(${b}_i${4 + k})`];
      lines.push(level(`${b}_x${k}`, `${x}+${y}-2*${x}*${y}`));
      const half = `V(${b}_x${k})`;
      lines.push(...output(`${b}_s${k}`, n[9 + k], vdd, `${half}+${carry}-2*${half}*${carry}`));
      lines.push(level(`${b}_c${k}`, `${x}*${y}+${carry}*${half}`));
      carry = `V(${b}_c${k})`;
    }
    return [...lines, ...output(`${b}_co`, n[13], vdd, carry)];
  },
};

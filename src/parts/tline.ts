/** A cable or a pair of tracks long enough for a signal to take time through it: an ideal transmission line. */
import { eng, parseSpice, spiceValue as sv } from "../model/units";
import type { PartDef } from "./types";

export const TLINE = "tline";

export const tline: PartDef = {
  type: TLINE,
  title: "Transmission line",
  category: "Passive",
  prefix: "T",
  keywords: ["cable", "coax", "coaxial", "tline", "impedance", "reflection", "termination", "delay line", "50 ohm", "75 ohm", "twisted pair", "microstrip", "trace"],
  description:
    "A cable without losses, such as a coax, or a long track on a board. A signal comes out at the other end after the delay. While it travels, the source sees only the line's own impedance Z0. If the load at the far end isn't equal to Z0, part of the signal comes back as a reflection: all of it from an open end, and all of it upside down from a short. A+ and B+ are the two ends of the core, A− and B− those of the screen. For a DC operating point it is a plain connection from A+ to B+. In a transient run, use a max step of a tenth of the delay or less.",
  pins: [
    { name: "A+", x: -30, y: -10 },
    { name: "A−", x: -30, y: 10 },
    { name: "B+", x: 30, y: -10 },
    { name: "B−", x: 30, y: 10 },
  ],
  box: { x: -30, y: -14, w: 60, h: 28 },
  symbol: {
    paths: ["M-30 -10H-20 V0H-15 M30 -10H20V0 M-30 10H-14V7 M30 10H12V7", "M-15 -7H15 A3.5 7 0 0 1 15 7H-15 A3.5 7 0 0 1 -15 -7 A3.5 7 0 0 1 -15 7 M18.5 0H20"],
  },
  params: [
    { key: "Z0", label: "Impedance (Z0)", default: "50", unit: "Ω", help: "coax: 50 or 75. Twisted pair: about 100" },
    { key: "Td", label: "Delay", default: "50n", unit: "s", help: "about 5 ns for each metre of coax" },
  ],
  summary: (v) => `${eng(parseSpice(v.Z0 ?? ""), "Ω", 3)} ${eng(parseSpice(v.Td ?? ""), "s", 3)}`,
  spice: (i, n, c) => {
    const t = c.name("T");
    for (const [key, label] of [["Z0", "impedance"], ["Td", "delay"]]) {
      const v = parseSpice(i.params[key] ?? "");
      if (Number.isFinite(v) && v <= 0) c.error(`${i.name}'s ${label} must be more than 0.`);
    }
    return [
      `V${t}_i ${n[0]} ${t}_a 0`,
      `${t} ${t}_a ${n[1]} ${n[2]} ${n[3]} Z0=${sv(i.params.Z0, "Ω")} TD=${sv(i.params.Td, "s")}`,
      // the screen is one piece of metal: this gives an end that is wired only to its load a voltage to ground
      `R${t}_g ${n[1]} ${n[3]} 1G`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_i)` }),
};

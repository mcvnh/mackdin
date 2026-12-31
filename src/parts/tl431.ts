/**
 * A TL431 shunt reference: it draws as much current from cathode to anode as it takes to hold REF at
 * 2.5 V above the anode, through whatever divider the user puts there.
 */
import { spiceValue as sv } from "../model/units";
import { REG_DIODE, regPass } from "./regulator";
import type { PartDef } from "./types";

export const TL431 = "tl431";
/** K, A, REF */
export const TL431_PINS = { k: 0, a: 1, ref: 2 };
/** The most it takes: cathode to anode (V), and cathode current (A). */
export const TL431_MAX_V = 36;
export const TL431_MAX_A = 0.1;
/** Amperes for each volt at REF: a dynamic impedance of 0.2 Ω with REF on the cathode. */
const GM = 5;
/** It can't pull its cathode below this (V). */
const V_LOW = "2";
const I_LIMIT = "0.15";

export const tl431: PartDef = {
  type: TL431,
  title: "Adjustable reference (TL431)",
  category: "ICs",
  prefix: "B",
  keywords: ["tl431", "431", "shunt regulator", "voltage reference", "programmable zener", "adjustable zener", "precision", "power supply", "feedback"],
  description:
    "A Zener whose voltage you set with two resistors, and far more exact than one. It draws current through its cathode K until REF is 2.495 V above its anode A. With R1 from K to REF and R2 from REF to A, the cathode is held at 2.495 V × (1 + R1/R2). With REF on K it is a 2.5 V reference. Feed the cathode through a resistor, from a higher voltage, that leaves it at least 1 mA and at most 100 mA. As a comparator, it switches when REF passes 2.5 V, and pulls K down to about 2 V, not to 0. A real one can oscillate with certain capacitors from K to A (see its data sheet), and this one doesn't.",
  pins: [
    { name: "K", x: 0, y: -30 },
    { name: "A", x: 0, y: 30 },
    { name: "REF", x: -30, y: 0 },
  ],
  box: { x: -30, y: -30, w: 44, h: 60 },
  symbol: { paths: ["M0 -30V-9 M0 9V30 M-30 0H-6", "M-13 -5V-9H13V-13"], fills: ["M0 -9L-11 9H11Z"] },
  params: [{ key: "vref", label: "Reference voltage", default: "2.495", unit: "V", help: "2.44 to 2.55 V for a standard one, ±1 % for an A type and ±0.5 % for a B type" }],
  summary: () => "TL431",
  spice: (i, n, c) => {
    const b = c.name("B");
    const [k, a, ref] = n;
    c.model(REG_DIODE);
    c.model(".model OC_TLR D(Is=10f N=1 Rs=1)");
    return [
      // a regulator's pass element from K to A, which conducts more the higher REF is, not the lower
      // (its gain is low, so its stabilising zero can sit lower too: it settles with any capacitor on it)
      ...regPass(b, k, a, ref, `-(${sv(i.params.vref?.trim() || "2.495", "V")})`, V_LOW, I_LIMIT, GM, false, "80m"),
      // the wrong way round, a real one conducts like a diode
      `D${b}_r ${a} ${k} OC_TLR`,
      `I${b}_r ${ref} ${a} 2u`,
      `R${b}_r ${ref} ${a} 10Meg`,
      `R${b}_k ${k} ${a} 10Meg`,
    ];
  },
};

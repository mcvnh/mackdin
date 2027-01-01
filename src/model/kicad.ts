import { csvText } from "./csv";
import { BOARD_PADS, ESP32 } from "../parts/esp32";
import { BME, INA, LCD, LM75, MPU, OLED, RTC } from "../parts/i2c";
import { centreTapModel, CT } from "../parts/centreTap";
import { getDef, transformerModel } from "../parts/library";
import { POWER_MOS } from "../parts/models";
import { HC595, HC595_PADS } from "../parts/shiftRegister";
import { componentOf } from "../parts/user";
import { extractNets } from "./nets";
import { THETA_JA, T_AIR, T_JUNCTION, resistorRating } from "./power";
import type { Circuit, PartInstance } from "./types";
import { eng, parseSpice } from "./units";

/**
 * A KiCad netlist (the S-expression .net format, version "E") for laying the circuit out as a
 * printed circuit board: open it in KiCad's PCB Editor with File → Import → Netlist.
 *
 * Parts with a standard physical pinout get a footprint from KiCad's stock libraries, with pads
 * numbered as that package wires them. Things that live off the board (supplies, batteries,
 * switches, lamps, motors, mains) become pin headers or screw terminals. Parts whose pinout differs
 * from maker to maker also become headers, with a warning to pick the real footprint. Meters,
 * probes and ideal blocks have no physical part: they are left out (a series meter is replaced by
 * a plain connection). Components the user made are flattened into their inside parts.
 */

export interface KicadResult {
  text: string;
  /** parts placed on the board */
  parts: number;
  nets: number;
  /** things the user should check or fix, each naming the parts it is about */
  warnings: string[];
  /** parts left out because they only measure (no warning: nothing is lost) */
  omitted: string[];
  /** every placed part with its footprint, for a check before download */
  table: BomRow[];
}

export interface BomRow {
  ref: string;
  value: string;
  footprint: string;
  mpn: string;
  /** what to buy beyond the value: "1%", "25 V", "1 W" ("" when it doesn't matter) */
  tolerance?: string;
  voltage?: string;
  power?: string;
}

/**
 * What the simulation found a part has to take, for picking a big enough package: its average
 * power, RMS current and highest voltage (from the transient run once settled, or the operating point).
 */
export interface PartStress {
  pAvg?: number;
  /** RMS current: what an inductor's wire has to carry */
  iRms?: number;
  vMax?: number;
  /** the current at each pin, in pin order, where it was measured (A) */
  pins?: number[];
  /** a bridge rectifier's average output current: what it is rated for (A) */
  iOut?: number;
}

/** Axial resistors by power (DIN 0207 is ¼ W, 0309 ½ W, 0411 1 W, 0617 2 W, 0918 3 W). */
const R_AXIAL: [number, string, string][] = [
  [0.25, "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal", "0.25 W"],
  [0.5, "Resistor_THT:R_Axial_DIN0309_L9.0mm_D3.2mm_P12.70mm_Horizontal", "0.5 W"],
  [1, "Resistor_THT:R_Axial_DIN0411_L9.9mm_D3.6mm_P12.70mm_Horizontal", "1 W"],
  [2, "Resistor_THT:R_Axial_DIN0617_L17.0mm_D6.0mm_P20.32mm_Horizontal", "2 W"],
  [3, "Resistor_THT:R_Axial_DIN0918_L18.0mm_D9.0mm_P22.86mm_Horizontal", "3 W"],
  [5, "Resistor_THT:R_Axial_Power_L20.0mm_W6.4mm_P25.40mm", "5 W"],
];

/** The most power the standard axial footprints are made for (W). */
export const R_MAX = R_AXIAL[R_AXIAL.length - 1][0];

/** The power an axial resistor footprint is made for (W), if it is one of these. */
export const axialWatts = (fp: string) => R_AXIAL.find(([, f]) => f === fp)?.[0];

/**
 * The resistor to use for a dissipation and the rating it was given: twice the power, so it runs
 * cool, and never less than the rating. Above the biggest footprint there is only the rating to go by.
 */
export function resistorFor(pAvg = 0, rated = 0): { fp: string; rating: string; need: number } {
  const twice = 2 * pAvg;
  // the ¼ W every resistor starts with asks for nothing
  const need = Math.max(twice, rated > R_AXIAL[0][0] ? rated : 0);
  const row = R_AXIAL.find(([w]) => need <= w);
  if (row) return { fp: row[1], rating: row[2], need };
  return { fp: R_AXIAL[R_AXIAL.length - 1][1], rating: rated >= twice ? eng(rated, "W") : `≥ ${Math.ceil(twice)} W`, need };
}

/** The bridge rectifiers placed, with their rated average output current (A). DB101–DB107: Diodes Inc. DS21211. KBL005–KBL10: 4 A by the listings of Vishay's 88655. */
const BRIDGES = {
  DB104: { fp: "Diode_THT:Diode_Bridge_DIP-4_W7.62mm_P5.08mm", max: 1 },
  KBL04: { fp: "Diode_THT:Diode_Bridge_Vishay_KBL", max: 4 },
};
type Bridge = keyof typeof BRIDGES;
/** Into a reservoir capacitor, which nearly every bridge feeds, their current counts 20 % less (DS21211; the same is taken for the KBL). */
const bridgeTakes = (b: Bridge, iOut: number) => iOut <= 0.8 * BRIDGES[b].max;

/** What is wrong with a bridge in this footprint at this average output current, or null. For after its name. */
export function bridgeOver(fp: string, iOut: number | undefined): string | null {
  const b = (Object.keys(BRIDGES) as Bridge[]).find((k) => BRIDGES[k].fp === fp);
  if (!b || iOut === undefined || bridgeTakes(b, iOut)) return null;
  const next = b === "DB104" && bridgeTakes("KBL04", iOut) ? "a KBL04" : "a bigger bridge, on a heatsink";
  return `puts out ${eng(iOut, "A")} on average, too much for a ${b}: it is rated for ${BRIDGES[b].max} A, and 20 % less into a reservoir capacitor. Use ${next}, and choose its footprint under PCB in its properties`;
}

/**
 * A radial electrolytic's can grows with C × V (its stored charge): roughly 5 mm up to 1000 µF·V,
 * 10 mm around 1000 µF 25 V, 18 mm for 4700 µF 50 V. Above that they are made as snap-ins, with
 * thick pins 10 mm apart. High-voltage foil holds less: those cans are bigger for the same C × V.
 */
export function electrolyticFp(c: number, v: number): string {
  const cv = c * 1e6 * v * (v >= 160 ? 4 : v >= 100 ? 2 : 1);
  const sizes: [number, string][] = [
    [1000, "D5.0mm_P2.00mm"],
    [4000, "D6.3mm_P2.50mm"],
    [12000, "D8.0mm_P3.50mm"],
    [30000, "D10.0mm_P5.00mm"],
    [60000, "D12.5mm_P5.00mm"],
    [150000, "D16.0mm_P7.50mm"],
    [350000, "D18.0mm_P7.50mm"],
    [450000, "D22.0mm_P10.00mm_SnapIn"],
    [700000, "D25.0mm_P10.00mm_SnapIn"],
    [1100000, "D30.0mm_P10.00mm_SnapIn"],
    [Infinity, "D35.0mm_P10.00mm_SnapIn"],
  ];
  return `Capacitor_THT:CP_Radial_${sizes.find(([m]) => cv <= m)![1]}`;
}

/** Above this (F) a capacitor isn't a small ceramic any more, but a can. */
const C_CERAMIC = 10e-6;

/** The can of a big capacitor drawn without polarity, sized as an electrolytic, and the voltage to buy it for: 1.5× what it sees. */
function bigCapacitor(c: number, vMax = 0): { fp: string; volts: number } {
  const volts = [25, 35, 50, 63, 100, 160, 250, 400, 450].find((r) => r >= 1.5 * Math.abs(vMax)) ?? 450;
  const d = Number(/_D([\d.]+)mm/.exec(electrolyticFp(c, volts))![1]);
  const cans: [number, string][] = [
    [5, "D5.0mm_H11.0mm_P2.00mm"],
    [6.3, "D6.3mm_H11.0mm_P2.50mm"],
    [8, "D8.0mm_H11.5mm_P3.50mm"],
    [10, "D10.0mm_H16.0mm_P5.00mm"],
    [12.5, "D12.5mm_H20.0mm_P5.00mm"],
    [16, "D16.0mm_H25.0mm_P7.50mm"],
    [Infinity, "D18.0mm_H35.5mm_P7.50mm"],
  ];
  return { fp: `Capacitor_THT:C_Radial_${cans.find(([m]) => d <= m)![1]}`, volts };
}

/**
 * A crystal's can by its frequency: watch crystals are thin cylinders, those of a few MHz a tall
 * HC-49/U, faster ones the low HC-49/US.
 */
const crystalFp = (f: number) => `Crystal:Crystal_${f > 0 && f < 200e3 ? "C26-LF_D2.1mm_L6.5mm" : f > 0 && f < 3.5e6 ? "HC49-U" : "HC49-4H"}_Vertical`;

/**
 * An inductor by the current its wire carries: a resistor-sized axial choke up to about 0.3 A, a
 * radial drum up to 1 A, a bigger one up to 3 A, then a toroid. A first pick to size the board by:
 * the inductance and the maker decide the rest.
 */
export function inductorFor(i: number | undefined): { tht: string; smd: string; small: boolean } {
  const sizes: [number, string, string][] = [
    [0.3, "Inductor_THT:L_Axial_L5.3mm_D2.2mm_P10.16mm_Horizontal_Vishay_IM-1", "Inductor_SMD:L_1206_3216Metric"],
    [1, "Inductor_THT:L_Radial_D10.0mm_P5.00mm_Fastron_07P", "Inductor_SMD:L_Bourns-SRN6028"],
    [3, "Inductor_THT:L_Radial_D12.0mm_P5.00mm_Fastron_11P", "Inductor_SMD:L_12x12mm_H8mm"],
    [Infinity, "Inductor_THT:L_Toroid_Horizontal_D21.8mm_P19.10mm_Bourns_2100", "Inductor_SMD:L_Bourns_SRP1770TA_16.9x16.9mm"],
  ];
  const [max, tht, smd] = sizes.find(([m]) => (i ?? 0) <= m)!;
  return { tht, smd, small: max === 0.3 };
}

/** A ceramic's voltage rating to buy: the next standard one above 1.5× what it sees, at least 50 V. */
export function ceramicVoltage(vMax: number | undefined): number {
  const need = 1.5 * Math.abs(vMax ?? 0);
  return [50, 100, 250, 500, 1000, 2000].find((r) => r >= need) ?? 3000;
}

/**
 * The heatsink a part needs to keep its junction at 125 °C in 40 °C air, from θ(j-a) = ΔT / P:
 * without one a TO-220 runs at about 62 °C/W, so above ≈1.4 W it needs help. Returns the heatsink's
 * θ (°C/W) after the package's own junction-to-case and the pad, or null when none is needed.
 */
export function heatsinkFor(pkg: string, p: number): { thetaSa: number } | null {
  const jc = ({ "TO-220": 5, "TO-92": 80, "SOT-223": 15, "DIP-8": 40 } as Record<string, number>)[pkg];
  if (!jc || !(p > 0)) return null;
  const budget = (T_JUNCTION - T_AIR) / p;
  if (budget >= THETA_JA[pkg]) return null;
  return { thetaSa: budget - jc - 0.5 };
}

/** Parameter keys a part carries for the board (not used by the simulation). */
export const PCB_FP = "pcb_fp";
export const PCB_MPN = "mpn";

export type Mount = "tht" | "smd";

const SOT23 = "Package_TO_SOT_SMD:SOT-23";
const SOT23_5 = "Package_TO_SOT_SMD:SOT-23-5";
const SOIC8 = "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm";
const SOIC14 = "Package_SO:SOIC-14_3.9x8.7mm_P1.27mm";
const MSOP8 = "Package_SO:MSOP-8_3x3mm_P0.65mm";
const DIP8 = "Package_DIP:DIP-8_W7.62mm";
const DIP14 = "Package_DIP:DIP-14_W7.62mm";

/**
 * The surface-mount version of a through-hole footprint, with the pad order it needs: SOT-23 is
 * B-E-C (pad 1 base) for a BJT and G-S-D for a MOSFET, unlike TO-92.
 */
function smdOf(type: string, spec: Spec): Spec | null {
  const fp = spec.fp;
  switch (type) {
    case "resistor": {
      // chip resistors by power, with the same 2× margin: 0805 ⅛ W, 1206 ¼ W, 2010 ¾ W, 2512 1 W
      const need = spec.pNeed ?? 0;
      const chip = ([[0.125, "0805_2012Metric", "0.125 W"], [0.25, "1206_3216Metric", "0.25 W"], [0.75, "2010_5025Metric", "0.75 W"], [1, "2512_6332Metric", "1 W"]] as const).find(([w]) => need <= w);
      return chip ? { ...spec, fp: `Resistor_SMD:R_${chip[1]}`, power: chip[2] } : null;
    }
    case "capacitor":
      return { ...spec, fp: spec.smdFp ?? "Capacitor_SMD:C_0805_2012Metric" };
    case "electrolytic":
      return { ...spec, fp: "Capacitor_SMD:CP_Elec_5x5.4" };
    case "inductor":
      return { ...spec, fp: spec.smdFp ?? "Inductor_SMD:L_1206_3216Metric" };
    case "led":
      return { ...spec, fp: "LED_SMD:LED_0805_2012Metric" };
    case "photodiode":
      return null;
    case "npn":
    case "pnp":
      // pins C, B, E -> SOT-23 pads 3, 1, 2
      return { ...spec, fp: SOT23, pads: ["3", "1", "2"] };
    case "nmos":
    case "pmos":
      // pins D, G, S -> SOT-23 pads 3, 1, 2; a TO-220 power MOSFET has no SOT-23 version
      return fp === TO220 ? null : { ...spec, fp: SOT23, pads: ["3", "1", "2"] };
  }
  if (fp === DO35) return { ...spec, fp: "Diode_SMD:D_SOD-123" };
  if (fp === DO41) return { ...spec, fp: "Diode_SMD:D_SMA" };
  if (fp === DIP8) return { ...spec, fp: SOIC8 };
  return null;
}

/** Footprints offered in the Inspector: the usual sizes, THT and SMD. */
export const FOOTPRINT_PRESETS: Record<string, string[]> = {
  resistor: ["Resistor_SMD:R_0402_1005Metric", "Resistor_SMD:R_0603_1608Metric", "Resistor_SMD:R_0805_2012Metric", "Resistor_SMD:R_1206_3216Metric", "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal"],
  capacitor: ["Capacitor_SMD:C_0402_1005Metric", "Capacitor_SMD:C_0603_1608Metric", "Capacitor_SMD:C_0805_2012Metric", "Capacitor_SMD:C_1206_3216Metric", "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm"],
  electrolytic: ["Capacitor_SMD:CP_Elec_4x5.4", "Capacitor_SMD:CP_Elec_5x5.4", "Capacitor_SMD:CP_Elec_6.3x5.4", "Capacitor_THT:CP_Radial_D5.0mm_P2.00mm", "Capacitor_THT:CP_Radial_D8.0mm_P3.50mm"],
  led: ["LED_SMD:LED_0603_1608Metric", "LED_SMD:LED_0805_2012Metric", "LED_THT:LED_D3.0mm", "LED_THT:LED_D5.0mm"],
  diode: ["Diode_SMD:D_SOD-123", "Diode_SMD:D_SOD-323", "Diode_SMD:D_SMA", "Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal", "Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal"],
  npn: [SOT23, "Package_TO_SOT_THT:TO-92_Inline", "Package_TO_SOT_THT:TO-220-3_Vertical"],
  nmos: [SOT23, "Package_TO_SOT_THT:TO-92_Inline", "Package_TO_SOT_THT:TO-220-3_Vertical"],
  opamp_ic: [SOIC8, MSOP8, DIP8],
};
FOOTPRINT_PRESETS.bridge = [BRIDGES.DB104.fp, BRIDGES.KBL04.fp];
FOOTPRINT_PRESETS.pnp = FOOTPRINT_PRESETS.npn;
FOOTPRINT_PRESETS.pmos = FOOTPRINT_PRESETS.nmos;
FOOTPRINT_PRESETS.schottky = FOOTPRINT_PRESETS.zener = FOOTPRINT_PRESETS.diode;
FOOTPRINT_PRESETS.ne555 = FOOTPRINT_PRESETS.comparator = FOOTPRINT_PRESETS.opamp_ic;

/** The footprints to offer for a part: an op-amp only gets packages its model is made in. */
export function presetsFor(inst: PartInstance): string[] {
  // a power MOSFET is only made in its own package
  const mos = POWER_MOS[inst.params.model ?? ""];
  if (mos && (inst.type === "nmos" || inst.type === "pmos")) return [mos.pkg === "SOT-23" ? SOT23 : TO220];
  if (inst.type !== "opamp_ic") return FOOTPRINT_PRESETS[inst.type] ?? [];
  const own = opampPackages(inst.params.model).map((k) => k.fp);
  return own.includes(DIP8) ? FOOTPRINT_PRESETS.opamp_ic : own;
}

/** One way an op-amp model is packaged: its amplifiers' −, +, out pads, then the supply pads. */
interface OpampPackage {
  fp: string;
  smd: boolean;
  units: [string, string, string][];
  vp: string;
  vn: string;
}

const SINGLE8 = { units: [["2", "3", "6"]], vp: "7", vn: "4" } satisfies Partial<OpampPackage>;
const DUAL8 = { units: [["2", "3", "1"], ["6", "5", "7"]], vp: "8", vn: "4" } satisfies Partial<OpampPackage>;
const QUAD14 = { units: [["2", "3", "1"], ["6", "5", "7"], ["9", "10", "8"], ["13", "12", "14"]], vp: "4", vn: "11" } satisfies Partial<OpampPackage>;
const SINGLE5 = { units: [["4", "3", "1"]], vp: "5", vn: "2" } satisfies Partial<OpampPackage>;

/**
 * The packages each op-amp model is made in, from the makers' datasheets, preferred one first for
 * each mounting style. Models not listed are 8-pin duals (LM358, TL072, MCP6002, NE5532, OPA2134).
 */
const OPAMP_PACKAGES: Record<string, OpampPackage[]> = {
  LM741: [{ fp: DIP8, smd: false, ...SINGLE8 }, { fp: SOIC8, smd: true, ...SINGLE8 }],
  LM324: [{ fp: DIP14, smd: false, ...QUAD14 }, { fp: SOIC14, smd: true, ...QUAD14 }],
  LMV358: [{ fp: SOIC8, smd: true, ...DUAL8 }, { fp: MSOP8, smd: true, ...DUAL8 }],
  OPA333: [{ fp: SOIC8, smd: true, ...SINGLE8 }, { fp: SOT23_5, smd: true, ...SINGLE5 }],
  OPA356: [{ fp: SOIC8, smd: true, ...SINGLE8 }, { fp: SOT23_5, smd: true, ...SINGLE5 }],
  AD8605: [{ fp: SOT23_5, smd: true, ...SINGLE5 }],
};
const DUAL_PACKAGES: OpampPackage[] = [{ fp: DIP8, smd: false, ...DUAL8 }, { fp: SOIC8, smd: true, ...DUAL8 }];
const opampPackages = (model: string | undefined) => OPAMP_PACKAGES[model ?? ""] ?? DUAL_PACKAGES;

/** KiCad has no AD8605 symbol; the AD8603 is its low-power sibling with the same pins. */
const OPAMP_SYMBOLS: Record<string, string> = { LM741: "LM741", LM324: "LM324", LMV358: "LMV358", OPA333: "OPA333xxD", OPA356: "OPA356xxD", AD8605: "AD8603" };

function opampSpec(model: string, own: string | undefined, mount: Mount): Spec {
  const packs = opampPackages(model);
  const pack = packs.find((k) => k.fp === own) ?? packs.find((k) => k.smd === (mount === "smd")) ?? packs[0];
  const known = !own || pack.fp === own;
  return {
    fp: own || pack.fp,
    sym: `Amplifier_Operational:${OPAMP_SYMBOLS[model] ?? "LM358"}`,
    // MackDin pins: −, +, out, V+, V−
    pads: [...pack.units[0], pack.vp, pack.vn],
    units: known ? pack.units : undefined,
    value: model,
    warn: !known ? W_CUSTOM_FP : !own && mount === "tht" && pack.smd ? W_SMD_ONLY : undefined,
  };
}

export const W_SMD_ONLY = "Only made in surface-mount packages: placed as one on this through-hole board";
export const W_CUSTOM_FP = "Footprint chosen by hand: check its pad numbers match the pins";

/**
 * The footprint a part gets on the board: its own choice (the Inspector's PCB footprint), else the
 * board-wide THT/SMD default. Null for parts that aren't placed (meters, ideal blocks).
 */
export function footprintOf(inst: PartInstance, mount: Mount = "tht", st?: PartStress): Spec | null {
  const def = getDef(inst.type);
  const rule = ruleFor(inst, def.pins.length, st);
  if (typeof rule === "string") return null;
  return resolveSpec(inst, rule, mount);
}

function resolveSpec(inst: PartInstance, rule: Spec, mount: Mount): Spec {
  let smd = smdOf(inst.type, rule);
  // a part only made as SMD belongs on an SMD board: no warning there
  if (smd && rule.warn === W_SMD_ONLY) smd = { ...smd, warn: undefined };
  const own = inst.params[PCB_FP]?.trim();
  if (inst.type === "opamp_ic") return opampSpec(rule.value!, own, mount);
  if (own) {
    if (own === rule.fp) return rule;
    if (smd && own === smd.fp) return smd;
    // a preset of the same package family as the default keeps its pad order
    const sot = own === SOT23 && smd ? smd : null;
    return sot ?? { ...rule, fp: own, warn: rule.pads ? W_CUSTOM_FP : rule.warn };
  }
  return mount === "smd" && smd ? smd : rule;
}

export interface Spec {
  /** the surface-mount footprint, where it depends on more than the type */
  smdFp?: string;
  /** the power a resistor must be rated for: twice what it dissipates, or its own rating */
  pNeed?: number;
  /** BOM columns: what to buy beyond the value */
  tolerance?: string;
  voltage?: string;
  power?: string;
  fp: string;
  /** KiCad library symbol, for the libsource field */
  sym: string;
  /** footprint pad number for each MackDin pin, in pin order (default "1", "2", …) */
  pads?: string[];
  /** the −, +, out pads of each amplifier in the package, when several parts can share it */
  units?: [string, string, string][];
  value?: string;
  /** a warning this part adds (grouped by text) */
  warn?: string;
  /** more of them, true of whatever footprint it gets */
  notes?: string[];
}

const HDR = (n: number) => `Connector_PinHeader_2.54mm:PinHeader_1x${String(n).padStart(2, "0")}_P2.54mm_Vertical`;
const TERM = (n: number) => `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-${n}_1x${String(n).padStart(2, "0")}_P5.00mm_Horizontal`;
const DO35 = "Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal";
const DO41 = "Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal";
const TO92 = "Package_TO_SOT_THT:TO-92_Inline";
const TO220 = "Package_TO_SOT_THT:TO-220-3_Vertical";
const LED5 = "LED_THT:LED_D5.0mm";

/** diode footprints: pad 1 is the cathode */
const AK = ["2", "1"];

export const W_PINOUT = "Check the pinout against your part's datasheet (it differs between makers)";
export const W_GENERIC = "Generic simulation model: choose a real part and check its pinout";
export const W_PICK = "No standard footprint: placed as a pin header, swap in the real footprint in KiCad";
export const W_RESISTOR_BIG = `No standard footprint fits a resistor rated over ${R_MAX} W: the one placed is only a stand-in, so pick a real part, and mount it off the board or on a heatsink`;
export const W_RESISTOR_RATING = "Power rating isn't a number above zero, so ¼ W is taken";
export const W_INDUCTOR = "Inductor sized by its current alone: pick a real one for its inductance, saturation current and footprint";
/** Above about this inductance (H), no choke in the standard footprints reaches it, whatever its current. */
const L_STANDARD = 10e-3;
export const W_INDUCTOR_BIG = "No standard footprint fits an inductor over about 10 mH: the one placed is only a stand-in, so pick a real part and its footprint";
export const W_CAPACITOR_BIG = "Over 10 µF is more than a small ceramic holds, so an electrolytic's can is drawn: put its − lead at the lower voltage, or buy a bipolar one if the voltage changes sign";
export const W_2N2222 = "In a plastic TO-92 case it is sold as the PN2222A, drawn here (E-B-C). A P2N2222A has collector and emitter swapped, and the metal 2N2222 has its pins in a triangle";
export const W_MAINS = "Mains voltage: keep proper creepage and clearance on the board, or wire it off the board";
export const W_SURGE = "Mains with no varistor: put one across live and neutral, after the fuse, to take surges, and join any metal case to protective earth";
export const W_TRANSFORMER = "Transformer placed as a pin header: pick the real transformer and its footprint in KiCad (or wire it off the board)";
const W_MODULE = "Modules come with their pins in different orders: check yours against GND, VCC, SCL, SDA. Its board is larger than the pin header shown";
export const W_BOARD = "The board's footprint comes from Espressif's own KiCad library: install it from KiCad's Plugin and Content Manager, or place two 1x19 pin sockets 25.4 mm apart";
export const W_IDEAL = "Ideal simulation blocks with no physical part: left out, so their connections are missing from the board";

const header = (n: number, value: string, warn?: string): Spec => ({ fp: HDR(n), sym: `Connector_Generic:Conn_01x${String(n).padStart(2, "0")}`, value, warn });
const terminal = (n: number, value: string): Spec => ({ fp: TERM(n), sym: `Connector:Screw_Terminal_01x${String(n).padStart(2, "0")}`, value, warn: W_MAINS });

const strip = (model: string, prefix: string) => (model.toUpperCase().startsWith(prefix) ? model.slice(prefix.length) : model);

type Rule = Spec | "omit" | "short" | "ideal";

/** How each built-in part goes onto a board. */
function ruleFor(inst: PartInstance, pinCount: number, st?: PartStress): Rule {
  const p = inst.params;
  switch (inst.type) {
    // ---- on the board ----
    case "resistor": {
      const rated = resistorRating(p);
      const r = resistorFor(st?.pAvg, rated.max);
      const own = p[PCB_FP]?.trim();
      // a footprint the user found for it isn't a stand-in
      const standIn = r.need > R_MAX && (!own || axialWatts(own) !== undefined || isSmdFootprint(own));
      const notes = [...(standIn ? [W_RESISTOR_BIG] : []), ...(rated.bad ? [W_RESISTOR_RATING] : [])];
      return { fp: r.fp, sym: "Device:R", value: p.R, power: r.rating, tolerance: "1%", pNeed: r.need, notes };
    }
    case "capacitor":
    {
      const c = parseSpice(p.C ?? "") || 0;
      if (c > C_CERAMIC * 1.001) {
        const big = bigCapacitor(c, st?.vMax);
        return { fp: big.fp, smdFp: "Capacitor_SMD:C_1210_3225Metric", sym: "Device:C", value: p.C, voltage: `${big.volts} V`, warn: W_CAPACITOR_BIG };
      }
      return { fp: "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm", sym: "Device:C", value: p.C, voltage: `${ceramicVoltage(st?.vMax)} V` };
    }
    case "electrolytic": {
      const vr = parseSpice(p.vrated ?? "25") || 25;
      return { fp: electrolyticFp(parseSpice(p.C ?? "") || 0, vr), sym: "Device:C_Polarized", value: `${p.C}${p.vrated ? ` ${p.vrated}V` : ""}`, voltage: `${vr} V`, tolerance: "20%" };
    }
    case "inductor": {
      const rated = parseSpice(p.irated ?? "") || 0;
      const i = Math.max(rated, st?.iRms ?? 0);
      const l = inductorFor(i);
      // "0.5" alone on a coil says nothing: its value is written with the unit
      return { fp: l.tht, smdFp: l.smd, sym: "Device:L", value: `${bomValueOf(inst) ?? p.L}${rated ? ` ${eng(rated, "A")}` : ""}`, warn: (parseSpice(p.L ?? "") || 0) > L_STANDARD ? W_INDUCTOR_BIG : l.small ? undefined : W_INDUCTOR };
    }
    case "potentiometer":
      // A, B are the track ends, W the wiper: pad 2 is the wiper
      return { fp: "Potentiometer_THT:Potentiometer_Bourns_3386P_Vertical", sym: "Device:R_Potentiometer", pads: ["1", "3", "2"], value: p.R };
    case "crystal":
      return { fp: crystalFp(parseSpice(p.freq ?? "") || 0), sym: "Device:Crystal", value: `${p.freq}Hz` };
    case "fuse":
      return { fp: "Fuse:Fuseholder_Cylinder-5x20mm_Schurter_0031_8201_Horizontal_Open", sym: "Device:Fuse", value: `${p.rating}A` };
    case "varistor": {
      // the disc sizes makers use: the bigger, the more energy one surge may bring
      const j = parseSpice(p.energy ?? "71") || 71;
      return { fp: j <= 45 ? "Varistor:RV_Disc_D12mm_W5mm_P7.5mm" : "Varistor:RV_Disc_D15.5mm_W5mm_P7.5mm", sym: "Device:Varistor", value: `MOV ${p.vn}V (1 mA) ${eng(j, "J")}` };
    }
    case "ldr":
      return { fp: "OptoDevice:R_LDR_5.1x4.3mm_P3.4mm_Vertical", sym: "Sensor_Optical:LDR03", value: "LDR" };
    case "thermistor":
      return { fp: "Resistor_THT:R_Axial_DIN0204_L3.6mm_D1.6mm_P5.08mm_Vertical", sym: "Device:Thermistor_NTC", value: `${p.r25} NTC` };
    case "button_no":
      return { fp: "Button_Switch_THT:SW_PUSH_6mm", sym: "Switch:SW_Push", value: "Push button" };
    case "diode": {
      const m = p.model || "D1N4148";
      return { fp: m === "D1N4148" || m === "DIDEAL" ? DO35 : DO41, sym: "Device:D", pads: AK, value: m === "DIDEAL" ? "Diode" : strip(m, "D"), warn: m === "DIDEAL" ? W_GENERIC : undefined };
    }
    case "schottky":
      return { fp: DO41, sym: "Device:D_Schottky", pads: AK, value: strip(p.model || "D1N5819", "D") };
    case "zener": {
      // DO-35 Zeners stop at 500 mW, DO-41 ones at 1.3 W; the 5 W ones (1N53xx) are bigger still
      const w = parseSpice(p.prated ?? "500m") || 0.5;
      return { fp: w <= 0.5 ? DO35 : w <= 1.3 ? DO41 : "Diode_THT:D_DO-201AD_P15.24mm_Horizontal", sym: "Device:D_Zener", pads: AK, value: `${p.bv}V ${eng(w, "W")} Zener`, power: eng(w, "W") };
    }
    case "diac":
      return { fp: DO35, sym: "Device:DIAC", value: "DB3" };
    case "led":
      return { fp: LED5, sym: "Device:LED", pads: AK, value: `${p.color || "red"} LED` };
    case "photodiode":
      return { fp: LED5, sym: "Device:D_Photo", pads: AK, value: "Photodiode" };
    case "npn":
    case "pnp": {
      const m = p.model || (inst.type === "npn" ? "Q2N3904" : "Q2N3906");
      const generic = m === "QNPN" || m === "QPNP";
      // TO-92 E-B-C (2N3904, 2N3906, PN2222): pins C, B, E -> pads 3, 2, 1
      return { fp: TO92, sym: inst.type === "npn" ? "Device:Q_NPN_EBC" : "Device:Q_PNP_EBC", pads: ["3", "2", "1"], value: generic ? inst.type.toUpperCase() : strip(m, "Q"), warn: generic ? W_GENERIC : m === "Q2N2222" ? W_2N2222 : undefined };
    }
    case "nmos":
    case "pmos": {
      const m = p.model || (inst.type === "nmos" ? "MNMOS" : "MPMOS");
      const power = POWER_MOS[m];
      // pins D, G, S: a TO-220 is G-D-S, a SOT-23 G-S-D
      if (power) {
        const smd = power.pkg === "SOT-23";
        return { fp: smd ? SOT23 : TO220, sym: `Transistor_FET:${m}`, pads: smd ? ["3", "1", "2"] : ["2", "1", "3"], value: m, warn: smd ? W_SMD_ONLY : undefined };
      }
      // TO-92 S-G-D (2N7000): pins D, G, S. N90/P90 are 90 nm chip transistors: generic here
      const generic = ["MNMOS", "MPMOS", "N90", "P90"].includes(m);
      // the BS250 is the other way round, D-G-S (Vishay 72712, Diodes DS33014)
      if (m === "MBS250") return { fp: TO92, sym: "Transistor_FET:BS250", pads: ["1", "2", "3"], value: "BS250", warn: W_PINOUT };
      return {
        fp: TO92,
        sym: inst.type === "nmos" ? "Device:Q_NMOS_SGD" : "Device:Q_PMOS_SGD",
        pads: ["3", "2", "1"],
        value: generic ? (inst.type === "nmos" ? "N-MOSFET" : "P-MOSFET") : strip(m, "M"),
        warn: generic ? W_GENERIC : m === "M2N7000" ? undefined : W_PINOUT,
      };
    }
    case "njfet":
    case "pjfet":
    {
      // pins D, G, S. 2N3819: D-G-S. 2N5457: D-S-G (onsemi, case 29 style 5). 2N5460: S-D-G (style 7)
      const [order, pads] = ({ J2N5457: ["DSG", ["1", "3", "2"]], J2N5460: ["SDG", ["2", "3", "1"]] } as Record<string, [string, string[]]>)[p.model ?? ""] ?? ["DGS", ["1", "2", "3"]];
      return { fp: TO92, sym: `Device:Q_${inst.type === "njfet" ? "N" : "P"}JFET_${order}`, pads, value: strip(p.model || "JFET", "J"), warn: W_PINOUT };
    }
    case "scr":
      // TO-220 K-A-G (BT151): pins A, K, G
      return { fp: TO220, sym: "Device:Q_SCR_KAG", pads: ["2", "1", "3"], value: "SCR", warn: W_PINOUT };
    case "triac":
      // TO-220 MT1-MT2-G (BT136): pins MT2, MT1, G
      return { fp: TO220, sym: "Device:Q_TRIAC_A1A2G", pads: ["2", "1", "3"], value: "TRIAC", warn: W_PINOUT };
    case "reg78": {
      const m = p.model || "7805";
      // 78xx TO-220: IN, GND, OUT; 78Lxx TO-92: OUT, GND, IN. Pins IN, OUT, GND
      if (m.startsWith("78L")) return { fp: TO92, sym: "Regulator_Linear:L78L05_TO92", pads: ["3", "1", "2"], value: m };
      return { fp: TO220, sym: "Regulator_Linear:L7805", pads: ["1", "3", "2"], value: `L${m}` };
    }
    case "ldo":
      // AMS1117 SOT-223: 1 GND/ADJ, 2 OUT (and tab), 3 IN; pins IN, OUT, GND
      return { fp: "Package_TO_SOT_SMD:SOT-223-3_TabPin2", sym: `Regulator_Linear:AMS1117-${p.model || "3.3"}`, pads: ["3", "2", "1"], value: `AMS1117-${p.model || "3.3"}` };
    case "vsplit":
      return header(pinCount, `±${p.V}V supply`);
    case "lm317":
      // TO-220 ADJ, OUT, IN: pins IN, OUT, ADJ
      return { fp: TO220, sym: "Regulator_Linear:LM317_TO-220", pads: ["3", "2", "1"], value: "LM317" };
    case "tl431":
      // TO-92, TI's and most makers' order: 1 REF, 2 anode, 3 cathode; pins K, A, REF
      return { fp: TO92, sym: "Reference_Voltage:TL431LP", pads: ["3", "2", "1"], value: "TL431", warn: W_PINOUT };
    case "hbridge":
      return header(pinCount, `${p.model === "TB6612" ? "TB6612FNG" : "L298N"} module, one channel (IN1, IN2, EN, VS, GND, OUT1, OUT2)`, "The module's pins are on several connectors: check their order. It also needs its logic supply");
    case "ne555":
      return { fp: DIP8, sym: "Timer:NE555P", value: "NE555" };
    case HC595:
      return { fp: "Package_DIP:DIP-16_W7.62mm", sym: "74xx:74HC595", pads: HC595_PADS, value: "74HC595" };
    case "optocoupler":
      // PC817: 1 anode, 2 cathode, 3 emitter, 4 collector; pins A, K, C, E
      return { fp: "Package_DIP:DIP-4_W7.62mm", sym: "Isolator:PC817", pads: ["1", "2", "4", "3"], value: "PC817" };
    case "opamp_ic":
      return opampSpec(p.model || "LM358", undefined, "tht");
    case "opamp5":
      return { fp: DIP8, sym: "Amplifier_Operational:LM741", pads: ["2", "3", "6", "7", "4"], value: "Op-amp", warn: W_GENERIC };
    case "comparator":
      // LM393 unit A: pins −, +, out, V+, V− -> 2, 3, 1, 8, 4
      return { fp: DIP8, sym: "Comparator:LM393", pads: ["2", "3", "1", "8", "4"], value: "LM393" };

    // ---- on the board, but no standard footprint ----
    case "relay":
    case "relay_spst":
      return header(pinCount, "Relay", W_PICK);
    case "bridge": {
      // pins ~1, ~2, +, −. KiCad numbers the DIP-4 1 +, 2 −, 3 ~, 4 ~, and the in-line ones 1 +, 2 ~, 3 ~, 4 −
      const own = p[PCB_FP]?.trim();
      const small = own ? /DIP-4/.test(own) : bridgeTakes("DB104", st?.iOut ?? 0);
      const kind: Bridge = small ? "DB104" : "KBL04";
      const { fp } = BRIDGES[kind];
      const over = bridgeOver(own || fp, st?.iOut);
      return {
        fp,
        sym: small ? "Device:D_Bridge_+-AA" : "Device:D_Bridge_+AA-",
        pads: small ? ["3", "4", "1", "2"] : ["2", "3", "1", "4"],
        value: own && own !== fp ? "Bridge rectifier" : kind,
        warn: W_PINOUT,
        notes: over ? [`${inst.name || inst.id} ${over}`] : [],
      };
    }
    case "rgbled":
      // 5 mm, four leads: R, K (the longest), G, B. Pins R, G, B, K
      return { fp: "LED_THT:LED_D5.0mm-4_RGB", sym: "Device:LED_RKGB", pads: ["1", "3", "4", "2"], value: "RGB LED", warn: W_PINOUT };
    case "seg7":
      // one 0.56" digit with ten pins (LTS-6980HR, 5161AS): 1 e, 2 d, 3 K, 4 c, 5 dp, 6 b, 7 a, 8 K, 9 f, 10 g
      return { fp: "Display_7Segment:7SegmentLED_LTS6760_LTS6780", sym: "Display_Character:LTS-6980HR", pads: ["7", "6", "4", "2", "1", "9", "10", "3"], value: "7-segment display", warn: W_PINOUT };
    case "buzzer":
      return { fp: "Buzzer_Beeper:Buzzer_12x9.5RM7.6", sym: "Device:Buzzer", value: "Buzzer" };
    case "phototransistor":
      // a 5 mm LED case, collector at the flat (SFH 300, BPW40)
      return { fp: LED5, sym: "Device:Q_Photo_NPN", value: "Phototransistor", warn: W_PINOUT };

    case OLED:
      return header(4, "OLED 128x64 SSD1306 I2C", W_MODULE);
    case LCD:
      return header(4, "LCD 16x2 with I2C backpack (GND, VCC, SDA, SCL)", "The display is much bigger than the pin header shown: about 80 by 36 mm. Leave room for it");
    case LM75:
      return header(4, "LM75A module", W_MODULE);
    case MPU:
      return { ...header(8, "MPU-6050 module GY-521 (VCC, GND, SCL, SDA, XDA, XCL, AD0, INT)", W_MODULE), pads: ["1", "2", "3", "4"] };
    case BME:
      return header(4, "BME280 module (VIN, GND, SCL, SDA)", W_MODULE);
    case INA:
      return header(6, "INA219 module (VCC, GND, SCL, SDA, VIN-, VIN+)", W_MODULE);
    case RTC:
      return { ...header(6, "DS3231 module ZS-042 (32K, SQW, SCL, SDA, VCC, GND)", W_MODULE), pads: ["6", "5", "3", "4"] };
    case "neopixel":
      return header(4, "NeoPixel strip (GND, 5V, DIN, DOUT)");
    case "dht":
      return p.pull === "no"
        ? { ...header(4, "DHT22, bare sensor (VCC, DATA, not connected, GND)"), pads: ["1", "2", "4"] }
        : header(3, "DHT22 module (VCC, DATA, GND)", W_MODULE);
    case "ds18b20":
      return { fp: TO92, sym: "Sensor_Temperature:DS18B20", pads: ["1", "2", "3"], value: "DS18B20" };
    case "pir":
      return header(3, "HC-SR501 module (VCC, OUT, GND)", "The HC-SR501 is wider than the pin header shown: about 32 by 24 mm. Leave room for it");
    case "sonar":
      return header(4, "HC-SR04 module", "The HC-SR04 is wider than the pin header shown: about 45 by 20 mm. Leave room for it");
    case ESP32:
      return { fp: "PCM_Espressif:ESP32-DevKitC", sym: "PCM_Espressif:ESP32-DevKitC", value: "ESP32-DevKitC V4", pads: BOARD_PADS, warn: W_BOARD };

    // ---- off the board: wired in through a connector ----
    case "vdc":
      return header(pinCount, `${p.V}V supply`);
    case "battery":
      return header(pinCount, "Battery");
    case "vsin": {
      // a transformer's or adapter's secondary, by its RMS voltage; anything else is a signal
      const [amp, freq, offset] = [parseSpice(p.amp), parseSpice(p.freq), parseSpice(p.offset || "0")];
      const feed = amp >= 5 && freq >= 45 && freq <= 65 && offset === 0;
      return header(pinCount, feed ? `${+(amp / Math.SQRT2).toPrecision(2)}V AC supply` : "Signal input");
    }
    case "vpulse":
    case "vpwl":
    case "vexp":
    case "idc":
    case "isin":
    case "ipulse":
    case "ipwl":
      return header(pinCount, "Signal input");
    case "lamp":
      return header(pinCount, "Lamp");
    case "motor":
    case "wiper_motor":
      return header(pinCount, "Motor");
    case "keypad":
      return header(pinCount, "Keypad 4x4", "Keypads differ in the order of their pins: check which are the rows");
    case "joystick":
      return header(pinCount, "KY-023 (GND, +5V, VRX, VRY, SW)");
    case "encoder":
      return header(pinCount, "KY-040 (CLK, DT, SW, +, GND)");
    case "stepper":
      return header(pinCount, "ULN2003 driver board (IN1 to IN4, 5V, GND)", "Its pins are in two rows on the driver board: check the order of your connector");
    case "servo":
      return header(pinCount, "Servo (GND, V+, signal)");
    case "speaker":
      return header(pinCount, "Speaker");
    case "tline":
      return header(pinCount, "Cable");
    case "switch":
    case "spdt":
    case "button_nc":
    case "rotary":
      return header(pinCount, "Switch");
    case "transformer":
      // no footprint fits every transformer: a header, with its rating as the value to buy by
    {
      const m = transformerModel(p);
      return header(pinCount, m.isRated ? `Transformer ${eng(m.vp, "V")}:${eng(m.vs, "V")} ${eng(m.va, "VA")}` : `Transformer 1:${eng(m.n, "", 3)}`, W_TRANSFORMER);
    }
    case CT: {
      const m = centreTapModel(p);
      return header(pinCount, m.isRated ? `Transformer ${eng(m.vp, "V")}:2x${eng(m.vs, "V")} ${eng(m.va, "VA")}` : `Transformer 1:${eng(m.n, "", 3)}+${eng(m.n, "", 3)}`, W_TRANSFORMER);
    }
    case "mains":
      return terminal(pinCount, "Mains");
    case "appliance":
      return terminal(pinCount, "Load");
    case "breaker":
      return terminal(pinCount, "Breaker");
    case "rcd":
      return terminal(pinCount, "RCD");

    // ---- not physical ----
    case "ammeter":
    case "loop_probe":
    case "wattmeter":
      return "short";
    case "ground":
    case "label":
    case "port":
    case "note":
    case "vprobe":
    case "voltmeter":
    case "ohmmeter":
    case "logicprobe":
      return "omit";
    default:
      return "ideal";
  }
}

// ---------- union-find over scoped net keys ----------

class DSU {
  parent = new Map<string, string>();
  find(a: string): string {
    if (!this.parent.has(a)) this.parent.set(a, a);
    let r = a;
    while (this.parent.get(r) !== r) r = this.parent.get(r)!;
    let x = a;
    while (x !== r) {
      const n = this.parent.get(x)!;
      this.parent.set(x, r);
      x = n;
    }
    return r;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

const GND = "#GND";
/** a net of one circuit level: ground is shared by every level, other names are local to theirs */
const netKey = (scope: string, net: string) => (net === "0" ? GND : `${scope}|${net}`);

/** A part as it is bought and soldered: a package with numbered pads, each on a net. */
export interface PhysicalPart {
  ref: string;
  value: string;
  spec: Spec;
  mpn?: string;
  type: string;
  id: string;
  /** the ids of the parts it stands for ("/p1", or "/x1/p3" inside a component), its own first */
  paths: string[];
  pins: { pad: string; name: string; key: string }[];
  /** the value as a buyer reads it ("10 kΩ", "2200 µF"), when it differs from the KiCad value */
  bomValue?: string;
  /** the schematic parts packed into this one (U1, U2 as units A and B of one op-amp package) */
  units?: string[];
}

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** A stable UUID-shaped id from a string (KiCad links board footprints to netlist parts by it). */
function uuidOf(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const out: string[] = [];
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (s.charCodeAt(i) + round), 0x5bd1e995) >>> 0;
    }
    out.push(((h1 ^ h2) >>> 0).toString(16).padStart(8, "0"));
    h1 = (h1 + 0x9e3779b9) >>> 0;
  }
  const x = out.join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20, 32)}`;
}

const cleanRef = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_") || "X";

/** Replace {param} in a component's inside with the instance's value (plain substitution, for labels). */
const subst = (v: string, params: Record<string, string>) => v.replace(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g, (m, k) => params[k] ?? m);

/**
 * A passive's value with its unit, for the BOM: "10 kΩ", "2.2 mF" reads as "2200 µF" to a buyer, so
 * capacitors stay in µF/nF/pF. The KiCad netlist keeps the short form ("10k"), as KiCad does, except
 * for inductors.
 */
export function bomValueOf(inst: PartInstance): string | undefined {
  const p = inst.params;
  const num = (v: string | undefined) => (v === undefined ? NaN : parseSpice(v));
  const cap = (c: number) => (c >= 1e-6 ? `${+(c * 1e6).toPrecision(4)} µF` : c >= 1e-9 ? `${+(c * 1e9).toPrecision(4)} nF` : `${+(c * 1e12).toPrecision(4)} pF`);
  switch (inst.type) {
    case "resistor": {
      const r = num(p.R);
      return Number.isFinite(r) ? eng(r, "Ω", 4) : undefined;
    }
    case "capacitor": {
      const c = num(p.C);
      return Number.isFinite(c) ? cap(c) : undefined;
    }
    case "electrolytic": {
      const c = num(p.C);
      return Number.isFinite(c) ? cap(c) : undefined;
    }
    case "inductor": {
      const l = num(p.L);
      return Number.isFinite(l) ? eng(l, "H", 4) : undefined;
    }
    case "crystal": {
      const f = num(p.freq);
      return Number.isFinite(f) ? eng(f, "Hz", 8) : undefined;
    }
    default:
      return undefined;
  }
}

/** What a circuit is once built: its real parts, and which of their pads connect. */
export interface PhysicalNetlist {
  parts: PhysicalPart[];
  /** the name of the net a pin is on ("GND" for ground), or undefined for a pin without one */
  netOf(pin: { key: string }): string | undefined;
  warnings: string[];
  omitted: string[];
  table: BomRow[];
}

export interface PhysicalOptions {
  mount?: Mount;
  stress?: Map<string, PartStress>;
  /** for a board soldered by hand: a surface-mount footprint chosen in the Inspector doesn't count */
  handSoldered?: boolean;
}

/** A footprint soldered to the surface of a printed board, with no leads to go through holes. */
export const isSmdFootprint = (fp: string) => /_SMD:|^Package_SO:|_Bourns-SRN|SOT-23|SOT-223/.test(fp);

export function physicalNetlist(c: Circuit, opts: PhysicalOptions = {}): PhysicalNetlist {
  const mount = opts.mount ?? "tht";
  const dsu = new DSU();
  const comps: PhysicalPart[] = [];
  const warn = new Map<string, string[]>();
  const omitted: string[] = [];
  const addWarn = (msg: string, ref: string) => warn.set(msg, [...(warn.get(msg) ?? []), ref]);
  const usedRefs = new Set<string>();
  const uniqueRef = (r: string) => {
    let ref = r;
    for (let i = 2; usedRefs.has(ref.toUpperCase()); i++) ref = `${r}_${i}`;
    usedRefs.add(ref.toUpperCase());
    return ref;
  };

  const walk = (circuit: Circuit, scope: string, refPrefix: string, params: Record<string, string>, depth: number, path: string) => {
    const nets = extractNets(circuit);
    for (const inst0 of circuit.parts) {
      const inst = { ...inst0, params: Object.fromEntries(Object.entries(inst0.params).map(([k, v]) => [k, subst(v, params)])) };
      if (opts.handSoldered && isSmdFootprint(inst.params[PCB_FP] ?? "")) delete inst.params[PCB_FP];
      const pinNets = nets.pinNets.get(inst.id) ?? [];
      const keys = pinNets.map((n) => netKey(scope, n));
      const label = `${refPrefix}${inst.name || inst.id}`;
      const def = getDef(inst.type);
      keys.forEach((k) => dsu.find(k));

      const comp = componentOf(inst.type);
      if (comp) {
        if (comp.spice === undefined && depth < 8) {
          // flatten: the inside's Component pin parts take the nets this instance's pins are on
          const inner = `${scope}/${cleanRef(inst.name || inst.id)}`;
          const innerNets = extractNets(comp.circuit);
          comp.ports.forEach((port, i) => {
            const pp = comp.circuit.parts.find((x) => x.type === "port" && (x.params.net ?? "") === port.name);
            const n = pp && innerNets.pinNets.get(pp.id)?.[0];
            if (n && keys[i]) dsu.union(netKey(inner, n), keys[i]);
          });
          const values = Object.fromEntries(comp.params.map((pd) => [pd.key, inst.params[pd.key] ?? pd.default]));
          walk(comp.circuit, inner, `${cleanRef(label)}_`, values, depth + 1, `${path}/${inst0.id}`);
          continue;
        }
        const ref = uniqueRef(cleanRef(label));
        const spec = header(def.pins.length, comp.name, W_PICK);
        comps.push({ ref, value: comp.name, spec, type: inst.type, id: `${scope}/${inst.id}`, paths: [`${path}/${inst.id}`], pins: def.pins.map((pin, i) => ({ pad: String(i + 1), name: pin.name, key: keys[i] })) });
        addWarn(W_PICK, ref);
        continue;
      }

      // the simulation's stresses are known for top-level parts only
      const st = scope === "" ? opts.stress?.get(inst.id) : undefined;
      const rule0 = ruleFor(inst, def.pins.length, st);
      const rule = typeof rule0 === "string" ? rule0 : resolveSpec(inst, rule0, mount);
      if (rule === "omit") {
        if (!["ground", "label", "port", "note"].includes(inst.type)) omitted.push(label);
        continue;
      }
      if (rule === "short") {
        // a series meter: the current passes straight through on a real board
        if (keys[0] && keys[1]) dsu.union(keys[0], keys[1]);
        omitted.push(label);
        continue;
      }
      if (rule === "ideal") {
        addWarn(W_IDEAL, label);
        continue;
      }
      const ref = uniqueRef(cleanRef(label));
      const pads = rule.pads ?? def.pins.map((_, i) => String(i + 1));
      comps.push({
        ref,
        bomValue: bomValueOf(inst),
        value: (rule.value ?? def.title).trim() || def.title,
        spec: rule,
        mpn: inst.params[PCB_MPN]?.trim() || undefined,
        type: inst.type,
        id: `${scope}/${inst.id}`,
        paths: [`${path}/${inst.id}`],
        pins: def.pins.map((pin, i) => ({ pad: pads[i], name: pin.name, key: keys[i] })),
      });
      for (const w of [rule.warn, ...(rule.notes ?? [])]) if (w) addWarn(w, ref);
      const pkg = /TO-220/.test(rule.fp) ? "TO-220" : /TO-92/.test(rule.fp) ? "TO-92" : /SOT-223/.test(rule.fp) ? "SOT-223" : /DIP-8/.test(rule.fp) ? "DIP-8" : "";
      const hs = st?.pAvg !== undefined ? heatsinkFor(pkg, st.pAvg) : null;
      if (hs)
        warn.set(
          hs.thetaSa > 0
            ? `${ref} dissipates ${eng(st!.pAvg!, "W", 3)} in its ${pkg}: fit a heatsink of ${hs.thetaSa.toFixed(1)} °C/W or better (junction ${T_JUNCTION} °C in ${T_AIR} °C air)`
            : `${ref} dissipates ${eng(st!.pAvg!, "W", 3)}, more than a ${pkg} can shed even on a big heatsink: spread the heat (a pre-regulator, a resistor in series) or use a switching design`,
          [ref],
        );
    }
  };
  walk(c, "", "", {}, 0, "");
  const fed = comps.filter((p) => p.type === "mains");
  if (fed.length && !comps.some((p) => p.type === "varistor")) for (const p of fed) addWarn(W_SURGE, p.ref);

  // dual and quad op-amps: parts of the same model and footprint share one package as units A, B, …
  const byPackage = new Map<string, PhysicalPart[]>();
  for (const comp of comps)
    if ((comp.spec.units?.length ?? 0) > 1) {
      const k = `${comp.value}|${comp.spec.fp}`;
      byPackage.set(k, [...(byPackage.get(k) ?? []), comp]);
    }
  // units can share a package only if they run from the same supply nets
  const supplies = (cp: PhysicalPart) => [3, 4].map((k) => (cp.pins[k]?.key ? dsu.find(cp.pins[k].key) : "?")).join("|");
  for (const left of byPackage.values()) {
    while (left.length > 1) {
      const a = left.shift()!;
      const sup = supplies(a);
      const units = [a.ref];
      for (const pads of a.spec.units!.slice(1)) {
        const j = left.findIndex((b) => supplies(b) === sup);
        if (j < 0) break;
        const [b] = left.splice(j, 1);
        // the unit's own −, +, out pads; the supply pads are already on the same nets as unit A's
        a.pins.push(...pads.map((pad, i) => ({ ...b.pins[i], pad })));
        units.push(b.ref);
        a.paths.push(...b.paths);
        comps.splice(comps.indexOf(b), 1);
      }
      if (units.length > 1) a.units = units;
    }
  }

  // name each net: ground, else a name from the top level (a label before an automatic N001), else a scoped one
  const members = new Map<string, string[]>();
  for (const k of dsu.parent.keys()) {
    const r = dsu.find(k);
    members.set(r, [...(members.get(r) ?? []), k]);
  }
  const auto = (n: string) => /^N\d{3,}$/.test(n);
  const rank = (k: string) => {
    if (k === GND) return [0, ""];
    const [scope, n] = [k.slice(0, k.lastIndexOf("|")), k.slice(k.lastIndexOf("|") + 1)];
    const depth = scope ? scope.split("/").length - 1 : 0;
    return [1 + depth * 2 + (auto(n) ? 1 : 0), `${scope.slice(1)}${scope ? "/" : ""}${n}`] as const;
  };
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const [r, ks] of members) {
    const best = ks.map(rank).sort((a, b) => (a[0] as number) - (b[0] as number) || String(a[1]).localeCompare(String(b[1])))[0];
    let nm = best[0] === 0 ? "GND" : String(best[1]);
    for (let i = 2; taken.has(nm); i++) nm = `${best[1]}_${i}`;
    taken.add(nm);
    names.set(r, nm);
  }

  for (const comp of comps)
    if (comp.units) {
      const and = (xs: string[]) => `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
      const kind = comp.spec.units!.length === 4 ? "quad" : "dual";
      warn.set(`${and(comp.units)} share one ${kind} ${comp.value} as units ${and(comp.units.map((_, i) => "ABCD"[i]))}, placed as ${comp.ref}`, [comp.ref]);
    }
  // an amplifier left with open inputs picks up noise, swings about and heats the package
  for (const comp of comps) {
    const spare = comp.spec.units?.slice(comp.units?.length ?? 1) ?? [];
    if (!spare.length) continue;
    const joins = spare.map(([minus, , out]) => `${minus} to ${out}`).join(", ");
    const plus = spare.map((u) => u[1]).join(", ");
    addWarn(
      `Unused amplifier${spare.length > 1 ? "s" : ""} in the ${comp.value}: don't leave the inputs open. Join each − pin to its output (${joins}) and each + pin (${plus}) to a steady voltage inside its input range, such as half the supply`,
      comp.ref,
    );
  }
  const warnings = [...warn].map(([msg, refs]) => `${msg}: ${refs.join(", ")}.`);
  if (!comps.length) warnings.unshift("Nothing to place: the circuit has no parts with a physical form.");
  const table: BomRow[] = comps.map((comp) => ({
    ref: comp.ref,
    value: comp.bomValue ?? comp.value,
    footprint: comp.spec.fp,
    mpn: comp.mpn ?? "",
    tolerance: comp.spec.tolerance ?? "",
    voltage: comp.spec.voltage ?? "",
    power: comp.spec.power ?? "",
  }));
  return { parts: comps, netOf: (pin) => (pin.key ? names.get(dsu.find(pin.key)) : undefined), warnings, omitted, table };
}

export function kicadNetlist(c: Circuit, opts: PhysicalOptions & { date?: Date } = {}): KicadResult {
  const { parts: comps, netOf, warnings, omitted, table } = physicalNetlist(c, opts);
  // nets with their nodes, only those that touch a placed part
  const nodes = new Map<string, { ref: string; pad: string; name: string }[]>();
  for (const comp of comps)
    for (const pin of comp.pins) {
      const nm = netOf(pin);
      if (nm === undefined) continue;
      nodes.set(nm, [...(nodes.get(nm) ?? []), { ref: comp.ref, pad: pin.pad, name: pin.name }]);
    }
  const netNames = [...nodes.keys()].sort((a, b) => (a === "GND" ? -1 : b === "GND" ? 1 : a.localeCompare(b, undefined, { numeric: true })));

  const date = (opts.date ?? new Date()).toISOString().slice(0, 19).replace("T", " ");
  const L: string[] = [];
  L.push(`(export (version "E")`);
  L.push(`  (design`);
  L.push(`    (source ${q(`${c.title || "circuit"}.mackdin`)})`);
  L.push(`    (date ${q(date)})`);
  L.push(`    (tool "MackDin")`);
  L.push(`    (sheet (number "1") (name "/") (tstamps "/")`);
  L.push(`      (title_block (title ${q(c.title || "")}) (company "") (rev "") (date "") (source "") (comment (number "1") (value "Exported from MackDin")))))`);
  L.push(`  (components`);
  for (const comp of comps) {
    const [lib, part] = comp.spec.sym.split(":");
    L.push(`    (comp (ref ${q(comp.ref)})`);
    L.push(`      (value ${q(comp.value)})`);
    L.push(`      (footprint ${q(comp.spec.fp)})`);
    L.push(`      (libsource (lib ${q(lib)}) (part ${q(part)}) (description ""))`);
    L.push(`      (property (name "MackDin part") (value ${q(comp.type)}))`);
    if (comp.mpn) L.push(`      (property (name "MPN") (value ${q(comp.mpn)}))`);
    L.push(`      (sheetpath (names "/") (tstamps "/"))`);
    L.push(`      (tstamps ${q(uuidOf(comp.id))}))`);
  }
  L.push(`  )`);
  L.push(`  (nets`);
  netNames.forEach((nm, i) => {
    L.push(`    (net (code ${q(String(i + 1))}) (name ${q(nm === "GND" ? "GND" : `/${nm}`)})`);
    for (const n of nodes.get(nm)!) L.push(`      (node (ref ${q(n.ref)}) (pin ${q(n.pad)}) (pinfunction ${q(n.name)}) (pintype "passive"))`);
    L[L.length - 1] += ")";
  });
  L.push(`  )`);
  L.push(`)`);

  return { text: L.join("\n") + "\n", parts: comps.length, nets: netNames.length, warnings, omitted, table };
}

/**
 * A bill of materials, one line per distinct part (same value, footprint and MPN), with its
 * references and quantity: what goes to the assembler with the Gerbers.
 */
export function bomCsv(table: BomRow[]): string {
  const groups = new Map<string, { refs: string[]; row: BomRow }>();
  for (const r of table) {
    const k = [r.value, r.footprint, r.mpn, r.tolerance ?? "", r.voltage ?? "", r.power ?? ""].join("\u0000");
    const g = groups.get(k) ?? { refs: [], row: r };
    g.refs.push(r.ref);
    groups.set(k, g);
  }
  const byRef = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const rows = [...groups.values()].sort((a, b) => byRef(a.refs.sort(byRef)[0], b.refs.sort(byRef)[0]));
  return (
    [
      "Reference,Value,Footprint,Quantity,Tolerance,Voltage,Power,MPN",
      ...rows.map((g) => [g.refs.join(" "), g.row.value, g.row.footprint.split(":").pop()!, String(g.refs.length), g.row.tolerance ?? "", g.row.voltage ?? "", g.row.power ?? "", g.row.mpn].map(csvText).join(",")),
    ].join("\n") + "\n"
  );
}

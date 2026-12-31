import type { EmitCtx, PartDef, ParamDef, Symbol } from "./types";
import { DIODES, LED_COLORS, ledModel, NJF, NMOS, NPN, PJF, PMOS, PNP, POWER_MOS, SCHOTTKY, opts, type DeviceModel } from "./models";
import { parseSpice, spiceValue as sv, eng } from "../model/units";
import { NOTE_BACKGROUNDS, NOTE_TEXT_COLORS } from "./note";
import { esp32 } from "./esp32";
import { bme280, ds3231, ina219, lcd, lm75, mpu6050, oled } from "./i2c";
import { hc595 } from "./shiftRegister";
import { dht } from "./dht";
import { ds18b20 } from "./ds18b20";
import { neopixel } from "./neopixel";
import { sonar } from "./sonar";
import { servo, SERVO, servoSym } from "./servo";
import { encoder, ENCODER, encoderSym } from "./encoder";
import { keypad, KEYPAD, keypadSym } from "./keypad";
import { hbridge } from "./hbridge";
import { joystick, JOYSTICK, joystickSym } from "./joystick";
import { pir } from "./pir";
import { tl431 } from "./tl431";
import { tline } from "./tline";
import { stepper, STEPPER, stepperSym } from "./stepper";
import { REG_DIODE, regGm, regPass, softMin, softRamp } from "./regulator";

export { softMin, softRamp };

const H2 = [
  { name: "1", x: -30, y: 0 },
  { name: "2", x: 30, y: 0 },
];
const V2 = [
  { name: "+", x: 0, y: -30 },
  { name: "−", x: 0, y: 30 },
];
const SRC_BOX = { x: -14, y: -30, w: 28, h: 60 };
const SRC_LEADS = "M0 -30V-14 M0 14V30";
const PLUS = "M-4 -7H4 M0 -11V-3";
const MINUS = "M-4 8H4";

/** min(hi, max(0, u)), smooth */
const softClamp0 = (u: string, hi: number, eps: number) => `(${hi}-${softRamp(`${hi}-${softRamp(u, eps)}`, eps)})`;

/** a regulator's own supply current: iq once IN is a few volts above GND, smooth */
const regQ = (vin: string, g: string, iq: number, vfull: number) => `I=${iq}*${softClamp0(`(V(${vin})-V(${g}))/${vfull}`, 1, 0.01)}`;

const p = (key: string, label: string, def: string, unit?: string, extra: Partial<ParamDef> = {}): ParamDef => ({
  key,
  label,
  default: def,
  unit,
  ...extra,
});

const select = (key: string, label: string, def: string, options: [string, string][]) =>
  p(key, label, def, undefined, { kind: "select", options: options.map(([value, label]) => ({ value, label })) });

const withUnit = (v: string | undefined, unit: string) => {
  const n = parseSpice(v ?? "");
  return Number.isNaN(n) ? (v ?? "") : eng(n, unit);
};

const modelParam = (models: DeviceModel[], def: string): ParamDef =>
  p("model", "Model", def, undefined, { kind: "select", options: opts(models) });

const useModel = (models: DeviceModel[], value: string, ctx: Pick<EmitCtx, "model" | "include" | "own" | "warn" | "name">) => {
  // the user's own .model line goes before a built-in one of the same name
  const own = value ? ctx.own?.(value) : undefined;
  if (own) return own.name;
  const found = models.find((x) => x.value === value);
  if (!found && value) {
    ctx.warn?.(`${ctx.name("")} uses the model “${value}”, which isn't defined, so ${models[0].label} is used. Add its .model line under Extra SPICE directives, or choose another model.`);
  }
  const m = found ?? models[0];
  if (m.include) ctx.include(m.include);
  if (m.text) ctx.model(m.text);
  return m.value;
};

const modelLabel = (models: DeviceModel[], v?: string) => models.find((m) => m.value === v)?.label.split(" ")[0] ?? (v || models[0].label.split(" ")[0]);

/* ----------------------------- passives ----------------------------- */

const ZIGZAG = "M-30 0H-20 L-17.5 -6 L-12.5 6 L-7.5 -6 L-2.5 6 L2.5 -6 L7.5 6 L12.5 -6 L17.5 6 L20 0 H30";

const resistor: PartDef = {
  type: "resistor",
  title: "Resistor",
  category: "Passive",
  prefix: "R",
  keywords: ["ohm", "res"],
  description: "Ideal linear resistor. Voltage across it equals current times resistance (Ohm's law).",
  pins: H2,
  box: { x: -30, y: -8, w: 60, h: 16 },
  symbol: { paths: [ZIGZAG] },
  params: [p("R", "Resistance", "1k", "Ω"), p("prated", "Power rating", "250m", "W", { help: "warns when it would overheat" })],
  summary: (v) => withUnit(v.R, "Ω"),
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${sv(i.params.R, "Ω")}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/**
 * Starts a capacitor at its set voltage. ngspice only reads IC= when a run skips its operating point
 * (UIC), which would start everything else at zero too. Instead, this holds the voltage while the
 * run's starting point is worked out (time 0) and is an open circuit from then on.
 */
const holdIc = (c: EmitCtx, name: string, a: string, b: string, ic: string | undefined): string[] =>
  ic?.trim() && (c.analysis === "tran" || c.inside) ? [`B${name}_ic ${a} ${b} I=(time > 0) ? 0 : 1e3*(V(${a},${b})-(${sv(ic, "V")}))`] : [];

/** A series resistance as SPICE takes it, or "" for none. A name in braces is worked out by ngspice. */
const seriesR = (v: string | undefined) => (v?.trim() && parseSpice(v) !== 0 ? sv(v, "Ω") : "");

const capacitor: PartDef = {
  type: "capacitor",
  title: "Capacitor",
  category: "Passive",
  prefix: "C",
  keywords: ["cap", "farad"],
  description: "Ideal capacitor, with a series resistance if you set one. A transient run starts with it charged to the initial voltage, if you set one; otherwise it starts as the circuit would have charged it.",
  pins: H2,
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: { paths: ["M-30 0H-4 M4 0H30 M-4 -12V12 M4 -12V12"] },
  params: [p("C", "Capacitance", "1u", "F"), p("ic", "Initial voltage", "", "V", { help: "Leave empty for none" }), p("esr", "Series resistance (ESR)", "", "Ω", { help: "Leave empty for none. A ceramic one has about 10 mΩ" })],
  summary: (v) => withUnit(v.C, "F"),
  spice: (i, n, c) => {
    const nm = c.name("C");
    const esr = seriesR(i.params.esr);
    const to = esr ? `${nm}_e` : n[1];
    return [
      `${nm} ${n[0]} ${to} ${sv(i.params.C, "F")}${i.params.ic?.trim() ? ` IC=${sv(i.params.ic, "V")}` : ""}`,
      ...(esr ? [`R${nm}_esr ${to} ${n[1]} ${esr}`] : []),
      ...holdIc(c, nm, n[0], to, i.params.ic),
    ];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

const inductor: PartDef = {
  type: "inductor",
  title: "Inductor",
  category: "Passive",
  prefix: "L",
  keywords: ["coil", "henry", "choke"],
  description: "Ideal inductor with optional series resistance.",
  pins: H2,
  box: { x: -30, y: -6, w: 60, h: 12 },
  symbol: { paths: ["M-30 0H-20 A5 5 0 0 1 -10 0 A5 5 0 0 1 0 0 A5 5 0 0 1 10 0 A5 5 0 0 1 20 0 H30"] },
  params: [p("L", "Inductance", "1m", "H"), p("rser", "Series resistance", "", "Ω"), p("irated", "Current rating", "", "A", { help: "RMS current it is rated for. Leave empty to skip the check." }), p("isat", "Saturation current", "", "A", { help: "Peak current its core can take before it loses inductance. Leave empty to skip the check." })],
  summary: (v) => withUnit(v.L, "H"),
  spice: (i, n, c) => {
    const r = i.params.rser?.trim();
    if (!r) return [`${c.name("L")} ${n[0]} ${n[1]} ${sv(i.params.L, "H")}`];
    const mid = `${c.name("L")}_m`;
    return [`${c.name("L")} ${n[0]} ${mid} ${sv(i.params.L, "H")}`, `${c.name("R")}_s ${mid} ${n[1]} ${sv(r, "Ω")}`];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

const potentiometer: PartDef = {
  type: "potentiometer",
  title: "Potentiometer",
  category: "Passive",
  prefix: "R",
  keywords: ["pot", "trimmer", "variable resistor", "rheostat"],
  description: "Three-terminal variable resistor. Drag the wiper slider in the properties panel while live simulation is on to see the circuit respond.",
  pins: [
    { name: "A", x: -30, y: 0 },
    { name: "B", x: 30, y: 0 },
    { name: "W", x: 0, y: -30 },
  ],
  box: { x: -30, y: -30, w: 60, h: 38 },
  symbol: { paths: [ZIGZAG, "M0 -30V-12"], fills: ["M0 -7 L-4 -14 L4 -14 Z"] },
  params: [p("R", "Total resistance", "10k", "Ω"), p("pos", "Wiper position", "50", "%", { kind: "range", min: 0, max: 100 })],
  summary: (v) => `${withUnit(v.R, "Ω")} @ ${v.pos}%`,
  spice: (i, n, c) => {
    const total = parseSpice(i.params.R) || 10e3;
    const pos = Math.min(100, Math.max(0, parseFloat(i.params.pos) || 0)) / 100;
    const ra = Math.max(total * pos, 1e-3);
    const rb = Math.max(total * (1 - pos), 1e-3);
    return [`${c.name("R")}_a ${n[0]} ${n[2]} ${ra}`, `${c.name("R")}_b ${n[2]} ${n[1]} ${rb}`];
  },
};

/**
 * A transformer as it's bought: primary and secondary RMS voltage and a VA rating. From those, a
 * small mains transformer's magnetising inductance (magnetising current about 15 % of the rated
 * primary current at 50 Hz) and winding resistance (about 10 % voltage drop at full load, half in
 * each winding). Lp and the turns ratio n can still be set directly, and win when they are.
 */
export function transformerModel(params: Record<string, string>) {
  const vp = parseSpice(params.Vp ?? "") || 230;
  const vs = parseSpice(params.Vs ?? "") || 12;
  const va = parseSpice(params.VA ?? "") || 10;
  const nSet = parseSpice(params.n ?? "");
  const n = Number.isFinite(nSet) && nSet > 0 ? nSet : vs / vp;
  const ip = va / vp;
  const lpSet = parseSpice(params.Lp ?? "");
  const lp = Number.isFinite(lpSet) && lpSet > 0 ? lpSet : vp / (2 * Math.PI * 50 * 0.15 * ip);
  const isRated = !(Number.isFinite(nSet) && nSet > 0);
  const rpSet = parseSpice(params.Rw ?? "");
  // winding resistance also keeps a source wired straight across the primary from being a DC short;
  // a transformer given by turns ratio gets copper for a Q of about 100 at 50 Hz (10 H → 3 Ω, an
  // ignition coil's 5 mH → 16 mΩ). Near-zero windings make a rectifier's diode switching stiff
  // enough for the transient to stall ("timestep too small")
  const rp = Number.isFinite(rpSet) && rpSet >= 0 ? Math.max(rpSet, 1e-3) : isRated ? Math.max(1e-3, (0.05 * vp * vp) / va) : Math.max(1e-3, (2 * Math.PI * 50 * lp) / 100);
  const rs = Math.max(1e-3, rp * n * n);
  return { vp, vs: vp * n, va, n, lp, rp, rs, isRated, iSecRated: va / (vp * n) };
}

const transformer: PartDef = {
  type: "transformer",
  title: "Transformer",
  category: "Passive",
  prefix: "L",
  keywords: ["coupled inductor", "xfmr", "mutual", "mains transformer", "step-down"],
  description:
    "A transformer specified the way it's bought: primary and secondary RMS voltage and a VA rating (230 V → 12 V, 10 VA by default). Its magnetising inductance and winding resistance follow from those, so the secondary sags under load like a real one. Set the turns ratio Ns/Np or the primary inductance only to override them. Dots mark the in-phase ends.",
  pins: [
    { name: "P1", x: -30, y: -20 },
    { name: "P2", x: -30, y: 20 },
    { name: "S1", x: 30, y: -20 },
    { name: "S2", x: 30, y: 20 },
  ],
  box: { x: -30, y: -22, w: 60, h: 44 },
  symbol: {
    paths: [
      "M-30 -20H-10 A5 5 0 0 1 -10 -10 A5 5 0 0 1 -10 0 A5 5 0 0 1 -10 10 A5 5 0 0 1 -10 20 H-30",
      "M30 -20H10 A5 5 0 0 0 10 -10 A5 5 0 0 0 10 0 A5 5 0 0 0 10 10 A5 5 0 0 0 10 20 H30",
      "M-2 -22V22 M2 -22V22",
    ],
    circles: [
      { cx: -18, cy: -14, r: 1.8, fill: true },
      { cx: 18, cy: -14, r: 1.8, fill: true },
    ],
  },
  params: [
    p("Vp", "Primary voltage (RMS)", "230", "V"),
    p("Vs", "Secondary voltage (RMS)", "12", "V"),
    p("VA", "Rating", "10", "VA", { help: "warns when the secondary current is over it" }),
    p("n", "Turns ratio Ns/Np", "", "", { help: "empty: Vs/Vp. Accepts 12/230" }),
    p("Lp", "Primary inductance", "", "H", { help: "empty: from the rating" }),
    p("Rw", "Primary winding resistance", "", "Ω", { help: "empty: about 10 % drop at full load" }),
    p("k", "Coupling", "0.999", ""),
  ],
  summary: (v) => {
    const m = transformerModel(v);
    return m.isRated ? `${eng(m.vp, "V", 3)}:${eng(m.vs, "V", 3)} ${eng(m.va, "VA", 2)}` : `1:${v.n}`;
  },
  spice: (i, n, c) => {
    const m = transformerModel(i.params);
    const b = c.name("L");
    return [
      `${b}_p ${n[0]} ${b}_pm ${m.lp}`,
      `R${b}_p ${b}_pm ${n[1]} ${m.rp}`,
      `${b}_s ${n[2]} ${b}_sm ${m.lp * m.n * m.n}`,
      `R${b}_s ${b}_sm ${n[3]} ${m.rs}`,
      `K${b} ${b}_p ${b}_s ${sv(i.params.k)}`,
    ];
  },
  // the secondary's current: checked against the VA rating
  current: (s) => ({ vector: `i(${s.toLowerCase()}_s)` }),
};

const lamp: PartDef = {
  type: "lamp",
  title: "Lamp",
  category: "Passive",
  prefix: "R",
  keywords: ["bulb", "light", "incandescent", "indicator"],
  description:
    "Incandescent lamp, modelled as its hot resistance R = V²/P from the rated voltage and power. In live simulation it glows in proportion to the power it dissipates (full brightness at rated power).",
  pins: H2,
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: { paths: ["M-30 0H-12 M12 0H30", "M-8.5 -8.5L8.5 8.5 M8.5 -8.5L-8.5 8.5"], circles: [{ cx: 0, cy: 0, r: 12 }] },
  params: [p("V", "Rated voltage", "12", "V"), p("P", "Rated power", "5", "W")],
  summary: (v) => `${withUnit(v.V, "V")} ${withUnit(v.P, "W")}`,
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${lampResistance(i.params)}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/** Hot resistance of a lamp, R = V²/P. */
export function lampResistance(params: Record<string, string>): number {
  const v = parseSpice(params.V) || 12;
  const pw = parseSpice(params.P) || 5;
  return (v * v) / pw;
}

/** Heating time constant of a fuse's element, in seconds: at 10 × rating it blows in 1/100 of it, at 2 × in 0.3 of it. */
const FUSE_TAU: Record<string, number> = { fast: 0.5, slow: 10 };
/** Heat at which it melts, where 1 is the heat of its rated current for ever. */
const FUSE_MELT = 1.05;

const fuseSym = (blown: boolean): Symbol => ({
  paths: ["M-30 0H-14 M14 0H30", "M-14 -6H14V6H-14Z", blown ? "M-14 0H-5 L-2 -3 M14 0H5 L2 3" : "M-14 0H14"],
});

const fuse: PartDef = {
  type: "fuse",
  title: "Fuse",
  category: "Passive",
  prefix: "R",
  keywords: ["protection", "overcurrent", "breaker"],
  description:
    "Overcurrent protection. In live simulation the fuse blows (opens) when the steady current exceeds its rating. In a transient run it heats up with the square of the current and blows when it gets too hot, sooner the bigger the overload: at ten times its rating a fast fuse takes about 5 ms and a slow one 0.1 s, so a slow fuse survives a motor's or a supply's start-up surge. A transient run always starts with a cold fuse and leaves the one on the schematic intact. Double-click a blown fuse, or use Replace fuse in the properties panel, to put a new one in.",
  pins: H2,
  box: { x: -30, y: -7, w: 60, h: 14 },
  symbol: fuseSym(false),
  params: [
    p("rating", "Current rating", "1", "A"),
    p("r", "Resistance", "10m", "Ω"),
    select("speed", "Type", "fast", [
      ["fast", "Fast (F)"],
      ["slow", "Slow-blow (T)"],
    ]),
    p("state", "State", "intact", undefined, {
      kind: "select",
      options: [
        { value: "intact", label: "Intact" },
        { value: "blown", label: "Blown" },
      ],
    }),
  ],
  summary: (v) => (v.state === "blown" ? "blown" : withUnit(v.rating, "A")),
  toggle: (v) => (v.state === "blown" ? { state: "intact" } : null),
  spice: (i, n, c) => {
    const r = c.name("R");
    const q = i.params;
    const blown = q.state === "blown";
    const sense = `V${r}_s`;
    // the sense source measures the current in every analysis, as in a circuit breaker
    const lines = [`${sense} ${n[0]} ${r}_a 0`];
    const rating = parseSpice(q.rating);
    if (c.analysis !== "tran" || blown || !(rating > 0)) return [...lines, `${r} ${r}_a ${n[1]} ${blown ? "1G" : sv(q.r, "Ω")}`];
    const ron = Math.max(parseSpice(q.r) || 0.01, 1e-6);
    const th = `${r}_th`;
    const tr = `${r}_tr`;
    c.model(`.ic v(${th})=0 v(${tr})=0`);
    return [
      ...lines,
      // the element: its resistance until the blow node rises past 0.5, then open
      `B${r} ${r}_a ${n[1]} I=V(${r}_a,${n[1]})*(${1 / ron}*0.5*(1-tanh(40*(V(${tr})-0.5)))+1e-9)`,
      // it heats as (I/rating)² and cools with time constant τ (C = τ, R = 1)
      `C${r}_th ${th} 0 ${FUSE_TAU[q.speed] ?? FUSE_TAU.fast}`,
      `R${r}_th ${th} 0 1`,
      `B${r}_th 0 ${th} I=(I(${sense})/${rating})^2`,
      // melting starts a little above the heat of the rated current, then runs away: it can't close again.
      // (the resistor drains the little the smooth threshold lets through at the rated current)
      `C${r}_tr ${tr} 0 100u`,
      `R${r}_tr ${tr} 0 10`,
      `B${r}_tr 0 ${tr} I=(1.02-V(${tr}))*(0.5*(1+tanh(60*(V(${th})/${FUSE_MELT}-1)))+0.5*(1+tanh(40*(V(${tr})-0.3))))`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

/**
 * Series R and L that draw `P` watts at power factor `pf` from `V` RMS at `f` Hz:
 * P = V²·R/|Z|², pf = R/|Z|, so R = V²·pf²/P and X = R·tan(acos pf).
 */
export function applianceRL(params: Record<string, string>): { r: number; l: number; rLive: number } {
  const v = parseSpice(params.V ?? "") || 220;
  const pw = parseSpice(params.P ?? "") || 100;
  const pf = Math.min(1, Math.max(0.05, parseSpice(params.pf ?? "") || 1));
  const f = parseSpice(params.freq ?? "") || 50;
  const r = (v * v * pf * pf) / pw;
  const x = r * Math.tan(Math.acos(pf));
  // a steady (live) run has no 50 Hz: use the resistance that draws the RMS current, |Z| = V/I = V²·pf/P
  return { r, l: x / (2 * Math.PI * f), rLive: (v * v * pf) / pw };
}

const appliance: PartDef = {
  type: "appliance",
  title: "Appliance (AC load)",
  category: "Passive",
  prefix: "R",
  keywords: ["load", "appliance", "heater", "kettle", "fridge", "fan", "power factor", "inductive", "mains", "ac"],
  description:
    "A mains appliance by its rating: power, voltage and power factor. A heater, kettle or toaster is resistive (power factor 1). A motor appliance such as a fridge or a fan is inductive: its current lags the voltage, so it draws more current than its watts suggest (I = P ÷ (V × power factor)). A transient run models it as a resistance and inductance in series, so the lag shows on the plot; live simulation uses the resistance that draws the same RMS current.",
  pins: H2,
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: {
    paths: ["M-30 0H-16 M16 0H30", "M-16 -10H16V10H-16Z", "M-8 4 C-5 -6 -3 -6 0 0 C3 6 5 6 8 -4"],
  },
  params: [
    p("P", "Rated power", "1k", "W"),
    p("V", "Rated voltage (RMS)", "220", "V"),
    p("pf", "Power factor", "1", "", { help: "1 for heaters and lamps; about 0.7–0.85 for motors" }),
    p("freq", "Mains frequency", "50", "Hz"),
  ],
  summary: (v) => {
    const pf = parseSpice(v.pf) || 1;
    return pf < 1 ? `${withUnit(v.P, "W")} · pf ${pf}` : withUnit(v.P, "W");
  },
  spice: (i, n, c) => {
    const r = c.name("R");
    const { r: res, l, rLive } = applianceRL(i.params);
    if (c.analysis !== "tran" || l <= 0) return [`${r} ${n[0]} ${n[1]} ${c.analysis === "tran" ? res : rLive}`];
    return [`${r} ${n[0]} ${r}_l ${res}`, `L${r} ${r}_l ${n[1]} ${l}`];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/** The current a varistor's datasheet gives its varistor voltage at (A). */
const MOV_I1 = 1e-3;

/**
 * A varistor's two datasheet points as I = 1 mA · (V / Vn)^α: how steep it is follows from the clamping
 * voltage and the current that is given at. Points that can't be a varistor's count as the usual ones.
 */
export function varistorModel(params: Record<string, string>) {
  const num = (k: string, d: number) => {
    const x = parseSpice(params[k] ?? "");
    return x > 0 ? x : d;
  };
  const vn = num("vn", 430);
  const ic = Math.max(num("ic", 50), 10 * MOV_I1);
  const vc = num("vc", 710);
  const alpha = vc > vn * 1.05 ? Math.min(60, Math.log(ic / MOV_I1) / Math.log(vc / vn)) : 21.6;
  return { vn, alpha, c: num("c", 0), energy: num("energy", 71), pmax: num("prated", 0.6) };
}

const varistor: PartDef = {
  type: "varistor",
  title: "Varistor (MOV)",
  category: "Passive",
  prefix: "V",
  keywords: ["mov", "vdr", "surge", "protection", "transient", "lightning", "spike", "clamp", "overvoltage", "tvs"],
  description:
    "Surge protection: next to nothing flows below its varistor voltage, and far more the higher the voltage goes above it, whichever way round. Put it across what it protects, after the fuse. The two voltages and the current come from its datasheet, and the values it starts with are typical of a 14 mm disc for 230 V mains (275 V AC). A transient run shows the energy it takes in and warns when that is more than one surge may bring. The model doesn't age or fail: a real one wears a little with every surge, and burns if the supply stays above its rated voltage.",
  pins: H2,
  box: { x: -30, y: -11, w: 60, h: 22 },
  symbol: { paths: ["M-30 0H-15 M15 0H30", "M-15 -6H15V6H-15Z", "M-18 11H-11L11 -11"] },
  params: [
    p("vn", "Varistor voltage (1 mA)", "430", "V"),
    p("vc", "Clamping voltage", "710", "V"),
    p("ic", "Clamping voltage is at", "50", "A"),
    p("energy", "Energy, one surge", "71", "J"),
    p("prated", "Average power", "600m", "W"),
    p("c", "Capacitance", "400p", "F"),
  ],
  summary: (v) => withUnit(v.vn, "V"),
  spice: (i, n, c) => {
    const { vn, alpha, c: cap } = varistorModel(i.params);
    const v = c.name("V");
    const mid = `${v}_x`;
    const x = `(V(${mid},${n[1]})/${vn})`;
    // a trace of leakage (1 µA at its voltage) gives the solver a slope at 0 V.
    // past 5 × its voltage the curve goes on as a straight line, or a wild guess of the solver's would overflow
    return [
      `${v} ${n[0]} ${mid} 0`,
      `${c.name("B")} ${mid} ${n[1]} I=${MOV_I1}*${x}*(1m+pow(min(abs(${x}),5),${(alpha - 1).toFixed(4)}))`,
      ...(cap ? [`${c.name("C")} ${mid} ${n[1]} ${cap}`] : []),
    ];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

const motor: PartDef = {
  type: "motor",
  title: "DC motor",
  category: "Passive",
  prefix: "R",
  keywords: ["dc motor", "brushed", "actuator", "rpm", "fan"],
  description:
    "Brushed DC motor with an electrical and a mechanical side. Electrically it is the armature resistance and inductance in series with a back-EMF of Ke × ω. Mechanically the torque Kt × I (Kt = Ke) spins up the rotor inertia against friction and the load torque. In live simulation it spins and shows its steady speed; a transient run shows the start-up current surge. Defaults are a small 12 V motor: about 6,000 rpm and 0.1 A with no load, and 6 A at stall.",
  pins: V2,
  box: { x: -16, y: -30, w: 32, h: 60 },
  symbol: {
    paths: ["M0 -30V-15 M0 15V30", "M-6 5V-5L0 1L6 -5V5", "M6 -22H12 M9 -25V-19"],
    circles: [{ cx: 0, cy: 0, r: 15 }],
  },
  params: [
    p("ra", "Armature resistance", "2", "Ω"),
    p("la", "Armature inductance", "1m", "H"),
    p("ke", "Back-EMF constant Ke", "19m", "V·s/rad", { help: "Also the torque constant Kt in N·m/A. Ke ≈ rated V ÷ no-load speed in rad/s." }),
    p("j", "Rotor inertia", "10u", "kg·m²"),
    p("b", "Friction", "3u", "N·m·s"),
    p("tl", "Load torque", "0", "N·m"),
    select("rest", "Transient start", "yes", [["yes", "From rest"], ["no", "Already running"]]),
  ],
  summary: (v) => `${withUnit(v.ra, "Ω")}`,
  spice: (i, n, c) => {
    const r = c.name("R");
    const num = (k: string, d: number) => {
      const x = parseSpice(i.params[k] ?? "");
      return Number.isFinite(x) ? x : d;
    };
    const ke = num("ke", 0.019);
    const fric = Math.max(num("b", 3e-6), 1e-12);
    const w = motorNode(r);
    // .ic only affects the transient's starting point: the motor starts at 0 rad/s and spins up
    if (i.params.rest !== "no") c.model(`.ic v(${w})=0`);
    return [
      // electrical: Ra + La + back-EMF, with a 0 V source to sense the armature current
      `${r} ${n[0]} ${r}_a ${sv(i.params.ra, "Ω")}`,
      `L${r} ${r}_a ${r}_b ${sv(i.params.la, "H")}`,
      `B${r}_e ${r}_b ${r}_c V=${ke}*V(${w})`,
      `V${r}_s ${r}_c ${n[1]} 0`,
      // mechanical: node voltage = angular speed (rad/s); C = inertia, 1/R = friction, current sources = torques
      `C${r}_j ${w} 0 ${num("j", 1e-5)}`,
      `R${r}_f ${w} 0 ${1 / fric}`,
      `B${r}_t 0 ${w} I=${ke}*I(V${r}_s)`,
      // load torque opposes the rotation and vanishes at standstill (a constant torque would spin an
      // unpowered motor backwards); tanh smooths the sign change over about 1 rad/s for convergence
      `B${r}_l ${w} 0 I=${num("tl", 0)}*tanh(V(${w}))`,
    ];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/** SPICE node whose voltage is a motor's angular speed in rad/s (r: the motor's SPICE name). */
export const motorNode = (r: string) => `${r}_w`;

const electrolytic: PartDef = {
  type: "electrolytic",
  title: "Electrolytic capacitor",
  category: "Passive",
  prefix: "C",
  keywords: ["cap", "polarized", "polarised", "electrolytic", "smoothing", "reservoir", "bulk", "farad"],
  description:
    "Polarized capacitor for large values (smoothing, decoupling, timing). The + lead must stay positive: live simulation warns when it is reverse biased by more than a volt, or charged past its voltage rating. Includes its equivalent series resistance (ESR).",
  pins: [
    { name: "+", x: -30, y: 0 },
    { name: "−", x: 30, y: 0 },
  ],
  box: { x: -30, y: -14, w: 60, h: 26 },
  symbol: { paths: ["M-30 0H-4 M4 0H30", "M-4 -12V12", "M8 -12Q3 0 8 12", "M-14 -12H-8 M-11 -15V-9"] },
  params: [
    p("C", "Capacitance", "100u", "F"),
    p("vrated", "Voltage rating", "25", "V", { help: "warns above this" }),
    p("esr", "ESR", "0.1", "Ω"),
    p("ic", "Initial voltage", "", "V", { help: "Leave empty for none" }),
  ],
  summary: (v) => `${withUnit(v.C, "F")} ${withUnit(v.vrated, "V")}`,
  spice: (i, n, c) => {
    const nm = c.name("C");
    const ic = i.params.ic?.trim() ? ` IC=${sv(i.params.ic, "V")}` : "";
    const esr = parseSpice(i.params.esr ?? "") || 0;
    if (!(esr > 0)) return [`${nm} ${n[0]} ${n[1]} ${sv(i.params.C, "F")}${ic}`, ...holdIc(c, nm, n[0], n[1], i.params.ic)];
    return [`${nm} ${n[0]} ${nm}_e ${sv(i.params.C, "F")}${ic}`, `R${nm}_esr ${nm}_e ${n[1]} ${esr}`, ...holdIc(c, nm, n[0], `${nm}_e`, i.params.ic)];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/** Motional inductance of a crystal from its series-resonant frequency and motional capacitance. */
export const crystalL = (params: Record<string, string>) => {
  const f = parseSpice(params.freq ?? "") || 1e6;
  const cm = parseSpice(params.cm ?? "") || 10e-15;
  return 1 / ((2 * Math.PI * f) ** 2 * cm);
};

const crystal: PartDef = {
  type: "crystal",
  title: "Quartz crystal",
  category: "Passive",
  prefix: "L",
  keywords: ["crystal", "xtal", "quartz", "resonator", "oscillator", "32.768", "pierce", "clock"],
  description:
    "Quartz resonator, as its standard equivalent circuit: a series motional R, L and C (resonant at the set frequency, with a very high Q) in parallel with the holder capacitance C0. An AC sweep across the frequency shows its sharp series and parallel resonances. Oscillators built with it take many cycles to start, so transient runs need patience.",
  pins: H2,
  box: { x: -30, y: -14, w: 60, h: 28 },
  symbol: { paths: ["M-30 0H-10 M10 0H30", "M-10 -12V12 M10 -12V12", "M-6 -9H6V9H-6Z"] },
  params: [
    p("freq", "Frequency", "1Meg", "Hz"),
    p("rm", "Series resistance (ESR)", "50", "Ω"),
    p("cm", "Motional capacitance", "10f", "F"),
    p("c0", "Holder capacitance C0", "4p", "F"),
  ],
  summary: (v) => withUnit(v.freq, "Hz"),
  spice: (i, n, c) => {
    const nm = c.name("L");
    return [
      // the current through both of its branches, not only the resonant one
      `V${nm}_s ${n[0]} ${nm}_s 0`,
      `${nm} ${nm}_s ${nm}_a ${crystalL(i.params)}`,
      `C${nm}_m ${nm}_a ${nm}_b ${sv(i.params.cm, "F")}`,
      `R${nm}_m ${nm}_b ${n[1]} ${sv(i.params.rm, "Ω")}`,
      `C${nm}_0 ${nm}_s ${n[1]} ${sv(i.params.c0, "F")}`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

const speaker: PartDef = {
  type: "speaker",
  title: "Loudspeaker",
  category: "Passive",
  prefix: "R",
  keywords: ["speaker", "loudspeaker", "8 ohm", "audio", "voice coil", "headphone", "sound"],
  description:
    "A loudspeaker as an amplifier sees it: its voice coil's resistance and inductance in series (an 8 Ω speaker is about 6.5 Ω plus a fraction of a millihenry). It makes no sound by itself here; drive it with an AC signal and look at the power it takes. Live simulation warns when it takes more than its power rating.",
  pins: [
    { name: "+", x: -30, y: -10 },
    { name: "−", x: -30, y: 10 },
  ],
  box: { x: -30, y: -20, w: 46, h: 40 },
  symbol: { paths: ["M-30 -10H-14 M-30 10H-14", "M-14 -8H-6V8H-14Z", "M-6 -8L8 -18V18L-6 8"], texts: [{ x: -26, y: -13, t: "+", size: 6 }] },
  params: [p("rdc", "Coil resistance", "6.5", "Ω"), p("lvc", "Coil inductance", "0.3m", "H"), p("prated", "Power rating", "1", "W", { help: "warns above this" })],
  summary: (v) => `${withUnit(v.rdc, "Ω")} ${withUnit(v.prated, "W")}`,
  spice: (i, n, c) => {
    const nm = c.name("R");
    const l = parseSpice(i.params.lvc ?? "") || 0;
    if (!(l > 0)) return [`${nm} ${n[0]} ${n[1]} ${sv(i.params.rdc, "Ω")}`];
    return [`${nm} ${n[0]} ${nm}_l ${sv(i.params.rdc, "Ω")}`, `L${nm} ${nm}_l ${n[1]} ${l}`];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/* ----------------------------- sensors & output ----------------------------- */

export const BATTERIES: Record<string, { label: string; v: number; r: number }> = {
  aa: { label: "AA alkaline (1.5 V, 0.15 Ω)", v: 1.5, r: 0.15 },
  aaa: { label: "AAA alkaline (1.5 V, 0.3 Ω)", v: 1.5, r: 0.3 },
  pp3: { label: "9 V PP3 (9 V, 1.5 Ω)", v: 9, r: 1.5 },
  liion: { label: "Li-ion cell (3.7 V, 50 mΩ)", v: 3.7, r: 0.05 },
  cr2032: { label: "CR2032 coin cell (3 V, 15 Ω)", v: 3, r: 15 },
  lead12: { label: "12 V lead-acid (12.6 V, 10 mΩ)", v: 12.6, r: 0.01 },
};

/** Open-circuit voltage and internal resistance of a battery instance. */
export function batteryVR(params: Record<string, string>): { v: number; r: number } {
  const b = BATTERIES[params.type];
  if (b) return { v: b.v, r: b.r };
  return { v: parseSpice(params.V ?? "") || 0, r: Math.max(parseSpice(params.rint ?? "") || 0, 1e-6) };
}

const battery: PartDef = {
  type: "battery",
  title: "Battery",
  category: "Sources",
  prefix: "V",
  keywords: ["cell", "aa", "9v", "li-ion", "lipo", "coin cell", "lead acid"],
  description:
    "A battery: its open-circuit voltage behind an internal resistance, so its terminal voltage sags under load. Pick a common type, or Custom to set the voltage and internal resistance yourself.",
  pins: V2,
  box: { x: -14, y: -30, w: 28, h: 60 },
  symbol: { paths: ["M0 -30V-9 M0 9V30", "M-12 -9H12 M-6 -4H6 M-12 3H12 M-6 8H6", "M8 -20H14 M11 -23V-17"] },
  params: [
    select("type", "Type", "pp3", [...Object.entries(BATTERIES).map(([k, b]) => [k, b.label] as [string, string]), ["custom", "Custom"]]),
    p("V", "Voltage (custom)", "9", "V", { help: "Used when Type is Custom" }),
    p("rint", "Internal resistance (custom)", "1", "Ω", { help: "Used when Type is Custom" }),
  ],
  summary: (v) => withUnit(String(batteryVR(v).v), "V"),
  spice: (i, n, c) => {
    const { v, r } = batteryVR(i.params);
    const nm = c.name("V");
    return [`${nm} ${n[0]} ${nm}_m DC ${v}`, `R${nm}_i ${nm}_m ${n[1]} ${r}`];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

/** Light level (lux) from the LDR's 0–100 % slider: 0.1 lux (dark room) to 100,000 lux (sunlight), log scale. */
export const ldrLux = (pct: string) => 10 ** (-1 + (6 * Math.min(100, Math.max(0, parseFloat(pct) || 0))) / 100);

export function ldrResistance(params: Record<string, string>): number {
  const r10 = parseSpice(params.r10) || 20e3;
  const gamma = parseFloat(params.gamma) || 0.7;
  const rdark = parseSpice(params.rdark) || 1e6;
  return Math.min(rdark, r10 * (ldrLux(params.light) / 10) ** -gamma);
}

const ldr: PartDef = {
  type: "ldr",
  title: "Light-dependent resistor (LDR)",
  category: "Sensors",
  prefix: "R",
  keywords: ["photoresistor", "photocell", "light sensor", "cds", "lux"],
  description:
    "Photoresistor: its resistance falls as light increases, R = R₁₀ × (lux / 10)^−γ, up to its dark resistance. Drag the light slider in the properties panel with live simulation on to see the circuit respond.",
  pins: H2,
  box: { x: -30, y: -24, w: 60, h: 32 },
  symbol: { paths: ["M-30 0H-14 M14 0H30", "M-14 -6H14V6H-14Z", "M-16 -22L-8 -12 M-8 -12L-12 -13 M-8 -12L-9 -16", "M-4 -22L4 -12 M4 -12L0 -13 M4 -12L3 -16"] },
  params: [
    p("light", "Light level", "50", "%", { kind: "range", min: 0, max: 100, help: "0 % ≈ 0.1 lux (dark), 50 % ≈ 100 lux (indoors), 100 % ≈ 100,000 lux (sunlight)" }),
    p("r10", "Resistance at 10 lux", "20k", "Ω"),
    p("gamma", "Gamma (slope)", "0.7"),
    p("rdark", "Dark resistance", "1Meg", "Ω"),
  ],
  summary: (v) => `${eng(ldrLux(v.light), "lux", 2)} · ${eng(ldrResistance(v), "Ω", 2)}`,
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${ldrResistance(i.params)}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

export function ntcResistance(params: Record<string, string>): number {
  const r25 = parseSpice(params.r25) || 10e3;
  const beta = parseSpice(params.beta) || 3950;
  const t = (parseFloat(params.temp) || 0) + 273.15;
  return r25 * Math.exp(beta * (1 / t - 1 / 298.15));
}

const thermistor: PartDef = {
  type: "thermistor",
  title: "Thermistor (NTC)",
  category: "Sensors",
  prefix: "R",
  keywords: ["ntc", "temperature sensor", "thermal"],
  description:
    "NTC thermistor: its resistance falls as it gets hotter, R = R₂₅ × e^(β(1/T − 1/298.15 K)). Drag the temperature slider in the properties panel with live simulation on to see the circuit respond.",
  pins: H2,
  box: { x: -30, y: -14, w: 60, h: 26 },
  symbol: { paths: ["M-30 0H-14 M14 0H30", "M-14 -6H14V6H-14Z", "M-18 10L14 -10H20"], texts: [{ x: -22, y: -9, t: "−t°", size: 6 }] },
  params: [
    p("temp", "Temperature", "25", "°C", { kind: "range", min: -40, max: 150 }),
    p("r25", "Resistance at 25 °C", "10k", "Ω"),
    p("beta", "Beta (β)", "3950", "K"),
  ],
  summary: (v) => `${v.temp}°C · ${eng(ntcResistance(v), "Ω", 2)}`,
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${ntcResistance(i.params)}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/** Is an (active) buzzer sounding, given its live current? */
export function buzzerOn(params: Record<string, string>, i: number | undefined): boolean {
  if (i === undefined) return false;
  const irated = parseSpice(params.irated) || 0.025;
  return Math.abs(i) >= 0.5 * irated;
}

const buzzer: PartDef = {
  type: "buzzer",
  title: "Buzzer (active)",
  category: "Passive",
  prefix: "R",
  keywords: ["beeper", "piezo", "alarm", "sounder", "speaker"],
  description:
    "Active buzzer: it has its own oscillator, so it beeps whenever it gets enough DC voltage. Electrically it is a load drawing its rated current at its rated voltage. In live simulation it shows sound waves when it gets at least half its rated current, and can play a tone (turn Sound on in the properties panel).",
  pins: V2,
  box: { x: -16, y: -30, w: 32, h: 60 },
  symbol: {
    paths: ["M0 -30V-12 M0 12V30", "M-12 -12H12V12H-12Z", "M-7 -4A9 9 0 0 1 7 -4 M-4 1A5 5 0 0 1 4 1", "M14 -22H20 M17 -25V-19"],
    circles: [{ cx: 0, cy: 6, r: 1.6 }],
  },
  params: [
    p("vrated", "Rated voltage", "5", "V"),
    p("irated", "Rated current", "25m", "A"),
    p("freq", "Tone", "2.3k", "Hz"),
    select("sound", "Sound in live mode", "off", [["off", "Off"], ["on", "On"]]),
  ],
  summary: (v) => `${withUnit(v.vrated, "V")} ${withUnit(v.freq, "Hz")}`,
  spice: (i, n, c) => {
    const r = (parseSpice(i.params.vrated) || 5) / (parseSpice(i.params.irated) || 0.025);
    return [`${c.name("R")} ${n[0]} ${n[1]} ${r}`];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

const rgbRow = (y: number) => [`M-30 ${y}H-6`, `M6 ${y}H8`];
const rgbLed: PartDef = {
  type: "rgbled",
  title: "RGB LED (common cathode)",
  category: "Semiconductors",
  prefix: "D",
  keywords: ["rgb", "colour", "color", "multicolor", "light"],
  description:
    "Red, green and blue LEDs in one package with a shared cathode (K). In live simulation it glows in the mix of colours set by each anode's current (full brightness at the rated current).",
  pins: [
    { name: "R", x: -30, y: -20 },
    { name: "G", x: -30, y: 0 },
    { name: "B", x: -30, y: 20 },
    { name: "K", x: 30, y: 0 },
  ],
  box: { x: -30, y: -28, w: 60, h: 56 },
  symbol: {
    paths: [...rgbRow(-20), ...rgbRow(0), ...rgbRow(20), "M8 -26V26 M8 0H30", "M12 -24L18 -30 M15 -30H18V-27"],
    fills: [-20, 0, 20].map((y) => `M-6 ${y - 6}L6 ${y}L-6 ${y + 6}Z`),
    texts: [
      { x: -24, y: -23, t: "R", size: 6 },
      { x: -24, y: -3, t: "G", size: 6 },
      { x: -24, y: 17, t: "B", size: 6 },
    ],
  },
  params: [p("irated", "Rated current (each)", "20m", "A")],
  spice: (_i, n, c) => {
    const d = c.name("D");
    return (["red", "green", "blue"] as const).map((col, k) => {
      const { name, text } = ledModel(col);
      c.model(text);
      return `${d}_${col[0]} ${n[k]} ${n[3]} ${name}`;
    });
  },
  channels: (s) => ["r", "g", "b"].map((k) => ({ save: `@${s.toLowerCase()}_${k}[id]`, vector: `i(@${s.toLowerCase()}_${k}[id])` })),
  channelNames: ["R", "G", "B"],
};

/* 7-segment display: seven LEDs (a–g) with a common cathode; segments light from their live current. */
const SEGS = ["a", "b", "c", "d", "e", "f", "g"] as const;
/** segment outlines on a 16 × 30 digit centred at (6, 0), slanted slightly like a real display */
const SEG_SHAPES: Record<(typeof SEGS)[number], string> = {
  a: "M-0.5 -15H12.5L10.5 -13H1.5Z",
  b: "M13 -14.5L13.6 -1.5L11.8 -0.5L11 -12.5Z",
  c: "M13.6 0.5L14.2 13.5L12.2 11.5L11.8 1.5Z",
  d: "M1 13H12L14 15H-1Z",
  e: "M-1.6 0.5L0.4 1.5L-0.2 11.5L-2.2 13.5Z",
  f: "M-2 -14.5L0 -12.5L-0.6 -1.5L-2.4 -0.5Z",
  g: "M0 0H12L11 1H1Z M0 0H12L11 -1H1Z",
};
const seg7Sym = (lit: string, color = "red"): Symbol => ({
  paths: [
    "M-16 -26H28V26H-16Z",
    SEGS.map((_, i) => `M-30 ${-30 + 10 * i}H-16`).join(" "),
    "M0 26V40",
    ...SEGS.filter((k) => !lit.includes(k)).map((k) => SEG_SHAPES[k]),
  ],
  lit: SEGS.filter((k) => lit.includes(k)).map((k) => ({ d: SEG_SHAPES[k], color: (LED_COLORS[color] ?? LED_COLORS.red).color })),
  texts: SEGS.map((k, i) => ({ x: -21, y: -31.5 + 10 * i, t: k, size: 5 })),
});

const seg7: PartDef = {
  type: "seg7",
  title: "7-segment display (common cathode)",
  category: "Semiconductors",
  prefix: "D",
  keywords: ["7 segment", "seven segment", "7-segment", "display", "digit", "numeric", "led display"],
  description:
    "One digit of seven LED segments a–g with a shared cathode (COM to ground). Drive each segment through its own resistor (about 330 Ω from 5 V). In live simulation a segment lights when its current passes about 5% of the rated current.",
  pins: [...SEGS.map((k, i) => ({ name: k, x: -30, y: -30 + 10 * i })), { name: "COM", x: 0, y: 40 }],
  box: { x: -30, y: -34, w: 58, h: 74 },
  symbol: seg7Sym(""),
  params: [select("color", "Colour", "red", Object.keys(LED_COLORS).map((k) => [k, k[0].toUpperCase() + k.slice(1)] as [string, string])), p("irated", "Rated current (each)", "20m", "A")],
  summary: (v) => v.color,
  spice: (i, n, c) => {
    const d = c.name("D");
    const { name, text } = ledModel(i.params.color);
    c.model(text);
    return SEGS.map((k, j) => `${d}_${k} ${n[j]} ${n[7]} ${name}`);
  },
  channels: (s) => SEGS.map((k) => ({ save: `@${s.toLowerCase()}_${k}[id]`, vector: `i(@${s.toLowerCase()}_${k}[id])` })),
  channelNames: [...SEGS],
};

/** Which segments of a 7-segment display are lit, from their live currents. */
export function seg7Lit(params: Record<string, string>, ch: number[] | undefined): string {
  if (!ch) return "";
  const ir = parseSpice(params.irated) || 0.02;
  return SEGS.filter((_, k) => ch[k] > 0.05 * ir).join("");
}

/* ----------------------------- switches ----------------------------- */

const LEAD_H2 = "M-30 0H-14 M14 0H30";
const CONTACTS = [
  { cx: -14, cy: 0, r: 2.5 },
  { cx: 14, cy: 0, r: 2.5 },
];
const onOff = (on: boolean, p: Record<string, string>) => sv(on ? p.ron : p.roff, "Ω");
const contactParams = [p("ron", "On resistance", "10m", "Ω"), p("roff", "Off resistance", "1G", "Ω")];
const rCurrent = (s: string) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` });

const switchSym = (closed: boolean): Symbol => ({
  paths: [LEAD_H2, closed ? "M-12 -1 L13 -3" : "M-12 -1 L11 -13"],
  circles: CONTACTS,
});

/* A miniature circuit breaker: a switch that opens itself on overcurrent. */
const BREAKER_CURVES: Record<string, number> = { B: 5, C: 10, D: 20 };
/** Breakers carry 1.13 × their rating indefinitely and trip on a lasting current above it (IEC 60898). */
export const BREAKER_HOLD = 1.13;
/** Thermal time constant of the trip element: at 2 × rating it trips in about 20 s, at 3 × in about 9 s. */
const BREAKER_TAU = 60;
/** The current at which a breaker trips instantly (its magnetic trip). */
export const breakerInstant = (params: Record<string, string>) => (BREAKER_CURVES[params.curve] ?? 5) * (parseSpice(params.rating ?? "") || 16);

const breakerSym = (closed: boolean): Symbol => ({
  // IEC: a switch with a cross on its fixed contact
  paths: [LEAD_H2, closed ? "M-12 -1 L13 -3" : "M-12 -1 L11 -13", "M10 -4 L18 4 M18 -4 L10 4"],
  circles: [CONTACTS[0]],
});

const breaker: PartDef = {
  type: "breaker",
  title: "Circuit breaker (MCB)",
  category: "Switches",
  prefix: "R",
  keywords: ["mcb", "breaker", "protection", "overcurrent", "trip", "consumer unit", "fuse box"],
  description:
    "A miniature circuit breaker: a switch that opens itself when too much current flows, and can be reset. Its thermal trip lets a short surge through but trips on a lasting overload: above 1.13 × its rating, sooner the bigger the overload (about 20 s at twice the rating). Its magnetic trip opens at once on a short circuit: at 5, 10 or 20 × the rating for curves B, C and D. In live simulation it trips when the steady current is over 1.13 × its rating; a transient run models both trips over time. Double-click it to switch it off and on, or to reset it once tripped.",
  pins: H2,
  box: { x: -30, y: -16, w: 60, h: 22 },
  symbol: breakerSym(true),
  params: [
    p("rating", "Rated current", "16", "A"),
    select("curve", "Trip curve", "B", [
      ["B", "B (instant at 5 × rating)"],
      ["C", "C (instant at 10 × rating)"],
      ["D", "D (instant at 20 × rating)"],
    ]),
    select("state", "State", "on", [
      ["on", "On"],
      ["off", "Off"],
      ["tripped", "Tripped"],
    ]),
    ...contactParams,
  ],
  summary: (v) => (v.state === "tripped" ? "tripped" : v.state === "off" ? "off" : `${v.curve ?? "B"}${parseSpice(v.rating) || 16}`),
  toggle: (v) => ({ state: v.state === "on" ? "off" : "on" }),
  spice: (i, n, c) => {
    const r = c.name("R");
    const q = i.params;
    const on = q.state === "on";
    const sense = `V${r}_s`;
    // the sense source measures the current in every analysis, so live and transient runs read the same vector
    const lines = [`${sense} ${n[0]} ${r}_a 0`];
    if (c.analysis !== "tran" || !on) return [...lines, `${r} ${r}_a ${n[1]} ${onOff(on, q)}`];
    const rating = parseSpice(q.rating) || 16;
    const ron = Math.max(parseSpice(q.ron) || 0.01, 1e-6);
    const th = `${r}_th`;
    const tr = `${r}_tr`;
    c.model(`.ic v(${th})=0 v(${tr})=0`);
    const hold2 = (BREAKER_HOLD * BREAKER_HOLD).toFixed(4);
    return [
      ...lines,
      // contact: closed until the trip node rises past 0.5, then open (smoothly, for the solver)
      `B${r} ${r}_a ${n[1]} I=V(${r}_a,${n[1]})*(${1 / ron}*0.5*(1-tanh(40*(V(${tr})-0.5)))+1e-9)`,
      // thermal element: heats as (I/rating)², cools with time constant τ (C = τ, R = 1)
      `C${r}_th ${th} 0 ${BREAKER_TAU}`,
      `R${r}_th ${th} 0 1`,
      `B${r}_th 0 ${th} I=(I(${sense})/${rating})^2`,
      // trip latch: starts charging once the heat passes 1.13² or the current passes the magnetic trip;
      // past 0.3 it drives itself on to 1 (the mechanism snaps open), so the opening contact can't undo it
      `C${r}_tr ${tr} 0 1m`,
      `R${r}_tr ${tr} 0 1G`,
      `B${r}_tr 0 ${tr} I=(1.02-V(${tr}))*(0.5*(1+tanh(60*(max(V(${th})/${hold2}, abs(I(${sense}))/${breakerInstant(q)})-1)))+0.5*(1+tanh(40*(V(${tr})-0.3))))`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

/* A residual-current device: trips when the live and neutral currents differ (current leaking to earth). */
const rcdSym = (closed: boolean): Symbol => ({
  paths: [
    // live and neutral pass through the sensing core, then through the two contacts
    "M-30 -10H8 M-30 10H8 M24 -10H30 M24 10H30",
    closed ? "M8 -10L24 -11 M8 10L24 9" : "M8 -10L22 -20 M8 10L22 0",
    "M16 -16V12",
    "M-24 -20H0V20H-24Z",
  ],
  texts: [{ x: -12, y: 31, t: "IΔ", size: 8 }],
});

const rcd: PartDef = {
  type: "rcd",
  title: "Residual-current device (RCD)",
  category: "Switches",
  prefix: "R",
  keywords: ["rcd", "rccb", "gfci", "elcb", "earth leakage", "ground fault", "shock", "residual current", "safety"],
  description:
    "Switches both live and neutral, and trips when the current going out on live does not all come back on neutral: the difference is leaking to earth, perhaps through a person. A 30 mA RCD trips within about 40 ms, long before a shock through the body can stop the heart, and works even where an overcurrent breaker never would (220 mA through a person is nothing to a 16 A breaker). Its part current is that residual current. In live simulation it trips when the steady residual current is over its rating; a transient run models its quick trip. Double-click it to switch it off and on, or to reset it.",
  pins: [
    { name: "L in", x: -30, y: -10 },
    { name: "N in", x: -30, y: 10 },
    { name: "L out", x: 30, y: -10 },
    { name: "N out", x: 30, y: 10 },
  ],
  box: { x: -30, y: -22, w: 60, h: 44 },
  symbol: rcdSym(true),
  params: [
    p("idn", "Rated residual current IΔn", "30m", "A"),
    select("state", "State", "on", [
      ["on", "On"],
      ["off", "Off"],
      ["tripped", "Tripped"],
    ]),
    ...contactParams,
  ],
  summary: (v) => (v.state === "tripped" ? "tripped" : v.state === "off" ? "off" : `IΔ ${withUnit(v.idn, "A")}`),
  toggle: (v) => ({ state: v.state === "on" ? "off" : "on" }),
  sparePins: true,
  spice: (i, n, c) => {
    const r = c.name("R");
    const q = i.params;
    const on = q.state === "on";
    const [lIn, nIn, lOut, nOut] = n;
    const res = `${r}_res`;
    // sense both conductors; the residual is what goes out on live and does not come back on neutral
    const lines = [`V${r}_l ${lIn} ${r}_l 0`, `V${r}_n ${nIn} ${r}_n 0`, `B${r}_res ${res} 0 V=I(V${r}_l)+I(V${r}_n)`];
    if (c.analysis !== "tran" || !on) return [...lines, `${r}_cl ${r}_l ${lOut} ${onOff(on, q)}`, `${r}_cn ${r}_n ${nOut} ${onOff(on, q)}`];
    const idn = parseSpice(q.idn) || 0.03;
    const ron = Math.max(parseSpice(q.ron) || 0.01, 1e-6);
    const h = `${r}_h`;
    const tr = `${r}_tr`;
    c.model(`.ic v(${h})=0 v(${tr})=0`);
    const g = `(${1 / ron}*0.5*(1-tanh(40*(V(${tr})-0.5)))+1e-9)`;
    return [
      ...lines,
      `B${r}_cl ${r}_l ${lOut} I=V(${r}_l,${lOut})*${g}`,
      `B${r}_cn ${r}_n ${nOut} I=V(${r}_n,${nOut})*${g}`,
      // the mean square residual over about 10 ms (half a mains cycle) against IΔn²
      `C${r}_h ${h} 0 10m`,
      `R${r}_h ${h} 0 1`,
      `B${r}_h 0 ${h} I=(V(${res})/${idn})^2`,
      `C${r}_tr ${tr} 0 1m`,
      `R${r}_tr ${tr} 0 1G`,
      `B${r}_tr 0 ${tr} I=(1.02-V(${tr}))*(0.5*(1+tanh(60*(V(${h})-1)))+0.5*(1+tanh(40*(V(${tr})-0.3))))`,
    ];
  },
  current: (s) => ({ vector: `v(${s.toLowerCase()}_res)` }),
};

const sw: PartDef = {
  type: "switch",
  title: "Switch (SPST)",
  category: "Switches",
  prefix: "R",
  keywords: ["toggle", "spst", "on off"],
  description: "Single-pole single-throw switch, modelled as a very small or very large resistance. Double-click it on the canvas to toggle.",
  pins: H2,
  box: { x: -30, y: -14, w: 60, h: 18 },
  symbol: switchSym(false),
  params: [select("state", "State", "open", [["open", "Open"], ["closed", "Closed"]]), ...contactParams],
  summary: (v) => (v.state === "closed" ? "closed" : "open"),
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${onOff(i.params.state === "closed", i.params)}`],
  current: rCurrent,
  toggle: (v) => ({ state: v.state === "closed" ? "open" : "closed" }),
};

const spdtSym = (pos: string): Symbol => ({
  paths: ["M-30 0H-14 M14 -10H30 M14 10H30", pos === "B" ? "M-12 1 L12.5 8.5" : "M-12 -1 L12.5 -8.5"],
  circles: [
    { cx: -14, cy: 0, r: 2.5 },
    { cx: 14, cy: -10, r: 2.5 },
    { cx: 14, cy: 10, r: 2.5 },
  ],
  texts: [
    { x: 22, y: -14, t: "A", size: 7 },
    { x: 22, y: 19, t: "B", size: 7 },
  ],
});

const spdt: PartDef = {
  type: "spdt",
  title: "Switch (SPDT)",
  category: "Switches",
  prefix: "R",
  keywords: ["changeover", "toggle", "selector", "two way"],
  description: "Single-pole double-throw (changeover) switch: the common pin connects to A or to B. Double-click it on the canvas to flip it.",
  pins: [
    { name: "COM", x: -30, y: 0 },
    { name: "A", x: 30, y: -10 },
    { name: "B", x: 30, y: 10 },
  ],
  box: { x: -30, y: -16, w: 60, h: 32 },
  symbol: spdtSym("A"),
  params: [select("pos", "Position", "A", [["A", "COM–A"], ["B", "COM–B"]]), ...contactParams],
  summary: (v) => (v.pos === "B" ? "→ B" : "→ A"),
  spice: (i, n, c) => {
    const r = c.name("R");
    return [`${r} ${n[0]} ${n[1]} ${onOff(i.params.pos !== "B", i.params)}`, `${r}_b ${n[0]} ${n[2]} ${onOff(i.params.pos === "B", i.params)}`];
  },
  toggle: (v) => ({ pos: v.pos === "B" ? "A" : "B" }),
};

const buttonSym = (nc: boolean, pressed: boolean): Symbol => {
  const bar = nc ? (pressed ? 10 : 3) : pressed ? -3 : -8;
  const top = pressed ? -13 : -18;
  return { paths: [LEAD_H2, `M-16 ${bar}H16 M0 ${bar}V${top} M-6 ${top}H6`], circles: CONTACTS };
};

const button = (nc: boolean): PartDef => ({
  type: nc ? "button_nc" : "button_no",
  title: nc ? "Push button (NC)" : "Push button (NO)",
  category: "Switches",
  prefix: "R",
  keywords: ["push button", "pushbutton", "momentary", "tactile", nc ? "normally closed" : "normally open"],
  description: nc
    ? "Momentary push button, normally closed: it conducts until pressed. Press and hold it on the canvas to open it; it springs back when you let go."
    : "Momentary push button, normally open: it conducts only while pressed. Press and hold it on the canvas to close it; it springs back when you let go.",
  pins: H2,
  box: { x: -30, y: -20, w: 60, h: nc ? 33 : 24 },
  symbol: buttonSym(nc, false),
  params: [
    select("pressed", "State", "no", [["no", "Released"], ["yes", "Pressed (held)"]]),
    p("hold", "Transient: press for", "0", "s", { help: "pressed from the start of a transient run for this long, then released (0: off)" }),
    ...contactParams,
  ],
  summary: (v) => (v.pressed === "yes" ? "pressed" : (parseSpice(v.hold ?? "") || 0) > 0 ? `${withUnit(v.hold, "s")} press` : ""),
  spice: (i, n, c) => {
    const r = c.name("R");
    const hold = parseSpice(i.params.hold ?? "") || 0;
    if (!(hold > 0) || c.analysis !== "tran" || i.params.pressed === "yes") return [`${r} ${n[0]} ${n[1]} ${onOff((i.params.pressed === "yes") !== nc, i.params)}`];
    // a timed press: the contact (in series with Ron, so the current still reads) follows a 1 → 0 step at `hold`
    c.model(`.model OC_BTN_HOLD SW(Ron=1u Roff=${onOff(false, i.params)} Vt=0.5 Vh=0)`);
    const [on, off] = nc ? ["0", "1"] : ["1", "0"];
    return [
      `${r} ${n[0]} ${r}_m ${onOff(true, i.params)}`,
      `S${r} ${r}_m ${n[1]} ${r}_t 0 OC_BTN_HOLD`,
      `V${r}_t ${r}_t 0 PWL(0 ${on} ${hold} ${on} ${hold + 1e-3} ${off})`,
    ];
  },
  current: rCurrent,
  press: { pressed: "yes" },
});

/** Relay symbol: coil on the left, contacts on the right. `nc` adds the normally closed contact (SPDT). */
const relaySym = (on: boolean, nc = true): Symbol => ({
  paths: [
    "M-30 -20H-15V-10 M-30 20H-15V10 M-22 -10H-8V10H-22Z M-22 10L-8 -10",
    "M-5 0H-1 M3 0H7",
    nc ? "M30 -20H18 M30 0H18 M30 20H10" : "M30 -20H18 M30 20H10",
    on ? "M10 18 L17 -17" : "M10 18 L17 3",
  ],
  circles: [{ cx: 18, cy: -20, r: 2.5 }, ...(nc ? [{ cx: 18, cy: 0, r: 2.5 }] : []), { cx: 10, cy: 20, r: 2.5 }],
  texts: [{ x: 25, y: -24, t: "NO", size: 6 }, ...(nc ? [{ x: 25, y: -4, t: "NC", size: 6 }] : [])],
});

const vNode = (n: string) => (n === "0" ? "0" : `V(${n})`);

/** Coil inductance when none is given: a small relay's, about 1 ms with its resistance. */
const RELAY_L = "100m";

/**
 * A relay's coil: its resistance and inductance in series, and what limits the spike when it is cut
 * off: the winding's own capacitance, and the iron's losses as a resistor across it. Together they
 * let a small coil reach a few hundred volts, as a real one does, rather than the megavolts an ideal
 * inductor would. `<r>_ctl` is the voltage across the resistance, so it follows the current.
 */
function relayCoil(r: string, a: string, b: string, params: Record<string, string>): string[] {
  const typed = params.lcoil?.trim() || RELAY_L;
  const l = parseSpice(typed);
  if (l === 0) return [`${r} ${a} ${b} ${sv(params.rcoil, "Ω")}`, `B${r}_c ${r}_ctl 0 V=abs(${vNode(a)}-${vNode(b)})`];
  const m = `${r}_m`;
  return [
    `${r} ${a} ${m} ${sv(params.rcoil, "Ω")}`,
    `L${r}_l ${m} ${b} ${sv(typed, "H")}`,
    `C${r}_w ${a} ${b} 1n`,
    `R${r}_w ${a} ${b} ${Math.max(10e3, 100 * (parseSpice(params.rcoil) || 100))}`,
    `B${r}_c ${r}_ctl 0 V=abs(${vNode(a)}-${vNode(m)})`,
  ];
}

/**
 * Relay with a coil (A1, A2) and either a changeover contact (SPDT: NO, NC, COM)
 * or a single normally open one (4-pin SPST: NO, COM). NO and COM sit at the same
 * place on both, so one can replace the other without rewiring.
 */
const relayDef = (nc: boolean): PartDef => ({
  type: nc ? "relay" : "relay_spst",
  title: nc ? "Relay (SPDT)" : "Relay (SPST)",
  category: "Switches",
  prefix: "R",
  keywords: nc
    ? ["coil", "electromechanical", "contactor", "changeover"]
    : ["coil", "electromechanical", "contactor", "4 pin", "4-pin", "four pin", "automotive", "spst", "normally open", "make contact"],
  description: nc
    ? "Electromechanical relay with one changeover contact. The coil has resistance and inductance; when its current (either polarity) reaches what the pull-in voltage drives through it, COM switches from NC to NO. Switch the coil off with a transistor and its inductance throws a spike of hundreds of volts, so put a flyback diode across it. In live simulation the contact on the symbol moves. In a transient run it releases at 90 % of that current. Contact bounce is not modelled."
    : "4-pin relay with one normally open contact, like an automotive or module relay (coil 85/86, contact 30/87). The coil has resistance and inductance; when its current (either polarity) reaches what the pull-in voltage drives through it, COM connects to NO, otherwise the contact is open. Switch the coil off with a transistor and its inductance throws a spike of hundreds of volts, so put a flyback diode across it. In live simulation the contact on the symbol moves. In a transient run it releases at 90 % of that current. Contact bounce is not modelled.",
  pins: [
    { name: "A1", x: -30, y: -20 },
    { name: "A2", x: -30, y: 20 },
    { name: "NO", x: 30, y: -20 },
    ...(nc ? [{ name: "NC", x: 30, y: 0 }] : []),
    { name: "COM", x: 30, y: 20 },
  ],
  box: { x: -30, y: -28, w: 60, h: 54 },
  symbol: relaySym(false, nc),
  params: [p("rcoil", "Coil resistance", "100", "Ω"), p("lcoil", "Coil inductance", RELAY_L, "H", { help: "0 for a coil without inductance" }), p("vpull", "Pull-in voltage", "3.75", "V"), ...contactParams],
  summary: (v) => `${withUnit(v.vpull, "V")} coil`,
  spice: (i, n, c) => {
    const r = c.name("R");
    const vt = parseSpice(i.params.vpull) || 3.75;
    // In a transient run it lets go at 90 % of its pull-in current. Without a gap the contact chatters as
    // the coil's current drifts past the threshold. A live run has no before and after, so it has no gap.
    const vh = c.analysis === "tran" ? vt * 0.05 : 0;
    const sw = (name: string, vtSigned: number) => `${name} SW(Ron=${onOff(true, i.params)} Roff=${onOff(false, i.params)} Vt=${+vtSigned.toPrecision(9)} Vh=${+vh.toPrecision(9)})`;
    // relays that differ in any of these need a model each
    const kind = [vt, i.params.ron, i.params.roff].join("_").replace(/[^\w]/g, "_");
    const mOn = `OC_RLY_ON_${kind}`;
    c.model(`.model ${sw(mOn, vt - vh)}`);
    const ctl = `${r}_ctl`;
    const com = n[nc ? 4 : 3];
    // the contact follows the coil's current: the voltage across its resistance alone
    const lines = [...relayCoil(r, n[0], n[1], i.params), `S${r}_no ${com} ${n[2]} ${ctl} 0 ${mOn}`];
    // a contact with nothing on it floats, and closing it mid-run would leave the solver a singular matrix
    [n[2], com].forEach((net, k) => c.loose?.(net) && lines.push(`R${r}_f${k} ${net} 0 1G`));
    if (nc) {
      const mOff = `OC_RLY_OFF_${kind}`;
      c.model(`.model ${sw(mOff, -vt + vh)}`);
      lines.push(`S${r}_nc ${com} ${n[3]} 0 ${ctl} ${mOff}`);
    }
    return lines;
  },
  current: rCurrent,
});

const relay = relayDef(true);
const relaySpst = relayDef(false);

/** Part types that are relays (their contact follows the coil). */
export const isRelay = (type: string) => type === "relay" || type === "relay_spst";

/** Is a relay pulled in, given its live coil current? */
export function relayEnergized(params: Record<string, string>, coilI: number | undefined): boolean {
  if (coilI === undefined) return false;
  const vt = parseSpice(params.vpull) || 3.75;
  return Math.abs(coilI) * (parseSpice(params.rcoil) || 100) >= vt;
}

const vswitch: PartDef = {
  type: "vswitch",
  title: "Voltage-controlled switch",
  category: "Switches",
  prefix: "S",
  keywords: ["voltage controlled switch", "analog switch", "spice switch", "sw", "ideal switch", "electronic switch"],
  description:
    "An ideal electronic switch (SPICE S element): pins 1 and 2 connect (on resistance) while the control voltage V(ctl+) − V(ctl−) is above the threshold, and are open (off resistance) below it. Set a hysteresis to make it snap: it then turns on above threshold + hysteresis and off below threshold − hysteresis. The control pins draw no current.",
  pins: [
    { name: "1", x: -30, y: 0 },
    { name: "2", x: 30, y: 0 },
    { name: "ctl+", x: -10, y: 30 },
    { name: "ctl−", x: 10, y: 30 },
  ],
  box: { x: -30, y: -14, w: 60, h: 44 },
  symbol: {
    paths: [LEAD_H2, "M-12 -1 L11 -13", "M-10 30V12 M10 30V12 M-14 12H14", "M0 12V-3"],
    circles: CONTACTS,
    texts: [
      { x: -18, y: 26, t: "+", size: 6 },
      { x: 14, y: 26, t: "−", size: 6 },
    ],
  },
  params: [p("vt", "Threshold", "2.5", "V"), p("vh", "Hysteresis", "0", "V"), ...contactParams],
  summary: (v) => `>${withUnit(v.vt, "V")}`,
  spice: (i, n, c) => {
    const nm = c.name("S");
    const ron = onOff(true, i.params);
    const roff = onOff(false, i.params);
    const vt = sv(i.params.vt, "V");
    const vh = Math.abs(parseSpice(i.params.vh ?? "") || 0);
    const model = `OC_VSW_${vt}_${vh}_${ron}_${roff}`.replace(/[^\w]/g, "_");
    c.model(`.model ${model} SW(Ron=${ron} Roff=${roff} Vt=${vt} Vh=${vh})`);
    return [`${nm} ${n[0]} ${n[1]} ${n[2]} ${n[3]} ${model}`];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/* ----------------------------- rotary selector & wiper motor ----------------------------- */

const ROT_N = 4;
const ROT_Y = { A: [-80, -60, -40, -20], B: [20, 40, 60, 80] } as const;

/** Names of a rotary switch's positions ("OFF,INT,LO,HI"), padded to four. */
export function rotaryNames(params: Record<string, string>): string[] {
  const given = (params.names ?? "").split(",").map((s) => s.trim());
  return Array.from({ length: ROT_N }, (_, k) => given[k] || String(k + 1));
}
export const rotaryPos = (params: Record<string, string>) => Math.min(ROT_N, Math.max(1, Math.round(Number(params.pos)) || 1));

const rotarySym = (pos: number, names: string[]): Symbol => {
  const paths: string[] = [];
  const circles: NonNullable<Symbol["circles"]> = [];
  const texts: NonNullable<Symbol["texts"]> = [];
  for (const [pole, ys] of Object.entries(ROT_Y)) {
    const pivotY = pole === "A" ? -50 : 50;
    // common lead to the pivot, the wiper arm, and each contact's lead out to its pin
    paths.push(`M-30 ${pivotY}H-12`, `M-10 ${pivotY} L9 ${ys[pos - 1]}`);
    circles.push({ cx: -10, cy: pivotY, r: 2.5, fill: true });
    ys.forEach((y, k) => {
      paths.push(`M14 ${y}H30`);
      circles.push({ cx: 12, cy: y, r: 2 });
      texts.push({ x: 22, y: y - 3, t: names[k], size: 6 });
    });
  }
  // the two poles turn together
  paths.push("M-1 -40V-34 M-1 -26V-20 M-1 -12V-6 M-1 2V8 M-1 16V22 M-1 30V36");
  texts.push({ x: -20, y: -54, t: "A", size: 6 }, { x: -20, y: 46, t: "B", size: 6 });
  return { paths: [...paths], circles, texts };
};

const rotary: PartDef = {
  type: "rotary",
  title: "Rotary switch (2-pole, 4-way)",
  category: "Switches",
  prefix: "R",
  keywords: ["selector", "rotary", "stalk", "multi position", "4 way", "wiper switch", "fan speed", "dp4t", "2 pole"],
  description:
    "Selector with two poles that turn together, like a car's wiper stalk or a fan-speed knob. In each position, COM A connects to one of A1–A4 and COM B to the matching B1–B4. Name the positions (e.g. OFF,INT,LO,HI) and double-click it on the canvas to step to the next one. Unused positions can be left unconnected.",
  pins: [
    { name: "COM A", x: -30, y: -50 },
    ...ROT_Y.A.map((y, k) => ({ name: `A${k + 1}`, x: 30, y })),
    { name: "COM B", x: -30, y: 50 },
    ...ROT_Y.B.map((y, k) => ({ name: `B${k + 1}`, x: 30, y })),
  ],
  box: { x: -30, y: -90, w: 60, h: 180 },
  symbol: rotarySym(1, ["1", "2", "3", "4"]),
  params: [
    select("pos", "Position", "1", [
      ["1", "1"],
      ["2", "2"],
      ["3", "3"],
      ["4", "4"],
    ]),
    p("names", "Position names", "1,2,3,4", undefined, { help: "comma-separated, e.g. OFF,INT,LO,HI", kind: "text" }),
    ...contactParams,
  ],
  summary: (v) => rotaryNames(v)[rotaryPos(v) - 1],
  spice: (i, n, c) => {
    const r = c.name("R");
    const pos = rotaryPos(i.params);
    const out: string[] = [];
    for (let k = 1; k <= ROT_N; k++) {
      out.push(`${r}_a${k} ${n[0]} ${n[k]} ${onOff(k === pos, i.params)}`);
      out.push(`${r}_b${k} ${n[5]} ${n[5 + k]} ${onOff(k === pos, i.params)}`);
    }
    return out;
  },
  toggle: (v) => ({ pos: String((rotaryPos(v) % ROT_N) + 1) }),
  sparePins: true,
};

/**
 * Windscreen wiper motor: a geared DC motor with a low- and a high-speed brush and a cam-operated
 * park switch. The motor is the DC motor model (armature resistance, back-EMF, inertia, friction,
 * load torque); the high brush sees a smaller back-EMF constant, so it runs faster. In transient
 * runs the output shaft turns (motor speed ÷ gear ratio) and the cam switches PARK from B+ to
 * ground near the rest position. That keeps the motor running until the blades are parked after
 * it is switched off, then shorts the armature to brake it. In live (operating point) runs the
 * blades are taken to be parked.
 */
export const PARK_CENTRE = 0.35; // rad: the shaft rests mid-way through the cam's park zone
const wiperMotor: PartDef = {
  type: "wiper_motor",
  title: "Wiper motor (2-speed, self-parking)",
  category: "Passive",
  prefix: "R",
  keywords: ["wiper", "windscreen", "windshield", "park switch", "self parking", "car", "automotive", "gear motor", "two speed"],
  description:
    "A car's windscreen wiper motor: a geared DC motor with LOW and HIGH speed brushes (the common brush goes to ground) and a cam-operated park switch. The cam connects PARK to B+ while the blades are anywhere on the screen and to ground when they reach the rest position. Wired the usual way (the switch's OFF position feeds the motor from PARK), switching off mid-sweep keeps the motor running until the blades park, then shorts the armature so it stops at once. Shaft rotation and parking show in transient runs; live runs treat the blades as parked. Wipes per minute show on the canvas.",
  pins: [
    { name: "LO", x: -40, y: -20 },
    { name: "HI", x: -40, y: 0 },
    { name: "PARK", x: -40, y: 20 },
    { name: "B+", x: 20, y: -40 },
    { name: "GND", x: 0, y: 40 },
  ],
  box: { x: -40, y: -40, w: 74, h: 80 },
  symbol: {
    paths: [
      // brushes into the armature, common brush to ground
      "M-40 -20H-20L-11 -9 M-40 0H-16 M0 16V40",
      // park switch: B+ and ground contacts, the cam-driven blade to PARK
      "M20 -40V-22 M20 26V32H0 M-40 20H-24V32H8V12L20 -18",
      // the cam
      "M28 -2a6 6 0 1 1 0 .01",
    ],
    circles: [
      { cx: 0, cy: 0, r: 16 },
      { cx: 20, cy: -20, r: 2.5 },
      { cx: 20, cy: 24, r: 2.5 },
    ],
    texts: [
      { x: 0, y: 4, t: "M", size: 12 },
      { x: -32, y: -23, t: "LO", size: 5 },
      { x: -32, y: -3, t: "HI", size: 5 },
      { x: -30, y: 17, t: "PARK", size: 5 },
      { x: 28, y: -34, t: "B+", size: 6 },
    ],
  },
  params: [
    p("ra", "Armature resistance", "0.8", "Ω"),
    p("ke", "Back-EMF constant Ke", "35m", "V·s/rad", { help: "low-speed brush; Ke ≈ rated V ÷ no-load speed" }),
    p("hi", "High-speed ratio", "1.4", undefined, { help: "the high brush sees Ke ÷ this, so it runs about this much faster" }),
    p("gear", "Gear ratio", "60", undefined, { help: "motor turns per wipe cycle" }),
    p("j", "Inertia (motor + linkage)", "200u", "kg·m²"),
    p("b", "Friction", "20u", "N·m·s"),
    p("tl", "Blade drag torque", "80m", "N·m", { help: "wet glass; more for a dry or icy screen" }),
    p("zone", "Park zone", "50", "°", { help: "how far the cam holds PARK at ground, in output-shaft degrees" }),
  ],
  summary: () => "",
  spice: (i, n, c) => {
    const r = c.name("R");
    const num = (k: string, d: number) => {
      const x = parseSpice(i.params[k] ?? "");
      return Number.isFinite(x) && x > 0 ? x : d;
    };
    const [lo, hi, park, bp, gnd] = n;
    const ke = num("ke", 0.035);
    const keHi = ke / num("hi", 1.4);
    const ra = num("ra", 0.8);
    const gear = num("gear", 60);
    const half = (num("zone", 50) / 2) * (Math.PI / 180);
    const w = motorNode(r);
    const th = `${r}_th`;
    const pk = `${r}_pk`;
    const lines = [
      // low-speed brush: Ra + back-EMF + 0 V current sense; the high brush the same with a smaller Ke
      `${r} ${lo} ${r}_a ${ra}`,
      `B${r}_e ${r}_a ${r}_c V=${ke}*V(${w})`,
      `V${r}_s ${r}_c ${gnd} 0`,
      `${r}_h ${hi} ${r}_ha ${ra}`,
      `B${r}_eh ${r}_ha ${r}_hc V=${keHi}*V(${w})`,
      `V${r}_sh ${r}_hc ${gnd} 0`,
      // mechanics: node voltage = motor speed (rad/s)
      `C${r}_j ${w} 0 ${num("j", 2e-4)}`,
      `R${r}_f ${w} 0 ${1 / num("b", 2e-5)}`,
      `B${r}_t 0 ${w} I=${ke}*I(V${r}_s)+${keHi}*I(V${r}_sh)`,
      `B${r}_l ${w} 0 I=${num("tl", 0.08)}*tanh(V(${w}))`,
      // cam, break before make: the run control is 1 while the blades are on the screen, the park control
      // is 1 in the park zone, and both are 0 for about a degree in between, so B+ is never shorted to
      // ground (smoothed, for convergence)
      `B${r}_pr ${pk}_r 0 V=0.5*(1-tanh(300*(cos(V(${th})-${PARK_CENTRE})-${(Math.cos(half) - 0.01).toFixed(6)})))`,
      `B${r}_pk ${pk} 0 V=0.5*(1+tanh(300*(cos(V(${th})-${PARK_CENTRE})-${(Math.cos(half) + 0.01).toFixed(6)})))`,
      // park switch: PARK to B+ while running, to ground when parked (10 mΩ contacts)
      `B${r}_run ${park} ${bp} I=(${vNode(park)}-${vNode(bp)})*(V(${pk}_r)*100+1e-9)`,
      `B${r}_par ${park} ${gnd} I=(${vNode(park)}-${vNode(gnd)})*(V(${pk})*100+1e-9)`,
    ];
    if (c.analysis === "tran") {
      // output-shaft angle integrates the speed; the blades start parked
      lines.push(`C${r}_th ${th} 0 1`, `R${r}_th ${th} 0 1G`, `B${r}_th 0 ${th} I=V(${w})/${gear}`);
      c.model(`.ic v(${w})=0 v(${th})=${PARK_CENTRE}`);
    } else lines.push(`V${r}_th ${th} 0 ${PARK_CENTRE}`);
    return lines;
  },
  current: rCurrent,
  sparePins: true,
};

/** Wipe cycles per minute of a wiper motor from its live speed node (rad/s). */
export function wipesPerMinute(params: Record<string, string>, w: number): number {
  return (w * 60) / (2 * Math.PI) / (parseSpice(params.gear ?? "") || 60);
}

/* ----------------------------- sources ----------------------------- */

const acPart = (ac?: string) => (ac?.trim() ? ` AC ${sv(ac, "V")}` : "");

/**
 * A voltage source with an optional series resistance: what a signal generator (50 Ω), or a supply and
 * its cables, has inside.
 */
function withSeriesR(def: PartDef): PartDef {
  return {
    ...def,
    params: [...def.params, p("rser", "Series resistance", "", "Ω", { help: "Leave empty for none. A signal generator has 50 Ω" })],
    spice: (i, n, c) => {
      const r = seriesR(i.params.rser);
      if (!r) return def.spice!(i, n, c);
      const v = c.name("V");
      return [...def.spice!(i, [`${v}_s`, n[1]], c), `R${v}_s ${v}_s ${n[0]} ${r}`];
    },
  };
}

const vdc = withSeriesR({
  type: "vdc",
  title: "DC voltage source",
  category: "Sources",
  prefix: "V",
  keywords: ["battery", "supply", "vcc", "power"],
  description: "Constant voltage source. Set an AC magnitude to use it as the stimulus for AC (frequency response) analysis.",
  pins: V2,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, PLUS, MINUS], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [p("V", "Voltage", "5", "V"), p("ac", "AC magnitude", "", "V", { help: "For AC analysis, e.g. 1" })],
  summary: (v) => withUnit(v.V, "V"),
  spice: (i, n, c) => [`${c.name("V")} ${n[0]} ${n[1]} DC ${sv(i.params.V, "V")}${acPart(i.params.ac)}`],
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
});

const vsin = withSeriesR({
  type: "vsin",
  title: "Sine voltage source",
  category: "Sources",
  prefix: "V",
  keywords: ["ac", "signal", "generator", "sinusoid", "function generator"],
  description: "Sinusoidal voltage: offset + amplitude·sin(2π·f·t + phase). Also carries an AC magnitude (default 1 V) for frequency-response analysis.",
  pins: V2,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, "M-8 0 C-5 -10 -3 -10 0 0 C3 10 5 10 8 0", "M-3 -20H3 M0 -23V-17"], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [
    p("offset", "DC offset", "0", "V"),
    p("amp", "Amplitude", "1", "V"),
    p("freq", "Frequency", "1k", "Hz"),
    p("phase", "Phase", "0", "°"),
    p("delay", "Delay", "0", "s"),
    p("ac", "AC magnitude", "1", "V"),
  ],
  summary: (v) => `${withUnit(v.amp, "V")} ${withUnit(v.freq, "Hz")}`,
  spice: (i, n, c) => {
    const q = i.params;
    return [
      `${c.name("V")} ${n[0]} ${n[1]} DC ${sv(q.offset, "V")}${acPart(q.ac)} SIN(${sv(q.offset, "V")} ${sv(q.amp, "V")} ${sv(q.freq, "Hz")} ${sv(q.delay, "s")} 0 ${sv(q.phase)})`,
    ];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
});

/** Peak voltage of a mains supply from its RMS rating. */
export const mainsPeak = (params: Record<string, string>) => (parseSpice(params.V ?? "") || 220) * Math.SQRT2;

const mains: PartDef = {
  type: "mains",
  title: "Mains supply (AC)",
  category: "Sources",
  prefix: "V",
  keywords: ["ac", "mains", "grid", "outlet", "220", "230", "110", "household", "live", "neutral"],
  description:
    "The household supply between live (L) and neutral (N). A transient run gives the real sine wave (peak = √2 × RMS, so 311 V for 220 V). Live simulation and DC analysis use its RMS value as a steady voltage instead: for lamps, heaters and other resistive loads that gives the same power and the RMS currents a meter would read, so lamps glow and fuses blow as they would on the mains.",
  pins: [
    { name: "L", x: 0, y: -30 },
    { name: "N", x: 0, y: 30 },
  ],
  box: SRC_BOX,
  symbol: {
    paths: [SRC_LEADS, "M-8 0 C-5 -10 -3 -10 0 0 C3 10 5 10 8 0"],
    circles: [{ cx: 0, cy: 0, r: 14 }],
    texts: [
      { x: 5, y: -19, t: "L", size: 7 },
      { x: 5, y: 26, t: "N", size: 7 },
    ],
  },
  params: [p("V", "Voltage (RMS)", "220", "V"), p("freq", "Frequency", "50", "Hz")],
  summary: (v) => `${withUnit(v.V, "V")} ${withUnit(v.freq, "Hz")}`,
  spice: (i, n, c) => {
    const name = c.name("V");
    if (c.analysis !== "tran") return [`${name} ${n[0]} ${n[1]} DC ${sv(i.params.V, "V")}`];
    return [`${name} ${n[0]} ${n[1]} DC 0 SIN(0 ${mainsPeak(i.params).toFixed(3)} ${sv(i.params.freq, "Hz")})`];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

const vpulse = withSeriesR({
  type: "vpulse",
  title: "Pulse voltage source",
  category: "Sources",
  prefix: "V",
  keywords: ["square", "clock", "step", "pwm"],
  description: "Periodic pulse / square wave between two levels, with rise and fall times. Use a long period for a single step.",
  pins: V2,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, "M-9 5H-5V-5H1V5H5V-5H9", "M-3 -20H3 M0 -23V-17"], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [
    p("v1", "Initial value", "0", "V"),
    p("v2", "Pulsed value", "5", "V"),
    p("delay", "Delay", "0", "s"),
    p("rise", "Rise time", "1u", "s"),
    p("fall", "Fall time", "1u", "s"),
    p("width", "Pulse width", "0.5m", "s"),
    p("period", "Period", "1m", "s"),
    p("ac", "AC magnitude", "", "V"),
  ],
  summary: (v) => `${withUnit(v.v1, "V")}→${withUnit(v.v2, "V")}`,
  spice: (i, n, c) => {
    const q = i.params;
    return [
      `${c.name("V")} ${n[0]} ${n[1]} DC ${sv(q.v1, "V")}${acPart(q.ac)} PULSE(${sv(q.v1, "V")} ${sv(q.v2, "V")} ${sv(q.delay, "s")} ${sv(q.rise, "s")} ${sv(q.fall, "s")} ${sv(q.width, "s")} ${sv(q.period, "s")})`,
    ];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
});

const vpwl = withSeriesR({
  type: "vpwl",
  title: "Piecewise-linear source",
  category: "Sources",
  prefix: "V",
  keywords: ["pwl", "arbitrary", "ramp"],
  description: "Voltage defined by time/value pairs, linearly interpolated: \"0 0 1m 5 2m 0\".",
  pins: V2,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, "M-9 6L-4 -5L2 2L8 -7", "M-3 -20H3 M0 -23V-17"], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [p("points", "Time / value pairs", "0 0 1m 5 2m 5 3m 0"), p("ac", "AC magnitude", "", "V")],
  summary: () => "PWL",
  spice: (i, n, c) => {
    const pts = (i.params.points || "0 0").trim().split(/[\s,]+/).map((x) => sv(x)).join(" ");
    return [`${c.name("V")} ${n[0]} ${n[1]}${acPart(i.params.ac)} PWL(${pts})`];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
});

const ARROW_UP = "M0 9V-9 M-4 -4 L0 -9 L4 -4";

const idc: PartDef = {
  type: "idc",
  title: "DC current source",
  category: "Sources",
  prefix: "I",
  keywords: ["current", "bias"],
  description: "Constant current source. Current flows out of the terminal the arrow points to.",
  pins: [
    { name: "out", x: 0, y: -30 },
    { name: "in", x: 0, y: 30 },
  ],
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, ARROW_UP], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [p("I", "Current", "1m", "A"), p("ac", "AC magnitude", "", "A")],
  summary: (v) => withUnit(v.I, "A"),
  spice: (i, n, c) => [`${c.name("I")} ${n[1]} ${n[0]} DC ${sv(i.params.I, "A")}${acPart(i.params.ac)}`],
};

const isin: PartDef = {
  type: "isin",
  title: "Sine current source",
  category: "Sources",
  prefix: "I",
  keywords: ["ac current"],
  description: "Sinusoidal current source. Current flows out of the terminal the arrow points to.",
  pins: idc.pins,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, ARROW_UP, "M5 4 C6.5 0 7.5 0 9 4 C10.5 8 11.5 8 13 4"], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [p("offset", "DC offset", "0", "A"), p("amp", "Amplitude", "1m", "A"), p("freq", "Frequency", "1k", "Hz"), p("ac", "AC magnitude", "1m", "A")],
  summary: (v) => `${withUnit(v.amp, "A")} ${withUnit(v.freq, "Hz")}`,
  spice: (i, n, c) => [
    `${c.name("I")} ${n[1]} ${n[0]} DC ${sv(i.params.offset, "A")}${acPart(i.params.ac)} SIN(${sv(i.params.offset, "A")} ${sv(i.params.amp, "A")} ${sv(i.params.freq, "Hz")})`,
  ],
};

const vexp = withSeriesR({
  type: "vexp",
  title: "Exponential voltage source",
  category: "Sources",
  prefix: "V",
  keywords: ["exp", "exponential", "decay", "charge", "rc curve", "pulse"],
  description:
    "Starts at the initial value, then after the rise delay heads for the pulsed value along an exponential with the rise time constant; after the fall delay it heads back with the fall time constant (SPICE EXP). Good for RC-like stimuli and lightning-style surges.",
  pins: V2,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, "M-9 6C-6 -6 -3 -7 1 -7C3 -7 4 -4 9 6", "M-3 -20H3 M0 -23V-17"], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [
    p("v1", "Initial value", "0", "V"),
    p("v2", "Pulsed value", "5", "V"),
    p("td1", "Rise delay", "0", "s"),
    p("tau1", "Rise time constant", "0.1m", "s"),
    p("td2", "Fall delay", "1m", "s"),
    p("tau2", "Fall time constant", "0.2m", "s"),
    p("ac", "AC magnitude", "", "V"),
  ],
  summary: (v) => `${withUnit(v.v1, "V")}→${withUnit(v.v2, "V")}`,
  spice: (i, n, c) => {
    const q = i.params;
    return [`${c.name("V")} ${n[0]} ${n[1]} DC ${sv(q.v1, "V")}${acPart(q.ac)} EXP(${sv(q.v1, "V")} ${sv(q.v2, "V")} ${sv(q.td1, "s")} ${sv(q.tau1, "s")} ${sv(q.td2, "s")} ${sv(q.tau2, "s")})`];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
});

const ipulse: PartDef = {
  type: "ipulse",
  title: "Pulse current source",
  category: "Sources",
  prefix: "I",
  keywords: ["current pulse", "current step", "square current"],
  description: "Periodic current pulse between two levels, with rise and fall times. Current flows out of the terminal the arrow points to. Use a long period for a single step.",
  pins: idc.pins,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, ARROW_UP, "M4 6H6V1H10V6H12"], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [
    p("i1", "Initial value", "0", "A"),
    p("i2", "Pulsed value", "1m", "A"),
    p("delay", "Delay", "0", "s"),
    p("rise", "Rise time", "1u", "s"),
    p("fall", "Fall time", "1u", "s"),
    p("width", "Pulse width", "0.5m", "s"),
    p("period", "Period", "1m", "s"),
    p("ac", "AC magnitude", "", "A"),
  ],
  summary: (v) => `${withUnit(v.i1, "A")}→${withUnit(v.i2, "A")}`,
  spice: (i, n, c) => {
    const q = i.params;
    return [
      `${c.name("I")} ${n[1]} ${n[0]} DC ${sv(q.i1, "A")}${acPart(q.ac)} PULSE(${sv(q.i1, "A")} ${sv(q.i2, "A")} ${sv(q.delay, "s")} ${sv(q.rise, "s")} ${sv(q.fall, "s")} ${sv(q.width, "s")} ${sv(q.period, "s")})`,
    ];
  },
};

const ipwl: PartDef = {
  type: "ipwl",
  title: "Piecewise-linear current source",
  category: "Sources",
  prefix: "I",
  keywords: ["pwl", "arbitrary current", "current ramp", "load profile"],
  description: "Current defined by time/value pairs, linearly interpolated: \"0 0 1m 10m 2m 0\". Current flows out of the terminal the arrow points to. Handy as a changing load on a supply.",
  pins: idc.pins,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, ARROW_UP, "M4 6L6 1L9 4L12 -1"], circles: [{ cx: 0, cy: 0, r: 14 }] },
  params: [p("points", "Time / value pairs", "0 0 1m 10m 2m 10m 3m 0"), p("ac", "AC magnitude", "", "A")],
  summary: () => "PWL",
  spice: (i, n, c) => {
    const pts = (i.params.points || "0 0").trim().split(/[\s,]+/).map((x) => sv(x)).join(" ");
    return [`${c.name("I")} ${n[1]} ${n[0]}${acPart(i.params.ac)} PWL(${pts})`];
  },
};

/**
 * Behavioural source: an expression in node voltages, branch currents and time, as SPICE's B
 * source. Only the expression's characters SPICE allows are kept, so a pasted value can't add
 * netlist lines.
 */
export const cleanExpr = (s: string) => s.replace(/[^\w\s.+\-*/^(),<>=!?:&|%]/g, "").replace(/\s+/g, " ").trim();

const bsource: PartDef = {
  type: "bsource",
  title: "Behavioural source (formula)",
  category: "Controlled sources",
  prefix: "B",
  keywords: ["behavioral", "behavioural", "b source", "arbitrary", "formula", "expression", "equation", "multiplier", "math", "custom waveform"],
  description:
    "A voltage or current set by a formula you type, re-evaluated at every moment: node voltages as V(net) (name the net with a net label), voltage differences as V(a,b), time as time, and functions such as sin, exp, log, sqrt, abs, min, max, tanh and the ternary a > b ? x : y. For example 2*V(in)*V(lo) makes a mixer, and 5*(time > 1m) a step. A current output flows out of + through the external circuit.",
  pins: V2,
  box: SRC_BOX,
  symbol: { paths: [SRC_LEADS, PLUS, MINUS], circles: [{ cx: 0, cy: 0, r: 14 }], texts: [{ x: -5, y: 3, t: "f(x)", size: 5 }] },
  params: [
    select("out", "Output", "v", [["v", "Voltage"], ["i", "Current"]]),
    p("expr", "Formula", "1 + 0.5*sin(6.2832*1k*time)", undefined, { kind: "text", help: "e.g. 2*V(in), V(a,b)^2, 5*(time > 1m)" }),
  ],
  summary: (v) => (cleanExpr(v.expr ?? "").length > 18 ? `${cleanExpr(v.expr).slice(0, 17)}…` : cleanExpr(v.expr ?? "")),
  spice: (i, n, c) => {
    const e = cleanExpr(i.params.expr ?? "");
    if (!e) c.error(`${i.name}: the formula is empty.`);
    if (e.split("(").length > e.split(")").length) c.error(`${i.name}: a bracket isn't closed in its formula.`);
    const nm = c.name("B");
    if (i.params.out === "i") return [`${nm} ${n[1]} ${n[0]} I=${e || 0}`];
    return [`${nm} ${n[0]} ${n[1]} V=${e || 0}`];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/* ----------------------------- wiring & probes ----------------------------- */

const ground: PartDef = {
  type: "ground",
  title: "Ground",
  category: "Probes & wiring",
  prefix: "",
  keywords: ["gnd", "0v", "reference", "earth"],
  description: "The 0 V reference node. Every circuit needs at least one ground.",
  pins: [{ name: "0", x: 0, y: 0 }],
  box: { x: -10, y: 0, w: 20, h: 16 },
  symbol: { paths: ["M0 0V8 M-10 8H10 M-6 12H6 M-2 16H2"] },
  params: [],
};

const label: PartDef = {
  type: "label",
  title: "Net label",
  category: "Probes & wiring",
  prefix: "",
  keywords: ["name", "net", "node", "tag", "port"],
  description: "Names a net. All labels with the same name are connected, without drawing a wire. The name is also used in the netlist and the plot legend.",
  pins: [{ name: "net", x: 0, y: 0 }],
  box: { x: 0, y: -6, w: 10, h: 12 },
  symbol: { paths: ["M0 0H6"] },
  params: [p("net", "Net name", "out")],
};

/** A component's outside connection: works like a net label, and becomes a pin of the component. */
const port: PartDef = {
  type: "port",
  title: "Component pin",
  category: "Probes & wiring",
  prefix: "",
  keywords: ["port", "pin", "subcircuit", "component", "interface", "io"],
  description:
    "Marks an outside connection when you turn this circuit into your own component (Make component, in the circuit panel). Its name becomes the pin name. In a normal circuit it works like a net label.",
  pins: [{ name: "net", x: 0, y: 0 }],
  box: { x: 0, y: -6, w: 10, h: 12 },
  symbol: { paths: ["M0 0H4"] },
  params: [p("net", "Pin name", "in"), select("side", "Side of the symbol", "auto", [["auto", "Automatic"], ["left", "Left"], ["right", "Right"], ["top", "Top"], ["bottom", "Bottom"]])],
};

/** Text on the board: no pins and nothing to simulate (sized and drawn from its text: parts/note.ts). */
const note: PartDef = {
  type: "note",
  title: "Note",
  category: "Probes & wiring",
  prefix: "",
  keywords: ["note", "text", "comment", "annotation", "label", "memo", "description"],
  description:
    "Text on the board, to explain a part of the circuit or leave a reminder. It isn't connected to anything and isn't simulated. Double-click a note to edit its text; it can be grouped with the parts it describes. Its background and text can have their own colors, as #rrggbb.",
  pins: [],
  box: { x: 0, y: 0, w: 60, h: 30 },
  symbol: { paths: ["M0 0H50L60 10V30H0Z M50 0V10H60", "M8 12H44 M8 20H36"] },
  params: [
    { key: "text", label: "Text", default: "Note", kind: "multiline" },
    { key: "bg", label: "Background color", default: "", kind: "color", swatches: NOTE_BACKGROUNDS, help: "#rrggbb; empty for the usual yellow" },
    { key: "color", label: "Text color", default: "", kind: "color", swatches: NOTE_TEXT_COLORS, help: "#rrggbb; empty to match the background" },
  ],
};

/** Parts that name a net instead of being a device (net labels and component pins). */
export const isNetLabel = (type: string) => type === "label" || type === "port";

const vprobe: PartDef = {
  type: "vprobe",
  title: "Voltage probe",
  category: "Probes & wiring",
  prefix: "",
  keywords: ["scope", "measure", "voltmeter", "oscilloscope"],
  description: "Marks a node to plot. When probes are present, the results show only probed signals by default.",
  pins: [{ name: "tip", x: 0, y: 0 }],
  box: { x: 0, y: -18, w: 18, h: 18 },
  symbol: { paths: ["M0 0L8 -8"], circles: [{ cx: 12, cy: -12, r: 6 }], texts: [{ x: 12, y: -9.5, t: "V", size: 8 }] },
  params: [],
};

/** The node whose voltage is a wattmeter's instantaneous power (W), for plotting. */
export const powerNode = (spiceName: string) => `${spiceName.toLowerCase()}_pw`;

const METER_READING = select("reading", "Reading", "auto", [
  ["auto", "Auto: RMS with AC sources, else DC"],
  ["dc", "DC / average"],
  ["rms", "RMS (AC + DC)"],
  ["peak", "Peak"],
  ["pp", "Peak-to-peak"],
]);

const ammeter: PartDef = {
  type: "ammeter",
  title: "Ammeter",
  category: "Probes & wiring",
  prefix: "V",
  keywords: ["current probe", "measure current"],
  description: "Measures the current flowing from pin 1 to pin 2 (a 0 V source). The current is added to the plot.",
  pins: H2,
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: { paths: ["M-30 0H-12 M12 0H30", "M-6 5L0 -6L6 5 M-3.5 1H3.5"], circles: [{ cx: 0, cy: 0, r: 12 }] },
  params: [METER_READING],
  spice: (_i, n, c) => [`${c.name("V")} ${n[0]} ${n[1]} DC 0`],
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

const voltmeter: PartDef = {
  type: "voltmeter",
  title: "Voltmeter",
  category: "Probes & wiring",
  prefix: "R",
  keywords: ["multimeter", "measure voltage", "rms", "peak", "meter", "dmm"],
  description:
    "Measures the voltage from its + lead to its − lead, like a 10 MΩ digital multimeter, and shows the reading on the schematic. In live simulation it reads the steady value. After a transient run it reads the waveform over whole cycles of the AC sources: RMS, average, peak or peak-to-peak, with the frequency and distortion when you hover over it.",
  pins: [
    { name: "+", x: -30, y: 0 },
    { name: "−", x: 30, y: 0 },
  ],
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: {
    paths: ["M-30 0H-12 M12 0H30", "M-5 -6L0 6L5 -6", "M-26 -8H-20 M-23 -11V-5", "M20 -8H26"],
    circles: [{ cx: 0, cy: 0, r: 12 }],
  },
  params: [METER_READING],
  spice: (_i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} 10Meg`],
};

const loopProbe: PartDef = {
  type: "loop_probe",
  title: "Loop gain probe",
  category: "Probes & wiring",
  prefix: "V",
  keywords: ["loop gain", "phase margin", "gain margin", "stability", "middlebrook", "tian", "bode", "feedback", "oscillation", "compensation"],
  description:
    "Measures a feedback loop's gain, to tell whether it is stable. Put it in series with the feedback path, where all of the loop's signal passes: between an op-amp's output and its feedback network, for example. It is a plain wire in every other analysis. An AC run plots the loop gain and reads off the crossover frequency, the phase margin and the gain margin. It works without breaking the loop, so the operating point stays as it is, and it can face either way. Sources need no AC magnitude for it.",
  pins: H2,
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: {
    paths: ["M-30 0H-12 M12 0H30", "M-5.5 3.5A6.5 6.5 0 1 1 3.5 5.5", "M0.5 8.5L3.2 5.4L-0.6 3.6"],
    circles: [{ cx: 0, cy: 0, r: 12 }],
  },
  params: [],
  // the second source is silent until a loop gain run drives it (src/sim/loopGain.ts)
  spice: (_i, n, c) => [`${c.name("V")} ${n[0]} ${n[1]} DC 0`, `I${c.name("V")}_i 0 ${n[0]} DC 0`],
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

/** An ohmmeter's test voltage and internal resistance: R = OHM_TEST_V / I − OHM_RINT. */
export const OHM_TEST_V = 0.5;
export const OHM_RINT = 1e-3;

const ohmmeter: PartDef = {
  type: "ohmmeter",
  title: "Ohmmeter",
  category: "Probes & wiring",
  prefix: "V",
  keywords: ["ohmmeter", "resistance", "measure resistance", "multimeter", "continuity", "dmm", "ohm"],
  description:
    "Measures the resistance between its leads, like a multimeter on its Ω range: it applies a small test voltage (0.5 V, too little to turn on a diode) and works out R = V ÷ I. It reads OL (open) above 100 MΩ. As with a real meter, measure with the circuit unpowered, or other sources upset the reading.",
  pins: [
    { name: "+", x: -30, y: 0 },
    { name: "−", x: 30, y: 0 },
  ],
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: {
    paths: ["M-30 0H-12 M12 0H30", "M-6 6H-3V3A5 5 0 1 1 3 3V6H6", "M-26 -8H-20 M-23 -11V-5", "M20 -8H26"],
    circles: [{ cx: 0, cy: 0, r: 12 }],
  },
  params: [],
  spice: (_i, n, c) => {
    const nm = c.name("V");
    const lines = [`${nm} ${n[0]} ${nm}_m DC ${OHM_TEST_V}`, `R${nm}_i ${nm}_m ${n[1]} ${OHM_RINT}`];
    // a high resistance to ground keeps a part measured on its own from floating
    if (n[1] !== "0") lines.push(`R${nm}_g ${n[1]} 0 1G`);
    return lines;
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

/** Resistance an ohmmeter reads from its source current (SPICE sign: into its + lead), or Infinity when open. */
export function ohmsFrom(i: number): number {
  const out = -i;
  if (!(out > 0)) return Infinity;
  const r = OHM_TEST_V / out - OHM_RINT;
  return r > 100e6 ? Infinity : Math.max(0, r);
}

const wattmeter: PartDef = {
  type: "wattmeter",
  title: "Wattmeter (power meter)",
  category: "Probes & wiring",
  prefix: "V",
  keywords: ["power meter", "energy", "power factor", "watt", "va", "reactive", "plug-in meter"],
  description:
    "Measures the power flowing through it, like a plug-in power meter: wire the supply's live to L in, the load to L out, and N to neutral. After a transient run it shows the real power (W) and the power factor, with the apparent (VA) and reactive (var) power when you hover. A heater has a power factor of 1; a motor's current lags the voltage, so it draws more current than its watts suggest. Live simulation can only show V × I.",
  pins: [
    { name: "L in", x: -30, y: 0 },
    { name: "L out", x: 30, y: 0 },
    { name: "N", x: 0, y: 30 },
  ],
  box: { x: -30, y: -14, w: 60, h: 44 },
  symbol: {
    paths: ["M-30 0H-12 M12 0H30 M0 12V30", "M-7 -5L-4 5L0 -2L4 5L7 -5"],
    circles: [{ cx: 0, cy: 0, r: 12 }],
    texts: [{ x: 6, y: 26, t: "N", size: 7 }],
  },
  params: [],
  spice: (_i, n, c) => {
    const v = c.name("V");
    // the power as a signal to plot: p = v·i, positive when it flows from L in to L out
    return [`${v} ${n[0]} ${n[1]} DC 0`, `B${v}_pw ${powerNode(v)} 0 V=(V(${n[0]})-V(${n[2]}))*I(${v})`];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

/* ----------------------------- semiconductors ----------------------------- */

const DIODE_BODY = "M-30 0H-8 M8 0H30";
const DIODE_TRI = "M-8 -9L8 0L-8 9Z";
const DIODE_PINS = [
  { name: "A", x: -30, y: 0 },
  { name: "K", x: 30, y: 0 },
];
const DIODE_BOX = { x: -30, y: -10, w: 60, h: 20 };
const diodeCurrent = (s: string) => ({ save: `@${s.toLowerCase()}[id]`, vector: `i(@${s.toLowerCase()}[id])` });

const diode: PartDef = {
  type: "diode",
  title: "Diode",
  category: "Semiconductors",
  prefix: "D",
  keywords: ["rectifier", "1n4148", "1n4001", "pn junction"],
  description: "PN-junction diode. Current flows from anode (A, triangle side) to cathode (K, bar).",
  pins: DIODE_PINS,
  box: DIODE_BOX,
  symbol: { paths: [DIODE_BODY, "M8 -9V9"], fills: [DIODE_TRI] },
  params: [modelParam(DIODES, "D1N4148")],
  summary: (v) => modelLabel(DIODES, v.model),
  spice: (i, n, c) => [`${c.name("D")} ${n[0]} ${n[1]} ${useModel(DIODES, i.params.model, c)}`],
  current: diodeCurrent,
};

const zener: PartDef = {
  type: "zener",
  title: "Zener diode",
  category: "Semiconductors",
  prefix: "D",
  keywords: ["regulator", "breakdown", "reference"],
  description: "Diode that conducts in reverse above its breakdown (Zener) voltage. Used for simple voltage references.",
  pins: DIODE_PINS,
  box: DIODE_BOX,
  symbol: { paths: [DIODE_BODY, "M4 -12 L8 -9 V9 L12 12"], fills: [DIODE_TRI] },
  params: [p("bv", "Zener voltage", "5.1", "V"), p("rs", "Series resistance", "2", "Ω"), p("prated", "Power rating", "500m", "W")],
  summary: (v) => withUnit(v.bv, "V"),
  spice: (i, n, c) => {
    const bv = sv(i.params.bv, "V");
    const rs = sv(i.params.rs, "Ω");
    const name = `DZ_${bv}_${rs}`.replace(/[^\w]/g, "_");
    c.model(`.model ${name} D(Is=1e-14 Rs=${rs} N=1 Bv=${bv} Ibv=1m Cjo=50p)`);
    return [`${c.name("D")} ${n[0]} ${n[1]} ${name}`];
  },
  current: diodeCurrent,
};

const schottky: PartDef = {
  type: "schottky",
  title: "Schottky diode",
  category: "Semiconductors",
  prefix: "D",
  keywords: ["1n5819", "low drop"],
  description: "Metal-semiconductor diode with a low forward voltage and fast switching.",
  pins: DIODE_PINS,
  box: DIODE_BOX,
  symbol: { paths: [DIODE_BODY, "M4 -6V-9H8V9H12V6"], fills: [DIODE_TRI] },
  params: [modelParam(SCHOTTKY, "D1N5819")],
  summary: (v) => modelLabel(SCHOTTKY, v.model),
  spice: (i, n, c) => [`${c.name("D")} ${n[0]} ${n[1]} ${useModel(SCHOTTKY, i.params.model, c)}`],
  current: diodeCurrent,
};

const led: PartDef = {
  type: "led",
  title: "LED",
  category: "Semiconductors",
  prefix: "D",
  keywords: ["light", "indicator", "light emitting diode"],
  description: "Light-emitting diode. In live simulation it glows in proportion to its current (full brightness at the rated current).",
  pins: DIODE_PINS,
  box: { x: -30, y: -22, w: 60, h: 32 },
  symbol: {
    paths: [DIODE_BODY, "M8 -9V9", "M0 -12 L6 -20 M3 -20 H6 V-17", "M8 -10 L14 -18 M11 -18H14V-15"],
    fills: [DIODE_TRI],
  },
  params: [
    p("color", "Color", "red", undefined, {
      kind: "select",
      options: Object.keys(LED_COLORS).map((k) => ({ value: k, label: k[0].toUpperCase() + k.slice(1) })),
    }),
    p("irated", "Rated current", "20m", "A"),
    p("imax", "Max current", "30m", "A", { help: "warns above this" }),
  ],
  summary: (v) => v.color,
  spice: (i, n, c) => {
    const { name, text } = ledModel(i.params.color);
    c.model(text);
    return [`${c.name("D")} ${n[0]} ${n[1]} ${name}`];
  },
  current: diodeCurrent,
};

const BJT_PATHS = "M-20 0H-6 M-6 -12V12 M-6 -5L10 -15V-30 M-6 5L10 15V30";
export const TRANSISTOR_BOX = { x: -20, y: -30, w: 30, h: 60 };

const npn: PartDef = {
  type: "npn",
  title: "NPN transistor",
  category: "Semiconductors",
  prefix: "Q",
  keywords: ["bjt", "2n3904", "2n2222", "bipolar"],
  description: "NPN bipolar junction transistor. Collector on top, emitter (arrow) at the bottom, base on the left.",
  pins: [
    { name: "C", x: 10, y: -30 },
    { name: "B", x: -20, y: 0 },
    { name: "E", x: 10, y: 30 },
  ],
  box: TRANSISTOR_BOX,
  symbol: { paths: [BJT_PATHS], fills: ["M6 12.5L-0.7 11.9L2.5 6.8Z"] },
  params: [modelParam(NPN, "Q2N3904")],
  summary: (v) => modelLabel(NPN, v.model),
  spice: (i, n, c) => [`${c.name("Q")} ${n[0]} ${n[1]} ${n[2]} ${useModel(NPN, i.params.model, c)}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[ic]`, vector: `i(@${s.toLowerCase()}[ic])` }),
};

const pnp: PartDef = {
  type: "pnp",
  title: "PNP transistor",
  category: "Semiconductors",
  prefix: "Q",
  keywords: ["bjt", "2n3906", "bipolar"],
  description: "PNP bipolar junction transistor. Emitter (arrow) on top, collector at the bottom, base on the left.",
  pins: [
    { name: "C", x: 10, y: 30 },
    { name: "B", x: -20, y: 0 },
    { name: "E", x: 10, y: -30 },
  ],
  box: TRANSISTOR_BOX,
  symbol: { paths: [BJT_PATHS], fills: ["M0.4 -9L7.1 -9.7L3.9 -14.7Z"] },
  params: [modelParam(PNP, "Q2N3906")],
  summary: (v) => modelLabel(PNP, v.model),
  spice: (i, n, c) => [`${c.name("Q")} ${n[0]} ${n[1]} ${n[2]} ${useModel(PNP, i.params.model, c)}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[ic]`, vector: `i(@${s.toLowerCase()}[ic])` }),
};

const MOS_PATHS = "M-20 0H-8 M-8 -12V12 M-3 -14V-8 M-3 -3V3 M-3 8V14";

const mosSpice = (models: DeviceModel[]): PartDef["spice"] => (i, n, c) => {
  const m = useModel(models, i.params.model, c);
  // a power MOSFET: three terminals, and its size is part of the model
  if (POWER_MOS[m] || c.own?.(m)?.kind === "vdmos") return [`${c.name("M")} ${n[0]} ${n[1]} ${n[2]} ${m}`];
  const bsim = m === "N90" || m === "P90";
  const w = i.params.W?.trim() || (bsim ? "1u" : "");
  const l = i.params.L?.trim() || (bsim ? "0.1u" : "");
  const geo = `${w ? ` W=${sv(w)}` : ""}${l ? ` L=${sv(l)}` : ""}`;
  return [`${c.name("M")} ${n[0]} ${n[1]} ${n[2]} ${n[2]} ${m}${geo}`];
};

export const nmos: PartDef = {
  type: "nmos",
  title: "N-channel MOSFET",
  category: "Semiconductors",
  prefix: "M",
  keywords: ["mosfet", "fet", "2n7000", "irlz44n", "irf540n", "ao3400a", "logic level", "power mosfet", "transistor", "cmos"],
  description: "Enhancement-mode N-channel MOSFET with the body tied to the source. Drain on top, source at the bottom.",
  pins: [
    { name: "D", x: 10, y: -30 },
    { name: "G", x: -20, y: 0 },
    { name: "S", x: 10, y: 30 },
  ],
  box: TRANSISTOR_BOX,
  symbol: { paths: [MOS_PATHS, "M-3 -11H10V-30 M-3 11H10V30 M-3 0H10V11"], fills: ["M-3 0L3 -3L3 3Z"] },
  params: [modelParam(NMOS, "MNMOS"), p("W", "Width", "", "m"), p("L", "Length", "", "m")],
  summary: (v) => modelLabel(NMOS, v.model),
  spice: mosSpice(NMOS),
  current: (s) => ({ save: `@${s.toLowerCase()}[id]`, vector: `i(@${s.toLowerCase()}[id])` }),
};

export const pmos: PartDef = {
  type: "pmos",
  title: "P-channel MOSFET",
  category: "Semiconductors",
  prefix: "M",
  keywords: ["mosfet", "fet", "bs250", "irf9540n", "ao3401a", "logic level", "power mosfet", "transistor", "cmos"],
  description: "Enhancement-mode P-channel MOSFET with the body tied to the source. Source on top, drain at the bottom.",
  pins: [
    { name: "D", x: 10, y: 30 },
    { name: "G", x: -20, y: 0 },
    { name: "S", x: 10, y: -30 },
  ],
  box: TRANSISTOR_BOX,
  symbol: { paths: [MOS_PATHS, "M-3 -11H10V-30 M-3 11H10V30 M-3 0H10V-11"], fills: ["M9 0L3 -3L3 3Z"] },
  params: [modelParam(PMOS, "MPMOS"), p("W", "Width", "", "m"), p("L", "Length", "", "m")],
  summary: (v) => modelLabel(PMOS, v.model),
  spice: mosSpice(PMOS),
  current: (s) => ({ save: `@${s.toLowerCase()}[id]`, vector: `i(@${s.toLowerCase()}[id])` }),
};

const JFET_PATHS = "M-20 0H-4 M-4 -14V14 M-4 -10H10V-30 M-4 10H10V30";

const jfet = (n: boolean): PartDef => ({
  type: n ? "njfet" : "pjfet",
  title: n ? "N-channel JFET" : "P-channel JFET",
  category: "Semiconductors",
  prefix: "J",
  keywords: ["jfet", "fet", "junction fet", "depletion", n ? "2n3819" : "2n5460", n ? "2n5457" : "p-jfet", "transistor"],
  description: n
    ? "Junction FET (depletion mode): it conducts with the gate at the source voltage, and taking the gate below the source pinches the channel off (at Vto, about −1 to −3 V). Drain on top, source at the bottom. Keep the gate–source junction reverse biased; it is a diode."
    : "P-channel junction FET (depletion mode): it conducts with the gate at the source voltage, and taking the gate above the source pinches the channel off. Source on top, drain at the bottom. Keep the gate–source junction reverse biased; it is a diode.",
  pins: n
    ? [
        { name: "D", x: 10, y: -30 },
        { name: "G", x: -20, y: 0 },
        { name: "S", x: 10, y: 30 },
      ]
    : [
        { name: "D", x: 10, y: 30 },
        { name: "G", x: -20, y: 0 },
        { name: "S", x: 10, y: -30 },
      ],
  box: TRANSISTOR_BOX,
  // the gate arrow points into the channel for N, out of it for P
  symbol: { paths: [JFET_PATHS], fills: [n ? "M-5 0L-11 -3.5L-11 3.5Z" : "M-17 0L-11 -3.5L-11 3.5Z"] },
  params: [modelParam(n ? NJF : PJF, n ? "J2N3819" : "J2N5460")],
  summary: (v) => modelLabel(n ? NJF : PJF, v.model),
  spice: (i, nets, c) => [`${c.name("J")} ${nets[0]} ${nets[1]} ${nets[2]} ${useModel(n ? NJF : PJF, i.params.model, c)}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[id]`, vector: `i(@${s.toLowerCase()}[id])` }),
});

const njfet = jfet(true);
const pjfet = jfet(false);

/*
 * Thyristors. An SCR is modelled the textbook way, as a PNP and an NPN transistor feeding each
 * other's base: once the gate starts the NPN conducting, the pair holds itself on until the
 * anode current falls below the holding current. The gate–cathode resistor sets how much gate
 * current it takes to fire it (about 0.6 V / Rgk).
 *
 * A latch has two steady states, and the operating-point solver may land on either (or between
 * them). So the PNP's collector, which closes the loop, connects through a switch that is open
 * for the operating point and closes 1 ns into a transient run: every run starts with the
 * thyristor off, and it latches only in time. Live simulation (no time) never closes the loop,
 * so there it conducts only while its gate is driven.
 */
const SCR_MODELS = (c: EmitCtx) => {
  c.model(".model OC_THY_N NPN(Is=1e-14 Bf=100 Br=0.1 Rb=10 Rc=0.05 Cje=20p Cjc=10p Tf=50n)");
  c.model(".model OC_THY_P PNP(Is=1e-14 Bf=2 Br=0.1 Rb=10 Rc=0.05 Cje=20p Cjc=10p Tf=200n)");
  c.model(".model OC_THY_EN SW(Ron=1m Roff=1G Vt=0.5 Vh=0)");
};
/** the source that closes the latch loops of one thyristor (see above) */
const latchEnable = (nm: string, analysis: EmitCtx["analysis"]) => `V${nm}_en ${nm}_en 0 ${analysis === "tran" ? "PWL(0 0 1n 1)" : "DC 0"}`;
/** one SCR structure between anode a and cathode k with its internal gate node g */
const scrCore = (nm: string, a: string, g: string, k: string, rgk: number, en: string) => [
  `Q${nm}_p ${nm}_pc ${nm}_x ${a} OC_THY_P`,
  `S${nm}_l ${nm}_pc ${g} ${en}_en 0 OC_THY_EN`,
  `Q${nm}_n ${nm}_x ${g} ${k} OC_THY_N`,
  `R${nm}_gk ${g} ${k} ${rgk}`,
];

const scr: PartDef = {
  type: "scr",
  title: "Thyristor (SCR)",
  category: "Semiconductors",
  prefix: "X",
  keywords: ["scr", "thyristor", "silicon controlled rectifier", "latch", "c106", "2n5060", "phase control"],
  description:
    "Silicon-controlled rectifier: a diode that stays off until a pulse of gate current fires it, then keeps conducting from anode to cathode on its own until the current falls below its holding current (at the end of each half-cycle on AC). Modelled as two transistors feeding each other. A transient run shows the latching; live simulation has no memory, so there it conducts only while the gate is driven.",
  pins: [
    { name: "A", x: -30, y: 0 },
    { name: "K", x: 30, y: 0 },
    { name: "G", x: 10, y: 30 },
  ],
  box: { x: -30, y: -10, w: 60, h: 40 },
  symbol: { paths: [DIODE_BODY, "M8 -9V9", "M8 4L10 8V30"], fills: [DIODE_TRI] },
  params: [p("rgk", "Gate–cathode resistance", "1k", "Ω", { help: "lower needs more gate current to fire and raises the holding current" })],
  spice: (i, n, c) => {
    SCR_MODELS(c);
    const nm = c.name("X");
    return [latchEnable(nm, c.analysis), ...scrCore(nm, n[0], n[2], n[1], parseSpice(i.params.rgk) || 1e3, nm)];
  },
};

const triac: PartDef = {
  type: "triac",
  title: "TRIAC",
  category: "Semiconductors",
  prefix: "X",
  keywords: ["triac", "bt136", "bt139", "dimmer", "ac switch", "phase control", "bidirectional thyristor"],
  description:
    "Bidirectional thyristor for AC: a pulse of gate current, either polarity, fires it and it conducts between MT1 and MT2 in either direction until the current next passes through zero. With a DIAC and an RC network on the gate it makes a light dimmer. Modelled as two SCRs back to back sharing the gate; the gate is referenced to MT1. A transient run shows the latching.",
  pins: [
    { name: "MT2", x: 0, y: -30 },
    { name: "MT1", x: 0, y: 30 },
    { name: "G", x: -30, y: 20 },
  ],
  box: { x: -30, y: -30, w: 46, h: 60 },
  symbol: {
    paths: ["M0 -30V-10 M0 10V30", "M-12 -10H12 M-12 10H12", "M-30 20H-14L-6 10"],
    fills: ["M-10 10L-2 10L-6 -10Z", "M2 -10L10 -10L6 10Z"],
  },
  params: [p("rgk", "Gate–MT1 resistance", "1k", "Ω", { help: "lower needs more gate current to fire" })],
  spice: (i, n, c) => {
    SCR_MODELS(c);
    c.model(".model OC_TRIAC_G D(Is=1e-14 N=1 Rs=20)");
    const nm = c.name("X");
    const [mt2, mt1, g] = n;
    const rgk = parseSpice(i.params.rgk) || 1e3;
    return [
      // the gate is a junction to MT1 either way round; its current, either sign, drives both halves
      latchEnable(nm, c.analysis),
      `V${nm}_gs ${g} ${nm}_gm 0`,
      `D${nm}_g1 ${nm}_gm ${mt1} OC_TRIAC_G`,
      `D${nm}_g2 ${mt1} ${nm}_gm OC_TRIAC_G`,
      ...scrCore(`${nm}_f`, mt2, `${nm}_gf`, mt1, rgk, nm),
      ...scrCore(`${nm}_r`, mt1, `${nm}_gr`, mt2, rgk, nm),
      `B${nm}_f ${mt1} ${nm}_gf I=abs(I(V${nm}_gs))`,
      `B${nm}_r ${mt2} ${nm}_gr I=abs(I(V${nm}_gs))`,
    ];
  },
};

const diac: PartDef = {
  type: "diac",
  title: "DIAC",
  category: "Semiconductors",
  prefix: "B",
  keywords: ["diac", "db3", "trigger diode", "breakover", "dimmer"],
  description:
    "Trigger diode: it blocks either way until the voltage across it reaches the breakover voltage (about 32 V for a DB3), then snaps back to a lower voltage and conducts, dumping a capacitor into a TRIAC's gate. Modelled as a voltage that rises to the breakover voltage with a few microamps and falls back by the snap-back voltage once milliamps flow.",
  pins: H2,
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: {
    paths: ["M-30 0H-6 M6 0H30", "M-6 -12V12 M6 -12V12"],
    fills: ["M-6 -11L6 -6L-6 -1Z", "M6 1L-6 6L6 11Z"],
  },
  params: [p("vbo", "Breakover voltage", "32", "V"), p("dv", "Snap-back", "6", "V", { help: "how far the voltage drops once it conducts" })],
  summary: (v) => withUnit(v.vbo, "V"),
  spice: (i, n, c) => {
    const nm = c.name("B");
    const vbo = parseSpice(i.params.vbo) || 32;
    const dv = Math.min(parseSpice(i.params.dv) || 0, 0.8 * vbo);
    // voltage as a function of current: off-state ~3 MΩ up to Vbo at ~10 µA, then a fall of dv over ~1 mA
    return [`V${nm}_s ${n[0]} ${nm}_m 0`, `${nm} ${nm}_m ${n[1]} V=${vbo}*tanh(I(V${nm}_s)/10u)-${dv}*tanh(I(V${nm}_s)/1m)+2*I(V${nm}_s)`];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

/* ------ light-sensitive semiconductors and the optocoupler ------ */

const LIGHT_IN = ["M-16 -24L-8 -14 M-8 -14L-12 -15 M-8 -14L-9 -18", "M-4 -24L4 -14 M4 -14L0 -15 M4 -14L3 -18"];
const lightParam = p("light", "Light level", "50", "%", { kind: "range", min: 0, max: 100, help: "0 % ≈ 0.1 lux (dark), 50 % ≈ 100 lux (indoors), 100 % ≈ 100,000 lux (sunlight)" });
/** photocurrent from the light slider: proportional to lux, `at1k` amps at 1000 lux */
const photoCurrent = (params: Record<string, string>, def: number) => (parseSpice(params.at1k ?? "") || def) * (ldrLux(params.light) / 1000);

const photodiode: PartDef = {
  type: "photodiode",
  title: "Photodiode",
  category: "Sensors",
  prefix: "D",
  keywords: ["photodiode", "bpw34", "light sensor", "photovoltaic", "solar", "lux"],
  description:
    "A diode whose reverse current is proportional to the light falling on it. Reverse bias it (cathode positive) through a resistor, or feed it into an op-amp's inverting input (a transimpedance amplifier), and the voltage follows the light. Drag the light slider with live simulation on.",
  pins: DIODE_PINS,
  box: { x: -30, y: -26, w: 60, h: 36 },
  symbol: { paths: [DIODE_BODY, "M8 -9V9", ...LIGHT_IN], fills: [DIODE_TRI] },
  params: [lightParam, p("at1k", "Current at 1000 lux", "50u", "A")],
  summary: (v) => `${eng(ldrLux(v.light), "lux", 2)} · ${eng(photoCurrent(v, 50e-6), "A", 2)}`,
  spice: (i, n, c) => {
    c.model(".model OC_PHOTO_D D(Is=1n N=1.1 Rs=10 Cjo=70p Bv=32 Ibv=10u)");
    const d = c.name("D");
    // the photocurrent flows inside the diode from cathode to anode
    return [`${d} ${n[0]} ${n[1]} OC_PHOTO_D`, `I${d}_ph ${n[1]} ${n[0]} DC ${photoCurrent(i.params, 50e-6)}`];
  },
  current: diodeCurrent,
};

const PHOTO_BJT = "M-6 -12V12 M-6 -5L10 -15V-30 M-6 5L10 15V30";

const phototransistor: PartDef = {
  type: "phototransistor",
  title: "Phototransistor",
  category: "Sensors",
  prefix: "Q",
  keywords: ["phototransistor", "light sensor", "ir receiver", "lux", "photo transistor"],
  description:
    "NPN transistor whose base current comes from light instead of a base lead, so its collector current rises with the light: about the set current at 1000 lux, limited by the circuit once it saturates. Use it with a pull-up or a load resistor from the collector, or in place of an LDR. Drag the light slider with live simulation on.",
  pins: [
    { name: "C", x: 10, y: -30 },
    { name: "E", x: 10, y: 30 },
  ],
  box: { x: -26, y: -30, w: 36, h: 60 },
  symbol: { paths: [PHOTO_BJT, "M-24 -18L-14 -8 M-14 -8L-18 -9 M-14 -8L-15 -12", "M-24 -6L-14 4 M-14 4L-18 3 M-14 4L-15 0"], fills: ["M6 12.5L-0.7 11.9L2.5 6.8Z"] },
  params: [lightParam, p("at1k", "Collector current at 1000 lux", "1m", "A")],
  summary: (v) => `${eng(ldrLux(v.light), "lux", 2)}`,
  spice: (i, n, c) => {
    c.model(".model OC_PHOTO_Q NPN(Is=1e-14 Bf=200 Vaf=100 Cjc=5p Cje=5p)");
    const q = c.name("Q");
    // light makes the base current: Ib = Ic / β
    return [`${q} ${n[0]} ${q}_b ${n[1]} OC_PHOTO_Q`, `I${q}_ph ${n[1]} ${q}_b DC ${photoCurrent(i.params, 1e-3) / 200}`];
  },
  current: (s) => ({ save: `@${s.toLowerCase()}[ic]`, vector: `i(@${s.toLowerCase()}[ic])` }),
};

const optocoupler: PartDef = {
  type: "optocoupler",
  title: "Optocoupler",
  category: "ICs",
  prefix: "X",
  keywords: ["optocoupler", "optoisolator", "pc817", "4n35", "isolation", "opto"],
  description:
    "An LED and a phototransistor sealed in one package (like a PC817 or 4N35), so a signal crosses with no electrical connection between the two sides. LED current into A and out of K turns the transistor on; the collector current is the LED current times the current transfer ratio (CTR), until the circuit saturates it. Drive the LED through a resistor, as you would any LED.",
  pins: [
    { name: "A", x: -40, y: -20 },
    { name: "K", x: -40, y: 20 },
    { name: "C", x: 40, y: -20 },
    { name: "E", x: 40, y: 20 },
  ],
  box: { x: -40, y: -30, w: 80, h: 60 },
  symbol: {
    paths: [
      "M-28 -28H28V28H-28Z",
      "M-40 -20H-18V-8 M-40 20H-18V8 M-26 8H-10",
      "M-6 -6L4 -6 M4 -6L0 -8 M4 -6L0 -4 M-6 4L4 4 M4 4L0 2 M4 4L0 6",
      "M10 -12V12 M10 -5L20 -12V-20H40 M10 5L20 12V20H40",
    ],
    fills: ["M-26 -8L-10 -8L-18 8Z", "M19.5 9.2L14.2 10.3L16.6 6Z"],
  },
  params: [p("ctr", "Current transfer ratio", "100", "%"), p("ifmax", "LED max current", "50m", "A", { help: "warns above this" })],
  summary: (v) => `CTR ${v.ctr}%`,
  spice: (i, n, c) => {
    const x = c.name("X");
    const ctr = (parseSpice(i.params.ctr) || 100) / 100;
    c.model(".model OC_OPTO_LED D(Is=1e-18 N=1.6 Rs=2 Cjo=30p Bv=6 Ibv=10u)");
    c.model(".model OC_OPTO_Q NPN(Is=1e-14 Bf=200 Vaf=100 Cjc=5p Cje=5p Tf=1u)");
    const [a, k, col, e] = n;
    return [
      `V${x}_s ${a} ${x}_a 0`,
      `D${x} ${x}_a ${k} OC_OPTO_LED`,
      // the LED's light gives the phototransistor a base current of CTR × If / β
      `Q${x} ${col} ${x}_b ${e} OC_OPTO_Q`,
      `B${x}_ph ${e} ${x}_b I=${softRamp(`${ctr / 200}*I(V${x}_s)`, 1e-9)}`,
    ];
  },
  current: (s) => ({ vector: `i(v${s.toLowerCase()}_s)` }),
};

/** a small diode drawn along the direction (ux, uy) at (mx, my), for package symbols */
const diodeGlyph = (mx: number, my: number, ux: number, uy: number, s = 4): { fill: string; bar: string } => {
  const [nx, ny] = [-uy, ux];
  const f = (x: number) => +x.toFixed(2);
  const tip = [mx + ux * s, my + uy * s];
  const base = [mx - ux * s, my - uy * s];
  return {
    fill: `M${f(tip[0])} ${f(tip[1])}L${f(base[0] + nx * s)} ${f(base[1] + ny * s)}L${f(base[0] - nx * s)} ${f(base[1] - ny * s)}Z`,
    bar: `M${f(tip[0] + nx * s)} ${f(tip[1] + ny * s)}L${f(tip[0] - nx * s)} ${f(tip[1] - ny * s)}`,
  };
};

const BRIDGE_DIODES = [
  // from − (left) up to each AC corner, and from each AC corner to + (right)
  diodeGlyph(-11, -11, Math.SQRT1_2, -Math.SQRT1_2),
  diodeGlyph(-11, 11, Math.SQRT1_2, Math.SQRT1_2),
  diodeGlyph(11, -11, Math.SQRT1_2, Math.SQRT1_2),
  diodeGlyph(11, 11, Math.SQRT1_2, -Math.SQRT1_2),
];

const bridge: PartDef = {
  type: "bridge",
  title: "Bridge rectifier",
  category: "Semiconductors",
  prefix: "D",
  keywords: ["bridge", "rectifier", "full wave", "db107", "kbp", "w04", "ac to dc", "power supply", "graetz"],
  description:
    "Four diodes in one package that turn AC into DC: whichever way round the AC on ~ is, current leaves by + and returns by −. Add a smoothing capacitor across + and − for a DC supply. The output is about two diode drops (1.4 V) below the AC peak.",
  pins: [
    { name: "~1", x: 0, y: -30 },
    { name: "~2", x: 0, y: 30 },
    { name: "+", x: 30, y: 0 },
    { name: "−", x: -30, y: 0 },
  ],
  box: { x: -30, y: -30, w: 60, h: 60 },
  symbol: {
    paths: ["M0 -30V-22 M0 22V30 M22 0H30 M-30 0H-22", "M0 -22L22 0L0 22L-22 0Z", ...BRIDGE_DIODES.map((d) => d.bar)],
    fills: BRIDGE_DIODES.map((d) => d.fill),
    texts: [
      { x: 22, y: -6, t: "+", size: 8 },
      { x: -27, y: -6, t: "−", size: 8 },
      { x: 4, y: -22, t: "~", size: 8 },
      { x: 4, y: 28, t: "~", size: 8 },
    ],
  },
  params: [modelParam(DIODES, "D1N4001")],
  summary: (v) => modelLabel(DIODES, v.model),
  spice: (i, n, c) => {
    const m = useModel(DIODES, i.params.model, c);
    const d = c.name("D");
    const [ac1, ac2, pos, neg] = n;
    return [`${d}_1 ${neg} ${ac1} ${m}`, `${d}_2 ${neg} ${ac2} ${m}`, `${d}_3 ${ac1} ${pos} ${m}`, `${d}_4 ${ac2} ${pos} ${m}`];
  },
};

/* ----------------------------- amplifiers ----------------------------- */

const OPAMP_PATHS = ["M-20 -20V20L20 0Z", "M-30 -10H-20 M-30 10H-20 M20 0H30", "M-16 -10H-10", "M-16 10H-10 M-13 7V13"];

const opamp: PartDef = {
  type: "opamp",
  title: "Op-amp (ideal)",
  category: "Amplifiers",
  prefix: "E",
  keywords: ["operational amplifier", "opamp", "amplifier", "comparator"],
  description: "Ideal operational amplifier: very high gain, no supply rails, no bandwidth limit. Output is referenced to ground.",
  pins: [
    { name: "−", x: -30, y: -10 },
    { name: "+", x: -30, y: 10 },
    { name: "out", x: 30, y: 0 },
  ],
  box: { x: -30, y: -20, w: 60, h: 40 },
  symbol: { paths: OPAMP_PATHS },
  params: [p("A", "Open-loop gain", "1e6")],
  spice: (i, n, c) => [`${c.name("E")} ${n[2]} 0 ${n[1]} ${n[0]} ${sv(i.params.A)}`],
};

const OPAMP_SUBCKT = `.subckt OC_OPAMP inp inn out vp vn params: A=100k GBW=1Meg
Rin inp inn 10Meg
G1 0 int inp inn {A/1k}
R1 int 0 1k
C1 int 0 {A/(6.2832*1k*GBW)}
B1 o1 0 V=max(min(V(int),V(vp)-0.05),V(vn)+0.05)
Ro o1 out 10
Rq vp vn 100k
.ends OC_OPAMP`;

const opamp5: PartDef = {
  type: "opamp5",
  title: "Op-amp (with supplies)",
  category: "Amplifiers",
  prefix: "X",
  keywords: ["operational amplifier", "opamp", "rail", "gbw", "741"],
  description: "Single-pole op-amp model with finite gain and gain-bandwidth product. The output clips at the supply rails (V+ and V−).",
  pins: [
    { name: "−", x: -30, y: -10 },
    { name: "+", x: -30, y: 10 },
    { name: "out", x: 30, y: 0 },
    { name: "V+", x: 0, y: -30 },
    { name: "V−", x: 0, y: 30 },
  ],
  box: { x: -30, y: -30, w: 60, h: 60 },
  symbol: { paths: [...OPAMP_PATHS, "M0 -30V-10 M0 30V10"] },
  params: [p("A", "Open-loop gain", "100k"), p("GBW", "Gain-bandwidth", "1Meg", "Hz")],
  summary: (v) => `GBW ${withUnit(v.GBW, "Hz")}`,
  spice: (i, n, c) => {
    c.model(OPAMP_SUBCKT);
    return [`${c.name("X")} ${n[1]} ${n[0]} ${n[2]} ${n[3]} ${n[4]} OC_OPAMP A=${sv(i.params.A)} GBW=${sv(i.params.GBW, "Hz")}`];
  },
};

/* ----------------------------- controlled sources ----------------------------- */

const CS_PINS = [
  { name: "out+", x: 0, y: -30 },
  { name: "out−", x: 0, y: 30 },
  { name: "ctl+", x: -30, y: -10 },
  { name: "ctl−", x: -30, y: 10 },
];
const CS_BOX = { x: -30, y: -30, w: 44, h: 60 };
const DIAMOND = "M0 -30V-14 M0 14V30 M0 -14L14 0L0 14L-14 0Z M-30 -10H-20 M-30 10H-20";
const CTL_SIGNS = "M-26 -15H-22 M-24 -17V-13 M-26 15H-22";

const controlled = (type: string, title: string, prefix: string, desc: string, voltageOut: boolean, voltageCtl: boolean, gainLabel: string, unit?: string): PartDef => ({
  type,
  title,
  category: "Controlled sources",
  prefix,
  keywords: ["dependent source", type, prefix.toLowerCase()],
  description: desc,
  pins: CS_PINS,
  box: CS_BOX,
  symbol: {
    paths: [DIAMOND, voltageCtl ? CTL_SIGNS : "M-24 -6V6 M-27 2L-24 6L-21 2", voltageOut ? "M-3 -6H3 M0 -9V-3 M-3 6H3" : "M0 -7V7 M-3 3L0 7L3 3"],
  },
  params: [p("gain", gainLabel, "1", unit)],
  summary: (v) => `×${v.gain}`,
  spice: (i, n, c) => {
    const g = sv(i.params.gain, unit);
    if (voltageCtl) return [`${c.name(prefix)} ${n[0]} ${n[1]} ${n[2]} ${n[3]} ${g}`];
    const sense = `${c.name("V")}_s`;
    return [`${sense} ${n[2]} ${n[3]} DC 0`, `${c.name(prefix)} ${n[0]} ${n[1]} ${sense} ${g}`];
  },
});

const vcvs = controlled("vcvs", "Voltage-controlled voltage source", "E", "Output voltage = gain × (V(ctl+) − V(ctl−)).", true, true, "Voltage gain");
const vccs = controlled("vccs", "Voltage-controlled current source", "G", "Output current = gm × (V(ctl+) − V(ctl−)). It flows as the arrow shows, from out+ through the source to out−, as in SPICE's G element and a transistor's small-signal model: with a load from out+ to a supply or ground, a higher control voltage pulls out+ down. Swap the control pins for the other direction.", false, true, "Transconductance", "S");
const ccvs = controlled("ccvs", "Current-controlled voltage source", "H", "Output voltage = r × current flowing from ctl+ to ctl− (the control pins act as an ammeter).", true, false, "Transresistance", "Ω");
const cccs = controlled("cccs", "Current-controlled current source", "F", "Output current = gain × current flowing from ctl+ to ctl− (the control pins act as an ammeter). It flows as the arrow shows, from out+ through the source to out−, as in SPICE's F element and a transistor's collector current. Swap the control pins for the other direction.", false, false, "Current gain");

/* ----------------------------- logic ----------------------------- */

const logicParams = [p("vdd", "Logic high", "5", "V")];
const sig = (net: string, vdd: number) => `(1/(1+exp(-${(40 / Math.max(vdd, 0.1)) * 5}*(V(${net})-${vdd / 2}))))`;

const GATE_PINS: Record<1 | 2 | 3, { name: string; x: number; y: number }[]> = {
  1: [{ name: "in", x: -30, y: 0 }],
  2: [
    { name: "A", x: -30, y: -10 },
    { name: "B", x: -30, y: 10 },
  ],
  3: [
    { name: "A", x: -30, y: -10 },
    { name: "B", x: -30, y: 0 },
    { name: "C", x: -30, y: 10 },
  ],
};

const gate = (type: string, title: string, inputs: 1 | 2 | 3, shape: Symbol, expr: (...ins: string[]) => string, keywords: string[]): PartDef => ({
  type,
  title,
  category: "Logic",
  prefix: "B",
  keywords: ["gate", "digital", "logic", ...keywords],
  description: `${title} with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.`,
  pins: [...GATE_PINS[inputs], { name: "out", x: 30, y: 0 }],
  box: inputs === 1 ? { x: -30, y: -14, w: 60, h: 28 } : { x: -30, y: -18, w: 60, h: 36 },
  symbol: shape,
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const out = n[inputs];
    const ins = n.slice(0, inputs).map((x) => sig(x, vdd));
    const nm = c.name("B");
    const lines = [`${nm} ${nm}_o 0 V=${vdd}*${expr(...ins)}`, `R${nm}_o ${nm}_o ${out} 50`];
    n.slice(0, inputs).forEach((x, k) => lines.push(`R${nm}_${"abc"[k]} ${x} 0 1G`));
    return lines;
  },
});

const AND_SHAPE = "M-20 -18H0 A18 18 0 0 1 0 18H-20Z";
const NAND_SHAPE = "M-20 -18H-4 A18 18 0 0 1 -4 18H-20Z";
const OR_SHAPE = "M-22 -18Q-12 0 -22 18 Q4 18 18 0 Q4 -18 -22 -18Z";
const IN2 = "M-30 -10H-20 M-30 10H-20";
const IN2_OR = "M-30 -10H-17 M-30 10H-17";

const not = gate("not", "NOT gate (inverter)", 1, { paths: ["M-20 -14V14L10 0Z", "M-30 0H-20 M18 0H30"], circles: [{ cx: 14, cy: 0, r: 4 }] }, (a) => `(1-${a})`, ["inverter"]);
const and = gate("and", "AND gate", 2, { paths: [AND_SHAPE, IN2, "M18 0H30"] }, (a, b) => `${a}*${b}`, []);
const nand = gate("nand", "NAND gate", 2, { paths: [NAND_SHAPE, IN2, "M18 0H30"], circles: [{ cx: 18, cy: 0, r: 4 }] }, (a, b) => `(1-${a}*${b})`, []);
const or = gate("or", "OR gate", 2, { paths: [OR_SHAPE, IN2_OR, "M18 0H30"] }, (a, b) => `(1-(1-${a})*(1-${b}))`, []);
const xor = gate("xor", "XOR gate", 2, { paths: [OR_SHAPE, "M-27 -18Q-17 0 -27 18", IN2_OR, "M18 0H30"] }, (a, b) => `(${a}+${b}-2*${a}*${b})`, ["exclusive"]);
const nor = gate("nor", "NOR gate", 2, { paths: [OR_SHAPE, IN2_OR, "M26 0H30"], circles: [{ cx: 22, cy: 0, r: 4 }] }, (a, b) => `((1-${a})*(1-${b}))`, ["not or"]);
const xnor = gate(
  "xnor",
  "XNOR gate",
  2,
  { paths: [OR_SHAPE, "M-27 -18Q-17 0 -27 18", IN2_OR, "M26 0H30"], circles: [{ cx: 22, cy: 0, r: 4 }] },
  (a, b) => `(1-(${a}+${b}-2*${a}*${b}))`,
  ["exclusive nor", "equivalence", "equality"],
);
const buffer = gate("buffer", "Buffer", 1, { paths: ["M-20 -14V14L10 0Z", "M-30 0H-20 M10 0H30"] }, (a) => a, ["buffer", "driver", "74hc125", "non-inverting"]);
const IN3 = "M-30 -10H-20 M-30 0H-20 M-30 10H-20";
const IN3_OR = "M-30 -10H-18 M-30 0H-17 M-30 10H-18";
const and3 = gate("and3", "3-input AND gate", 3, { paths: [AND_SHAPE, IN3, "M18 0H30"] }, (a, b, c) => `${a}*${b}*${c}`, ["and", "three input", "74hc11"]);
const or3 = gate("or3", "3-input OR gate", 3, { paths: [OR_SHAPE, IN3_OR, "M18 0H30"] }, (a, b, c) => `(1-(1-${a})*(1-${b})*(1-${c}))`, ["or", "three input", "74hc4075"]);

const tristate: PartDef = {
  type: "tristate",
  title: "Tri-state buffer",
  category: "Logic",
  prefix: "B",
  keywords: ["tri-state", "tristate", "three state", "bus", "high impedance", "hi-z", "enable", "74hc125", "74hc244"],
  description:
    "Buffer with an enable: while EN is high the output copies the input; while EN is low the output lets go (high impedance), so several tri-state outputs can share one bus wire as long as only one is enabled at a time. Inputs switch at half the logic-high voltage.",
  pins: [
    { name: "in", x: -30, y: 0 },
    { name: "EN", x: 0, y: -30 },
    { name: "out", x: 30, y: 0 },
  ],
  box: { x: -30, y: -30, w: 60, h: 44 },
  symbol: { paths: ["M-20 -14V14L10 0Z", "M-30 0H-20 M10 0H30", "M0 -30V-5"] },
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const nm = c.name("B");
    const [inp, en, out] = n;
    // enabled: a 50 Ω drive towards the input's level; disabled: no current at all
    return [`${nm} 0 ${out} I=${sig(en, vdd)}*(${vdd}*${sig(inp, vdd)}-V(${out}))/50`, `R${nm}_a ${inp} 0 1G`, `R${nm}_e ${en} 0 1G`, `R${nm}_o ${out} 0 1G`];
  },
};

/* ----------------------------- ICs ----------------------------- */

const box = (w: number, h: number) => `M${-w} ${-h}H${w}V${h}H${-w}Z`;

/*
 * Behavioural 555. Comparators at 2/3 and 1/3 of CTRL's divider set and reset a latch
 * (q, with a 10 ns delay qd; between thresholds q snaps to whichever side qd is on, so the
 * latch is regenerative and never rests half-way); a low RESET forces it off.
 * Output: high ≈ VCC − 1.7 V, low ≈ GND. DIS shorts to GND (10 Ω) while the output is low.
 * RESET has a weak internal pull-up here, so it may be left unconnected.
 * (The ground port is "gx", not "gnd": ngspice treats a node called gnd as global ground.)
 *
 * An astable has no DC steady state, and the hard latch leaves the operating-point solver hunting (or
 * hanging) for one. So at time 0, where a transient run looks for its starting point, the latch is
 * smooth instead: it settles where the timing capacitor sits near a threshold, a fair snapshot of a
 * running timer. Between the thresholds it still holds its state, so a live run can carry on from it.
 */
const NE555_SMOOTH = "(0.5*(1-tanh(20*(V(trig)-V(n1)))) + 0.5*(1+tanh(20*(V(trig)-V(n1))))*0.5*(1-tanh(20*(V(thr)-V(ctrl))))*V(qd))";
const NE555_HARD = "((V(trig) < V(n1)) ? 1 : ((V(thr) > V(ctrl)) ? 0 : ((V(qd) > 0.5) ? 1 : 0)))";
const NE555_SUBCKT = `.subckt OC_NE555 gx trig out reset ctrl thr dis vcc
R1 vcc ctrl 5k
R2 ctrl n1 5k
R3 n1 gx 5k
Rrp vcc reset 100k
Bq q 0 V=(V(reset)-V(gx) < 0.7) ? 0 : ((time > 0) ? ${NE555_HARD} : ${NE555_SMOOTH})
Rd q qd 1k
Cd qd 0 10p
* output stage: sources from VCC, sinks into GND, ~10 ohm (so supply current really flows through VCC)
Bt t 0 V=V(gx)+V(qd)*max(V(vcc)-V(gx)-1.7,0)
Bsrc vcc out I=${softRamp("V(t)-V(out)", 1e-3)}/10
Bsnk out gx I=${softRamp("V(out)-V(t)", 1e-3)}/10
Bdis dis gx I=(1-V(qd))*(V(dis)-V(gx))/10
Rdl dis gx 1G
Rq vcc gx 3k
.ends OC_NE555`;

/* For op/DC/AC, which have no time, the latch is always the smooth one. */
const NE555_DC_SUBCKT = NE555_SUBCKT.replace(
  /^Bq q 0 V=.*$/m,
  `Bq q 0 V=(V(reset)-V(gx) < 0.7) ? 0 : ${NE555_SMOOTH}`,
)
  .replace(".subckt OC_NE555 ", ".subckt OC_NE555_DC ")
  .replace(".ends OC_NE555", ".ends OC_NE555_DC");

const ne555: PartDef = {
  type: "ne555",
  title: "555 timer",
  category: "ICs",
  prefix: "X",
  keywords: ["555", "ne555", "timer", "astable", "monostable", "oscillator", "blinker"],
  description:
    "The classic 555 timer. A low TRIG (below 1/3 of VCC) sets the output high; a high THR (above 2/3 of VCC) sets it low and turns on DIS, which discharges the timing capacitor. RESET low forces the output low (here it is pulled up internally, so you can leave it open). Run a transient analysis to see it oscillate; in an astable, f ≈ 1.44 / ((R1 + 2·R2)·C).",
  pins: [
    { name: "GND", x: 0, y: 50 },
    { name: "TRIG", x: -50, y: 20 },
    { name: "OUT", x: 50, y: -20 },
    { name: "RESET", x: 10, y: -50 },
    { name: "CTRL", x: 50, y: 20 },
    { name: "THR", x: -50, y: 0 },
    { name: "DIS", x: -50, y: -20 },
    { name: "VCC", x: -10, y: -50 },
  ],
  box: { x: -50, y: -50, w: 100, h: 100 },
  symbol: {
    paths: [box(30, 30), "M-50 -20H-30 M-50 0H-30 M-50 20H-30 M30 -20H50 M30 20H50 M-10 -50V-30 M10 -50V-30 M0 30V50"],
    texts: [
      { x: -27, y: -17, t: "DIS", size: 6 },
      { x: -27, y: 3, t: "THR", size: 6 },
      { x: -27, y: 23, t: "TRIG", size: 6 },
      { x: 9, y: -17, t: "OUT", size: 6 },
      { x: 5, y: 23, t: "CTRL", size: 6 },
      { x: -16, y: -23, t: "VCC", size: 5 },
      { x: 3, y: -23, t: "RST", size: 5 },
      { x: -7, y: 27, t: "GND", size: 5 },
      { x: -8, y: 15, t: "555", size: 8 },
    ],
  },
  params: [],
  spice: (_i, n, c) => {
    if (c.analysis === "tran") {
      c.model(NE555_SUBCKT);
      return [`${c.name("X")} ${n.join(" ")} OC_NE555`];
    }
    c.model(NE555_DC_SUBCKT);
    return [`${c.name("X")} ${n.join(" ")} OC_NE555_DC`];
  },
};

export const REG78: Record<string, number> = { "7805": 5, "7809": 9, "7812": 12, "7815": 15, "78L33": 3.3 };

/** A 78L is the 100 mA version, in a TO-92. */
export const is78L = (model?: string) => /^78L/i.test(model ?? "");
/** Output current limit of a 78xx (A): as set, but never above what a 78L gives, whatever its circuit says. */
export const reg78Limit = (v: Record<string, string>) => {
  const set = parseSpice(v.ilim ?? "");
  if (is78L(v.model)) return set > 0 ? Math.min(set, 0.15) : 0.15;
  return set || 1.5;
};

const regBox = (label: string, third: string): Symbol => ({
  // a body big enough that the pin names and the part number don't run into each other
  paths: [box(28, 18), "M-40 0H-28 M28 0H40 M0 18V30"],
  texts: [
    { x: -25, y: -8, t: "IN", size: 5 },
    { x: 13, y: -8, t: "OUT", size: 5 },
    { x: -6, y: 15, t: third, size: 5 },
    { x: -12, y: 4, t: label, size: 7 },
  ],
});

const reg78: PartDef = {
  type: "reg78",
  title: "Voltage regulator (78xx)",
  category: "ICs",
  prefix: "B",
  keywords: ["7805", "7812", "lm7805", "linear regulator", "ldo", "power supply", "5v"],
  description:
    "Fixed linear regulator: holds OUT at its rated voltage above GND as long as IN is at least 2 V higher (the dropout), and limits the output current (1.5 A, or 150 mA for a 78L, the small one in a TO-92). It draws about 5 mA from IN for itself. The pass element only sources current, as in the real part.",
  pins: [
    { name: "IN", x: -40, y: 0 },
    { name: "OUT", x: 40, y: 0 },
    { name: "GND", x: 0, y: 30 },
  ],
  box: { x: -40, y: -20, w: 80, h: 50 },
  symbol: regBox("7805", "GND"),
  params: [
    select("model", "Type", "7805", Object.entries(REG78).map(([k, v]) => [k, `${k} (${v} V)`] as [string, string])),
    p("ilim", "Current limit", "", "A", { help: "empty: the type's own, 1.5 A, or 150 mA for a 78L (which can't be set higher)" }),
  ],
  summary: (v) => v.model,
  spice: (i, n, c) => {
    const vset = REG78[i.params.model] ?? 5;
    const ilim = reg78Limit(i.params);
    const b = c.name("B");
    const [vin, vout, g] = n;
    c.model(REG_DIODE);
    return [
      ...regPass(b, vin, vout, g, `${vset}`, "2", `${ilim}`, regGm(vset)),
      `${b}_q ${vin} ${g} ${regQ(vin, g, 0.005, 3)}`,
      `R${b}_l ${vout} ${g} 1Meg`,
    ];
  },
};

/** AMS1117 fixed versions: output voltage per suffix. */
export const AMS1117: Record<string, number> = { "1.2": 1.2, "1.5": 1.5, "1.8": 1.8, "2.5": 2.5, "3.3": 3.3, "5.0": 5 };

const ldo: PartDef = {
  type: "ldo",
  title: "LDO regulator (AMS1117)",
  category: "ICs",
  prefix: "B",
  keywords: ["ams1117", "1117", "ld1117", "ldo", "low dropout", "3.3v", "3v3", "linear regulator", "power supply"],
  description:
    "Low-dropout fixed regulator, the one most hobby boards use to make 3.3 V from 5 V: OUT holds its rated voltage while IN is at least about 1.1 V higher, the current is limited near 1 A, and it draws about 5 mA for itself. The real part needs a capacitor of 10 µF or more on OUT to stay stable.",
  pins: [
    { name: "IN", x: -40, y: 0 },
    { name: "OUT", x: 40, y: 0 },
    { name: "GND", x: 0, y: 30 },
  ],
  box: { x: -40, y: -20, w: 80, h: 50 },
  symbol: regBox("1117", "GND"),
  params: [
    select("model", "Output", "3.3", Object.keys(AMS1117).map((k) => [k, `AMS1117-${k} (${AMS1117[k]} V)`] as [string, string])),
    p("dropout", "Dropout", "1.1", "V"),
    p("ilim", "Current limit", "1", "A"),
  ],
  summary: (v) => `AMS1117-${v.model}`,
  spice: (i, n, c) => {
    const vset = AMS1117[i.params.model] ?? 3.3;
    const ilim = parseSpice(i.params.ilim) || 1;
    const vdo = parseSpice(i.params.dropout);
    const drop = Number.isFinite(vdo) && vdo >= 0 ? vdo : 1.1;
    const b = c.name("B");
    const [vin, vout, g] = n;
    c.model(REG_DIODE);
    return [
      ...regPass(b, vin, vout, g, `${vset}`, `${drop}`, `${ilim}`, regGm(vset)),
      `${b}_q ${vin} ${g} ${regQ(vin, g, 0.005, 2)}`,
      `R${b}_l ${vout} ${g} 1Meg`,
    ];
  },
};

/**
 * A ±V split supply: the two series sources every op-amp circuit needs, wired the right way round,
 * with the middle (COM) as the circuit's ground.
 */
const vsplit: PartDef = {
  type: "vsplit",
  title: "Split supply (±V)",
  category: "Sources",
  prefix: "V",
  keywords: ["dual supply", "split supply", "bipolar supply", "±12v", "±15v", "vcc vee", "rails", "op-amp supply"],
  description: "Two equal supplies in series: + is V above COM and − is V below it. Connect COM to ground and the rails to the op-amps' V+ and V−.",
  pins: [
    { name: "+", x: 0, y: -40 },
    { name: "COM", x: 30, y: 0 },
    { name: "−", x: 0, y: 40 },
  ],
  box: { x: -16, y: -40, w: 46, h: 80 },
  symbol: {
    paths: ["M0 -40V-30 M0 30V40 M0 -6V6 M0 0H30", "M-4 -24H4 M0 -28V-20", "M-4 20H4", "M-4 -12H4 M0 -16V-8", "M-4 8H4"],
    circles: [
      { cx: 0, cy: -18, r: 12 },
      { cx: 0, cy: 18, r: 12 },
    ],
  },
  params: [p("V", "Each rail", "12", "V")],
  summary: (v) => `±${withUnit(v.V, "V")}`,
  spice: (i, n, c) => {
    const v = c.name("V");
    return [`${v} ${n[0]} ${n[1]} DC ${sv(i.params.V, "V")}`, `${v}_n ${n[1]} ${n[2]} DC ${sv(i.params.V, "V")}`];
  },
  current: (s) => ({ vector: `i(${s.toLowerCase()})` }),
};

const lm317: PartDef = {
  type: "lm317",
  title: "Adjustable regulator (LM317)",
  category: "ICs",
  prefix: "B",
  keywords: ["lm317", "adjustable regulator", "linear regulator", "power supply"],
  description:
    "Adjustable linear regulator: it keeps OUT 1.25 V above ADJ, so with R1 from OUT to ADJ and R2 from ADJ to ground, Vout = 1.25 V × (1 + R2/R1) + 50 µA × R2. It needs IN at least 1.5 V above OUT, and limits the output current. The model has the typical load regulation (0.1 % over 1.5 A) and a finite response to load steps; it leaves out thermal shutdown, the lower current limit above 15 V from IN to OUT, and the 3.5 to 10 mA minimum load the real part needs.",
  pins: [
    { name: "IN", x: -40, y: 0 },
    { name: "OUT", x: 40, y: 0 },
    { name: "ADJ", x: 0, y: 30 },
  ],
  box: { x: -40, y: -20, w: 80, h: 50 },
  symbol: regBox("LM317", "ADJ"),
  params: [
    p("vref", "Reference voltage", "1.25", "V", { help: "OUT − ADJ: 1.20 to 1.30 V over the LM317's full range. Sweep it (1.25 ±4%) to see the output's spread." }),
    p("ilim", "Current limit", "1.5", "A"),
  ],
  spice: (i, n, c) => {
    const ilim = parseSpice(i.params.ilim) || 1.5;
    const b = c.name("B");
    const [vin, vout, adj] = n;
    c.model(REG_DIODE);
    return [
      ...regPass(b, vin, vout, adj, sv(i.params.vref?.trim() || "1.25", "V"), "1.5", `${ilim}`, regGm(1.25)),
      `I${b}_a ${vin} ${adj} 50u`,
      `R${b}_l ${vout} ${adj} 1Meg`,
    ];
  },
};

/* ------ real op-amps: single pole (GBW), slew limit, output swing, offset, bias currents ------ */

interface OpampModel {
  label: string;
  a: number;
  gbw: number;
  sr: number; // V/s
  voh: number; // how far below V+ the output can go
  vol: number; // how far above V− the output can go
  vos: number;
  ib: number;
  /** PNP input stage: the bias current flows out of the inputs, not into them */
  pnp?: boolean;
  iq: number;
  rout: number;
  /** V+ to V−: the least it is specified for, and the most it takes */
  supply: [min: number, max: number];
  /** how far the inputs may go below V− and above V+ (negative: they must stay inside the rail), as guaranteed */
  cm: [below: number, above: number];
  /**
   * voltage noise in the flat part (nV/√Hz), the corner below which it rises as 1/f (Hz), and the
   * current noise of each input (pA/√Hz)
   */
  noise: [volts: number, corner: number, amps: number];
}

/*
 * Supply and input ranges: the makers' datasheets, read 2026-12-28. The LM741's and TL072's least
 * supplies are the lower of the figures TI gives for the family (the uA741's ±5 V, the TL072's 4.5 V):
 * both are often run below the ±10 V and ±5 V of the older sheets.
 *
 * Noise: the same datasheets. None gives a corner: it is worked out from a second density or from the
 * noise graph, so it is approximate. The LM358's, LM324's and LM741's current noise isn't given
 * either: it is the shot noise of their bias current, √(2qI). The LM741's sheet has no noise figures:
 * 20 nV is TI's for the uA741, and with no corner known it is flat here.
 */
export const OPAMPS: Record<string, OpampModel> = {
  LM358: { label: "LM358 (single supply, 1 MHz)", a: 100e3, gbw: 1e6, sr: 0.3e6, voh: 1.5, vol: 0.02, vos: 2e-3, ib: 45e-9, pnp: true, iq: 0.5e-3, rout: 50, supply: [3, 32], cm: [0, -1.5], noise: [39, 15, 0.12] },
  LM741: { label: "LM741 (classic, 1 MHz)", a: 200e3, gbw: 1e6, sr: 0.5e6, voh: 1, vol: 1, vos: 1e-3, ib: 80e-9, iq: 1.7e-3, rout: 75, supply: [10, 44], cm: [-3, -3], noise: [20, 0, 0.16] },
  TL072: { label: "TL072 (JFET, 3 MHz, fast)", a: 200e3, gbw: 3e6, sr: 13e6, voh: 1.5, vol: 1.5, vos: 3e-3, ib: 65e-12, iq: 1.4e-3, rout: 50, supply: [4.5, 36], cm: [-4, -4], noise: [17.3, 80, 0.01] },
  MCP6002: { label: "MCP6002 (rail-to-rail, low power)", a: 100e3, gbw: 1e6, sr: 0.6e6, voh: 0.025, vol: 0.025, vos: 2e-3, ib: 1e-12, iq: 0.1e-3, rout: 100, supply: [1.8, 7], cm: [0.3, 0.3], noise: [24.4, 320, 0.0006] },
  LM324: { label: "LM324 (quad LM358, single supply)", a: 100e3, gbw: 1.2e6, sr: 0.5e6, voh: 1.5, vol: 0.02, vos: 2e-3, ib: 45e-9, pnp: true, iq: 0.7e-3, rout: 50, supply: [3, 32], cm: [0, -1.5], noise: [35, 22, 0.12] },
  NE5532: { label: "NE5532 (low-noise audio, 10 MHz)", a: 100e3, gbw: 10e6, sr: 9e6, voh: 1.5, vol: 1.5, vos: 0.5e-3, ib: 200e-9, iq: 4e-3, rout: 30, supply: [10, 36], cm: [-3, -3], noise: [4.9, 47, 0.7] },
  OPA2134: { label: "OPA2134 (hi-fi audio, FET input)", a: 1e6, gbw: 8e6, sr: 20e6, voh: 1, vol: 1, vos: 0.5e-3, ib: 5e-12, iq: 4e-3, rout: 30, supply: [5, 36], cm: [-2.5, -3.5], noise: [7.7, 90, 0.003] },
  LMV358: { label: "LMV358 (cheap rail-to-rail out, 5 V)", a: 100e3, gbw: 1e6, sr: 1e6, voh: 0.01, vol: 0.01, vos: 1.7e-3, ib: 15e-9, iq: 0.1e-3, rout: 100, supply: [2.7, 5.5], cm: [0, -1], noise: [34.7, 260, 0.21] },
  OPA333: { label: "OPA333 (zero-drift precision, µV offset)", a: 1e6, gbw: 350e3, sr: 0.16e6, voh: 0.03, vol: 0.03, vos: 2e-6, ib: 70e-12, iq: 17e-6, rout: 200, supply: [1.8, 7], cm: [0.1, 0.1], noise: [55, 0, 0.1] },
  AD8605: { label: "AD8605 (precision CMOS rail-to-rail)", a: 1e6, gbw: 10e6, sr: 5e6, voh: 0.02, vol: 0.02, vos: 20e-6, ib: 1e-12, iq: 1e-3, rout: 50, supply: [2.7, 6], cm: [0, 0], noise: [6.3, 600, 0.01] },
  OPA356: { label: "OPA356 (high-speed, 200 MHz)", a: 30e3, gbw: 200e6, sr: 300e6, voh: 0.1, vol: 0.1, vos: 2e-3, ib: 3e-12, iq: 8.3e-3, rout: 20, supply: [2.5, 7.5], cm: [0.1, -1.5], noise: [4.5, 350000, 0.05] },
};

function opampSubckt(name: string, m: OpampModel): string {
  const cc = 1e-9;
  const gm = 2 * Math.PI * m.gbw * cc;
  const isr = m.sr * cc;
  return `.subckt OC_OP_${name} inp inn out vp vn
Rin inp inn 10Meg
Ibp ${m.pnp ? "vp inp" : "inp vn"} ${m.ib}
Ibn ${m.pnp ? "vp inn" : "inn vn"} ${m.ib}
* input stage: transconductance gm, slew-limited at ±isr by a smooth tanh (no corners for Newton)
Bg 0 x I=${isr}*tanh(${gm / isr}*(V(inp)-V(inn)+${m.vos}))
Cc x 0 ${cc}
Rx x 0 ${m.a / gm}
* x is clamped to the rails (continuous; a rounded clamp here lets Newton settle on a false solution)
Bcl x 0 I=(V(x) > V(vp)) ? (V(x)-V(vp)) : ((V(x) < V(vn)) ? (V(x)-V(vn)) : 0)
* output stage: sources from V+, sinks into V−, with output resistance ROUT; t follows x within the swing
Bt t 0 V=V(vn)+${m.vol}+${softRamp(`V(x)-V(vn)-${m.vol}`, 0.01)}-${softRamp(`V(x)-V(vp)+${m.voh}`, 0.01)}
Bsrc vp out I=${softRamp("V(t)-V(out)", 1e-3)}/${m.rout}
Bsnk out vn I=${softRamp("V(out)-V(t)", 1e-3)}/${m.rout}
Iq vp vn ${m.iq}
.ends OC_OP_${name}`;
}

const K_BOLTZMANN = 1.380649e-23;
/** What a resistor's thermal noise is worked out at: 27 °C. ngspice scales it with the run's temperature. */
const FOUR_KT = 4 * K_BOLTZMANN * 300.15;

/**
 * The same model with the op-amp's own noise, for a noise analysis. (Other runs do without it: noise
 * sources do nothing there but add nodes.) A resistor's thermal noise is the voltage noise, put in
 * series with the + input; a current through that resistor gives it 1/f noise, and Vref takes the
 * offset that current makes away again. Two more resistors drive the inputs' current noise. The
 * resistors that only make the model work are quiet.
 */
function noisyOpamp(name: string, m: OpampModel): string {
  const [en, corner, inp] = [m.noise[0] * 1e-9, m.noise[1], m.noise[2] * 1e-12];
  const r = en ** 2 / FOUR_KT;
  const bias = 1e-6;
  const kf = (en ** 2 * corner) / (r * bias) ** 2;
  const g = inp / Math.sqrt(FOUR_KT * 1e6);
  return opampSubckt(name, m)
    .replace(" inp inn out vp vn", " ext inn out vp vn")
    .replace(/^(R(?:in|x) .*)$/gm, "$1 noisy=0")
    .replace(
      /^\.ends/m,
      `Ren ne 0 RN ${r}
Ien 0 ne ${bias}
Vref nr 0 ${r * bias}
En ext inp nr ne 1
.model RN R(kf=${kf} af=2)
Rnp np 0 1Meg
Gnp 0 ext np 0 ${g}
Rnn nn 0 1Meg
Gnn 0 inn nn 0 ${g}
.ends`,
    );
}

/** Is of the diode that makes a photocurrent's shot noise, and kT/q at its fixed 27 °C. */
const SHOT = { is: 1e-15, vt: 0.0258649 };

/**
 * A photocurrent with its shot noise, √(2qI). An ideal current source has none, but a junction does:
 * a diode held at the voltage where it carries that current, and its current copied across. Shot
 * noise depends only on the current, so the diode stays at 27 °C whatever the circuit's temperature.
 */
const shotNoise = (part: string, from: string, to: string, amps: string) => `B${part}_shv ${part}_sh1 0 V=${SHOT.vt}*ln(1+(${amps})/${SHOT.is})
V${part}_shi ${part}_sh1 ${part}_sh2 0
D${part}_sh ${part}_sh2 0 OC_SHOT temp=27
F${part}_ph ${from} ${to} V${part}_shi 1
.model OC_SHOT_${part} D(Is=${SHOT.is} N=1)`.replace("OC_SHOT temp", `OC_SHOT_${part} temp`);

/**
 * A deck for a noise analysis: its op-amp ICs, those inside components too, get their noise, and the
 * resistors that only make a behavioural part work (a gate's output, a comparator's, the ideal
 * op-amp's insides) lose theirs, which means nothing. Photocurrents get their shot noise.
 */
export function withNoiseModels(deck: string): string {
  const behaving = new Set([...deck.matchAll(/^(B\w*?)(?:_\w+)? /gm)].map((m) => m[1]));
  return deck
    .replace(/^\.subckt OC_OP_(\w+) [\s\S]*?^\.ends OC_OP_\1$/gm, (block, name: string) => (OPAMPS[name] ? noisyOpamp(name, OPAMPS[name]) : block))
    .replace(/^\.subckt (OC_OPAMP|OC_NE555(?:_DC)?) [\s\S]*?^\.ends/gm, (block) => block.replace(/^(R\S* .*)$/gm, "$1 noisy=0"))
    .replace(/^([IB])(\w+)_ph (\S+) (\S+) (?:DC |I=)(.+)$/gm, (_line, _kind: string, part: string, from: string, to: string, amps: string) => shotNoise(part, from, to, amps))
    .replace(/^R(B\w*?)_\w+ .*$/gm, (line, owner: string) => (behaving.has(owner) ? `${line} noisy=0` : line));
}

const OPAMP5_PINS = [
  { name: "−", x: -30, y: -10 },
  { name: "+", x: -30, y: 10 },
  { name: "out", x: 30, y: 0 },
  { name: "V+", x: 0, y: -30 },
  { name: "V−", x: 0, y: 30 },
];

const opampIc: PartDef = {
  type: "opamp_ic",
  title: "Op-amp IC (LM358, LM741, TL072…)",
  category: "Amplifiers",
  prefix: "X",
  keywords: ["lm358", "lm741", "741", "tl072", "tl082", "mcp6002", "operational amplifier", "opamp", "slew rate"],
  description:
    "A real op-amp, from its datasheet figures: open-loop gain, gain-bandwidth, slew rate, how close the output gets to each supply rail, input offset voltage, input bias current and supply current. Compare a slow LM741 with a fast TL072 on a square wave to see slew rate, or an LM358's output reaching ground on a single supply.",
  pins: OPAMP5_PINS,
  box: { x: -30, y: -30, w: 60, h: 60 },
  symbol: { paths: [...OPAMP_PATHS, "M0 -30V-10 M0 30V10"] },
  params: [select("model", "Model", "LM358", Object.entries(OPAMPS).map(([k, m]) => [k, m.label] as [string, string]))],
  summary: (v) => v.model,
  spice: (i, n, c) => {
    const name = i.params.model in OPAMPS ? i.params.model : "LM358";
    c.model(opampSubckt(name, OPAMPS[name]));
    return [`${c.name("X")} ${n[1]} ${n[0]} ${n[2]} ${n[3]} ${n[4]} OC_OP_${name}`];
  },
};

const comparator: PartDef = {
  type: "comparator",
  title: "Comparator",
  category: "Amplifiers",
  prefix: "B",
  keywords: ["lm393", "lm339", "comparator", "open collector", "threshold"],
  description:
    "Voltage comparator: the output goes high when + is above −, and low otherwise. With an open-collector output (like the LM393) the output can only pull low, so it needs a pull-up resistor; a push-pull output drives both ways between V− and V+.",
  pins: OPAMP5_PINS,
  box: { x: -30, y: -30, w: 60, h: 60 },
  symbol: { paths: [...OPAMP_PATHS, "M0 -30V-10 M0 30V10", "M-4 4H0V-4H4"] },
  params: [select("output", "Output", "oc", [["oc", "Open collector (LM393)"], ["pp", "Push-pull"]])],
  summary: (v) => (v.output === "pp" ? "push-pull" : "LM393"),
  spice: (i, n, c) => {
    const b = c.name("B");
    const [inn, inp, out, vp, vn] = n;
    const s = `(0.5+0.5*tanh(2000*(V(${inp})-V(${inn}))))`;
    const lines = [`R${b}_i ${inp} ${inn} 10Meg`, `R${b}_q ${vp} ${vn} 5k`];
    if (i.params.output === "pp") {
      // push-pull: sources from V+ and sinks into V− (50 Ω)
      const t = `(V(${vn})+${s}*(V(${vp})-V(${vn})))`;
      lines.push(`${b}_u ${vp} ${out} I=${softRamp(`${t}-V(${out})`, 1e-3)}/50`, `${b}_d ${out} ${vn} I=${softRamp(`V(${out})-${t}`, 1e-3)}/50`);
    }
    else lines.push(`${b}_o ${out} ${vn} I=(1-${s})*(V(${out})-V(${vn}))/15`, `R${b}_l ${out} ${vn} 1G`);
    return lines;
  },
};

/* Schmitt-trigger inverter: same latch idea as the 555 (q with a short delay holds the state between thresholds). */
const schmitt: PartDef = {
  type: "schmitt",
  title: "Schmitt-trigger inverter",
  category: "Logic",
  prefix: "B",
  keywords: ["schmitt", "74hc14", "hysteresis", "debounce", "inverter"],
  description:
    "Inverter with hysteresis (like one gate of a 74HC14): the output goes low when the input rises above VT+, and high only when it falls below VT−. Slow or noisy inputs give one clean edge each way.",
  pins: [
    { name: "in", x: -30, y: 0 },
    { name: "out", x: 30, y: 0 },
  ],
  box: { x: -30, y: -14, w: 60, h: 28 },
  symbol: {
    paths: ["M-20 -14V14L10 0Z", "M-30 0H-20 M18 0H30", "M-15 3H-9V-3 M-12 3V-3H-6"],
    circles: [{ cx: 14, cy: 0, r: 4 }],
  },
  params: [
    p("vdd", "Logic high voltage", "5", "V"),
    p("vtp", "Upper threshold VT+", "3", "V"),
    p("vtn", "Lower threshold VT−", "2", "V"),
  ],
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const vtp = parseSpice(i.params.vtp) || 0.6 * vdd;
    const vtn = parseSpice(i.params.vtn) || 0.4 * vdd;
    const b = c.name("B");
    return [
      `${b}_q ${b}_q 0 V=(V(${n[0]}) > ${vtp}) ? 0 : ((V(${n[0]}) < ${vtn}) ? 1 : ((V(${b}_d) > 0.5) ? 1 : 0))`,
      `R${b}_d ${b}_q ${b}_d 1k`,
      `C${b}_d ${b}_d 0 10p`,
      `${b}_o ${b}_o 0 V=${vdd}*V(${b}_d)`,
      `R${b}_o ${b}_o ${n[1]} 50`,
      `R${b}_i ${n[0]} 0 1G`,
    ];
  },
};

/*
 * Sequential logic. Each latch stores its bit on a 1 nF capacitor: while it loads, a behavioural
 * current source pulls the capacitor to the new value within nanoseconds; while it holds, no
 * current flows at all, so the bit is kept however long the simulator's time step is (a short
 * RC delay would forget its state on steps much longer than the delay). The 1 TΩ leak only gives
 * the node a DC path; it would take minutes to discharge.
 */
const latch = (name: string, when: string, value: string, reset?: string) => [
  `${name} 0 ${name}d I=${reset ? `(${reset}) ? (-V(${name}d)) : ` : ""}((${when}) ? ((${value})-V(${name}d)) : 0)`,
  `C${name} ${name}d 0 1n`,
  `R${name} ${name}d 0 1T`,
];
const hi = (net: string, vdd: number) => `(V(${net}) > ${vdd / 2})`;
const bit = (latchName: string) => `(V(${latchName}d) > 0.5)`;
/** a 50 Ω logic output driving `net` to vdd × (0 or 1) */
const drive = (name: string, net: string, vdd: number, expr: string) => [`${name} ${name} 0 V=${vdd}*((${expr}) ? 1 : 0)`, `R${name} ${name} ${net} 50`];

const dff: PartDef = {
  type: "dff",
  title: "D flip-flop",
  category: "Logic",
  prefix: "B",
  keywords: ["flip flop", "flip-flop", "dff", "74hc74", "register", "latch", "edge triggered", "divide by two", "memory"],
  description:
    "Rising-edge D flip-flop (like half a 74HC74): on each rising edge of CLK, Q takes the value of D and holds it until the next rising edge; Q̅ is its inverse. Wire Q̅ back to D to divide a clock by two. It powers up with Q low. Inputs switch at half the logic-high voltage.",
  pins: [
    { name: "D", x: -30, y: -10 },
    { name: "CLK", x: -30, y: 10 },
    { name: "Q", x: 30, y: -10 },
    { name: "Q̅", x: 30, y: 10 },
  ],
  box: { x: -30, y: -22, w: 60, h: 44 },
  symbol: {
    paths: [box(18, 20), "M-30 -10H-18 M-30 10H-18 M18 -10H30 M18 10H30", "M-18 5L-12 10L-18 15"],
    texts: [
      { x: -12, y: -7.5, t: "D", size: 7 },
      { x: 11, y: -7.5, t: "Q", size: 7 },
      { x: 11, y: 12.5, t: "Q̅", size: 7 },
      { x: -4, y: 12.5, t: "CLK", size: 5 },
    ],
  },
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const b = c.name("B");
    const [d, clk, q, qn] = n;
    return [
      // master follows D while CLK is low; slave copies the master while CLK is high
      ...latch(`${b}_m`, `!${hi(clk, vdd)}`, `${hi(d, vdd)} ? 1 : 0`),
      ...latch(`${b}_s`, hi(clk, vdd), `${bit(`${b}_m`)} ? 1 : 0`),
      ...drive(`${b}_q`, q, vdd, bit(`${b}_s`)),
      ...drive(`${b}_n`, qn, vdd, `!${bit(`${b}_s`)}`),
      `R${b}_d ${d} 0 1G`,
      `R${b}_c ${clk} 0 1G`,
    ];
  },
};

const CD4017_OUT = [3, 2, 4, 7, 10, 1, 5, 6, 9, 11]; // datasheet pin numbers of Q0…Q9, for reference in the description

const cd4017: PartDef = {
  type: "cd4017",
  title: "Decade counter (4017)",
  category: "Logic",
  prefix: "B",
  keywords: ["4017", "cd4017", "counter", "decade", "johnson", "led chaser", "sequencer", "divide by ten"],
  description: `CD4017 decade counter: one of its ten outputs Q0…Q9 is high at a time, and each rising edge of CLK moves it to the next, wrapping from Q9 back to Q0 (an LED chaser with a 555). CO (carry out) is high for counts 0–4, so it divides the clock by ten. RST high returns it to Q0 at once; EN (clock inhibit) high stops counting. EN and RST may be left open (they read low). Inside it is a five-stage Johnson counter, as in the real chip (package pins ${CD4017_OUT.join(", ")} for Q0–Q9).`,
  pins: [
    { name: "CLK", x: -40, y: -50 },
    { name: "EN", x: -40, y: -30 },
    { name: "RST", x: -40, y: -10 },
    ...Array.from({ length: 10 }, (_, k) => ({ name: `Q${k}`, x: 40, y: -50 + 10 * k })),
    { name: "CO", x: 40, y: 60 },
  ],
  box: { x: -40, y: -60, w: 80, h: 130 },
  symbol: {
    paths: [
      "M-25 -60H25V70H-25Z",
      "M-40 -50H-25 M-40 -30H-25 M-40 -10H-25",
      Array.from({ length: 10 }, (_, k) => `M25 ${-50 + 10 * k}H40`).join(" ") + " M25 60H40",
      "M-25 -55L-19 -50L-25 -45",
    ],
    texts: [
      { x: -12, y: -48, t: "CLK", size: 5 },
      { x: -16, y: -28, t: "EN", size: 5 },
      { x: -15, y: -8, t: "RST", size: 5 },
      ...Array.from({ length: 10 }, (_, k) => ({ x: 18, y: -48 + 10 * k, t: `Q${k}`, size: 5 })),
      { x: 18, y: 62, t: "CO", size: 5 },
      { x: -6, y: 30, t: "4017", size: 8 },
    ],
  },
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const b = c.name("B");
    const [clk, en, rst] = n;
    const tick = `(${hi(clk, vdd)} && !${hi(en, vdd)})`;
    const reset = hi(rst, vdd);
    const s = (k: number) => bit(`${b}_s${k}`);
    const lines: string[] = [];
    // five-stage Johnson counter: each stage takes the previous one, the first takes the last inverted
    for (let k = 0; k < 5; k++) {
      const d = k === 0 ? `!${s(4)}` : s(k - 1);
      lines.push(...latch(`${b}_m${k}`, `!${tick}`, `${d} ? 1 : 0`, reset));
      lines.push(...latch(`${b}_s${k}`, tick, `${bit(`${b}_m${k}`)} ? 1 : 0`, reset));
    }
    // decode the ten states 00000, 10000, 11000 … 11111, 01111 … 00001 (stage 0 first)
    const decode = (k: number) =>
      k === 0 ? `!${s(0)} && !${s(4)}` : k < 5 ? `${s(k - 1)} && !${s(k)}` : k === 5 ? `${s(0)} && ${s(4)}` : `!${s(k - 6)} && ${s(k - 5)}`;
    for (let k = 0; k < 10; k++) lines.push(...drive(`${b}_q${k}`, n[3 + k], vdd, decode(k)));
    lines.push(...drive(`${b}_co`, n[13], vdd, `!${s(4)}`));
    lines.push(`R${b}_c ${clk} 0 1G`, `R${b}_e ${en} 0 1G`, `R${b}_r ${rst} 0 1G`);
    return lines;
  },
};

const ffSymbol = (left: [string, number][], clk: number | null): Symbol => ({
  paths: [
    box(18, 20),
    left.map(([, y]) => `M-30 ${y}H-18`).join(" ") + " M18 -10H30 M18 10H30",
    ...(clk === null ? [] : [`M-18 ${clk - 5}L-12 ${clk}L-18 ${clk + 5}`]),
  ],
  texts: [
    ...left.map(([t, y]) => ({ x: t === "CLK" ? -4 : -12, y: y + 2.5, t, size: t === "CLK" ? 5 : 7 })),
    { x: 11, y: -7.5, t: "Q", size: 7 },
    { x: 11, y: 12.5, t: "Q̅", size: 7 },
  ],
});

const srLatch: PartDef = {
  type: "srlatch",
  title: "SR latch",
  category: "Logic",
  prefix: "B",
  keywords: ["sr latch", "set reset", "rs latch", "flip flop", "flip-flop", "memory", "bistable", "74hc279"],
  description:
    "Set–reset latch, the simplest memory: a high S sets Q high, a high R resets it low, and with both low Q keeps its last value. If both are high, reset wins. No clock: it reacts at once. It powers up with Q low.",
  pins: [
    { name: "S", x: -30, y: -10 },
    { name: "R", x: -30, y: 10 },
    { name: "Q", x: 30, y: -10 },
    { name: "Q̅", x: 30, y: 10 },
  ],
  box: { x: -30, y: -22, w: 60, h: 44 },
  symbol: ffSymbol(
    [
      ["S", -10],
      ["R", 10],
    ],
    null,
  ),
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const b = c.name("B");
    const [s, r, q, qn] = n;
    return [
      ...latch(`${b}_l`, `${hi(s, vdd)} || ${hi(r, vdd)}`, `${hi(r, vdd)} ? 0 : 1`),
      ...drive(`${b}_q`, q, vdd, bit(`${b}_l`)),
      ...drive(`${b}_n`, qn, vdd, `!${bit(`${b}_l`)}`),
      `R${b}_s ${s} 0 1G`,
      `R${b}_r ${r} 0 1G`,
    ];
  },
};

/** an edge-triggered flip-flop whose next state is `next` (an expression of the current state q) */
const edgeFF = (b: string, clk: string, vdd: number, next: (q: string) => string, q: string, qn: string) => [
  ...latch(`${b}_m`, `!${hi(clk, vdd)}`, `(${next(bit(`${b}_s`))}) ? 1 : 0`),
  ...latch(`${b}_s`, hi(clk, vdd), `${bit(`${b}_m`)} ? 1 : 0`),
  ...drive(`${b}_q`, q, vdd, bit(`${b}_s`)),
  ...drive(`${b}_n`, qn, vdd, `!${bit(`${b}_s`)}`),
];

const jkff: PartDef = {
  type: "jkff",
  title: "JK flip-flop",
  category: "Logic",
  prefix: "B",
  keywords: ["jk", "flip flop", "flip-flop", "74hc109", "74hc73", "toggle", "counter", "memory"],
  description:
    "Rising-edge JK flip-flop: on each rising edge of CLK, J high sets Q, K high resets it, both low keeps it, and both high toggles it. Tie J and K high to divide a clock by two. It powers up with Q low.",
  pins: [
    { name: "J", x: -30, y: -10 },
    { name: "CLK", x: -30, y: 0 },
    { name: "K", x: -30, y: 10 },
    { name: "Q", x: 30, y: -10 },
    { name: "Q̅", x: 30, y: 10 },
  ],
  box: { x: -30, y: -22, w: 60, h: 44 },
  symbol: ffSymbol(
    [
      ["J", -10],
      ["CLK", 0],
      ["K", 10],
    ],
    0,
  ),
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const b = c.name("B");
    const [j, clk, k, q, qn] = n;
    return [
      ...edgeFF(b, clk, vdd, (s) => `(${hi(j, vdd)} && !${s}) || (!${hi(k, vdd)} && ${s})`, q, qn),
      `R${b}_j ${j} 0 1G`,
      `R${b}_c ${clk} 0 1G`,
      `R${b}_k ${k} 0 1G`,
    ];
  },
};

const tff: PartDef = {
  type: "tff",
  title: "T flip-flop",
  category: "Logic",
  prefix: "B",
  keywords: ["t flip flop", "toggle", "flip-flop", "divide by two", "counter", "frequency divider"],
  description:
    "Rising-edge toggle flip-flop: on each rising edge of CLK, Q flips if T is high and holds if T is low. With T high it halves the clock frequency; chain several for a ripple counter. T may be left open only if you want it to hold (it reads low). It powers up with Q low.",
  pins: [
    { name: "T", x: -30, y: -10 },
    { name: "CLK", x: -30, y: 10 },
    { name: "Q", x: 30, y: -10 },
    { name: "Q̅", x: 30, y: 10 },
  ],
  box: { x: -30, y: -22, w: 60, h: 44 },
  symbol: ffSymbol(
    [
      ["T", -10],
      ["CLK", 10],
    ],
    10,
  ),
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const b = c.name("B");
    const [t, clk, q, qn] = n;
    return [...edgeFF(b, clk, vdd, (s) => `${hi(t, vdd)} ? !${s} : ${s}`, q, qn), `R${b}_t ${t} 0 1G`, `R${b}_c ${clk} 0 1G`];
  },
};

const counter4: PartDef = {
  type: "counter4",
  title: "4-bit binary counter",
  category: "Logic",
  prefix: "B",
  keywords: ["counter", "binary counter", "4 bit", "74hc161", "74hc163", "74hc393", "divider", "hex", "nibble"],
  description:
    "Synchronous 4-bit binary counter: each rising edge of CLK adds one to the binary number on Q3 Q2 Q1 Q0 (Q0 is the 1s bit), counting 0 to 15 and wrapping round. Q0 is the clock divided by 2, Q1 by 4, Q2 by 8, Q3 by 16. CO is high on count 15 (to chain another counter). RST high returns it to 0 at once; EN low stops counting. EN reads high and RST low when left open.",
  pins: [
    { name: "CLK", x: -40, y: -30 },
    { name: "EN", x: -40, y: -10 },
    { name: "RST", x: -40, y: 10 },
    { name: "Q0", x: 40, y: -30 },
    { name: "Q1", x: 40, y: -10 },
    { name: "Q2", x: 40, y: 10 },
    { name: "Q3", x: 40, y: 30 },
    { name: "CO", x: 40, y: 50 },
  ],
  box: { x: -40, y: -40, w: 80, h: 100 },
  symbol: {
    paths: ["M-25 -40H25V60H-25Z", "M-40 -30H-25 M-40 -10H-25 M-40 10H-25", "M25 -30H40 M25 -10H40 M25 10H40 M25 30H40 M25 50H40", "M-25 -35L-19 -30L-25 -25"],
    texts: [
      { x: -12, y: -28, t: "CLK", size: 5 },
      { x: -16, y: -8, t: "EN", size: 5 },
      { x: -15, y: 12, t: "RST", size: 5 },
      ...[0, 1, 2, 3].map((k) => ({ x: 14, y: -28 + 20 * k, t: `Q${k}`, size: 5 })),
      { x: 14, y: 52, t: "CO", size: 5 },
      { x: -6, y: 36, t: "CTR4", size: 6 },
    ],
  },
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const b = c.name("B");
    const [clk, en, rst] = n;
    // EN has a pull-up (1 MΩ to an internal logic high), so an open EN counts
    const tick = hi(clk, vdd);
    const enabled = hi(en, vdd);
    const reset = hi(rst, vdd);
    const s = (k: number) => bit(`${b}_s${k}`);
    const lines: string[] = [];
    for (let k = 0; k < 4; k++) {
      // bit k toggles when counting is enabled and every lower bit is 1
      const carry = [enabled, ...Array.from({ length: k }, (_, j) => s(j))].join(" && ");
      lines.push(...latch(`${b}_m${k}`, `!${tick}`, `((${carry}) ? !${s(k)} : ${s(k)}) ? 1 : 0`, reset));
      lines.push(...latch(`${b}_s${k}`, tick, `${bit(`${b}_m${k}`)} ? 1 : 0`, reset));
      lines.push(...drive(`${b}_q${k}`, n[3 + k], vdd, s(k)));
    }
    lines.push(...drive(`${b}_co`, n[7], vdd, [0, 1, 2, 3].map(s).join(" && ")));
    lines.push(`R${b}_c ${clk} 0 1G`, `V${b}_eh ${b}_eh 0 ${vdd}`, `R${b}_e ${en} ${b}_eh 1Meg`, `R${b}_r ${rst} 0 1G`);
    return lines;
  },
};

const logicInSym = (high: boolean): Symbol => ({
  paths: ["M-14 -10H6L12 0L6 10H-14Z", "M12 0H30"],
  texts: [{ x: -6, y: 4, t: high ? "1" : "0", size: 11 }],
});

const logicIn: PartDef = {
  type: "logicin",
  title: "Logic input (toggle)",
  category: "Logic",
  prefix: "V",
  keywords: ["logic input", "logic switch", "toggle", "high low", "1 0", "input", "constant", "digital source", "tie high", "tie low"],
  description:
    "A digital input you flip by hand: it drives its pin to the logic-high voltage (1) or to 0 V (0) through 50 Ω, without needing a supply, switch and resistor. Double-click it to flip it; with live simulation on, the gates and flip-flops downstream respond at once.",
  pins: [{ name: "out", x: 30, y: 0 }],
  box: { x: -14, y: -10, w: 44, h: 20 },
  symbol: logicInSym(false),
  params: [select("state", "State", "0", [["0", "0 (low)"], ["1", "1 (high)"]]), p("vdd", "Logic high", "5", "V")],
  summary: () => "",
  toggle: (v) => ({ state: v.state === "1" ? "0" : "1" }),
  spice: (i, n, c) => {
    const nm = c.name("V");
    const v = i.params.state === "1" ? parseSpice(i.params.vdd) || 5 : 0;
    return [`${nm} ${nm}_o 0 DC ${v}`, `R${nm}_o ${nm}_o ${n[0]} 50`];
  },
};

/** What a logic probe shows for a voltage: 1 above 70 % of logic high, 0 below 30 %, otherwise undefined. */
export function logicLevel(params: Record<string, string>, v: number | undefined): "1" | "0" | "?" | undefined {
  if (v === undefined || !Number.isFinite(v)) return undefined;
  const vdd = parseSpice(params.vdd ?? "") || 5;
  return v > 0.7 * vdd ? "1" : v < 0.3 * vdd ? "0" : "?";
}

const logicProbe: PartDef = {
  type: "logicprobe",
  title: "Logic probe",
  category: "Logic",
  prefix: "R",
  keywords: ["logic probe", "logic output", "indicator", "high low", "1 0", "output", "led", "display bit"],
  description:
    "Shows the logic level on its pin: 1 (lit) above 70 % of logic high, 0 below 30 %, and ? in between (a weak or undecided signal). It draws no real current, so you can put one on any wire. Works in live simulation and when playing back a transient run.",
  pins: [{ name: "in", x: -30, y: 0 }],
  box: { x: -30, y: -10, w: 40, h: 20 },
  // the lamp is centred in the box, where the live glow is drawn
  symbol: { paths: ["M-30 0H-20"], circles: [{ cx: -10, cy: 0, r: 10 }] },
  params: [p("vdd", "Logic high", "5", "V")],
  spice: (_i, n, c) => [`${c.name("R")} ${n[0]} 0 1G`],
};

/* ----------------------------- registry ----------------------------- */

export const PARTS: PartDef[] = [
  resistor,
  capacitor,
  electrolytic,
  inductor,
  potentiometer,
  transformer,
  tline,
  crystal,
  lamp,
  fuse,
  varistor,
  motor,
  servo,
  stepper,
  appliance,
  wiperMotor,
  buzzer,
  speaker,
  sw,
  spdt,
  breaker,
  rcd,
  button(false),
  button(true),
  keypad,
  encoder,
  joystick,
  relay,
  relaySpst,
  vswitch,
  rotary,
  vdc,
  battery,
  vsin,
  mains,
  vpulse,
  vpwl,
  vexp,
  idc,
  isin,
  ipulse,
  ipwl,
  ldr,
  thermistor,
  photodiode,
  phototransistor,
  diode,
  zener,
  schottky,
  bridge,
  led,
  rgbLed,
  seg7,
  npn,
  pnp,
  nmos,
  pmos,
  njfet,
  pjfet,
  scr,
  triac,
  diac,
  opamp,
  opamp5,
  opampIc,
  comparator,
  vcvs,
  vccs,
  ccvs,
  cccs,
  bsource,
  ne555,
  esp32,
  neopixel,
  oled,
  lcd,
  ds3231,
  lm75,
  bme280,
  mpu6050,
  ina219,
  sonar,
  pir,
  dht,
  ds18b20,
  reg78,
  ldo,
  vsplit,
  lm317,
  tl431,
  hbridge,
  optocoupler,
  not,
  and,
  nand,
  or,
  xor,
  nor,
  xnor,
  buffer,
  and3,
  or3,
  tristate,
  schmitt,
  srLatch,
  dff,
  jkff,
  tff,
  cd4017,
  hc595,
  counter4,
  logicIn,
  logicProbe,
  ground,
  label,
  port,
  note,
  vprobe,
  voltmeter,
  ammeter,
  ohmmeter,
  wattmeter,
  loopProbe,
];

export const PART_MAP: Record<string, PartDef> = Object.fromEntries(PARTS.map((d) => [d.type, d]));

export const CATEGORIES = [...new Set(PARTS.map((d) => d.category))];

/** User-made components known in this session (see parts/user.ts), keyed by type. */
const USER_DEFS = new Map<string, PartDef>();
export const isUserType = (type: string) => type.startsWith("user:");
export const registerUserDef = (d: PartDef) => void USER_DEFS.set(d.type, d);
export const userDef = (type: string) => USER_DEFS.get(type);

/** Stands in for a user component whose definition is missing, so a broken file still opens. */
const missing = (type: string): PartDef => ({
  type,
  title: "Missing component",
  category: "My components",
  prefix: "U",
  description: "This circuit uses a component whose definition isn't available.",
  pins: [],
  box: { x: -20, y: -20, w: 40, h: 40 },
  symbol: { paths: ["M-20 -20H20V20H-20Z", "M-20 -20L20 20M20 -20L-20 20"] },
  params: [],
});

export function getDef(type: string): PartDef {
  const d = PART_MAP[type] ?? USER_DEFS.get(type);
  if (d) return d;
  if (isUserType(type)) return missing(type);
  throw new Error(`Unknown part type: ${type}`);
}

/** True when the type is a built-in part or a user component known in this session. */
export const knownType = (type: string) => Object.hasOwn(PART_MAP, type) || USER_DEFS.has(type);

/** Symbol for an instance (switches change shape with state). */
export function symbolFor(type: string, params: Record<string, string>): Symbol {
  if (type === "switch") return switchSym(params.state === "closed");
  if (type === "spdt") return spdtSym(params.pos);
  if (type === "button_no" || type === "button_nc") return buttonSym(type === "button_nc", params.pressed === "yes");
  if (type === "seg7") return seg7Sym(params.lit ?? "", params.color);
  if (type === "rotary") return rotarySym(rotaryPos(params), rotaryNames(params));
  if (type === "breaker") return breakerSym(params.state === "on");
  if (type === "rcd") return rcdSym(params.state === "on");
  if (isRelay(type)) return relaySym(params.energized === "1", type === "relay");
  if (type === "reg78") return regBox(params.model in REG78 ? params.model : "7805", "GND");
  if (type === "ldo") return regBox(`1117-${params.model in AMS1117 ? params.model : "3.3"}`, "GND");
  if (type === "fuse") return fuseSym(params.state === "blown");
  if (type === SERVO) return servoSym(parseFloat(params.angle ?? params.start ?? "90"));
  if (type === KEYPAD) return keypadSym(params.key);
  if (type === ENCODER) return encoderSym(params);
  if (type === JOYSTICK) return joystickSym(params);
  if (type === STEPPER) return stepperSym(parseFloat(params.angle ?? "0"));
  if (type === "logicin") return logicInSym(params.state === "1");
  return getDef(type).symbol;
}

export function defaultParams(def: PartDef): Record<string, string> {
  return Object.fromEntries(def.params.map((q) => [q.key, q.default]));
}

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The model of a part that a search names, e.g. "tl072" → the op-amp's TL072 option, "2n3904" →
 * the NPN's 2N3904. Matches an option's value or the first word of its label, ignoring case and
 * punctuation, so the part placed from a model-number search is that model, not the default one.
 */
export function matchModel(d: PartDef, q: string): { value: string; label: string } | undefined {
  const s = compact(q);
  if (s.length < 3) return undefined;
  const opts = d.params.find((x) => x.key === "model")?.options;
  return opts?.find((o) => compact(o.value).replace(/^q(?=\d)/, "") === s || compact(o.value) === s || compact(o.label.split(/[\s(]/)[0]) === s);
}

/** The params to place a part with when a search named one of its models. */
export function searchParams(d: PartDef, q: string): Record<string, string> | undefined {
  const m = matchModel(d, q);
  return m ? { model: m.value } : undefined;
}

export function searchParts(q: string): PartDef[] {
  const s = q.trim().toLowerCase();
  if (!s) return PARTS;
  const score = (d: PartDef) => {
    if (matchModel(d, s)) return 4;
    // matches count only at the start of a word: "led" finds LED, not "Voltage-controlled switch"
    const words = (t: string) => t.toLowerCase().split(/[^a-z0-9µ]+/).filter(Boolean);
    const hay = words([d.title, d.type, d.category, ...(d.keywords ?? []), ...(d.params.find((x) => x.key === "model")?.options?.map((o) => o.label) ?? [])].join(" "));
    const title = words(d.title);
    const qs = words(s);
    if (!qs.length) return 0;
    if (d.title.toLowerCase().startsWith(s)) return 3;
    if (qs.every((w) => title.some((t) => t.startsWith(w)))) return 2;
    // "op-amp" typed as "opamp": also try the words run together
    if (title.join("").startsWith(qs.join(""))) return 2;
    return qs.every((w) => hay.some((h) => h.startsWith(w))) ? 1 : 0;
  };
  return PARTS.map((d) => [d, score(d)] as const)
    .filter(([, sc]) => sc > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([d]) => d);
}

const DESIGNATORS: Record<string, string> = {
  transformer: "T",
  opamp: "U",
  opamp5: "U",
  not: "U",
  and: "U",
  nand: "U",
  or: "U",
  xor: "U",
  nor: "U",
  xnor: "U",
  buffer: "U",
  and3: "U",
  or3: "U",
  tristate: "U",
  dff: "U",
  srlatch: "U",
  jkff: "U",
  tff: "U",
  cd4017: "U",
  counter4: "U",
  logicin: "IN",
  logicprobe: "LP",
  optocoupler: "U",
  bridge: "BR",
  scr: "Q",
  triac: "Q",
  diac: "D",
  crystal: "Y",
  varistor: "RV",
  speaker: "LS",
  vswitch: "S",
  bsource: "B",
  photodiode: "D",
  phototransistor: "Q",
  njfet: "Q",
  pjfet: "Q",
  ohmmeter: "OM",
  seg7: "DS",
  switch: "S",
  spdt: "S",
  button_no: "SW",
  keypad: "SW",
  encoder: "SW",
  button_nc: "SW",
  relay: "K",
  relay_spst: "K",
  rotary: "S",
  breaker: "CB",
  rcd: "RCD",
  wiper_motor: "M",
  lamp: "LA",
  battery: "BT",
  ne555: "U",
  reg78: "U",
  ldo: "U",
  vsplit: "V",
  lm317: "U",
  opamp_ic: "U",
  comparator: "U",
  schmitt: "U",
  ldr: "LDR",
  thermistor: "TH",
  buzzer: "BZ",
  motor: "M",
  servo: "M",
  stepper: "M",
  appliance: "E",
  fuse: "F",
  potentiometer: "RV",
  vprobe: "P",
  ammeter: "AM",
  voltmeter: "VM",
  wattmeter: "WM",
  loop_probe: "LP",
  ground: "GND",
  label: "LBL",
  port: "PIN",
};

/** Reference-designator letter(s) used for new instance names (R1, U2, ...). */
export const designator = (type: string) => DESIGNATORS[type] ?? getDef(type).prefix;

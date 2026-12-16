import type { PartDef, ParamDef, Symbol } from "./types";
import { DIODES, LED_COLORS, NMOS, NPN, PMOS, PNP, SCHOTTKY, opts, type DeviceModel } from "./models";
import { parseSpice, spiceValue as sv, eng } from "../model/units";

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

const p = (key: string, label: string, def: string, unit?: string, extra: Partial<ParamDef> = {}): ParamDef => ({
  key,
  label,
  default: def,
  unit,
  ...extra,
});

const withUnit = (v: string | undefined, unit: string) => {
  const n = parseSpice(v ?? "");
  return Number.isNaN(n) ? (v ?? "") : eng(n, unit);
};

const modelParam = (models: DeviceModel[], def: string): ParamDef =>
  p("model", "Model", def, undefined, { kind: "select", options: opts(models) });

const useModel = (models: DeviceModel[], value: string, ctx: { model(t: string): void; include(f: string): void }) => {
  const m = models.find((x) => x.value === value) ?? models[0];
  if (m.include) ctx.include(m.include);
  if (m.text) ctx.model(m.text);
  return m.value;
};

const modelLabel = (models: DeviceModel[], v?: string) => (models.find((m) => m.value === v) ?? models[0]).label.split(" ")[0];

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
  params: [p("R", "Resistance", "1k", "Ω")],
  summary: (v) => withUnit(v.R, "Ω"),
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${sv(i.params.R, "Ω")}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

const capacitor: PartDef = {
  type: "capacitor",
  title: "Capacitor",
  category: "Passive",
  prefix: "C",
  keywords: ["cap", "farad"],
  description: "Ideal capacitor. Optional initial voltage applies at the start of a transient analysis (uses UIC-free IC).",
  pins: H2,
  box: { x: -30, y: -12, w: 60, h: 24 },
  symbol: { paths: ["M-30 0H-4 M4 0H30 M-4 -12V12 M4 -12V12"] },
  params: [p("C", "Capacitance", "1u", "F"), p("ic", "Initial voltage", "", "V", { help: "Leave empty for none" })],
  summary: (v) => withUnit(v.C, "F"),
  spice: (i, n, c) => [`${c.name("C")} ${n[0]} ${n[1]} ${sv(i.params.C, "F")}${i.params.ic?.trim() ? ` IC=${sv(i.params.ic, "V")}` : ""}`],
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
  params: [p("L", "Inductance", "1m", "H"), p("rser", "Series resistance", "", "Ω")],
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
  description: "Three-terminal variable resistor. Drag the wiper slider in the inspector while live simulation is on to see the circuit respond.",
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

const switchSym = (closed: boolean): Symbol => ({
  paths: ["M-30 0H-14 M14 0H30", closed ? "M-12 -1 L13 -3" : "M-12 -1 L11 -13"],
  circles: [
    { cx: -14, cy: 0, r: 2.5 },
    { cx: 14, cy: 0, r: 2.5 },
  ],
});

const sw: PartDef = {
  type: "switch",
  title: "Switch (SPST)",
  category: "Passive",
  prefix: "R",
  keywords: ["toggle", "button", "spst"],
  description: "Single-pole single-throw switch, modelled as a very small or very large resistance. Double-click it on the canvas to toggle.",
  pins: H2,
  box: { x: -30, y: -14, w: 60, h: 18 },
  symbol: switchSym(false),
  params: [
    p("state", "State", "open", undefined, { kind: "select", options: [{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }] }),
    p("ron", "On resistance", "10m", "Ω"),
    p("roff", "Off resistance", "1G", "Ω"),
  ],
  summary: (v) => (v.state === "closed" ? "closed" : "open"),
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${sv(i.params.state === "closed" ? i.params.ron : i.params.roff, "Ω")}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

const transformer: PartDef = {
  type: "transformer",
  title: "Transformer",
  category: "Passive",
  prefix: "L",
  keywords: ["coupled inductor", "xfmr", "mutual"],
  description: "Two magnetically coupled inductors. Secondary inductance is Lp × n², where n is the turns ratio Ns/Np. Dots mark the in-phase ends.",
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
  params: [p("Lp", "Primary inductance", "10m", "H"), p("n", "Turns ratio Ns/Np", "1"), p("k", "Coupling", "0.999")],
  summary: (v) => `1:${v.n}`,
  spice: (i, n, c) => {
    const lp = parseSpice(i.params.Lp) || 10e-3;
    const ratio = parseSpice(i.params.n) || 1;
    const b = c.name("L");
    return [
      `${b}_p ${n[0]} ${n[1]} ${lp}`,
      `${b}_s ${n[2]} ${n[3]} ${lp * ratio * ratio}`,
      `K${b} ${b}_p ${b}_s ${sv(i.params.k)}`,
    ];
  },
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
    "Overcurrent protection. In live simulation the fuse blows (opens) when the DC operating-point current exceeds its rating. Double-click it, or use Replace fuse in the inspector, to put a new one in. It does not blow during a transient run.",
  pins: H2,
  box: { x: -30, y: -7, w: 60, h: 14 },
  symbol: fuseSym(false),
  params: [
    p("rating", "Current rating", "1", "A"),
    p("r", "Resistance", "10m", "Ω"),
    p("state", "State", "intact", undefined, {
      kind: "select",
      options: [
        { value: "intact", label: "Intact" },
        { value: "blown", label: "Blown" },
      ],
    }),
  ],
  summary: (v) => (v.state === "blown" ? "blown" : withUnit(v.rating, "A")),
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${i.params.state === "blown" ? "1G" : sv(i.params.r, "Ω")}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};

/* ----------------------------- sources ----------------------------- */

const acPart = (ac?: string) => (ac?.trim() ? ` AC ${sv(ac, "V")}` : "");

const vdc: PartDef = {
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
};

const vsin: PartDef = {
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
};

const vpulse: PartDef = {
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
};

const vpwl: PartDef = {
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
};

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
  params: [],
  spice: (_i, n, c) => [`${c.name("V")} ${n[0]} ${n[1]} DC 0`],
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
  params: [p("bv", "Zener voltage", "5.1", "V"), p("rs", "Series resistance", "2", "Ω")],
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
  ],
  summary: (v) => v.color,
  spice: (i, n, c) => {
    const col = LED_COLORS[i.params.color] ?? LED_COLORS.red;
    const name = `DLED_${i.params.color in LED_COLORS ? i.params.color : "red"}`.toUpperCase();
    c.model(`.model ${name} D(Is=${col.is} N=1.5 Rs=2 Cjo=20p Bv=5 Ibv=10u)`);
    return [`${c.name("D")} ${n[0]} ${n[1]} ${name}`];
  },
  current: diodeCurrent,
};

const BJT_PATHS = "M-20 0H-6 M-6 -12V12 M-6 -5L10 -15V-30 M-6 5L10 15V30";
const TRANSISTOR_BOX = { x: -20, y: -30, w: 30, h: 60 };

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
  const bsim = m === "N90" || m === "P90";
  const w = i.params.W?.trim() || (bsim ? "1u" : "");
  const l = i.params.L?.trim() || (bsim ? "0.1u" : "");
  const geo = `${w ? ` W=${sv(w)}` : ""}${l ? ` L=${sv(l)}` : ""}`;
  return [`${c.name("M")} ${n[0]} ${n[1]} ${n[2]} ${n[2]} ${m}${geo}`];
};

const nmos: PartDef = {
  type: "nmos",
  title: "N-channel MOSFET",
  category: "Semiconductors",
  prefix: "M",
  keywords: ["mosfet", "fet", "2n7000", "transistor", "cmos"],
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

const pmos: PartDef = {
  type: "pmos",
  title: "P-channel MOSFET",
  category: "Semiconductors",
  prefix: "M",
  keywords: ["mosfet", "fet", "bs250", "transistor", "cmos"],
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
    paths: [DIAMOND, voltageCtl ? CTL_SIGNS : "M-24 -6V6 M-27 2L-24 6L-21 2", voltageOut ? "M-3 -6H3 M0 -9V-3 M-3 6H3" : "M0 7V-7 M-3 -3L0 -7L3 -3"],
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
const vccs = controlled("vccs", "Voltage-controlled current source", "G", "Output current = gm × (V(ctl+) − V(ctl−)), flowing out of out+ through the external circuit.", false, true, "Transconductance", "S");
const ccvs = controlled("ccvs", "Current-controlled voltage source", "H", "Output voltage = r × current flowing from ctl+ to ctl− (the control pins act as an ammeter).", true, false, "Transresistance", "Ω");
const cccs = controlled("cccs", "Current-controlled current source", "F", "Output current = gain × current flowing from ctl+ to ctl− (the control pins act as an ammeter).", false, false, "Current gain");

/* ----------------------------- logic ----------------------------- */

const logicParams = [p("vdd", "Logic high", "5", "V")];
const sig = (net: string, vdd: number) => `(1/(1+exp(-${(40 / Math.max(vdd, 0.1)) * 5}*(V(${net})-${vdd / 2}))))`;

const gate = (type: string, title: string, inputs: 1 | 2, shape: Symbol, expr: (a: string, b: string) => string, keywords: string[]): PartDef => ({
  type,
  title,
  category: "Logic",
  prefix: "B",
  keywords: ["gate", "digital", "logic", ...keywords],
  description: `${title} with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.`,
  pins:
    inputs === 1
      ? [
          { name: "in", x: -30, y: 0 },
          { name: "out", x: 30, y: 0 },
        ]
      : [
          { name: "A", x: -30, y: -10 },
          { name: "B", x: -30, y: 10 },
          { name: "out", x: 30, y: 0 },
        ],
  box: inputs === 1 ? { x: -30, y: -14, w: 60, h: 28 } : { x: -30, y: -18, w: 60, h: 36 },
  symbol: shape,
  params: logicParams,
  spice: (i, n, c) => {
    const vdd = parseSpice(i.params.vdd) || 5;
    const out = n[inputs];
    const a = sig(n[0], vdd);
    const b = inputs === 2 ? sig(n[1], vdd) : "";
    const nm = c.name("B");
    const lines = [`${nm} ${nm}_o 0 V=${vdd}*${expr(a, b)}`, `R${nm}_o ${nm}_o ${out} 50`, `R${nm}_a ${n[0]} 0 1G`];
    if (inputs === 2) lines.push(`R${nm}_b ${n[1]} 0 1G`);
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

/* ----------------------------- registry ----------------------------- */

export const PARTS: PartDef[] = [
  resistor,
  capacitor,
  inductor,
  potentiometer,
  sw,
  transformer,
  lamp,
  fuse,
  vdc,
  vsin,
  vpulse,
  vpwl,
  idc,
  isin,
  diode,
  zener,
  schottky,
  led,
  npn,
  pnp,
  nmos,
  pmos,
  opamp,
  opamp5,
  vcvs,
  vccs,
  ccvs,
  cccs,
  not,
  and,
  nand,
  or,
  xor,
  ground,
  label,
  vprobe,
  ammeter,
];

export const PART_MAP: Record<string, PartDef> = Object.fromEntries(PARTS.map((d) => [d.type, d]));

export const CATEGORIES = [...new Set(PARTS.map((d) => d.category))];

export function getDef(type: string): PartDef {
  const d = PART_MAP[type];
  if (!d) throw new Error(`Unknown part type: ${type}`);
  return d;
}

/** Symbol for an instance (switches change shape with state). */
export function symbolFor(type: string, params: Record<string, string>): Symbol {
  if (type === "switch") return switchSym(params.state === "closed");
  if (type === "fuse") return fuseSym(params.state === "blown");
  return getDef(type).symbol;
}

export function defaultParams(def: PartDef): Record<string, string> {
  return Object.fromEntries(def.params.map((q) => [q.key, q.default]));
}

export function searchParts(q: string): PartDef[] {
  const s = q.trim().toLowerCase();
  if (!s) return PARTS;
  const score = (d: PartDef) => {
    const hay = [d.title, d.type, d.category, ...(d.keywords ?? []), ...(d.params.find((x) => x.key === "model")?.options?.map((o) => o.label) ?? [])]
      .join(" ")
      .toLowerCase();
    if (d.title.toLowerCase().startsWith(s)) return 3;
    if (d.title.toLowerCase().includes(s)) return 2;
    return s.split(/\s+/).every((w) => hay.includes(w)) ? 1 : 0;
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
  switch: "S",
  lamp: "LA",
  fuse: "F",
  potentiometer: "RV",
  vprobe: "P",
  ammeter: "AM",
  ground: "GND",
  label: "LBL",
};

/** Reference-designator letter(s) used for new instance names (R1, U2, ...). */
export const designator = (type: string) => DESIGNATORS[type] ?? getDef(type).prefix;

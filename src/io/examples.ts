import { defaultParams, designator, getDef } from "../parts/library";
import { routeWire } from "../editor/router";
import { emptyCircuit, toWorld, uid, type AnalysisConfig, type Circuit, type Pt, type Rot } from "../model/types";

type PinRef = [string, number] | Pt;

export class CircuitBuilder {
  c: Circuit = emptyCircuit();
  private counts: Record<string, number> = {};

  constructor(title: string) {
    this.c.title = title;
  }

  add(type: string, x: number, y: number, o: { rot?: Rot; mirror?: boolean; name?: string; params?: Record<string, string> } = {}) {
    const def = getDef(type);
    const d = designator(type);
    if (!o.name) this.counts[d] = (this.counts[d] ?? 0) + 1;
    const id = uid("p");
    this.c.parts.push({
      id,
      type,
      name: o.name ?? `${d}${this.counts[d]}`,
      x,
      y,
      rot: o.rot ?? 0,
      mirror: o.mirror ?? false,
      params: { ...defaultParams(def), ...(o.params ?? {}) },
    });
    return id;
  }

  pin(ref: PinRef): Pt {
    if (!Array.isArray(ref)) return ref;
    const part = this.c.parts.find((p) => p.id === ref[0])!;
    return toWorld(getDef(part.type).pins[ref[1]], part);
  }

  wire(a: PinRef, b: PinRef) {
    const points = routeWire(this.c, this.pin(a), this.pin(b));
    this.c.wires.push({ id: uid("w"), points });
    return this;
  }

  /** Wire a pin to the nearest grid point on wire number `wireIndex` (a T-junction). */
  tap(a: PinRef, wireIndex: number) {
    const from = this.pin(a);
    const w = this.c.wires[wireIndex];
    let best: Pt | null = null;
    let bestD = Infinity;
    for (let i = 1; i < w.points.length; i++) {
      const p0 = w.points[i - 1];
      const p1 = w.points[i];
      const n = Math.max(Math.abs(p1.x - p0.x), Math.abs(p1.y - p0.y)) / 10;
      for (let t = 1; t < n; t++) {
        const q = { x: p0.x + Math.sign(p1.x - p0.x) * t * 10, y: p0.y + Math.sign(p1.y - p0.y) * t * 10 };
        const d = Math.abs(q.x - from.x) + Math.abs(q.y - from.y);
        if (d < bestD) {
          bestD = d;
          best = q;
        }
      }
    }
    return this.wire(a, best ?? w.points[0]);
  }

  analysis(a: Partial<AnalysisConfig> & { kind: AnalysisConfig["kind"] }) {
    this.c.analysis = { ...this.c.analysis, ...a };
    return this;
  }
}

export interface Example {
  id: string;
  title: string;
  blurb: string;
  build(): Circuit;
}

export const EXAMPLES: Example[] = [
  {
    id: "rc-lowpass",
    title: "RC low-pass filter",
    blurb: "A 1 kHz sine through a first-order RC filter (fc ≈ 159 Hz). Switch to AC analysis to see the Bode plot.",
    build() {
      const b = new CircuitBuilder("RC low-pass filter");
      const v = b.add("vsin", 100, 200, { params: { amp: "1", freq: "1k" } });
      const r = b.add("resistor", 190, 170, { params: { R: "1k" } });
      const c = b.add("capacitor", 260, 200, { rot: 1, params: { C: "1u" } });
      const g1 = b.add("ground", 100, 260);
      const g2 = b.add("ground", 260, 260);
      b.add("vprobe", 100, 170, { name: "in" });
      b.add("vprobe", 260, 170, { name: "out" });
      b.wire([v, 0], [r, 0]).wire([r, 1], [c, 0]).wire([v, 1], [g1, 0]).wire([c, 1], [g2, 0]);
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "5m", start: "0" } }).c;
    },
  },
  {
    id: "rlc-bandpass",
    title: "Series RLC resonance",
    blurb: "AC sweep of a series RLC circuit. The output peaks at f₀ = 1/(2π√LC) ≈ 1.59 kHz.",
    build() {
      const b = new CircuitBuilder("Series RLC resonance");
      const v = b.add("vsin", 100, 200);
      const l = b.add("inductor", 170, 170, { params: { L: "10m" } });
      const c = b.add("capacitor", 260, 170, { params: { C: "1u" } });
      const r = b.add("resistor", 340, 200, { rot: 1, params: { R: "100" } });
      const g1 = b.add("ground", 100, 260);
      const g2 = b.add("ground", 340, 260);
      b.add("vprobe", 340, 170, { name: "out" });
      b.wire([v, 0], [l, 0]).wire([l, 1], [c, 0]).wire([c, 1], [r, 0]).wire([r, 1], [g2, 0]).wire([v, 1], [g1, 0]);
      return b.analysis({ kind: "ac", ac: { sweep: "dec", points: "50", fstart: "100", fstop: "100k" } }).c;
    },
  },
  {
    id: "rectifier",
    title: "Half-wave rectifier",
    blurb: "A 1N4001 diode charges a 100 µF capacitor from a 10 V, 50 Hz sine. Watch the ripple on the output.",
    build() {
      const b = new CircuitBuilder("Half-wave rectifier");
      const v = b.add("vsin", 100, 200, { params: { amp: "10", freq: "50" } });
      const d = b.add("diode", 190, 170, { params: { model: "D1N4001" } });
      const c = b.add("capacitor", 270, 200, { rot: 1, params: { C: "100u" } });
      const r = b.add("resistor", 350, 200, { rot: 1, params: { R: "1k" } });
      const g1 = b.add("ground", 100, 260);
      const g2 = b.add("ground", 270, 260);
      const g3 = b.add("ground", 350, 260);
      b.add("vprobe", 100, 170, { name: "in" });
      b.add("vprobe", 350, 170, { name: "out" });
      b.wire([v, 0], [d, 0]).wire([d, 1], [c, 0]).wire([c, 0], [r, 0]).wire([v, 1], [g1, 0]).wire([c, 1], [g2, 0]).wire([r, 1], [g3, 0]);
      return b.analysis({ kind: "tran", tran: { step: "50u", stop: "100m", start: "0" } }).c;
    },
  },
  {
    id: "led-switch",
    title: "LED with a switch",
    blurb: "Turn on live simulation, then double-click the switch to toggle the LED. Try changing the resistor.",
    build() {
      const b = new CircuitBuilder("LED with a switch");
      const v = b.add("vdc", 100, 200, { params: { V: "9" } });
      const s = b.add("switch", 170, 140, { params: { state: "closed" } });
      const r = b.add("resistor", 260, 140, { params: { R: "470" } });
      const d = b.add("led", 340, 200, { rot: 1 });
      const g1 = b.add("ground", 100, 260);
      const g2 = b.add("ground", 340, 260);
      b.wire([v, 0], [s, 0]).wire([s, 1], [r, 0]).wire([r, 1], [d, 0]).wire([d, 1], [g2, 0]).wire([v, 1], [g1, 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "lamps-fuse",
    title: "Lamps and a fuse",
    blurb: "Two 12 V, 5 W lamps draw 0.83 A through a 1 A fuse. Close the switch to add a third lamp and the fuse blows. Double-click the fuse to replace it.",
    build() {
      const b = new CircuitBuilder("Lamps and a fuse");
      const v = b.add("vdc", 100, 200, { params: { V: "12" } });
      const f = b.add("fuse", 170, 140, { params: { rating: "1" } });
      const l1 = b.add("lamp", 260, 200, { rot: 1 });
      const l2 = b.add("lamp", 340, 200, { rot: 1 });
      const s = b.add("switch", 420, 140);
      const l3 = b.add("lamp", 500, 200, { rot: 1 });
      const gs = [100, 260, 340, 500].map((x) => b.add("ground", x, 260));
      b.wire([v, 0], [f, 0]).wire([f, 1], [l1, 0]).wire([l1, 0], [l2, 0]).wire([l2, 0], [s, 0]).wire([s, 1], [l3, 0]);
      b.wire([v, 1], [gs[0], 0]).wire([l1, 1], [gs[1], 0]).wire([l2, 1], [gs[2], 0]).wire([l3, 1], [gs[3], 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "opamp-inverting",
    title: "Inverting amplifier",
    blurb: "An ideal op-amp with gain −Rf/Rin = −10. The 0.2 V input becomes a 2 V inverted output.",
    build() {
      const b = new CircuitBuilder("Inverting amplifier");
      const u = b.add("opamp", 300, 200);
      const rin = b.add("resistor", 200, 190, { name: "Rin", params: { R: "1k" } });
      const rf = b.add("resistor", 300, 130, { name: "Rf", params: { R: "10k" } });
      const v = b.add("vsin", 110, 230, { params: { amp: "0.2", freq: "1k" } });
      const g1 = b.add("ground", 110, 290);
      const g2 = b.add("ground", 250, 250);
      b.add("vprobe", 110, 200, { name: "in" });
      b.add("vprobe", 330, 200, { name: "out" });
      b.wire([rin, 1], [u, 0]).wire([v, 0], [rin, 0]).wire([v, 1], [g1, 0]).wire([u, 1], [g2, 0]);
      b.tap([rf, 0], 0).wire([rf, 1], [u, 2]);
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "3m", start: "0" } }).c;
    },
  },
  {
    id: "bjt-amp",
    title: "Common-emitter amplifier",
    blurb: "A 2N3904 biased with a voltage divider, with emitter bypass. A 10 mV input is amplified roughly 100×.",
    build() {
      const b = new CircuitBuilder("Common-emitter amplifier");
      const vcc = b.add("vdc", 60, 160, { name: "VCC", params: { V: "12" } });
      b.add("label", 60, 130, { params: { net: "vcc" } });
      const r1 = b.add("resistor", 200, 120, { rot: 1, params: { R: "47k" } });
      b.add("label", 200, 90, { params: { net: "vcc" } });
      const rc = b.add("resistor", 320, 120, { rot: 1, name: "RC", params: { R: "4.7k" } });
      b.add("label", 320, 90, { params: { net: "vcc" } });
      const q = b.add("npn", 310, 200);
      const r2 = b.add("resistor", 200, 260, { rot: 1, params: { R: "10k" } });
      const re = b.add("resistor", 320, 280, { rot: 1, name: "RE", params: { R: "1k" } });
      const ce = b.add("capacitor", 380, 280, { rot: 1, name: "CE", params: { C: "100u" } });
      const cin = b.add("capacitor", 130, 200, { name: "Cin", params: { C: "10u" } });
      const vin = b.add("vsin", 100, 260, { name: "Vin", params: { amp: "10m", freq: "1k" } });
      const cout = b.add("capacitor", 400, 160, { name: "Cout", params: { C: "10u" } });
      const rl = b.add("resistor", 460, 200, { rot: 1, name: "RL", params: { R: "10k" } });
      const grounds = [
        b.add("ground", 60, 210),
        b.add("ground", 200, 310),
        b.add("ground", 320, 330),
        b.add("ground", 100, 310),
        b.add("ground", 460, 250),
      ];
      b.add("vprobe", 100, 230, { name: "in" });
      b.add("vprobe", 430, 160, { name: "out" });
      b.wire([vcc, 1], [grounds[0], 0]);
      b.wire([r1, 1], [r2, 0]);
      const divider = b.c.wires.length - 1;
      b.wire([r2, 1], [grounds[1], 0]);
      b.tap([q, 1], divider);
      b.wire([cin, 1], b.c.wires[b.c.wires.length - 1].points.at(-1)!);
      b.wire([rc, 1], [q, 0]);
      const collector = b.c.wires.length - 1;
      b.wire([q, 2], [re, 0]);
      b.wire([re, 1], [grounds[2], 0]);
      b.wire([ce, 0], [re, 0]);
      b.wire([ce, 1], [re, 1]);
      b.wire([vin, 0], [cin, 0]);
      b.wire([vin, 1], [grounds[3], 0]);
      b.tap([cout, 0], collector);
      b.wire([cout, 1], [rl, 0]);
      b.wire([rl, 1], [grounds[4], 0]);
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "5m", start: "0" } }).c;
    },
  },
  {
    id: "cmos-inverter",
    title: "CMOS inverter transfer curve",
    blurb: "DC sweep of the input from 0 to 5 V shows the inverter's switching threshold near VDD/2.",
    build() {
      const b = new CircuitBuilder("CMOS inverter transfer curve");
      const vdd = b.add("vdc", 80, 150, { name: "VDD", params: { V: "5" } });
      b.add("label", 80, 120, { params: { net: "vdd" } });
      b.add("label", 300, 110, { params: { net: "vdd" } });
      const mp = b.add("pmos", 290, 140);
      const mn = b.add("nmos", 290, 240);
      b.add("ground", 300, 270);
      const g1 = b.add("ground", 80, 200);
      const vin = b.add("vdc", 180, 220, { name: "Vin", params: { V: "0" } });
      const g2 = b.add("ground", 180, 270);
      b.wire([vdd, 1], [g1, 0]);
      b.wire([mp, 0], [mn, 0]);
      b.wire([mp, 1], [mn, 1]);
      b.tap([vin, 0], b.c.wires.length - 1);
      b.wire([vin, 1], [g2, 0]);
      b.wire([mn, 0], { x: 370, y: 190 });
      b.add("vprobe", 370, 190, { name: "out" });
      b.add("vprobe", 180, 190, { name: "in" });
      return b.analysis({ kind: "dc", dc: { source: "Vin", start: "0", stop: "5", step: "0.02" } }).c;
    },
  },
];

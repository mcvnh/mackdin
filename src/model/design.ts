/**
 * Design calculators: from what a circuit should do to parts one can buy, and the circuit itself.
 * Every result is worked out again from the standard values chosen, so it says what you will get.
 */
import { CircuitBuilder } from "../io/examples";
import { LED_COLORS } from "../parts/models";
import { standardValues } from "../sim/seek";
import { defaultAnalysis, type AnalysisConfig, type Circuit } from "./types";
import { eng, parseSpice } from "./units";

export interface DesignField {
  key: string;
  label: string;
  unit?: string;
  default: string;
  options?: [string, string][];
}

export interface Solution {
  /** what to buy: the name on the board, and the value */
  parts: [string, string][];
  /** what the circuit then does */
  results: [string, string][];
  notes: string[];
  /** the circuit, with a source to try it out or without */
  build(source: boolean): Circuit;
}

export interface Design {
  id: string;
  title: string;
  about: string;
  fields: DesignField[];
  /** a sentence when it can't be done */
  solve(v: Record<string, string>): Solution | string;
}

/** 4700 → "4.7k", the way a part's value is typed */
export function typed(v: number): string {
  for (const [mul, p] of [[1e6, "Meg"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "u"], [1e-9, "n"], [1e-12, "p"]] as [number, string][]) if (v >= mul * 0.9999) return `${Number((v / mul).toPrecision(4))}${p}`;
  return String(v);
}

const ohms = (v: number) => eng(v, "Ω");
const percent = (got: number, want: number) => {
  const e = (got / want - 1) * 100;
  return Math.abs(e) < 0.05 ? "exactly as asked" : `${e > 0 ? "+" : "−"}${Math.abs(e).toFixed(1)} %`;
};
/** the standard value nearest to v, by ratio */
const nearest = (v: number, unit: "Ω" | "F") => standardValues(v, unit).reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
const roundUp = (v: number) => standardValues(v, "Ω").at(-1)!;
const roundDown = (v: number) => standardValues(v, "Ω")[0];

/** every standard value from lo to hi */
function series(lo: number, hi: number, unit: "Ω" | "F"): number[] {
  const out: number[] = [];
  for (let v = nearest(lo, unit); v <= hi * 1.001; v = standardValues(v * 1.01, unit).at(-1)!) if (v >= lo * 0.999) out.push(v);
  return out;
}

/** The pair that comes nearest. Errors under 0.2 % are as good as each other: then the one nearest to the size wished for. */
function bestPair(as: number[], bFor: (a: number) => number, got: (a: number, b: number) => number, want: number, size: (a: number, b: number) => number, unitB: "Ω" | "F" = "Ω"): [number, number] | null {
  let best: { a: number; b: number; cost: number } | null = null;
  for (const a of as) {
    const ideal = bFor(a);
    if (!(ideal > 0) || !Number.isFinite(ideal)) continue;
    for (const b of standardValues(ideal, unitB)) {
      const cost = Math.max(0.002, Math.abs(got(a, b) / want - 1)) * 100 + 0.1 * Math.abs(Math.log(size(a, b)));
      if (!best || cost < best.cost) best = { a, b, cost };
    }
  }
  return best && [best.a, best.b];
}

/** the numbers typed, or a sentence about the first that isn't one above zero */
function numbers<K extends string>(v: Record<string, string>, fields: DesignField[], keys: readonly K[]): Record<K, number> | string {
  const out = {} as Record<K, number>;
  for (const k of keys) {
    const n = parseSpice(v[k] ?? "");
    const f = fields.find((x) => x.key === k)!;
    if (!(n > 0) || !Number.isFinite(n)) return `${f.label} has to be a number above zero, such as ${f.default}.`;
    out[k] = n;
  }
  return out;
}

const analysed = (b: CircuitBuilder, a: Partial<AnalysisConfig> & { kind: AnalysisConfig["kind"] }): Circuit => ({ ...b.c, analysis: { ...defaultAnalysis(), ...a } });
const ground = (b: CircuitBuilder, x: number, y: number): [string, number] => [b.add("ground", x, y), 0];
/** decades around a frequency for an AC run */
const around = (f: number) => ({ kind: "ac" as const, ac: { sweep: "dec" as const, points: "50", fstart: typed(10 ** Math.floor(Math.log10(f / 30))), fstop: typed(10 ** Math.ceil(Math.log10(f * 30))) } });
const transient = (period: number, n: number) => ({ kind: "tran" as const, tran: { step: typed(period / 200), stop: typed(n * period), start: "0" } });

/* ----------------------------- LED ----------------------------- */

/** the voltage across an LED at a current, as its model here has it */
export function ledVolts(color: string, i: number): number {
  const m = LED_COLORS[color] ?? LED_COLORS.red;
  return Number(m.n) * 0.02586 * Math.log(i / Number(m.is)) + Number(m.rs) * i;
}

const led: Design = {
  id: "led",
  title: "Resistor for an LED",
  about: "An LED takes whatever current it gets, and burns out. A resistor in series sets the current.",
  fields: [
    { key: "vs", label: "Supply voltage", unit: "V", default: "9" },
    { key: "color", label: "Color", default: "red", options: Object.keys(LED_COLORS).map((c) => [c, c[0].toUpperCase() + c.slice(1)]) },
    { key: "i", label: "Current", unit: "A", default: "10m" },
    { key: "n", label: "LEDs in series", default: "1" },
  ],
  solve(v) {
    const q = numbers(v, led.fields, ["vs", "i", "n"]);
    if (typeof q === "string") return q;
    const n = Math.round(q.n);
    if (n < 1 || n > 20) return "Choose 1 to 20 LEDs in series.";
    const vf = n * ledVolts(v.color, q.i);
    if (vf >= q.vs - 0.1) return `${n > 1 ? `${n} ${v.color} LEDs need` : `A ${v.color} LED needs`} about ${eng(vf, "V")}, and the supply gives ${eng(q.vs, "V")}. ${n > 1 ? "Put fewer in series, or use" : "Use"} a higher voltage.`;
    const r = roundUp((q.vs - vf) / q.i);
    // halving finds the current whatever is left for the resistor; going round by Ohm's law runs away when that is little
    let [lo, i] = [1e-12, q.vs / r];
    for (let k = 0; k < 60; k++) {
      const mid = (lo + i) / 2;
      if (q.vs - n * ledVolts(v.color, mid) > mid * r) lo = mid;
      else i = mid;
    }
    const p = i * i * r;
    const rating = [0.25, 0.5, 1, 2, 5, 10, 25, 50].find((w) => w >= 2 * p);
    return {
      parts: [["R1", ohms(r)]],
      results: [["Current", eng(i, "A")], ["Across the LED" + (n > 1 ? "s" : ""), eng(n * ledVolts(v.color, i), "V")], ["Heat in R1", eng(p, "W")]],
      notes: [
        ...(rating === undefined ? ["R1 gets very hot. Use a switching LED driver instead."] : rating > 0.25 ? [`Use a resistor rated ${eng(rating, "W")} or more.`] : []),
        ...(i > 0.03 ? ["A common 5 mm LED takes 20 to 30 mA at most."] : []),
      ],
      build(source) {
        const b = new CircuitBuilder("LED with its resistor");
        const r1 = b.add("resistor", 120, 40, { params: { R: typed(r), prated: typed(rating ?? 50) } });
        const leds = Array.from({ length: n }, (_, k) => b.add("led", 190 + 70 * k, 40, { params: { color: v.color, ...(q.i > 0.02 ? { irated: typed(q.i), imax: typed(1.5 * q.i) } : {}) } }));
        b.wire([r1, 1], [leds[0], 0]);
        for (let k = 1; k < n; k++) b.wire([leds[k - 1], 1], [leds[k], 0]);
        b.wire([leds[n - 1], 1], ground(b, 190 + 70 * n - 30, 110));
        if (source) {
          const s = b.add("vdc", 50, 80, { params: { V: typed(q.vs) } });
          b.wire([s, 0], [r1, 0]).wire([s, 1], ground(b, 50, 130));
        }
        return analysed(b, { kind: "op" });
      },
    };
  },
};

/* ----------------------------- divider ----------------------------- */

const divider: Design = {
  id: "divider",
  title: "Voltage divider",
  about: "Two resistors make a lower voltage from a higher one: for a measurement, a reference or a bias. It isn't a supply, because the voltage drops with every load.",
  fields: [
    { key: "vin", label: "Input voltage", unit: "V", default: "12" },
    { key: "vout", label: "Output voltage", unit: "V", default: "3.3" },
    { key: "i", label: "Current through it", unit: "A", default: "1m" },
  ],
  solve(v) {
    const q = numbers(v, divider.fields, ["vin", "vout", "i"]);
    if (typeof q === "string") return q;
    if (q.vout >= q.vin) return "The output has to be lower than the input.";
    const total = q.vin / q.i;
    const out = (a: number, b: number) => (q.vin * b) / (a + b);
    const pair = bestPair(series(Math.max(1, (total * (1 - q.vout / q.vin)) / 3), total * 3, "Ω"), (a) => (a * q.vout) / (q.vin - q.vout), out, q.vout, (a, b) => (a + b) / total);
    if (!pair) return "No pair of resistors fits.";
    const [r1, r2] = pair;
    const rs = (r1 * r2) / (r1 + r2);
    return {
      parts: [["R1 (top)", ohms(r1)], ["R2 (bottom)", ohms(r2)]],
      results: [["Output", `${eng(out(r1, r2), "V", 4)} (${percent(out(r1, r2), q.vout)})`], ["Current", eng(q.vin / (r1 + r2), "A")], ["Output resistance", ohms(rs)]],
      notes: [`A load of ${ohms(nearest(19 * rs, "Ω"))} lowers the output by about 5 %. Keep what you connect above that.`],
      build(source) {
        const b = new CircuitBuilder("Voltage divider");
        const a = b.add("resistor", 160, 50, { rot: 1, params: { R: typed(r1) } });
        const c = b.add("resistor", 160, 130, { rot: 1, params: { R: typed(r2) } });
        b.wire([a, 1], [c, 0]).wire([c, 1], ground(b, 160, 190));
        if (source) {
          const s = b.add("vdc", 60, 100, { params: { V: typed(q.vin) } });
          b.wire([s, 0], [a, 0]).wire([s, 1], ground(b, 60, 190));
          b.line({ x: 160, y: 90 }, { x: 220, y: 90 }).add("vprobe", 220, 90, { name: "out" });
        }
        return analysed(b, { kind: "op" });
      },
    };
  },
};

/* ----------------------------- RC filter ----------------------------- */

const rc: Design = {
  id: "rc",
  title: "RC filter",
  about: "One resistor and one capacitor pass the low or the high frequencies. Beyond the corner the signal drops by 20 dB for each factor of ten.",
  fields: [
    { key: "kind", label: "Passes", default: "low", options: [["low", "Low frequencies"], ["high", "High frequencies"]] },
    { key: "fc", label: "Corner frequency", unit: "Hz", default: "1k" },
    { key: "r", label: "Resistor of about", unit: "Ω", default: "10k" },
  ],
  solve(v) {
    const q = numbers(v, rc.fields, ["fc", "r"]);
    if (typeof q === "string") return q;
    const fc = (c: number, r: number) => 1 / (2 * Math.PI * r * c);
    const mid = fc(q.fc, q.r);
    const pair = bestPair(series(Math.max(1e-12, mid / 4), mid * 4, "F"), (c) => 1 / (2 * Math.PI * q.fc * c), fc, q.fc, (_, r) => r / q.r);
    if (!pair) return "No standard capacitor fits. Choose another resistor.";
    const [c, r] = pair;
    return {
      parts: [["R1", ohms(r)], ["C1", eng(c, "F")]],
      results: [["Corner (−3 dB)", `${eng(fc(c, r), "Hz", 4)} (${percent(fc(c, r), q.fc)})`], ["Phase at the corner", v.kind === "high" ? "+45°" : "−45°"], ["Time constant", eng(r * c, "s")]],
      notes: [
        `What you connect should have at least ${ohms(nearest(10 * r, "Ω"))}, or the corner moves. An op-amp as a buffer solves that.`,
        ...(c > 1.01e-6 ? ["A capacitor this large is usually an electrolytic, which needs a DC voltage across it. A larger resistor makes it smaller."] : []),
        ...(c < 99e-12 ? ["A capacitor this small is changed by the wiring's own few pF. A smaller resistor makes it larger."] : []),
      ],
      build(source) {
        const high = v.kind === "high";
        const b = new CircuitBuilder(`RC ${high ? "high" : "low"}-pass filter`);
        const along = high ? b.add("capacitor", 160, 50, { params: { C: typed(c) } }) : b.add("resistor", 160, 50, { params: { R: typed(r) } });
        const down = high ? b.add("resistor", 220, 100, { rot: 1, params: { R: typed(r) } }) : b.add("capacitor", 220, 100, { rot: 1, params: { C: typed(c) } });
        b.wire([along, 1], [down, 0]).wire([down, 1], ground(b, 220, 160));
        if (source) {
          const s = b.add("vsin", 80, 100, { params: { amp: "1", freq: typed(q.fc) } });
          b.wire([s, 0], [along, 0]).wire([s, 1], ground(b, 80, 160));
          b.line({ x: 220, y: 50 }, { x: 280, y: 50 }).add("vprobe", 280, 50, { name: "out" });
        }
        return analysed(b, around(q.fc));
      },
    };
  },
};

/* ----------------------------- Sallen-Key ----------------------------- */

const sallen: Design = {
  id: "sallen",
  title: "Second-order low-pass filter",
  about: "A Sallen-Key filter with an op-amp: twice as steep as an RC filter, flat up to the corner, and its output can drive a load.",
  fields: [
    { key: "fc", label: "Corner frequency", unit: "Hz", default: "1k" },
    { key: "r", label: "Resistors of about", unit: "Ω", default: "10k" },
  ],
  solve(v) {
    const q = numbers(v, sallen.fields, ["fc", "r"]);
    if (typeof q === "string") return q;
    // equal resistors and C1 = 2·C2 are flat (Butterworth): the E12 pairs nearest to that peak by 0.02 dB at most
    let best: { r: number; c1: number; c2: number; Q: number; f: number; cost: number } | null = null;
    for (const [m1, m2] of [[6.8, 3.3], [10, 4.7], [4.7, 2.2]])
      for (let d = -12; d <= -6; d++) {
        const [c1, c2] = [Number(`${m1}e${d}`), Number(`${m2}e${d}`)];
        const Q = Math.sqrt(c1 / c2) / 2;
        const k = 1 / (2 * Q * Q) - 1;
        // the −3 dB point, for 1 Ω
        const unit = Math.sqrt(-k + Math.sqrt(k * k + 1)) / (2 * Math.PI * Math.sqrt(c1 * c2));
        const r = nearest(unit / q.fc, "Ω");
        const cost = Math.max(0.002, Math.abs(unit / r / q.fc - 1)) * 100 + Math.abs(Math.log(r / q.r));
        if (!best || cost < best.cost) best = { r, c1, c2, Q, f: unit / r, cost };
      }
    const { r, c1, c2, Q, f } = best!;
    if (r < 500 || r > 2e6) return "The corner is out of reach for this filter: the resistors would be too small or too large.";
    return {
      parts: [["R1, R2", ohms(r)], ["C1 (to the output)", eng(c1, "F")], ["C2 (to ground)", eng(c2, "F")]],
      results: [["Corner (−3 dB)", `${eng(f, "Hz", 4)} (${percent(f, q.fc)})`], ["Quality factor Q", Q.toFixed(2)], ["At ten times the corner", "−40 dB"]],
      notes: [
        ...(q.fc > 30e3 ? [`The op-amp needs a gain-bandwidth of ${eng(100 * q.fc, "Hz")} or more: an LM358 is too slow here.`] : []),
        ...(c2 < 99e-12 ? ["Capacitors this small are changed by the wiring's own few pF. Smaller resistors make them larger."] : []),
      ],
      build(source) {
        const b = new CircuitBuilder("Second-order low-pass filter");
        const r1 = b.add("resistor", 140, 120, { name: "R1", params: { R: typed(r) } });
        const r2 = b.add("resistor", 240, 120, { name: "R2", params: { R: typed(r) } });
        const u = b.add("opamp", 360, 110, { name: "U1" });
        const ca = b.add("capacitor", 300, 40, { name: "C1", params: { C: typed(c1) } });
        const cb = b.add("capacitor", 290, 170, { rot: 1, name: "C2", params: { C: typed(c2) } });
        b.line([r1, 1], [r2, 0]).line([r2, 1], { x: 290, y: 120 }, [u, 1]).line({ x: 290, y: 120 }, [cb, 0]).wire([cb, 1], ground(b, 290, 220));
        b.line({ x: 190, y: 120 }, { x: 190, y: 40 }, [ca, 0]).line([ca, 1], { x: 420, y: 40 }, { x: 420, y: 110 }, [u, 2]);
        b.line([u, 0], { x: 320, y: 100 }, { x: 320, y: 70 }, { x: 420, y: 70 });
        if (source) {
          const s = b.add("vsin", 70, 160, { params: { amp: "1", freq: typed(q.fc) } });
          b.wire([s, 0], [r1, 0]).wire([s, 1], ground(b, 70, 220));
          b.line({ x: 420, y: 110 }, { x: 460, y: 110 }).add("vprobe", 460, 110, { name: "out" });
        }
        return analysed(b, around(q.fc));
      },
    };
  },
};

/* ----------------------------- op-amp gain ----------------------------- */

const gain: Design = {
  id: "gain",
  title: "Op-amp amplifier",
  about: "Two resistors set the gain of an op-amp exactly, whatever the op-amp's own gain is.",
  fields: [
    { key: "kind", label: "Circuit", default: "non", options: [["non", "Non-inverting"], ["inv", "Inverting"]] },
    { key: "a", label: "Gain", default: "10" },
    { key: "r", label: "Smaller resistor of about", unit: "Ω", default: "10k" },
  ],
  solve(v) {
    const q = numbers({ ...v, a: (v.a ?? "").replace(/^\s*[-−]/, "") }, gain.fields, ["a", "r"]);
    if (typeof q === "string") return q;
    const inv = v.kind === "inv";
    if (!inv && q.a <= 1) return "A non-inverting amplifier has a gain above 1. For 1, join the output to the − input.";
    if (q.a > 1000) return "A gain over 1000 in one stage gives a slow and noisy amplifier. Use two stages.";
    const ratio = inv ? q.a : q.a - 1;
    const got = (rg: number, rf: number) => rf / rg + (inv ? 0 : 1);
    const pair = bestPair(series(q.r / 3, q.r * 10, "Ω"), (rg) => rg * ratio, got, q.a, (rg, rf) => Math.min(rg, rf) / q.r);
    if (!pair) return "No pair of resistors fits.";
    const [rg, rf] = pair;
    const g = got(rg, rf);
    return {
      parts: [[inv ? "R1 (input)" : "R1 (to ground)", ohms(rg)], ["R2 (feedback)", ohms(rf)]],
      results: [["Gain", `${inv ? "−" : ""}${Number(g.toPrecision(4))} (${percent(g, q.a)})`], ["In decibels", eng(20 * Math.log10(g), "dB")], ["Input resistance", inv ? ohms(rg) : "very high"]],
      notes: [`An LM358 (1 MHz) then works up to about ${eng(1e6 / (inv ? g + 1 : g), "Hz", 2)}, and a TL072 (3 MHz) up to ${eng(3e6 / (inv ? g + 1 : g), "Hz", 2)}.`, ...(rf > 1.01e6 ? ["R2 is above 1 MΩ: it picks up noise. Choose smaller resistors."] : [])],
      build(source) {
        const b = new CircuitBuilder(`Op-amp amplifier, ${inv ? "inverting" : "non-inverting"}`);
        const u = b.add("opamp", 300, 110, { name: "U1" });
        const r1 = b.add("resistor", 180, 100, { name: "R1", params: { R: typed(rg) } });
        const r2 = b.add("resistor", 300, 50, { name: "R2", params: { R: typed(rf) } });
        b.line([r1, 1], { x: 240, y: 100 }, [u, 0]).line({ x: 240, y: 100 }, { x: 240, y: 50 }, [r2, 0]).line([r2, 1], { x: 360, y: 50 }, { x: 360, y: 110 }, [u, 2]);
        if (inv) b.line([u, 1], { x: 260, y: 120 }, { x: 260, y: 200 }).add("ground", 260, 200);
        else b.line([r1, 0], { x: 130, y: 100 }, { x: 130, y: 130 }).add("ground", 130, 130);
        if (source) {
          const s = b.add("vsin", 60, 200, { params: { amp: "0.1", freq: "1k" } });
          b.wire([s, 1], ground(b, 60, 260));
          if (inv) b.line([s, 0], { x: 60, y: 100 }, [r1, 0]);
          else b.line([s, 0], { x: 60, y: 170 }, { x: 250, y: 170 }, { x: 250, y: 120 }, [u, 1]);
          b.line({ x: 360, y: 110 }, { x: 400, y: 110 }).add("vprobe", 400, 110, { name: "out" });
        }
        return analysed(b, transient(1e-3, 3));
      },
    };
  },
};

/* ----------------------------- 555 ----------------------------- */

const timer: Design = {
  id: "555",
  title: "555 timer as an oscillator",
  about: "A 555 with two resistors and a capacitor makes a square wave. In this circuit the output is high for more than half of the time.",
  fields: [
    { key: "f", label: "Frequency", unit: "Hz", default: "1k" },
    { key: "d", label: "High for", unit: "%", default: "60" },
    { key: "v", label: "Supply voltage", unit: "V", default: "9" },
  ],
  solve(v) {
    const q = numbers(v, timer.fields, ["f", "d", "v"]);
    if (typeof q === "string") return q;
    if (q.d <= 50 || q.d >= 100) return "This circuit is high for more than 50 % and less than 100 % of the time.";
    if (q.v < 4.5 || q.v > 16) return "An NE555 works from 4.5 to 16 V.";
    if (q.f > 300e3) return "An NE555 is too slow for this: it works up to about 300 kHz.";
    const LN2 = Math.LN2;
    const D = q.d / 100;
    let best: { ra: number; rb: number; c: number; cost: number } | null = null;
    for (const c of series(100e-12, 1000e-6, "F").filter((x) => /^(1|2\.2|4\.7)e/.test(x.toExponential()))) {
      const all = 1 / (q.f * LN2 * c);
      const [ra0, rb0] = [(2 * D - 1) * all, (1 - D) * all];
      if (ra0 < 900 || rb0 < 900 || ra0 + rb0 > 2e6) continue;
      for (const ra of standardValues(ra0, "Ω"))
        for (const rb of standardValues(rb0, "Ω")) {
          const f = 1 / (LN2 * (ra + 2 * rb) * c);
          const cost = Math.abs(f / q.f - 1) * 100 + Math.abs((ra + rb) / (ra + 2 * rb) - D) * 100 + 0.5 * Math.abs(Math.log(Math.min(ra, rb) / 10e3)) + (c > 1.01e-6 ? 1 : 0);
          if (!best || cost < best.cost) best = { ra, rb, c, cost };
        }
    }
    if (!best) return "No parts from 1 kΩ and 100 pF up fit. Move the time nearer to 60 %, or the frequency between 0.001 Hz and 300 kHz.";
    const { ra, rb, c } = best;
    const f = 1 / (LN2 * (ra + 2 * rb) * c);
    return {
      parts: [["R1 (to the supply)", ohms(ra)], ["R2", ohms(rb)], ["C1", eng(c, "F")], ["C2 (CTRL pin)", "10 nF"]],
      results: [["Frequency", `${eng(f, "Hz", 4)} (${percent(f, q.f)})`], ["High for", `${(((ra + rb) / (ra + 2 * rb)) * 100).toFixed(1)} %, ${eng(LN2 * (ra + rb) * c, "s")}`], ["Low for", eng(LN2 * rb * c, "s")]],
      notes: [
        ...(c > 1.01e-6 ? ["C1 is an electrolytic: its real value can be 20 % off, and the frequency with it."] : []),
        ...(q.f > 50e3 ? ["Up here the 555's own delays lower the frequency. Run it to see by how much."] : []),
      ],
      build(source) {
        const b = new CircuitBuilder("555 oscillator");
        const u = b.add("ne555", 340, 240, { name: "U1" });
        const r1 = b.add("resistor", 220, 160, { rot: 1, name: "R1", params: { R: typed(ra) } });
        const r2 = b.add("resistor", 220, 240, { rot: 1, name: "R2", params: { R: typed(rb) } });
        const c1 = b.add("capacitor", 220, 330, { rot: 1, name: "C1", params: { C: typed(c) } });
        const c2 = b.add("capacitor", 440, 300, { rot: 1, name: "C2", params: { C: "10n" } });
        b.wire([r1, 0], [u, 7]).wire([u, 7], [u, 3]).wire([r1, 1], [r2, 0]).wire([r1, 1], [u, 6]);
        b.wire([r2, 1], [u, 5]).wire([u, 5], [u, 1]).wire([r2, 1], [c1, 0]).wire([c1, 1], ground(b, 220, 400));
        b.wire([u, 4], [c2, 0]).wire([c2, 1], ground(b, 440, 370)).wire([u, 0], ground(b, 340, 330));
        if (source) {
          const s = b.add("vdc", 80, 240, { params: { V: typed(q.v) } });
          b.wire([s, 0], [r1, 0]).wire([s, 1], ground(b, 80, 330));
          const load = b.add("resistor", 520, 270, { rot: 1, name: "RL", params: { R: "1k" } });
          b.line([u, 2], { x: 520, y: 220 }, [load, 0]).wire([load, 1], ground(b, 520, 370)).add("vprobe", 470, 220, { name: "out" });
        }
        return analysed(b, transient(1 / f, 6));
      },
    };
  },
};

/* ----------------------------- LM317 ----------------------------- */

const regulator: Design = {
  id: "lm317",
  title: "Adjustable supply (LM317)",
  about: "An LM317 keeps 1.25 V between its OUT and ADJ pins. Two resistors make any output from that, up to 37 V.",
  fields: [
    { key: "vin", label: "Input voltage", unit: "V", default: "12" },
    { key: "vout", label: "Output voltage", unit: "V", default: "5" },
    { key: "i", label: "Load current", unit: "A", default: "200m" },
  ],
  solve(v) {
    const q = numbers(v, regulator.fields, ["vin", "vout", "i"]);
    if (typeof q === "string") return q;
    if (q.vout < 1.3) return "An LM317 gives 1.25 V at least. For 1.25 V itself, join ADJ to ground.";
    if (q.vout > 37) return "An LM317 gives 37 V at most.";
    if (q.vin < q.vout + 2.5) return `An LM317 needs its input about 3 V above the output: ${eng(q.vout + 3, "V")} or more.`;
    if (q.vin - q.vout > 40) return "An LM317 takes 40 V between its input and output at most.";
    if (q.i > 1.5) return "An LM317 gives 1.5 A at most.";
    const IADJ = 50e-6;
    const out = (a: number, b: number) => 1.25 * (1 + b / a) + IADJ * b;
    const pair = bestPair(series(120, 240, "Ω"), (a) => (q.vout - 1.25) / (1.25 / a + IADJ), out, q.vout, (a) => a / 240)!;
    const [r1, r2] = pair;
    const p = (q.vin - out(r1, r2)) * (q.i + 1.25 / r1);
    return {
      parts: [["R1 (OUT to ADJ)", ohms(r1)], ["R2 (ADJ to ground)", ohms(r2)], ["C1 (input)", "100 nF"], ["C2 (output)", "1 µF"]],
      results: [["Output", `${eng(out(r1, r2), "V", 4)} (${percent(out(r1, r2), q.vout)})`], ["Heat in the LM317", eng(p, "W")], ["Efficiency", `${Math.round((100 * out(r1, r2) * q.i) / (q.vin * (q.i + 1.25 / r1)))} %`]],
      notes: ["The LM317's own 1.25 V can be 4 % off, and the output with it.", ...(p > 1.3 ? [`Without a heatsink a TO-220 sheds about 1.3 W: it needs one${p > 15 ? ", and a large one. A switching converter suits this better" : ""}.`] : [])],
      build(source) {
        const b = new CircuitBuilder(`${typed(q.vout)} V supply with an LM317`);
        const u = b.add("lm317", 260, 80, { name: "U1" });
        const ra = b.add("resistor", 340, 120, { rot: 1, name: "R1", params: { R: typed(r1) } });
        const rb = b.add("resistor", 340, 200, { rot: 1, name: "R2", params: { R: typed(r2) } });
        const ci = b.add("capacitor", 170, 160, { rot: 1, name: "C1", params: { C: "100n" } });
        const co = b.add("capacitor", 420, 160, { rot: 1, name: "C2", params: { C: "1u" } });
        b.line([u, 1], { x: 340, y: 80 }, [ra, 0]).line([ra, 1], [rb, 0]).line([u, 2], { x: 260, y: 160 }, { x: 340, y: 160 }).wire([rb, 1], ground(b, 340, 260));
        b.line([u, 0], { x: 170, y: 80 }, [ci, 0]).wire([ci, 1], ground(b, 170, 260));
        b.line({ x: 340, y: 80 }, { x: 420, y: 80 }, [co, 0]).wire([co, 1], ground(b, 420, 260));
        if (source) {
          const s = b.add("vdc", 80, 160, { params: { V: typed(q.vin) } });
          b.line([s, 0], { x: 80, y: 80 }, { x: 170, y: 80 }).wire([s, 1], ground(b, 80, 260));
          const rl = q.vout / q.i;
          const load = b.add("resistor", 500, 160, { rot: 1, name: "RL", params: { R: typed(rl), prated: typed(Math.max(0.25, Math.ceil(2 * q.vout * q.i))) } });
          b.line({ x: 420, y: 80 }, { x: 500, y: 80 }, [load, 0]).wire([load, 1], ground(b, 500, 260)).add("vprobe", 460, 80, { name: "out" });
        }
        return analysed(b, { kind: "op" });
      },
    };
  },
};

/* ----------------------------- transistor switch ----------------------------- */

const transistor: Design = {
  id: "switch",
  title: "Transistor as a switch",
  about: "A microcontroller's pin gives a few milliamps. An NPN transistor lets it switch a lamp, a relay or a motor.",
  fields: [
    { key: "vs", label: "Supply of the load", unit: "V", default: "12" },
    { key: "i", label: "Load current", unit: "A", default: "100m" },
    { key: "vd", label: "Voltage of the pin", unit: "V", default: "3.3" },
  ],
  solve(v) {
    const q = numbers(v, transistor.fields, ["vs", "i", "vd"]);
    if (typeof q === "string") return q;
    if (q.i > 0.5) return "This is too much for a small NPN transistor. Use a logic-level MOSFET, such as an IRLZ44N: its gate takes no steady current.";
    if (q.vd < 1.2) return "The pin has to give at least 1.2 V: the base alone needs about 0.8 V.";
    if (q.vs > 40) return "A 2N2222 takes 40 V at most.";
    const big = q.i > 0.1;
    // a twentieth of the load current into the base turns it fully on; a tenth when it works hard
    const ib = q.i / (big ? 10 : 20);
    const r = roundDown((q.vd - 0.8) / ib);
    const got = (q.vd - 0.8) / r;
    const part = q.i > 0.05 ? "2N2222" : "2N3904";
    return {
      parts: [["Q1", part], ["R1 (base)", ohms(r)]],
      results: [["Current from the pin", eng(got, "A")], ["Load current to base current", `${Math.round(q.i / got)} to 1`], ["Heat in Q1", `about ${eng(0.2 * q.i + 0.8 * got, "W", 2)}`]],
      notes: [
        ...(got > 0.02 ? [`${eng(got, "A")} is more than most pins may give. Use a logic-level MOSFET instead.`] : []),
        "For a relay or a motor, put a diode across it, its cathode at the supply. Without it, switching off destroys the transistor.",
      ],
      build(source) {
        const b = new CircuitBuilder("Transistor as a switch");
        const t = b.add("npn", 220, 160, { name: "Q1", params: { model: `Q${part}` } });
        const rb = b.add("resistor", 150, 160, { name: "R1", params: { R: typed(r) } });
        b.line([rb, 1], [t, 1]).wire([t, 2], ground(b, 230, 230));
        if (source) {
          const d = b.add("vpulse", 70, 190, { name: "PIN", params: { v1: "0", v2: typed(q.vd), delay: "1m", rise: "1u", fall: "1u", width: "5m", period: "10m" } });
          b.line([d, 0], { x: 70, y: 160 }, [rb, 0]).wire([d, 1], ground(b, 70, 260));
          const load = b.add("resistor", 230, 80, { rot: 1, name: "RL", params: { R: typed(q.vs / q.i), prated: typed(Math.max(0.25, Math.ceil(2 * q.vs * q.i))) } });
          const s = b.add("vdc", 330, 120, { params: { V: typed(q.vs) } });
          b.line([load, 1], [t, 0]).line([load, 0], { x: 230, y: 40 }, { x: 330, y: 40 }, [s, 0]).wire([s, 1], ground(b, 330, 230));
          b.line({ x: 230, y: 120 }, { x: 270, y: 120 }).add("vprobe", 270, 120, { name: "collector" });
          b.add("vprobe", 100, 160, { name: "in" });
        }
        return analysed(b, { kind: "tran", tran: { step: "20u", stop: "20m", start: "0" } });
      },
    };
  },
};

export const DESIGNS: Design[] = [led, divider, transistor, rc, sallen, gain, timer, regulator];

/** Noise results: each part's share of the output noise, and totals over a band. */
import type { NetlistResult } from "../model/netlist";
import type { Circuit } from "../model/types";
import { cursorWindow, type CursorPair } from "../results/cursors";
import { componentOf } from "../parts/user";
import type { SimResult, Vector } from "./engine";

export const NOISE_LABELS: Record<string, string> = { onoise_spectrum: "Output noise", inoise_spectrum: "Input noise" };

/** The vector a part's noise goes in. */
export const noiseVector = (part: string) => `noise(${part.toLowerCase()})`;

/** What ngspice adds to a device's name for one of its noise mechanisms, whose sum it gives too. */
const MECHANISM = /_(thermal|1overf|id|ib|ic|rb|rc|re|rs|rd|rg|ig|igd|igs)$/;

/**
 * ngspice gives the noise of every resistor and junction, by its name in the netlist, and of each
 * mechanism in it. Add them up by the part on the board they are in (a component's or an op-amp's
 * inside counts as the part). Densities add as powers.
 */
export function withNoise(r: SimResult, nl: Pick<NetlistResult, "spiceNames" | "partElements" | "noise">, c: Circuit): SimResult {
  if (!r.ok || r.kind !== "noise" || !nl.noise) return r;
  const names = new Set(r.vectors.map((v) => v.name));
  // longest first: R1_2's noise isn't R1's
  const parts = c.parts.flatMap((p) => (nl.spiceNames.has(p.id) ? [{ part: p, spice: nl.spiceNames.get(p.id)!.toLowerCase() }] : [])).sort((a, b) => b.spice.length - a.spice.length);
  const made = new Map(c.parts.flatMap((p) => (nl.partElements.get(p.id) ?? []).map((e) => [e, p] as const)));
  const owner = (dev: string) => {
    const seg = dev.includes(".") ? dev.split(".")[1] : dev;
    const maker = made.get(seg);
    if (maker) return maker;
    // a part's further elements are named after its first: RV1_i, the resistance inside battery V1
    return parts.find(({ spice }) => seg === spice || seg.startsWith(`${spice}_`) || seg.slice(1) === spice || seg.slice(1).startsWith(`${spice}_`))?.part;
  };
  const sums = new Map<string, number[]>();
  const vectors: Vector[] = [];
  for (const v of r.vectors) {
    if (!v.name.startsWith("onoise_") || v.name === "onoise_spectrum") {
      vectors.push(v.name === "inoise_spectrum" && nl.noise.current ? { ...v, type: "current-density" } : v);
      continue;
    }
    if (MECHANISM.test(v.name) && names.has(v.name.replace(MECHANISM, ""))) continue;
    const part = owner(v.name.slice("onoise_".length));
    if (!part) continue;
    const key = noiseVector(part.name);
    const sum = sums.get(key) ?? new Array<number>(v.re.length).fill(0);
    v.re.forEach((y, k) => (sum[k] += y * y));
    sums.set(key, sum);
  }
  for (const [name, sum] of sums) if (sum.some((y) => y > 0)) vectors.push({ name, type: "voltage-density", re: sum.map(Math.sqrt) });
  return { ...r, vectors };
}

/** RMS over a band, from a density (per √Hz): the root of the area under its square. */
export function totalRms(f: number[], density: number[]): number {
  let area = 0;
  for (let k = 1; k < f.length; k++) {
    const [a, b] = [density[k - 1] ** 2, density[k] ** 2];
    const [fa, fb] = [f[k - 1], f[k]];
    if (!(fb > fa) || !(fa > 0)) continue;
    // straight lines on a log-log plot, which noise mostly is: exact for flat, 1/f and rolled-off parts
    const slope = a > 0 && b > 0 ? Math.log(b / a) / Math.log(fb / fa) : NaN;
    area += Number.isNaN(slope) ? ((a + b) / 2) * (fb - fa) : Math.abs(slope + 1) < 1e-6 ? a * fa * Math.log(fb / fa) : (b * fb - a * fa) / (slope + 1);
  }
  return Math.sqrt(area);
}

export interface NoiseSummary {
  /** the band added up: the run's, or between the cursors */
  band: [number, number];
  gated: boolean;
  /** output noise over the band, V RMS */
  rms: number;
  /** a frequency to read densities at: cursor A, else 1 kHz, else the middle of the band */
  at: number;
  outAt: number;
  inAt: number | null;
  /** the source hardly reaches the output (a gain under −120 dB): noise referred to it says nothing */
  cutOff: boolean;
  /** loudest first; `share` is of the noise power, which is what adds up */
  parts: { id: string; name: string; rms: number; at: number; share: number }[];
}

/** The band to add up and the frequency to read at, for a noise run's frequencies and the cursors. */
export function noiseBand(f: number[], cursors: CursorPair = {}) {
  const gate = cursorWindow(f, cursors);
  const [lo, hi] = [f[0], f[f.length - 1]];
  const band: [number, number] = gate ? [Math.max(lo, gate[0]), Math.min(hi, gate[1])] : [lo, hi];
  // cut the band where the cursors are, not at the nearest points
  const at = (ys: number[], x: number) => {
    const k = Math.min(f.length - 1, Math.max(1, f.findIndex((q) => q >= x) >>> 0));
    const [y0, y1] = [ys[k - 1], ys[k]];
    const t = Math.log(x / f[k - 1]) / Math.log(f[k] / f[k - 1]);
    return y0 > 0 && y1 > 0 ? y0 * (y1 / y0) ** t : y0 + t * (y1 - y0);
  };
  const inside = f.map((_, k) => k).filter((k) => f[k] > band[0] && f[k] < band[1]);
  const xs = [band[0], ...inside.map((k) => f[k]), band[1]];
  const total = (ys: number[]) => totalRms(xs, [at(ys, band[0]), ...inside.map((k) => ys[k]), at(ys, band[1])]);
  const read = cursors.a != null && cursors.a >= lo && cursors.a <= hi ? cursors.a : lo <= 1000 && hi >= 1000 ? 1000 : Math.sqrt(lo * hi);
  return { band, gated: !!gate, at, total, read };
}

/** One run's totals. (A sweep's runs come one at a time: see oneRun.) */
export function noiseSummary(r: SimResult, c: Circuit, cursors: CursorPair = {}): NoiseSummary | null {
  const f = r.x?.re ?? [];
  const get = (name: string) => r.vectors.find((v) => v.name === name)?.re;
  const out = get("onoise_spectrum");
  if (f.length < 2 || !out) return null;
  const { band, gated, at, total, read } = noiseBand(f, cursors);
  const rms = total(out);
  const input = get("inoise_spectrum");
  const parts = c.parts.flatMap((p) => {
    const ys = get(noiseVector(p.name));
    if (!ys) return [];
    const own = total(ys);
    return [{ id: p.id, name: p.name, rms: own, at: at(ys, read), share: rms > 0 ? (own / rms) ** 2 : 0 }];
  });
  parts.sort((a, b) => b.rms - a.rms);
  // what no part on the board owns (a line of the user's own directives): never leave it out unsaid
  const known = parts.reduce((sum, p) => sum + p.share, 0);
  if (rms > 0 && known < 0.995) {
    const own = parts.reduce((sum, p) => sum + p.at ** 2, 0);
    parts.push({ id: "", name: "Other", rms: rms * Math.sqrt(1 - known), at: Math.sqrt(Math.max(0, at(out, read) ** 2 - own)), share: 1 - known });
  }
  const inAt = input ? at(input, read) : null;
  return { cutOff: inAt !== null && at(out, read) < 1e-6 * inAt, band, gated, rms, at: read, outAt: at(out, read), inAt, parts };
}

/** Ideal parts that add no noise here, unlike the real ones, those inside components too ("U1 in AMP"). */
const QUIET = new Set(["opamp", "opamp5", "comparator", "reg78", "ldo", "lm317", "ne555"]);
export const quietParts = (c: Circuit): string[] =>
  c.parts.flatMap((p) => {
    const inside = componentOf(p.type)?.circuit;
    return QUIET.has(p.type) ? [p.name] : inside ? quietParts(inside).map((n) => `${n} in ${p.name}`) : [];
  });

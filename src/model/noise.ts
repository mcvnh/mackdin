/** What a noise analysis looks at: the output net, and the source its noise is referred to. */
import { getDef } from "../parts/library";
import { pinNetName } from "./netNames";
import type { NetResult } from "./nets";
import type { AnalysisConfig, Circuit, PartInstance } from "./types";
import { spiceValue as sv } from "./units";

/** What to look at, as chosen in the panel; an empty or unknown name is chosen for you. */
export interface NoiseWanted {
  out: string;
  source: string;
  /** a second net to measure from, in place of ground */
  ref?: string;
}

export interface NoiseSetup {
  net: string;
  /** the net it is measured from, when that isn't ground */
  refNet?: string;
  /** the output's name, as it is shown: "OUTP − OUTN" between two nets */
  out: string;
  source: string;
  sourceId: string;
  /** the source is a current: input noise is in A/√Hz */
  current: boolean;
}

/** Sources that can stand for the input: those an AC run can be driven by. */
export const noiseSources = (c: Circuit): PartInstance[] => {
  const all = c.parts.filter((p) => getDef(p.type).params.some((q) => q.key === "ac"));
  const rank = (p: PartInstance) => (Number(p.params.ac) !== 0 && p.params.ac?.trim() ? 0 : p.type === "vdc" || p.type === "idc" ? 2 : 1);
  return all.sort((a, b) => rank(a) - rank(b));
};

/** The nets noise can be looked at, by the names they are shown by, the likeliest output first. */
export function noiseOutputs(c: Circuit, nets: NetResult): { name: string; net: string }[] {
  const out: { name: string; net: string; rank: number }[] = [];
  const add = (name: string, net: string, rank: number) => {
    const had = out.find((o) => o.net === net);
    if (!had) out.push({ name, net, rank });
    else if (rank < had.rank) Object.assign(had, { name, rank });
  };
  const amp = c.parts.filter((p) => getDef(p.type).category === "Amplifiers");
  // a net with one part's pin on it is an open end, but one worth looking at when it is marked, or is an output
  const looked = new Set<string>();
  for (const p of c.parts) {
    const pins = nets.pinNets.get(p.id) ?? [];
    if (p.type === "vprobe" || p.type === "label") looked.add(pins[0]);
    else getDef(p.type).pins.forEach((q, k) => /^v?out/i.test(q.name) && looked.add(pins[k]));
  }
  for (const net of nets.netPoints.keys()) if (net !== "0" && (!nets.dangling.has(net) || looked.has(net))) add(pinNetName(net, { nets }, c) ?? net, net, 9);
  for (const p of amp) {
    const k = getDef(p.type).pins.findIndex((q) => q.name === "out");
    const o = out.find((q) => q.net === nets.pinNets.get(p.id)?.[k]);
    if (o) o.rank = 5;
  }
  for (const o of out) if (/^v?out(put)?$/i.test(o.name)) o.rank = 2;
  for (const p of c.parts) {
    const net = nets.pinNets.get(p.id)?.[0];
    if (p.type === "vprobe" && net && net !== "0" && out.some((o) => o.net === net)) add(p.name, net, /out/i.test(p.name) ? 1 : 3);
  }
  // a net that a voltage source holds has no noise to look at (a current source holds nothing)
  const held = new Set(c.parts.filter((p) => getDef(p.type).category === "Sources" && getDef(p.type).prefix !== "I").flatMap((p) => nets.pinNets.get(p.id) ?? []));
  for (const o of out) if (held.has(o.net)) o.rank += 20;
  return out.sort((a, b) => a.rank - b.rank).map(({ name, net }) => ({ name, net }));
}

/** The output and source to use, or what is missing. */
export function noiseSetup(c: Circuit, nets: NetResult, want: NoiseWanted): NoiseSetup | string {
  const same = (a: string, b: string) => a.toLowerCase() === b.trim().toLowerCase();
  const sources = noiseSources(c);
  const src = sources.find((p) => same(p.name, want.source)) ?? sources[0];
  if (!src) return "A noise analysis needs a voltage or current source at the input, to refer the noise to.";
  const outs = noiseOutputs(c, nets);
  const out = outs.find((o) => same(o.name, want.out)) ?? outs[0];
  if (!out) return "A noise analysis needs a wire to look at: put a voltage probe on the output.";
  const setup = { net: out.net, out: out.name, source: src.name, sourceId: src.id, current: getDef(src.type).prefix === "I" };
  if (!want.ref?.trim()) return setup;
  // never fall back to ground: that is another number, under a setting that says otherwise
  const ref = outs.find((o) => same(o.name, want.ref!));
  if (!ref) return `The noise is measured from "${want.ref.trim()}", which is no longer on the board: choose what to measure from in the Simulation panel.`;
  if (ref.net === out.net) return `The noise output and what it is measured from are both ${out.name}: choose two different nets.`;
  return { ...setup, refNet: ref.net, out: `${out.name} − ${ref.name}` };
}

/** A source's line with an AC magnitude, which ngspice asks of the input (its size doesn't matter). */
export const drivenBy = (line: string) => (/\sAC\s+(?!0*\.?0*(\s|$))\S/i.test(line) ? line : line.replace(/\sAC\s+\S+/i, "").replace(/^(\S+ \S+ \S+)/, "$1 AC 1"));

export const noiseLine = (a: AnalysisConfig, { net, refNet }: Pick<NoiseSetup, "net" | "refNet">, source: string) => `.noise v(${net}${refNet ? `,${refNet}` : ""}) ${source} ${a.ac.sweep} ${sv(a.ac.points)} ${sv(a.ac.fstart, "Hz")} ${sv(a.ac.fstop, "Hz")} 1`;

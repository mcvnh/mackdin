/** What a transformer's ratings say about its windings, and the transformer with a centre tap. */
import { eng, parseSpice, spiceValue as sv } from "../model/units";
import type { PartDef } from "./types";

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

export const CT = "transformer_ct";
export const isTransformer = (type: string) => type === "transformer" || type === CT;

/** The same with Vs for each half. Both halves share the rating, so each has twice the resistance. */
export function centreTapModel(params: Record<string, string>) {
  const m = transformerModel(params);
  return { ...m, rs: 2 * m.rs, iSecRated: m.va / (2 * m.vs) };
}

export const transformerCt: PartDef = {
  type: CT,
  title: "Transformer with centre tap",
  category: "Passive",
  prefix: "L",
  keywords: ["center tap", "centre tap", "center-tapped", "split secondary", "coupled inductor", "xfmr", "12-0-12", "full-wave", "push-pull", "dual supply"],
  description:
    "A transformer with a tap in the middle of its secondary, sold as \"12-0-12\". The ends S1 and S2 swing opposite ways about CT, each by the voltage you set. With CT on ground, two diodes make a full-wave rectifier, and a bridge with two capacitors makes a supply of plus and minus. The VA rating is for both halves together. The dots mark the ends that are in phase.",
  pins: [
    { name: "P1", x: -30, y: -20 },
    { name: "P2", x: -30, y: 20 },
    { name: "S1", x: 30, y: -30 },
    { name: "CT", x: 30, y: 0 },
    { name: "S2", x: 30, y: 30 },
  ],
  box: { x: -30, y: -32, w: 60, h: 64 },
  symbol: {
    paths: [
      "M-30 -20H-10 A5 5 0 0 1 -10 -10 A5 5 0 0 1 -10 0 A5 5 0 0 1 -10 10 A5 5 0 0 1 -10 20 H-30",
      "M30 -30H10 A5 5 0 0 0 10 -20 A5 5 0 0 0 10 -10 A5 5 0 0 0 10 0 A5 5 0 0 0 10 10 A5 5 0 0 0 10 20 A5 5 0 0 0 10 30 H30 M10 0H30",
      "M-2 -32V32 M2 -32V32",
    ],
    circles: [
      { cx: -18, cy: -14, r: 1.8, fill: true },
      { cx: 18, cy: -24, r: 1.8, fill: true },
      { cx: 18, cy: 6, r: 1.8, fill: true },
    ],
  },
  params: [
    { key: "Vp", label: "Primary voltage (RMS)", default: "230", unit: "V" },
    { key: "Vs", label: "Each half of the secondary (RMS)", default: "12", unit: "V", help: "12 for a 12-0-12 V transformer" },
    { key: "VA", label: "Rating", default: "10", unit: "VA", help: "both halves together" },
    { key: "n", label: "Turns ratio, one half to the primary", default: "", unit: "", help: "empty: Vs/Vp. Accepts 12/230" },
    { key: "Lp", label: "Primary inductance", default: "", unit: "H", help: "empty: from the rating" },
    { key: "Rw", label: "Primary winding resistance", default: "", unit: "Ω", help: "empty: about 10 % drop at full load" },
    { key: "k", label: "Coupling", default: "0.999", unit: "" },
  ],
  summary: (v) => {
    const m = centreTapModel(v);
    const half = eng(m.vs, "", 3);
    return m.isRated ? `${eng(m.vp, "V", 3)}:${half}-0-${half} V ${eng(m.va, "VA", 2)}` : `1:${v.n}+${v.n}`;
  },
  spice: (i, n, c) => {
    const m = centreTapModel(i.params);
    const b = c.name("L");
    const ls = m.lp * m.n * m.n;
    const k = sv(i.params.k);
    // the core's loss, 0.3 % of the rating: it also damps the windings, or diodes that switch stall the solver
    const loss = (300 * m.vs) / m.iSecRated;
    return [
      `${b}_p ${n[0]} ${b}_pm ${m.lp}`,
      `R${b}_p ${b}_pm ${n[1]} ${m.rp}`,
      `${b}_s ${n[2]} ${b}_sm ${ls}`,
      `R${b}_s ${b}_sm ${n[3]} ${m.rs}`,
      `${b}_t ${n[3]} ${b}_tm ${ls}`,
      `R${b}_t ${b}_tm ${n[4]} ${m.rs}`,
      `R${b}_u ${n[2]} ${n[3]} ${loss}`,
      `R${b}_v ${n[3]} ${n[4]} ${loss}`,
      `K${b}_1 ${b}_p ${b}_s ${k}`,
      `K${b}_2 ${b}_p ${b}_t ${k}`,
      `K${b}_3 ${b}_s ${b}_t ${k}`,
    ];
  },
  // one half's current; a run takes the one that carries more (src/sim/tranStats.ts)
  current: (s) => ({ vector: `i(${s.toLowerCase()}_s)` }),
};

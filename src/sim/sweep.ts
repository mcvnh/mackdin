/**
 * Parameter sweep: run the same analysis once per value of one part parameter and overlay the
 * results. Each run's vectors are renamed `name @ R1=2k`, so they plot as separate traces.
 */
import { produce } from "immer";
import type { Circuit, PartInstance } from "../model/types";
import type { ParamDef } from "../parts/types";
import { getDef } from "../parts/library";
import { parseSpice } from "../model/units";
import type { SimResult, Vector } from "./engine";
import { interp } from "../results/data";

export const MAX_SWEEP = 12;
export const SWEEP_SEP = " @ ";

/** Parameters worth sweeping: numbers with a unit, and sliders (pot position, light level…). */
export const sweepableParams = (part: PartInstance): ParamDef[] => getDef(part.type).params.filter((q) => q.kind !== "select" && (q.kind === "range" || !!q.unit) && q.unit !== "°");

/** The values to try, as written ("1k 2k, 4.7k"); bad numbers are dropped, at most MAX_SWEEP. */
export function sweepValues(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((v) => v.trim())
    .filter((v) => v && !Number.isNaN(parseSpice(v)))
    .slice(0, MAX_SWEEP);
}

/** What the circuit's sweep settings point at, or null when the sweep is off or incomplete. */
export function sweepTarget(c: Circuit): { part: PartInstance; param: ParamDef; values: string[] } | null {
  const s = c.analysis.sweep;
  if (!s?.on || c.analysis.kind === "op") return null;
  const part = c.parts.find((p) => p.id === s.part);
  const param = part && sweepableParams(part).find((q) => q.key === s.param);
  const values = sweepValues(s.values);
  if (!part || !param || values.length < 1) return null;
  return { part, param, values };
}

/** The circuit with the swept parameter set to one value. */
export const withValue = (c: Circuit, partId: string, key: string, value: string) =>
  produce(c, (d) => {
    const p = d.parts.find((q) => q.id === partId);
    if (p) p.params[key] = value;
  });

/** "R1=2.2kΩ", or "V1.amplitude=2V" when it isn't the part's main value. */
export const sweepLabel = (part: PartInstance, param: ParamDef, value: string) => {
  const unit = param.unit ?? "";
  const shown = unit && !value.endsWith(unit) ? `${value}${unit}` : value;
  return `${part.name}${param.key === getDef(part.type).params[0]?.key ? "" : `.${param.label.toLowerCase()}`}=${shown}`;
};

/** Split a swept vector name into its base vector and the run label. */
export function splitSwept(name: string): { base: string; run?: string } {
  const k = name.indexOf(SWEEP_SEP);
  return k < 0 ? { base: name } : { base: name.slice(0, k), run: name.slice(k + SWEEP_SEP.length) };
}

/**
 * One result holding every run. All runs share the first run's x axis: AC and DC sweeps already
 * do; transient runs (whose time steps differ) are interpolated onto it.
 */
export function mergeRuns(runs: { label: string; r: SimResult }[]): SimResult {
  const first = runs[0].r;
  const x = first.x?.re ?? [];
  const vectors: Vector[] = [];
  for (const { label, r } of runs) {
    const rx = r.x?.re ?? [];
    const same = rx.length === x.length && rx.every((v, i) => v === x[i]);
    for (const v of r.vectors) {
      const resample = (ys: number[]) => (same ? ys : x.map((t) => interp(rx, ys, t)));
      vectors.push({ name: `${v.name}${SWEEP_SEP}${label}`, type: v.type, re: resample(v.re), ...(v.im ? { im: resample(v.im) } : {}) });
    }
  }
  return {
    ...first,
    plotName: `${first.plotName} · sweep of ${runs.length}`,
    vectors,
    warnings: [...new Set(runs.flatMap((q) => q.r.warnings))],
    ms: runs.reduce((t, q) => t + q.r.ms, 0),
  };
}

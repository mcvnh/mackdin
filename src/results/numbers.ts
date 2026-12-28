/** What can be measured on a signal as one number per run: for the spread over tolerance runs. */
import { eng } from "../model/units";
import type { ResultKind, Vector } from "../sim/engine";
import { isLoopGain } from "../sim/loopGain";
import { noiseBand } from "../sim/noise";
import { cursorWindow, windowSlice, type CursorPair } from "./cursors";
import { interp, isOhmic, magDb, magnitude, phaseDeg, unitOf } from "./data";
import { acMeasures, impedanceMeasures, loopMeasures, tranMeasures, type Measure } from "./measurements";

export interface NumberOf {
  label: string;
  value: number;
  unit: string;
}

const raw = (ms: Measure[]): NumberOf[] => ms.flatMap(([label, , value, unit]) => (value === undefined ? [] : [{ label, value, unit: unit ?? "" }]));

/** The numbers of one signal in one run: between the cursors when both are placed, and at cursor A. */
export function numbersOf(kind: ResultKind, v: Vector, x: number[] | undefined, cursors: CursorPair = {}): NumberOf[] {
  const unit = unitOf(v);
  if (kind === "op" || !x || x.length < 2) return [{ label: "Value", value: v.re[0], unit }];
  const [i0, i1] = windowSlice(x, cursorWindow(x, cursors));
  const xs = x.slice(i0, i1);
  const cut = (ys: number[]) => ys.slice(i0, i1);
  const { a } = cursors;
  const log = kind === "ac";
  const at = (ys: number[], q: number) => (log ? interp(x.map(Math.log), ys, Math.log(q)) : interp(x, ys, q));
  if (kind === "ac" && isOhmic(v)) {
    const z = magnitude(v);
    return [...raw(impedanceMeasures(xs, cut(z), unit)), ...(a != null ? [{ label: "At cursor A", value: at(z, a), unit }, { label: "Phase at cursor A", value: at(phaseDeg(v), a), unit: "°" }] : [])];
  }
  if (kind === "ac") {
    const [db, ph] = [magDb(v), phaseDeg(v)];
    return [
      ...raw(isLoopGain(v.name) ? loopMeasures(xs, cut(db), cut(ph)) : acMeasures(xs, cut(db))),
      ...(a != null ? [{ label: "Gain at cursor A", value: at(db, a), unit: "dB" }, { label: "Phase at cursor A", value: at(ph, a), unit: "°" }] : []),
    ];
  }
  if (kind === "noise") {
    const n = noiseBand(x, cursors);
    return [
      ...(unit === "V/√Hz" ? [{ label: "RMS over the band", value: n.total(v.re), unit: "V" }] : []),
      { label: a != null && n.read === a ? "Density at cursor A" : `Density at ${eng(n.read, "Hz", 3)}`, value: n.at(v.re, n.read), unit },
    ];
  }
  const ys = cut(v.re);
  const min = ys.reduce((p, q) => Math.min(p, q), Infinity);
  const max = ys.reduce((p, q) => Math.max(p, q), -Infinity);
  let area = 0;
  let sq = 0;
  for (let k = 1; k < ys.length; k++) {
    area += ((ys[k] + ys[k - 1]) / 2) * (xs[k] - xs[k - 1]);
    sq += ((ys[k] ** 2 + ys[k - 1] ** 2) / 2) * (xs[k] - xs[k - 1]);
  }
  const span = xs[xs.length - 1] - xs[0] || 1;
  const swing = [
    { label: "Minimum", value: min, unit },
    { label: "Maximum", value: max, unit },
    { label: "Peak-to-peak", value: max - min, unit },
  ];
  const cursor = a != null ? [{ label: "Value at cursor A", value: at(v.re, a), unit }] : [];
  if (kind === "tran")
    return [{ label: "Average", value: area / span, unit }, ...swing, { label: "RMS", value: Math.sqrt(sq / span), unit }, { label: "Value at the end", value: ys[ys.length - 1], unit }, ...raw(tranMeasures(xs, ys, unit)), ...cursor];
  return [{ label: "Value at the end", value: ys[ys.length - 1], unit }, ...swing, ...cursor];
}

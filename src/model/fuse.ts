import type { PartInstance } from "./types";
import { parseSpice } from "./units";
import { BREAKER_HOLD } from "../parts/library";
import type { SimResult } from "../sim/engine";
import { splitSwept } from "../sim/sweep";

export interface Trip {
  id: string;
  name: string;
  current: number;
  /** the current it may carry: a fuse's rating, a breaker's 1.13 × rating */
  limit: number;
  rating: number;
  /** the state the part goes to */
  state: "blown" | "tripped";
  /** an RCD: `current` is the leakage to earth */
  rcd?: boolean;
}

/**
 * Protection that opens at the live operating point: intact fuses carrying more than their rating,
 * and breakers that are on and carrying more than 1.13 × theirs (a steady current that size would
 * trip them in the end).
 */
export function fusesToBlow(parts: PartInstance[], partI: Record<string, number>): Trip[] {
  const out: Trip[] = [];
  for (const p of parts) {
    const fuse = p.type === "fuse" && p.params.state !== "blown";
    const cb = p.type === "breaker" && p.params.state === "on";
    const rcd = p.type === "rcd" && p.params.state === "on";
    if (!fuse && !cb && !rcd) continue;
    // an RCD's part current is its residual (leakage) current
    const rating = parseSpice(rcd ? p.params.idn : p.params.rating);
    const i = partI[p.id];
    if (i === undefined || !(rating > 0)) continue;
    const limit = cb ? rating * BREAKER_HOLD : rating;
    if (Math.abs(i) > limit) out.push({ id: p.id, name: p.name, current: Math.abs(i), limit, rating, state: fuse ? "blown" : "tripped", rcd });
  }
  return out;
}

/** The toast for parts that just opened. */
export const tripMessage = (t: Trip, eng: (v: number, u: string) => string) =>
  t.rcd
    ? `${t.name} tripped: ${eng(t.current, "A")} leaking to earth (it trips at ${eng(t.rating, "A")})`
    : t.state === "blown" ? `${t.name} blew: ${eng(t.current, "A")} > ${eng(t.rating, "A")} rating` : `${t.name} tripped: ${eng(t.current, "A")} on a ${eng(t.rating, "A")} breaker`;

/** Protection that opened during a transient run, and when. */
export interface TimedTrip {
  id: string;
  name: string;
  t: number;
  state: "blown" | "tripped";
  /** the sweep run it happened in */
  run?: string;
}

/** The fuses, breakers and RCDs that opened in a transient run, soonest first. */
export function tripsIn(r: SimResult | null, spiceNames: Map<string, string> | undefined, parts: PartInstance[]): TimedTrip[] {
  if (!r || r.kind !== "tran" || !r.x || !spiceNames) return [];
  const out: TimedTrip[] = [];
  for (const p of parts) {
    const el = spiceNames.get(p.id);
    if (!el || (p.type !== "fuse" && p.type !== "breaker" && p.type !== "rcd")) continue;
    // each of these holds a latch node that goes from 0 to 1 as it opens
    const latch = `v(${el.toLowerCase()}_tr)`;
    for (const v of r.vectors) {
      const { base, run } = splitSwept(v.name);
      if (base !== latch) continue;
      const k = v.re.findIndex((x) => x >= 0.5);
      if (k >= 0) out.push({ id: p.id, name: p.name, t: r.x.re[k], state: p.type === "fuse" ? "blown" : "tripped", run });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

export const timedTripMessage = (t: TimedTrip, eng: (v: number, u: string) => string) =>
  `${t.name} ${t.state === "blown" ? "blew" : "tripped"} ${eng(t.t, "s")} into this run${t.run ? ` (${t.run})` : ""}.`;

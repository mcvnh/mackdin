/**
 * Where a circuit's power goes: what each part supplies or takes, averaged over a transient run or
 * at the DC operating point, and the efficiency towards the parts chosen as the load.
 */
import type { Circuit, PartInstance } from "../model/types";
import type { NetlistResult } from "../model/netlist";
import type { SimResult } from "./engine";
import { getDef } from "../parts/library";
import { splitSwept } from "./sweep";
import { tranStats, type SwitchLoss, type TranStats } from "./tranStats";

export interface PowerRow {
  id: string;
  name: string;
  /** power the part takes (W): negative when it supplies the circuit */
  p: number;
  /** highest instantaneous power (W), in a transient run */
  peak?: number;
  /** current through it (A): signed at DC, RMS in a transient run. Two-pin parts only at DC */
  i?: number;
  /** voltage from its first pin to its second (V), at DC, for two-pin parts */
  v?: number;
  loss?: SwitchLoss;
}

export interface PowerTable {
  rows: PowerRow[];
  /** W, both positive */
  supplied: number;
  taken: number;
  /** parts whose power isn't known (logic gates have no supply pins) */
  unknown: string[];
  /** a transient run's window */
  stats?: TranStats;
}

/** Parts that show or join, and take no power of their own. */
const passes = (p: PartInstance) => !getDef(p.type).spice || getDef(p.type).category === "Probes & wiring";

/** Parts that are what a circuit is for: ticked as the load to begin with. */
const LOADS = new Set(["lamp", "motor", "wiper_motor", "speaker", "buzzer", "appliance", "led", "rgbled", "seg7"]);
export const isLikelyLoad = (p: PartInstance) => LOADS.has(p.type) || (p.type === "resistor" && /^r_?l(oad)?\d*$/i.test(p.name));

/** The runs of a sweep, or none. */
export const runsOf = (r: SimResult) => [...new Set(r.vectors.map((v) => splitSwept(v.name).run).filter((x): x is string => !!x))];

/** One run of a sweep, as a result of its own. */
export const oneRun = (r: SimResult, run: string): SimResult => ({
  ...r,
  vectors: r.vectors.filter((v) => splitSwept(v.name).run === run).map((v) => ({ ...v, name: splitSwept(v.name).base })),
});

export function powerTable(r: SimResult, nl: NetlistResult, c: Circuit, win?: { a?: number; b?: number }): PowerTable | null {
  const parts = c.parts.filter((p) => !passes(p) && nl.spiceNames.has(p.id));
  const rows: PowerRow[] = [];
  let stats: TranStats | undefined;
  if (r.kind === "tran") {
    stats = tranStats(r, nl, c, win) ?? undefined;
    if (!stats) return null;
    for (const p of parts) {
      const s = stats.parts.get(p.id);
      if (s?.pNet !== undefined) rows.push({ id: p.id, name: p.name, p: s.pNet, peak: s.pPeak, i: s.iRms, loss: s.loss });
    }
  } else if (r.kind === "op") {
    const at = new Map(r.vectors.map((v) => [v.name, v.re[0]]));
    const volt = (n: string) => (n === "0" ? 0 : at.get(`v(${n.toLowerCase()})`));
    for (const p of parts) {
      const nets = nl.nets.pinNets.get(p.id)!;
      const vs = nets.map(volt);
      const pins = nl.pinVectors.get(p.id)?.map((v) => (v ? at.get(v) : 0));
      const own = at.get(nl.currents.get(p.id) ?? "");
      const i = nets.length === 2 ? (pins?.[0] ?? own) : undefined;
      if (vs.some((v) => v === undefined)) continue;
      if (i !== undefined) rows.push({ id: p.id, name: p.name, v: vs[0]! - vs[1]!, i, p: (vs[0]! - vs[1]!) * i });
      else if (pins?.every((x) => x !== undefined)) rows.push({ id: p.id, name: p.name, p: vs.reduce<number>((s, v, k) => s + v! * pins[k]!, 0) });
    }
  } else return null;
  const known = new Set(rows.map((q) => q.id));
  const sum = (f: (p: number) => number) => rows.reduce((s, q) => s + Math.max(0, f(q.p)), 0);
  // what supplies the circuit first, then the biggest users
  rows.sort((a, b) => Number(a.p >= 0) - Number(b.p >= 0) || Math.abs(b.p) - Math.abs(a.p));
  return { rows, supplied: sum((p) => -p), taken: sum((p) => p), unknown: parts.filter((p) => !known.has(p.id)).map((p) => p.name), ...(stats ? { stats } : {}) };
}

/** Power into the load over the power supplied, 0 to 1; null without a load or a supply. */
export function efficiency(t: PowerTable, loads: ReadonlySet<string>): number | null {
  const out = t.rows.reduce((s, q) => s + (loads.has(q.id) ? Math.max(0, q.p) : 0), 0);
  return t.supplied > 0 && out > 0 ? out / t.supplied : null;
}

export function powerCSV(t: PowerTable): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const cell = (v: number | undefined) => (v === undefined ? "" : String(v));
  const tran = !!t.stats;
  const head = tran ? "part,average power (W),peak power (W),RMS current (A),conduction loss (W),switching loss (W),gate or base drive (W)" : "part,voltage (V),current (A),power (W)";
  const lines = t.rows.map((q) => (tran ? [esc(q.name), q.p, cell(q.peak), cell(q.i), cell(q.loss?.on), cell(q.loss?.switching), cell(q.loss?.drive)] : [esc(q.name), cell(q.v), cell(q.i), q.p]).join(","));
  return [head, ...lines].join("\n");
}

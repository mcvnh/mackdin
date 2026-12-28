/** What every part takes in the last simulation: the transient run once settled, else the operating point. */
import { useMemo } from "react";
import type { PartStress } from "../model/kicad";
import { extractNets } from "../model/nets";
import { dissipation, overloads, partVoltage, type Overload } from "../model/power";
import type { Circuit } from "../model/types";
import { useStore } from "../store/store";
import { tranOverloads, type TranStats } from "./tranStats";
import { useTranStats } from "./useTranStats";

export interface Stress {
  parts: Map<string, PartStress>;
  /** parts over a limit of their own */
  over: Map<string, Overload>;
  /** where it comes from, for a sentence; null when nothing has been simulated */
  from: string | null;
}

type LiveOp = { nodeV: Record<string, number>; partI: Record<string, number>; pinI?: Record<string, number[]> };

/** The + pin of a bridge rectifier, among ~1, ~2, + and −. */
const BRIDGE_PLUS = 2;

export function stressOf(circuit: Circuit, tran: TranStats | null, liveOp: LiveOp | null): Stress {
  const parts = new Map<string, PartStress>();
  const bridges = new Set(circuit.parts.filter((p) => p.type === "bridge").map((p) => p.id));
  if (tran) {
    for (const [id, st] of tran.parts) parts.set(id, { pAvg: st.pAvg, iRms: st.iRms, vMax: Math.max(Math.abs(st.vMax ?? 0), Math.abs(st.vMin ?? 0)), ...(st.pins ? { pins: st.pins.map((p) => p.rms) } : {}), ...(bridges.has(id) ? { iOut: st.pins?.[BRIDGE_PLUS].avg } : {}) });
  } else if (liveOp) {
    const nets = extractNets(circuit);
    for (const p of circuit.parts) {
      const pins = nets.pinNets.get(p.id);
      const v = partVoltage(pins, liveOp.nodeV);
      const i = liveOp.partI[p.id];
      const each = liveOp.pinI?.[p.id];
      parts.set(p.id, { pAvg: dissipation(pins, liveOp.nodeV, i, each), iRms: i === undefined ? undefined : Math.abs(i), vMax: v === undefined ? undefined : Math.abs(v), ...(each ? { pins: each.map(Math.abs) } : {}), ...(each && bridges.has(p.id) ? { iOut: Math.abs(each[BRIDGE_PLUS]) } : {}) });
    }
  }
  return {
    parts,
    over: tran ? tranOverloads(circuit, tran) : overloads(circuit, liveOp),
    from: tran ? (tran.basis === "running" ? "the running simulation" : "the transient run") : liveOp ? "the live operating point" : null,
  };
}

export function useStress(): Stress {
  const circuit = useStore((s) => s.circuit);
  const tran = useTranStats();
  const liveOp = useStore((s) => (s.live ? s.liveOp : null));
  return useMemo(() => stressOf(circuit, tran, liveOp), [circuit, tran, liveOp]);
}

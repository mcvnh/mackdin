/** The store hooks for transient part statistics and the overloads they reveal. */
import { useMemo } from "react";
import { useStore } from "../store/store";
import { tranOverloads, tranStats, type TranStats } from "./tranStats";
import type { Overload } from "../model/power";

/** Part statistics for the current transient result (null for other analyses). */
export function useTranStats(): TranStats | null {
  const r = useStore((s) => s.result);
  const nl = useStore((s) => s.resultNetlist);
  const circuit = useStore((s) => s.circuit);
  const cursors = useStore((s) => s.plotCursors);
  return useMemo(() => (r && nl && r.kind === "tran" ? tranStats(r, nl, circuit, cursors) : null), [r, nl, circuit, cursors]);
}

/** Parts over their rating during the current transient run. */
export function useTranOverloads(): Map<string, Overload> {
  const s = useTranStats();
  const circuit = useStore((st) => st.circuit);
  return useMemo(() => tranOverloads(circuit, s), [circuit, s]);
}

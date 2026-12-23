/** The store hooks for transient part statistics and the overloads they reveal. */
import { useMemo } from "react";
import { useStore } from "../store/store";
import { runningOn } from "./liveMode";
import { useRunning } from "./running";
import { tranOverloads, tranStats, type TranStats } from "./tranStats";
import type { Overload } from "../model/power";

/** Part statistics for the current transient result, or over the last stretch of a running simulation (null for other analyses). */
export function useTranStats(): TranStats | null {
  const r = useStore((s) => s.result);
  const nl = useStore((s) => s.resultNetlist);
  const circuit = useStore((s) => s.circuit);
  const cursors = useStore((s) => s.plotCursors);
  const running = useStore(runningOn);
  const stats = useRunning((s) => s.stats);
  const ran = useMemo(() => (running ? null : r && nl && r.kind === "tran" ? tranStats(r, nl, circuit, cursors) : null), [running, r, nl, circuit, cursors]);
  return running ? stats : ran;
}

/** Parts over their rating during the current transient run. */
export function useTranOverloads(): Map<string, Overload> {
  const s = useTranStats();
  const circuit = useStore((st) => st.circuit);
  return useMemo(() => tranOverloads(circuit, s), [circuit, s]);
}

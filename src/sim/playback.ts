/** Transient playback on the schematic: the store hook (the values come from snapshot.ts). */
import { useMemo } from "react";
import { useStore, type LiveOp } from "../store/store";
import { showsRunning } from "./liveMode";
import { useRunning } from "./running";
import { snapshotAt } from "./snapshot";

/**
 * The values of a moment in time to show: of the playback, or of a running simulation (averaged over a
 * quarter of a second, so they can be read). Null when the schematic shows the operating point as usual.
 */
export function usePlayback(): { op: LiveOp; t: number } | null {
  const running = useStore(showsRunning);
  const calm = useRunning((s) => s.calm);
  const played = usePlayed();
  return useMemo(() => (running ? calm && { op: calm, t: useRunning.getState().t } : played), [running, calm, played]);
}

function usePlayed(): { op: LiveOp; t: number } | null {
  const t = useStore((s) => s.playT);
  const r = useStore((s) => s.result);
  const nl = useStore((s) => s.resultNetlist);
  const circuit = useStore((s) => s.circuit);
  return useMemo(() => (t === null || !r || r.kind !== "tran" || !nl || !r.x ? null : { op: snapshotAt(r, nl, circuit, t), t }), [t, r, nl, circuit]);
}

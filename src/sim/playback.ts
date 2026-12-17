/** Transient playback on the schematic: the store hook (the values come from snapshot.ts). */
import { useMemo } from "react";
import { useStore, type LiveOp } from "../store/store";
import { snapshotAt } from "./snapshot";

/** The playback snapshot to draw, or null when the schematic shows live values as usual. */
export function usePlayback(): { op: LiveOp; t: number } | null {
  const t = useStore((s) => s.playT);
  const r = useStore((s) => s.result);
  const nl = useStore((s) => s.resultNetlist);
  const circuit = useStore((s) => s.circuit);
  return useMemo(() => (t === null || !r || r.kind !== "tran" || !nl || !r.x ? null : { op: snapshotAt(r, nl, circuit, t), t }), [t, r, nl, circuit]);
}

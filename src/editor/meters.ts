import { useMemo } from "react";
import { useStore } from "../store/store";
import { METER_TYPES, meterReadings, type MeterReading } from "../model/measure";
import type { Circuit } from "../model/types";
import { runningOn } from "../sim/liveMode";
import { useRunning } from "../sim/running";

/**
 * What each meter on the schematic reads: from the transient run when there is one (at the
 * playback moment while playing back, else over its last cycles), otherwise from live simulation. In a
 * running simulation, over its latest cycles.
 */
export function useMeterReadings(circuit: Circuit, pinNets: Map<string, string[]>): Map<string, MeterReading> {
  const result = useStore((s) => s.result);
  const nl = useStore((s) => s.resultNetlist);
  const liveOp = useStore((s) => s.liveOp);
  const live = useStore((s) => s.live);
  const t = useStore((s) => s.playT);
  const hasMeters = circuit.parts.some((p) => METER_TYPES.has(p.type));
  const running = useStore(runningOn);
  const recent = useRunning((s) => s.readings);
  return useMemo(() => {
    if (!hasMeters) return new Map();
    if (running) return recent;
    if (result?.ok && result.kind === "tran" && nl) return meterReadings({ kind: "tran", r: result, nl, circuit, t });
    if (live && liveOp?.ok) return meterReadings({ kind: "live", op: liveOp, circuit, pinNets });
    return new Map();
  }, [hasMeters, running, recent, result, nl, circuit, t, live, liveOp, pinNets]);
}

/** Steady: live values are the DC operating point. Running: the circuit runs on in time, as on a bench. */
import type { Store } from "../store/store";

export type LiveMode = "steady" | "running";

/**
 * True while the schematic shows a running simulation. A custom netlist has no parts to show values on,
 * and a lesson's tasks are judged by steady values.
 */
export const runningOn = (s: Pick<Store, "live" | "liveMode" | "netlistMode" | "lesson">) => s.live && s.liveMode === "running" && s.netlistMode !== "custom" && !s.lesson;

/** True while the schematic draws the running simulation: playing back a run shows that run instead. */
export const showsRunning = (s: Pick<Store, "live" | "liveMode" | "netlistMode" | "lesson" | "playT">) => runningOn(s) && s.playT === null;

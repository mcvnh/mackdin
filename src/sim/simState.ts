/** How a run that can't start, or fails, is shown: an error, or a hint while the circuit is still being drawn. */
import type { NetlistResult } from "../model/netlist";

/**
 * Netlist errors that only mean "still drawing" (nothing placed yet, or no ground yet) are shown
 * as a hint, not as a red error; anything else is a real error.
 */
export const isSetupError = (e: string) => /^(The circuit is empty|No ground)/.test(e);
export function setupState(errors: string[]) {
  return errors.every(isSetupError)
    ? { status: "idle" as const, simError: null, simHint: errors.join("\n") }
    : { status: "error" as const, simError: errors.join("\n"), simHint: null };
}

/**
 * A failed live run on a circuit that still has loose pins: the solver's own message ("timestep too
 * small", "singular matrix") is about the unfinished wiring, so say that instead, as a hint.
 */
export function wiringHint(nl: NetlistResult | null) {
  const loose = nl?.warnings.filter((w) => /isn't connected/.test(w)) ?? [];
  if (!loose.length) return null;
  const list = loose.slice(0, 3).map((w) => w.replace(/ \(net [^)]*\)/, "").replace(/\.$/, ""));
  return {
    status: "idle" as const,
    simError: null,
    simHint: `Finish wiring: ${loose.length} unconnected pin${loose.length === 1 ? "" : "s"} (${list.join("; ")}${loose.length > 3 ? "; …" : ""}). Results appear once everything is connected.`,
  };
}

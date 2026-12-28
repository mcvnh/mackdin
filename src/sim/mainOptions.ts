import type { NetlistOptions } from "../model/netlist";
import { noiseOf, type Circuit, type PartInstance } from "../model/types";
import { getDef, isUserType } from "../parts/library";

/** Parts whose power can only be worked out from the current at each of their pins. */
const needsPinCurrents = (p: PartInstance) => {
  if (isUserType(p.type)) return true;
  const def = getDef(p.type);
  // gates have no supply pins, so their pins' power says nothing
  if (def.category === "Logic" || def.category === "Probes & wiring") return false;
  return def.pins.length > 2 || !def.current;
};

/**
 * Options for the main run. A transient or operating point run measures the pins of the parts whose
 * power needs it: to check it against the package, and for the power table.
 */
export function mainOptions(c: Circuit): NetlistOptions {
  const kind = c.analysis.kind;
  const noise = noiseOf(c);
  return kind === "tran" || kind === "op" ? { analysis: "main", saveCurrents: true, pinCurrents: needsPinCurrents } : { analysis: "main", saveCurrents: true, acCurrents: true, ...(noise.on && kind === "ac" ? { noise } : {}) };
}

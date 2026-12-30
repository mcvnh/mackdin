import { generateNetlist, type NetlistResult } from "../model/netlist";
import { noiseOf, type Circuit } from "../model/types";

/** The netlist the Netlist tab shows for the drawing, with its analysis. */
export function drawnNetlist(c: Circuit): NetlistResult {
  const noise = noiseOf(c);
  return generateNetlist(c, { analysis: "main", saveCurrents: true, ...(noise.on ? { noise } : {}) });
}

/** What a custom run simulates: the user's own text, or the drawing's until they change it. */
export const customText = (c: Circuit): string => c.netlist ?? drawnNetlist(c).text;

/**
 * What an engineer reads off a transistor at its operating point: terminal currents, junction
 * voltages and the region it is in (the question a switch design turns on: is it saturated?).
 */
import { liveEng } from "./units";

export type Region = "cut-off" | "active" | "saturated" | "on (triode)" | "on (saturation)" | "off";

export interface TransistorState {
  rows: [string, string][];
  region: Region;
}

const BJT = new Set(["npn", "pnp"]);
const MOS = new Set(["nmos", "pmos"]);

export const hasTransistorState = (type: string) => BJT.has(type) || MOS.has(type);

/**
 * From the pin voltages (in pin order: C B E, or D G S) and the currents INTO each pin.
 * A PNP or PMOS is read with its signs flipped, so its numbers read like an NPN's / NMOS's.
 */
export function transistorState(type: string, v: number[], pinI: number[]): TransistorState | null {
  if (v.length < 3 || pinI.length < 3 || [...v, ...pinI].some((x) => !Number.isFinite(x))) return null;
  const s = type === "pnp" || type === "pmos" ? -1 : 1;
  if (BJT.has(type)) {
    const [ic, ib, ie] = [s * pinI[0], s * pinI[1], -s * pinI[2]];
    const vbe = s * (v[1] - v[2]);
    const vce = s * (v[0] - v[2]);
    const region: Region = ic < 1e-6 || vbe < 0.4 ? "cut-off" : vce < 0.3 ? "saturated" : "active";
    const rows: [string, string][] = [
      ["Ic", liveEng(ic, "A", 4)],
      ["Ib", liveEng(ib, "A", 4)],
      ["Ie", liveEng(ie, "A", 4)],
      ["Vbe", liveEng(vbe, "V", 4)],
      ["Vce", liveEng(vce, "V", 4)],
    ];
    // in saturation β is forced by the base drive: show it, it says how hard the switch is driven
    if (ib > 1e-9 && ic > 1e-9) rows.push([region === "saturated" ? "β (forced)" : "β", (ic / ib).toPrecision(3)]);
    return { rows, region };
  }
  if (MOS.has(type)) {
    const id = s * pinI[0];
    const vgs = s * (v[1] - v[2]);
    const vds = s * (v[0] - v[2]);
    // the threshold isn't known here (it is in the model): read it from the current that flows
    const region: Region = Math.abs(id) < 1e-6 ? "off" : vds < 0.5 * Math.max(0.1, vgs - 1) ? "on (triode)" : "on (saturation)";
    const rows: [string, string][] = [
      ["Id", liveEng(id, "A", 4)],
      ["Vgs", liveEng(vgs, "V", 4)],
      ["Vds", liveEng(vds, "V", 4)],
    ];
    if (Math.abs(id) > 1e-6 && vds > 0) rows.push(["Rds", `${(vds / id).toPrecision(3)} Ω`]);
    return { rows, region };
  }
  return null;
}

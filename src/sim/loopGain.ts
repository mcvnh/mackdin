/**
 * Loop gain from a loop probe: a 0 V source put in a feedback loop's wire, where it changes nothing.
 * After an AC run, two more runs drive the loop there, once with a voltage in the wire and once with
 * a current into it, and Tian's formula combines them into the loop gain T. Nothing is cut, so the
 * operating point and the loading on both sides stay as they are, and the probe works anywhere in
 * the loop, facing either way (Tian et al., "Striving for small-signal stability", 2001).
 *
 * T's sign follows the usual convention: negative feedback gives a positive T at DC, so its phase
 * starts at 0° and the loop is on the edge of oscillating where it reaches −180° at 0 dB.
 */
import type { NetlistResult } from "../model/netlist";
import type { SimResult, Vector } from "./engine";

/** Every AC stimulus in the deck off: only the probe may drive the loop. */
const QUIET = /^([VI]\S*\s.*?)\sAC(?:\s+(?:\{[^}]*\}|[-+.\d]\S*)){0,2}(?=\s|$)/gim;

/** The deck that drives the loop at this probe, with a voltage in series or a current into it. */
export function loopDeck(text: string, probe: string, drive: "v" | "i"): string {
  const esc = probe.replace(/[^\w]/g, "\\$&");
  return text
    .replace(QUIET, "$1")
    .replace(new RegExp(`^(${drive === "v" ? esc : `I${esc}_i`}\\s.*)$`, "im"), "$1 AC 1");
}

/** T from the two runs: V(a) and the current through the probe, driven by a voltage (1) and by a current (2). */
export function tianLoopGain(v1: Vector, i1: Vector, v2: Vector, i2: Vector): { re: number[]; im: number[] } {
  const re: number[] = [];
  const im: number[] = [];
  for (let k = 0; k < v1.re.length; k++) {
    const at = (v: Vector): [number, number] => [v.re[k], v.im?.[k] ?? 0];
    const mul = ([a, b]: [number, number], [c, d]: [number, number]): [number, number] => [a * c - b * d, a * d + b * c];
    const [a, b, c, d] = [at(v1), at(i1), at(v2), at(i2)];
    const [p, q] = [mul(b, c), mul(a, d)];
    // D = 2(i1·v2 − v1·i2) + v1 + i2, and T = D / (1 − D)
    const D: [number, number] = [2 * (p[0] - q[0]) + a[0] + d[0], 2 * (p[1] - q[1]) + a[1] + d[1]];
    const [x, y] = [1 - D[0], -D[1]];
    const n = x * x + y * y || 1e-300;
    re.push((D[0] * x + D[1] * y) / n);
    im.push((D[1] * x - D[0] * y) / n);
  }
  return { re, im };
}

/** Is this result vector a loop gain (rather than a voltage or a current)? */
export const isLoopGain = (name: string) => /^loop\(/.test(name);

/** Add each loop probe's loop gain to an AC run's result. A run that fails becomes a warning. */
export async function withLoopGains(r: SimResult, nl: Pick<NetlistResult, "text" | "loops">, run: (text: string) => Promise<SimResult>): Promise<SimResult> {
  if (!r.ok || r.kind !== "ac" || !nl.loops.length) return r;
  const vectors: Vector[] = [];
  const warnings = [...r.warnings];
  let ms = r.ms;
  for (const l of nl.loops) {
    const byV = await run(loopDeck(nl.text, l.element, "v"));
    const byI = byV.ok ? await run(loopDeck(nl.text, l.element, "i")) : byV;
    ms += byV.ms + (byI === byV ? 0 : byI.ms);
    const read = (q: SimResult, name: string) => q.vectors.find((v) => v.name === name);
    const [v1, i1, v2, i2] = [read(byV, l.node), read(byV, l.current), read(byI, l.node), read(byI, l.current)];
    if (!v1 || !i1 || !v2 || !i2 || v1.re.length !== r.points || v2.re.length !== r.points) {
      warnings.push(`${l.name}'s loop gain couldn't be worked out${byI.ok ? "" : `: ${byI.errors[0] ?? "the run failed"}`}.`);
      continue;
    }
    vectors.push({ name: l.vector, type: "loop", ...tianLoopGain(v1, i1, v2, i2) });
  }
  return { ...r, vectors: [...vectors, ...r.vectors], warnings, ms };
}

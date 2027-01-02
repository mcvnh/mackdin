import { useMemo } from "react";
import type { SimResult } from "../sim/engine";
import type { Circuit } from "../model/types";
import { eng } from "../model/units";
import { harmonicsOf, MAX_HARMONIC, sourcePeriods } from "./harmonics";
import { unitOf } from "./data";

/** The harmonics shown one by one. THD counts them all. */
const SHOWN = 10;

// under a thousandth of a percent is the solver's own noise
const percent = (v: number) => (v < 1e-5 ? "<0.001 %" : `${v >= 0.1 ? (100 * v).toFixed(1) : (100 * v).toPrecision(2)} %`);
const decibels = (v: number) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} dB` : "−∞ dB");

/** Under the spectrum: each plotted signal's fundamental, THD and harmonics. */
export function HarmonicsTable({ r, names, label, color, circuit }: { r: SimResult; names: string[]; label(n: string): string; color(n: string): string; circuit: Circuit }) {
  const key = names.slice(0, 4).join("\n");
  // by value: moving a part makes a new circuit, and nothing here to work out again
  const periods = sourcePeriods(circuit).join(" ");
  const rows = useMemo(() => {
    const x = r.x?.re ?? [];
    const of = periods.split(" ").filter(Boolean).map(Number);
    return key.split("\n").flatMap((name) => {
      const v = r.vectors.find((q) => q.name === name);
      return v ? [{ name, unit: unitOf(v), h: harmonicsOf(x, v.re, of) }] : [];
    });
  }, [r, key, periods]);
  const read = rows.flatMap(({ h }) => ("why" in h ? [] : [h]));
  const order = Array.from({ length: SHOWN - 1 }, (_, k) => k + 2);
  return (
    <div className="corner-wrap harmonics">
      <table className="corner-table" aria-label="Harmonics and distortion">
        <thead>
          <tr>
            <th title="Read from the last whole cycles of the run">Signal</th>
            <th>Fundamental</th>
            <th>Amplitude (peak)</th>
            <th>DC</th>
            <th title={`Total harmonic distortion: harmonics 2 to ${MAX_HARMONIC} together, beside the fundamental`}>THD</th>
            {order.map((k) => (
              <th key={k} title={`Harmonic ${k}, beside the fundamental`}>
                H{k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, unit, h }) => (
            <tr key={name}>
              <th scope="row" style={{ color: color(name) }}>
                {label(name)}
              </th>
              {"why" in h ? (
                <td colSpan={4 + order.length} className="muted">
                  No harmonics: {h.why}
                </td>
              ) : (
                <>
                  <td className="mono">{eng(h.f0, "Hz", 4)}</td>
                  <td className="mono">{eng(h.amp[0], unit, 4)}</td>
                  <td className="mono">{eng(Math.abs(h.dc) < 1e-6 * h.amp[0] ? 0 : h.dc, unit, 3)}</td>
                  <td className="mono" title={decibels(h.thd)}>
                    <strong>{percent(h.thd)}</strong>
                  </td>
                  {order.map((k) => {
                    const a = h.amp[k - 1];
                    return (
                      <td key={k} className="mono" title={a === undefined ? undefined : `${eng(a, unit, 3)} at ${eng(k * h.f0, "Hz", 4)}, ${decibels(a / h.amp[0])}`}>
                        {a === undefined ? "—" : percent(a / h.amp[0])}
                      </td>
                    );
                  })}
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {read.some((h) => !h.settled) && <p className="muted small">Still settling: one cycle differs from the one before. Make the run longer.</p>}
      {read.some((h) => h.coarse) && <p className="muted small">Few points in each cycle: for small harmonics, make Max step smaller.</p>}
    </div>
  );
}

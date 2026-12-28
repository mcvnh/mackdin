import { useMemo, useState } from "react";
import { useStore } from "../store/store";
import type { SimResult } from "../sim/engine";
import { oneRun, runsOf } from "../sim/powerTable";
import { noiseSummary, quietParts } from "../sim/noise";
import { eng } from "../model/units";

/** Totals of a noise run over its band (or between the cursors), and each part's share. */
export function NoiseView({ r }: { r: SimResult }) {
  const nl = useStore((s) => s.resultNetlist);
  const circuit = useStore((s) => s.circuit);
  const cursors = useStore((s) => s.plotCursors);
  const select = useStore((s) => s.select);
  const selection = useStore((s) => s.selParts);
  const runs = useMemo(() => runsOf(r), [r]);
  const [picked, setPicked] = useState("");
  const run = runs.includes(picked) ? picked : runs[0];
  const s = useMemo(() => noiseSummary(run ? oneRun(r, run) : r, circuit, cursors), [r, run, circuit, cursors]);
  const setup = nl?.noise;
  if (!s || !setup) return null;
  const quiet = quietParts(circuit);
  const at = eng(s.at, "Hz", 3);
  return (
    <div className="noise-view" aria-label="Noise">
      <div className="power-sum">
        <span title="The square root of the area under the squared density">
          <span className="muted">Output noise at {setup.out}</span> <b>{eng(s.rms, "V", 4)} RMS</b>
        </span>
        <span title="6.6 × RMS: Gaussian noise is outside it 0.1 % of the time">
          <span className="muted">Peak to peak</span> <b>{eng(6.6 * s.rms, "V", 3)}</b>
        </span>
        <span>
          <span className="muted">At {at}</span> <b>{eng(s.outAt, "V/√Hz", 3)}</b>
        </span>
        {s.inAt !== null && !s.cutOff && (
          <span title={`The noise ${setup.source} would have to make to give the same output`}>
            <span className="muted">Referred to {setup.source}</span> <b>{eng(s.inAt, setup.current ? "A/√Hz" : "V/√Hz", 3)}</b>
          </span>
        )}
        <span className="muted small">
          {eng(s.band[0], "Hz", 3)} to {eng(s.band[1], "Hz", 3)}
          {s.gated ? ", between the cursors" : ""}
        </span>
        {runs.length > 0 && (
          <select className="input small" aria-label="Sweep run" value={run} onChange={(e) => setPicked(e.target.value)}>
            {runs.map((q) => (
              <option key={q}>{q}</option>
            ))}
          </select>
        )}
      </div>
      {s.cutOff && (
        <p className="small warn">
          {setup.source} doesn't reach {setup.out} at {at}, so noise can't be referred to it. Choose the source at the circuit's input in the Simulation panel.
        </p>
      )}
      {quiet.length > 0 && (
        <p className="muted small">
          {quiet.slice(0, 6).join(", ")}
          {quiet.length > 6 ? "…" : ""}: modelled without noise of {quiet.length === 1 ? "its" : "their"} own, which a real part has. For an op-amp, use an op-amp IC to include it.
        </p>
      )}
      <table className="op-table power-table" aria-label="Noise by part">
        <thead>
          <tr>
            <th>Part</th>
            <th>RMS</th>
            <th>At {at}</th>
            <th title="Of the noise power: noise adds up as squares">Share</th>
          </tr>
        </thead>
        <tbody>
          {s.parts.map((p) => (
            <tr key={p.id} title={p.id ? undefined : "Noise of elements that belong to no part on the board, such as your own SPICE lines"} className={selection.includes(p.id) ? "on" : ""} onClick={() => p.id && select([p.id], [])}>
              <td>{p.name}</td>
              <td>{eng(p.rms, "V", 3)}</td>
              <td>{eng(p.at, "V/√Hz", 3)}</td>
              <td>{p.share >= 0.001 ? `${(100 * p.share).toFixed(1)} %` : "< 0.1 %"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

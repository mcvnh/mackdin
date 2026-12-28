import { useMemo, useState } from "react";
import { useStore } from "../store/store";
import type { SimResult } from "../sim/engine";
import { efficiency, isLikelyLoad, oneRun, powerCSV, powerTable, runsOf } from "../sim/powerTable";
import { windowText } from "../sim/tranStats";
import { eng } from "../model/units";
import { download } from "./data";

/** The parts ticked as the load, kept while the board's parts are the same ones. */
const chosen = new Map<string, boolean>();

const W = (v: number) => eng(v, "W", 3);
const percent = (v: number) => `${(100 * v).toFixed(1)} %`;

/** What each part supplies or takes, and the efficiency towards the parts ticked as the load. */
export function PowerView({ r }: { r: SimResult }) {
  const nl = useStore((s) => s.resultNetlist);
  const circuit = useStore((s) => s.circuit);
  const cursors = useStore((s) => s.plotCursors);
  const select = useStore((s) => s.select);
  const selection = useStore((s) => s.selParts);
  const [, redraw] = useState(0);
  const runs = useMemo(() => runsOf(r), [r]);
  const [picked, setPicked] = useState("");
  const run = runs.includes(picked) ? picked : runs[0];
  const t = useMemo(() => (nl ? powerTable(run ? oneRun(r, run) : r, nl, circuit, cursors) : null), [r, run, nl, circuit, cursors]);
  if (!t || !t.rows.length) return r.kind === "tran" ? <p className="muted pad">No part's power is known in this run.</p> : null;

  const tran = !!t.stats;
  const isLoad = (id: string) => {
    const p = circuit.parts.find((q) => q.id === id);
    return !!p && (chosen.get(id) ?? isLikelyLoad(p));
  };
  const loads = new Set(t.rows.filter((q) => q.p > 0 && isLoad(q.id)).map((q) => q.id));
  const eff = efficiency(t, loads);
  const gap = t.supplied - t.taken;
  const split = t.rows.some((q) => q.loss);
  const why = [t.unknown.length ? `not measured: ${t.unknown.join(", ")}` : "", tran ? "energy still being stored in coils and capacitors" : ""].filter(Boolean).join("; ");

  return (
    <div className="power-view">
      <div className="power-sum">
        <span>
          <span className="muted">Supplied</span> <b>{W(t.supplied)}</b>
        </span>
        <span>
          <span className="muted">Taken</span> <b>{W(t.taken)}</b>
        </span>
        <span title="Power in the parts ticked as the load, over the power supplied">
          <span className="muted">Efficiency</span> <b>{eff === null ? "—" : percent(eff)}</b>
          {eff === null && <span className="muted"> tick your load</span>}
        </span>
        {t.stats && <span className="muted small">Average {windowText(t.stats)}</span>}
        {runs.length > 0 && (
          <select className="input small" aria-label="Sweep run" value={run} onChange={(e) => setPicked(e.target.value)}>
            {runs.map((q) => (
              <option key={q}>{q}</option>
            ))}
          </select>
        )}
        <button className="btn small" onClick={() => download("power.csv", powerCSV(t), "text/csv")}>
          Export power CSV
        </button>
      </div>
      <table className="op-table power-table" aria-label="Power of each part">
        <thead>
          <tr>
            <th>Part</th>
            {!tran && <th>Voltage</th>}
            <th>{tran ? "RMS current" : "Current"}</th>
            <th>{tran ? "Average power" : "Power"}</th>
            {tran && <th>Peak power</th>}
            {split && <th>Where a switch loses it</th>}
            <th>Load</th>
          </tr>
        </thead>
        <tbody>
          {t.rows.map((q) => (
            <tr key={q.id} className={selection.includes(q.id) ? "on" : ""}>
              <td>
                <button className="link" title="Show it on the board" onClick={() => select([q.id], [], false, { single: true })}>
                  {q.name}
                </button>
              </td>
              {!tran && <td className="num">{q.v === undefined ? "—" : eng(q.v, "V", 4)}</td>}
              <td className="num">{q.i === undefined ? "—" : eng(q.i, "A", 4)}</td>
              <td className="num">{q.p < 0 ? `supplies ${W(-q.p)}` : W(q.p)}</td>
              {tran && <td className="num">{q.peak === undefined ? "—" : W(q.peak)}</td>}
              {split && <td>{q.loss ? `conducting ${W(q.loss.on)} · switching ${W(q.loss.switching)} · ${/^q/i.test(q.name) ? "base" : "gate"} ${W(q.loss.drive)}` : ""}</td>}
              <td>
                {q.p > 0 && (
                  <input
                    type="checkbox"
                    aria-label={`${q.name} is the load`}
                    checked={loads.has(q.id)}
                    onChange={(e) => {
                      chosen.set(q.id, e.target.checked);
                      redraw((n) => n + 1);
                    }}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {Math.abs(gap) > 0.02 * t.supplied && why && (
        <p className="muted small">
          {W(Math.abs(gap))} {gap > 0 ? "more is supplied than taken" : "more is taken than supplied"} ({why}).
        </p>
      )}
    </div>
  );
}

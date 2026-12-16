import { useEffect, useState } from "react";
import { useStore, type FlowMode } from "../store/store";
import { runMain, lastRunWasSlow } from "../sim/runner";
import { SWEEPABLE } from "../model/netlist";
import type { AnalysisConfig, AnalysisKind } from "../model/types";
import { parseSpice } from "../model/units";

const KINDS: { kind: AnalysisKind; label: string; hint: string }[] = [
  { kind: "op", label: "DC op", hint: "Node voltages and branch currents at DC" },
  { kind: "dc", label: "DC sweep", hint: "Sweep a source and plot the response" },
  { kind: "ac", label: "AC", hint: "Small-signal frequency response (Bode)" },
  { kind: "tran", label: "Transient", hint: "Waveforms over time" },
];

function Field({ label, value, onCommit, unit, numeric = true }: { label: string; value: string; onCommit(v: string): void; unit?: string; numeric?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const bad = numeric && Number.isNaN(parseSpice(v));
  return (
    <label className="afield">
      <span>{label}</span>
      <div className={`field${bad ? " bad" : ""}`}>
        <input
          className="input"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onBlur={() => v !== value && onCommit(v)}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          spellCheck={false}
        />
        {unit && <span className="unit">{unit}</span>}
      </div>
    </label>
  );
}

export function AnalysisPanel() {
  const a = useStore((s) => s.circuit.analysis);
  const parts = useStore((s) => s.circuit.parts);
  const commit = useStore((s) => s.commit);
  const live = useStore((s) => s.live);
  const set = useStore((s) => s.set);
  const status = useStore((s) => s.status);
  const custom = useStore((s) => s.netlistMode === "custom");
  const upd = (fn: (d: AnalysisConfig) => void) =>
    commit((d) => {
      fn(d.analysis);
    });
  const sources = parts.filter((p) => SWEEPABLE.has(p.type));

  return (
    <section className="analysis" aria-label="Simulation">
      <div className="analysis-head">
        <h2 className="panel-title">Simulation</h2>
        <label className="switch-toggle" title="Re-run the simulation on every edit (Shift+L)">
          <input type="checkbox" checked={live} onChange={(e) => set({ live: e.target.checked })} />
          <span>Live</span>
        </label>
      </div>
      {live && !custom && <FlowPicker />}
      {custom && <p className="note">Running the custom netlist. Switch the Netlist tab back to “From schematic” to use these settings.</p>}
      <div className="seg kinds" role="tablist" aria-label="Analysis type">
        {KINDS.map((k) => (
          <button
            key={k.kind}
            role="tab"
            aria-selected={a.kind === k.kind}
            className={a.kind === k.kind ? "on" : ""}
            title={k.hint}
            onClick={() =>
              upd((d) => {
                d.kind = k.kind;
              })
            }
          >
            {k.label}
          </button>
        ))}
      </div>
      <div className="afields">
        {a.kind === "tran" && (
          <>
            <Field label="Stop time" unit="s" value={a.tran.stop} onCommit={(v) => upd((d) => void (d.tran.stop = v))} />
            <Field label="Max step" unit="s" value={a.tran.step} onCommit={(v) => upd((d) => void (d.tran.step = v))} />
            <Field label="Start saving at" unit="s" value={a.tran.start} onCommit={(v) => upd((d) => void (d.tran.start = v))} />
          </>
        )}
        {a.kind === "ac" && (
          <>
            <label className="afield">
              <span>Sweep</span>
              <select className="input" value={a.ac.sweep} onChange={(e) => upd((d) => void (d.ac.sweep = e.target.value as "dec"))}>
                <option value="dec">Decade</option>
                <option value="oct">Octave</option>
                <option value="lin">Linear</option>
              </select>
            </label>
            <Field label={a.ac.sweep === "lin" ? "Points" : `Points / ${a.ac.sweep === "dec" ? "decade" : "octave"}`} value={a.ac.points} onCommit={(v) => upd((d) => void (d.ac.points = v))} />
            <Field label="Start" unit="Hz" value={a.ac.fstart} onCommit={(v) => upd((d) => void (d.ac.fstart = v))} />
            <Field label="Stop" unit="Hz" value={a.ac.fstop} onCommit={(v) => upd((d) => void (d.ac.fstop = v))} />
            <p className="muted small span2">Sources with an AC magnitude drive the sweep (sine sources have AC 1 by default).</p>
          </>
        )}
        {a.kind === "dc" && (
          <>
            <label className="afield span2">
              <span>Source to sweep</span>
              <select className="input" value={a.dc.source || sources[0]?.name || ""} onChange={(e) => upd((d) => void (d.dc.source = e.target.value))}>
                {!sources.length && <option value="">Add a DC source first</option>}
                {sources.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <Field label="Start" value={a.dc.start} onCommit={(v) => upd((d) => void (d.dc.start = v))} />
            <Field label="Stop" value={a.dc.stop} onCommit={(v) => upd((d) => void (d.dc.stop = v))} />
            <Field label="Step" value={a.dc.step} onCommit={(v) => upd((d) => void (d.dc.step = v))} />
          </>
        )}
        {a.kind === "op" && <p className="muted small span2">Computes every node voltage and branch current. With Live on, values appear on the schematic as you edit.</p>}
      </div>
      <details className="extra">
        <summary>Extra SPICE directives</summary>
        <textarea
          className="input mono"
          rows={3}
          placeholder={".options reltol=1e-4\n.ic v(out)=0"}
          defaultValue={a.extra}
          onBlur={(e) => e.target.value !== a.extra && upd((d) => void (d.extra = e.target.value))}
        />
      </details>
      <button className="btn primary run" onClick={() => runMain()} disabled={status === "running"} title="Run (Ctrl+Enter)">
        {status === "running" ? "Simulating…" : status === "loading" ? "Loading engine…" : "Run simulation ▶"}
      </button>
      {live && lastRunWasSlow() && <p className="note">This analysis is slow, so live mode only updates the schematic values. Press Run to refresh plots.</p>}
    </section>
  );
}

const FLOW_OPTS: { mode: FlowMode; label: string; title: string }[] = [
  { mode: "off", label: "Off", title: "Don't animate current" },
  { mode: "electron", label: "Electrons", title: "Dots move the way electrons drift: from − to +, against conventional current" },
  { mode: "conventional", label: "Conventional", title: "Dots move the way conventional current flows: from + to −" },
];

/** Choose how current flow is animated on the wires (live DC values). */
function FlowPicker() {
  const flow = useStore((s) => s.flow);
  const setFlow = useStore((s) => s.setFlow);
  return (
    <div className="flow-picker">
      <span className="muted small">Current flow</span>
      <div className="seg small" role="radiogroup" aria-label="Current flow animation">
        {FLOW_OPTS.map((o) => (
          <button key={o.mode} role="radio" aria-checked={flow === o.mode} className={flow === o.mode ? "on" : ""} title={o.title} onClick={() => setFlow(o.mode)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

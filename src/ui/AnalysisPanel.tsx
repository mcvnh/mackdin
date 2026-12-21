import { useEffect, useState } from "react";
import { useStore, type FlowMode } from "../store/store";
import { runMain, lastRunWasSlow } from "../sim/runner";
import { SWEEPABLE } from "../model/netlist";
import type { AnalysisConfig, AnalysisKind } from "../model/types";
import { eng, parseSpice } from "../model/units";
import { MAX_SWEEP, sweepableParams, sweepValues } from "../sim/sweep";
import type { PartInstance } from "../model/types";
import { getDef } from "../parts/library";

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
      {!custom && <SweepSection />}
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
  { mode: "conventional", label: "Conventional", title: "Dots move the way conventional current flows: from + to −" },
  { mode: "electron", label: "Electrons", title: "Dots move the way electrons drift: from − to +, against conventional current" },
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

/** A SPICE-style number for a value suggestion: 2200 -> "2.2k", 1e6 -> "1Meg", 1e-6 -> "1u". */
const spiceNum = (v: number) => eng(v, "", 3).replace(/\s+/g, "").replace(/[µμ]/g, "u").replace(/M$/, "Meg");

/** Starting values for a sweep: half, the present value and double (or steps across a slider). */
function suggestValues(part: PartInstance, key: string): string {
  const q = sweepableParams(part).find((x) => x.key === key);
  if (q?.kind === "range") {
    const lo = q.min ?? 0;
    const hi = q.max ?? 100;
    return [0, 0.25, 0.5, 0.75, 1].map((f) => String(Math.round(lo + f * (hi - lo)))).join(" ");
  }
  const v = parseSpice(part.params[key] ?? q?.default ?? "");
  if (!Number.isFinite(v) || v === 0) return part.params[key] ?? q?.default ?? "";
  return [0.5, 1, 2].map((m) => spiceNum(v * m)).join(" ");
}

/** Rerun the analysis for several values of one part parameter and overlay the curves. */
function SweepSection() {
  const a = useStore((s) => s.circuit.analysis);
  const parts = useStore((s) => s.circuit.parts);
  const commit = useStore((s) => s.commit);
  // resistors, capacitors and sensors are what people usually sweep: offer them first
  const rank = (p: PartInstance) => ["Passive", "Sensors"].indexOf(getDef(p.type).category) >>> 0;
  const candidates = parts.filter((p) => sweepableParams(p).length > 0).sort((x, y) => rank(x) - rank(y));
  const sw = a.sweep;
  const part = parts.find((p) => p.id === sw?.part) ?? candidates[0];
  const params = part ? sweepableParams(part) : [];
  const param = params.find((q) => q.key === sw?.param) ?? params[0];
  const set = (patch: Partial<NonNullable<AnalysisConfig["sweep"]>>) =>
    commit((d) => {
      const cur = d.analysis.sweep ?? { on: false, part: part?.id ?? "", param: param?.key ?? "", values: part && param ? suggestValues(part, param.key) : "" };
      d.analysis.sweep = { ...cur, ...patch };
    });
  const values = sweepValues(sw?.values ?? "");
  return (
    <details className="extra sweep" open={!!sw?.on}>
      <summary>Sweep a value{sw?.on && values.length ? ` · ${values.length} run${values.length > 1 ? "s" : ""}` : ""}</summary>
      {a.kind === "op" ? (
        <p className="muted small">Choose DC sweep, AC or Transient to overlay one curve per value.</p>
      ) : !part || !param ? (
        <p className="muted small">Add a part with a value (a resistor, capacitor, source…) to sweep it.</p>
      ) : (
        <div className="sweep-fields">
          <label className="switch-toggle">
            <input type="checkbox" checked={!!sw?.on} onChange={(e) => set({ on: e.target.checked, part: part.id, param: param.key })} />
            <span>Run once per value</span>
          </label>
          <label className="afield">
            <span>Part</span>
            <select
              className="input"
              aria-label="Part to sweep"
              value={part.id}
              onChange={(e) => {
                const p = parts.find((x) => x.id === e.target.value)!;
                const k = sweepableParams(p)[0].key;
                set({ part: p.id, param: k, values: suggestValues(p, k) });
              }}
            >
              {candidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="afield">
            <span>Value</span>
            <select className="input" aria-label="Value to sweep" value={param.key} onChange={(e) => set({ param: e.target.value, values: suggestValues(part, e.target.value) })}>
              {params.map((q) => (
                <option key={q.key} value={q.key}>
                  {q.label}
                </option>
              ))}
            </select>
          </label>
          <SweepValues value={sw?.values ?? suggestValues(part, param.key)} unit={param.unit} onCommit={(v) => set({ values: v })} />
          <p className="muted small">
            {values.length ? `${values.length} run${values.length > 1 ? "s" : ""}: ${values.map((v) => `${part.name}=${v}`).join(", ")}.` : "Type values separated by spaces."} Up to {MAX_SWEEP}.
          </p>
        </div>
      )}
    </details>
  );
}

function SweepValues({ value, unit, onCommit }: { value: string; unit?: string; onCommit(v: string): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label className="afield span2">
      <span>Values{unit ? ` (${unit})` : ""}</span>
      <input
        className="input"
        aria-label="Values to sweep"
        value={v}
        placeholder="1k 2.2k 4.7k"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== value && onCommit(v)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        spellCheck={false}
      />
    </label>
  );
}

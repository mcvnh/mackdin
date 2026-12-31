import { useEffect, useMemo, useState } from "react";
import { useStore, type FlowMode } from "../store/store";
import { extractNets } from "../model/nets";
import { noiseOutputs, noiseSetup, noiseSources } from "../model/noise";
import { runningOn, type LiveMode } from "../sim/liveMode";
import { runMain, lastRunWasSlow } from "../sim/runner";
import { DEFAULT_TEMP, SWEEPABLE } from "../model/netlist";
import { noiseOf, toleranceOf, defaultAnalysis, type AnalysisConfig, type AnalysisKind, type NoiseSettings } from "../model/types";
import { parseSpice } from "../model/units";
import { isRandom, runCount, MAX_DIMS, MAX_RUNS, MAX_SWEEP, nearestE6, spiceNum, sweepableParams, sweepValues, TEMP_ID, TEMP_PART } from "../sim/sweep";
import type { PartInstance } from "../model/types";
import { toleranceParts, toleranceRuns } from "../sim/tolerance";
import { getDef } from "../parts/library";
import { SeekSection } from "./SeekSection";
import { useDraft } from "./useDraft";

const KINDS: { kind: AnalysisKind; noise?: boolean; label: string; hint: string }[] = [
  { kind: "op", label: "DC op", hint: "Node voltages and branch currents at DC" },
  { kind: "dc", label: "DC sweep", hint: "Sweep a source and plot the response" },
  { kind: "ac", label: "AC", hint: "Small-signal frequency response (Bode)" },
  { kind: "ac", noise: true, label: "Noise", hint: "Noise at an output over frequency, and which parts make it" },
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

/**
 * Extra SPICE directives belong to the circuit: the box follows the circuit's own text, so a new or
 * opened circuit never shows (or saves back) the directives of the one before. The summary counts
 * them, so they are never a silent surprise while folded.
 */
function ExtraDirectives({ value, onCommit }: { value: string; onCommit(v: string): void }) {
  const d = useDraft(value, onCommit);
  const n = value.split("\n").filter((l) => l.trim() && !l.trim().startsWith("*")).length;
  return (
    <details className="extra">
      <summary>Extra SPICE directives{n > 0 ? ` · ${n} line${n === 1 ? "" : "s"}` : ""}</summary>
      <textarea
        className="input mono"
        rows={3}
        placeholder={".options reltol=1e-4\n.model MyNPN NPN(Bf=200)"}
        value={d.v}
        onChange={(e) => d.setV(e.target.value)}
        onBlur={() => d.commit()}
        spellCheck={false}
      />
    </details>
  );
}

const DEFAULT_DC = defaultAnalysis().dc;
const isDefaultDc = (a: AnalysisConfig) => a.dc.start === DEFAULT_DC.start && a.dc.stop === DEFAULT_DC.stop && a.dc.step === DEFAULT_DC.step;

/** 0 → 1.25 × the swept source's value, in 200 steps: a 12 V supply sweeps to 15 V, not to 5 V. */
function dcRangeFor(src: PartInstance | undefined): { start: string; stop: string; step: string } | null {
  const v = Math.abs(parseSpice(src?.params.V ?? src?.params.I ?? src?.params.dc ?? ""));
  if (!src || !Number.isFinite(v) || v === 0) return null;
  const stop = nearestE6(v * 1.25) >= v ? nearestE6(v * 1.25) : v * 1.25;
  return { start: "0", stop: spiceNum(stop), step: spiceNum(stop / 200) };
}
const dcSource = (a: AnalysisConfig, parts: PartInstance[]) => {
  const srcs = parts.filter((p) => SWEEPABLE.has(p.type));
  return srcs.find((p) => p.name === a.dc.source || p.id === a.dc.source) ?? srcs[0];
};
const isFitted = (a: AnalysisConfig, parts: PartInstance[]) => {
  const r = dcRangeFor(dcSource(a, parts));
  return !!r && a.dc.start === r.start && a.dc.stop === r.stop && a.dc.step === r.step;
};
function fitDcRange(a: AnalysisConfig, parts: PartInstance[], force = false) {
  if (!force && !isDefaultDc(a)) return;
  const r = dcRangeFor(dcSource(a, parts));
  if (r) a.dc = { ...a.dc, ...r };
}

export function AnalysisPanel() {
  const a = useStore((s) => s.circuit.analysis);
  const parts = useStore((s) => s.circuit.parts);
  const commit = useStore((s) => s.commit);
  const live = useStore((s) => s.live);
  const set = useStore((s) => s.set);
  const status = useStore((s) => s.status);
  const custom = useStore((s) => s.netlistMode === "custom");
  const lesson = useStore((s) => s.lesson);
  const running = useStore(runningOn);
  const noise = useStore((s) => noiseOf(s.circuit));
  const upd = (fn: (d: AnalysisConfig) => void) =>
    commit((d) => {
      fn(d.analysis);
    });
  const sources = parts.filter((p) => SWEEPABLE.has(p.type));
  const isOn = (k: (typeof KINDS)[number]) => a.kind === k.kind && (k.kind !== "ac" || noise.on === !!k.noise);

  return (
    <section className="analysis" aria-label="Simulation">
      <div className="analysis-head">
        <h2 className="panel-title">Simulation</h2>
        <label className="switch-toggle" title="Re-run the simulation on every edit (Shift+L)">
          <input type="checkbox" checked={live} onChange={(e) => set({ live: e.target.checked })} />
          <span>Live</span>
        </label>
      </div>
      {live && !custom && !lesson && <LiveModePicker />}
      {live && !custom && <FlowPicker />}
      {custom && <p className="note">Running the custom netlist. Switch the Netlist tab back to “From schematic” to use these settings.</p>}
      <div className="seg kinds" role="tablist" aria-label="Analysis type">
        {KINDS.map((k) => (
          <button
            key={k.label}
            role="tab"
            aria-selected={isOn(k)}
            className={isOn(k) ? "on" : ""}
            title={k.hint}
            onClick={() => {
              if (a.kind !== k.kind || k.kind === "dc" || noise.on !== !!k.noise)
                upd((d) => {
                  if (noise.on !== !!k.noise) d.noise = { ...noise, on: !!k.noise };
                  d.kind = k.kind;
                  // a DC sweep still on its 0–5 V default follows the source being swept
                  if (k.kind === "dc") fitDcRange(d, parts);
                });
            }}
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
            {noise.on && <NoiseFields />}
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
            {!noise.on && <p className="muted small span2">Sources with an AC magnitude drive the sweep (sine sources have AC 1 by default).</p>}
          </>
        )}
        {a.kind === "dc" && (
          <>
            <label className="afield span2">
              <span>Source to sweep</span>
              <select
                className="input"
                value={a.dc.source || sources[0]?.name || ""}
                onChange={(e) =>
                  upd((d) => {
                    const auto = isDefaultDc(d) || isFitted(d, parts);
                    d.dc.source = e.target.value;
                    if (auto) fitDcRange(d, parts, true);
                  })
                }
              >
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
      {!custom && (
        <div className="afields">
          <Field label="Temperature" unit="°C" value={a.temp ?? DEFAULT_TEMP} onCommit={(v) => upd((d) => void (d.temp = v.trim() && v.trim() !== DEFAULT_TEMP ? v.trim() : undefined))} />
        </div>
      )}
      {!custom && <SweepSection />}
      {!custom && <SeekSection />}
      {!custom && <ToleranceSection />}
      <ExtraDirectives value={a.extra} onCommit={(v) => upd((d) => void (d.extra = v))} />
      {/* never disabled: live mode's own short runs would swallow a click that lands on one */}
      <button className="btn primary run" onClick={() => runMain()} aria-busy={status === "running"} title="Run (Ctrl+Enter)">
        {status === "running" ? "Simulating…" : status === "loading" ? "Loading engine…" : "Run simulation ▶"}
      </button>
      {live && !running && lastRunWasSlow() && <p className="note">This analysis is slow, so live mode only updates the schematic values. Press Run to refresh plots.</p>}
    </section>
  );
}

/** The output to look at and the input its noise is referred to. */
function NoiseFields() {
  const circuit = useStore((s) => s.circuit);
  const noise = useStore((s) => noiseOf(s.circuit));
  const commit = useStore((s) => s.commit);
  const upd = (p: Partial<NoiseSettings>) => commit((d) => void (d.analysis.noise = { ...noise, ...p }));
  const nets = useMemo(() => extractNets(circuit), [circuit]);
  const setup = useMemo(() => noiseSetup(circuit, nets, noise), [circuit, nets, noise]);
  const outs = noiseOutputs(circuit, nets);
  const sources = noiseSources(circuit);
  // a problem with what it is measured from is put right in these fields
  const base = typeof setup === "string" && noise.ref ? noiseSetup(circuit, nets, { ...noise, ref: "" }) : setup;
  if (typeof base === "string") return <p className="note span2">{base}</p>;
  const out = outs.find((o) => o.net === base.net)!;
  const ref = outs.find((o) => o.name.toLowerCase() === noise.ref?.toLowerCase());
  return (
    <>
      {typeof setup === "string" && <p className="note span2">{setup}</p>}
      <label className="afield">
        <span>Output</span>
        <select className="input" aria-label="Noise output" value={out.name} onChange={(e) => upd({ out: e.target.value })}>
          {outs.map((o) => (
            <option key={o.net} value={o.name}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <label className="afield">
        <span>Measured from</span>
        <select className="input" aria-label="Noise measured from" value={ref?.name ?? noise.ref ?? ""} onChange={(e) => upd({ ref: e.target.value || undefined })}>
          <option value="">Ground</option>
          {noise.ref && !ref && <option value={noise.ref}>{noise.ref} (gone)</option>}
          {outs
            .filter((o) => o.net !== base.net || o === ref)
            .map((o) => (
              <option key={o.net} value={o.name}>
                {o.name}
              </option>
            ))}
        </select>
      </label>
      <label className="afield span2">
        <span>Input source</span>
        <select className="input" aria-label="Noise input source" value={base.source} onChange={(e) => upd({ source: e.target.value })}>
          {sources.map((s) => (
            <option key={s.id} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

const MODE_OPTS: { mode: LiveMode; label: string; title: string }[] = [
  { mode: "steady", label: "Steady", title: "The schematic shows the DC operating point: where everything settles" },
  { mode: "running", label: "Running", title: "The circuit runs on in time, as on a bench: capacitors charge, oscillators blink, switches act at once" },
];

/** What live simulation shows: the operating point, or the circuit running in time. */
function LiveModePicker() {
  const mode = useStore((s) => s.liveMode);
  const set = useStore((s) => s.set);
  return (
    <div className="flow-picker">
      <span className="muted small">Live values</span>
      <div className="seg small" role="radiogroup" aria-label="Live values">
        {MODE_OPTS.map((o) => (
          <button key={o.mode} role="radio" aria-checked={mode === o.mode} className={mode === o.mode ? "on" : ""} title={o.title} onClick={() => set({ liveMode: o.mode })}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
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

/** Starting values for a sweep: the preferred values around half and double the present one (or steps across a slider). */
function suggestValues(part: PartInstance, key: string): string {
  // cold, room and hot: the industrial range
  if (part.id === TEMP_ID) return "-40 27 85";
  const q = sweepableParams(part).find((x) => x.key === key);
  if (q?.kind === "range") {
    const lo = q.min ?? 0;
    const hi = q.max ?? 100;
    return [0, 0.25, 0.5, 0.75, 1].map((f) => String(Math.round(lo + f * (hi - lo)))).join(" ");
  }
  const v = parseSpice(part.params[key] ?? q?.default ?? "");
  if (!Number.isFinite(v) || v === 0) return part.params[key] ?? q?.default ?? "";
  // 22n -> "10n 22n 47n": preferred (E6) values a designer would actually fit
  const lo = nearestE6(v * 0.5);
  const hi = nearestE6(v * 2);
  return [lo < v ? spiceNum(lo) : spiceNum(v * 0.5), part.params[key] ?? spiceNum(v), hi > v ? spiceNum(hi) : spiceNum(v * 2)].join(" ");
}

/** Rerun the analysis for several values of one part parameter and overlay the curves. */
function SweepSection() {
  const a = useStore((s) => s.circuit.analysis);
  const parts = useStore((s) => s.circuit.parts);
  const commit = useStore((s) => s.commit);
  // resistors, capacitors and sensors are what people usually sweep: offer them first
  const rank = (p: PartInstance) => ["Passive", "Sensors"].indexOf(getDef(p.type).category) >>> 0;
  const candidates = parts.filter((p) => sweepableParams(p).length > 0).sort((x, y) => rank(x) - rank(y));
  if (candidates.length) candidates.push(TEMP_PART);
  const sw = a.sweep;
  const part = candidates.find((p) => p.id === sw?.part) ?? candidates[0];
  const params = part ? sweepableParams(part) : [];
  const param = params.find((q) => q.key === sw?.param) ?? params[0];
  const set = (patch: Partial<NonNullable<AnalysisConfig["sweep"]>>) =>
    commit((d) => {
      const cur = d.analysis.sweep ?? { on: false, part: part?.id ?? "", param: param?.key ?? "", values: part && param ? suggestValues(part, param.key) : "" };
      d.analysis.sweep = { ...cur, ...patch };
    });
  const values = sweepValues(sw?.values ?? "");
  // as many as will run: a sweep of several variables makes every combination
  const runs = sw?.on && values.length ? Math.min(sweepCount(sw), MAX_RUNS) : 0;
  return (
    <details className="extra sweep" open={!!sw?.on}>
      <summary>Sweep a value{runs ? ` · ${runs} run${runs > 1 ? "s" : ""}` : ""}</summary>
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
                const p = candidates.find((x) => x.id === e.target.value)!;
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
            {values.length ? `${values.length} value${values.length > 1 ? "s" : ""}: ${values.map((v) => (part.id === TEMP_ID ? `${v} °C` : `${part.name}=${v}`)).join(", ")}.` : "Type values separated by spaces."} Up to {MAX_SWEEP}. Also: <code>log 1k..100k 5</code>, <code>lin 1..5 5</code>, <code>10k ±5%</code>, <code>10k ±5% mc 8</code> (random within tolerance).
          </p>
          {(sw?.more ?? []).map((m, k) => (
            <MoreDim
              key={k}
              dim={m}
              candidates={candidates}
              onChange={(patch) => set({ more: (sw?.more ?? []).map((x, j) => (j === k ? { ...x, ...patch } : x)) })}
              onRemove={() => set({ more: (sw?.more ?? []).filter((_, j) => j !== k) })}
            />
          ))}
          {(sw?.more?.length ?? 0) < MAX_DIMS - 1 && (
            <button
              className="link span2"
              onClick={() => {
                // the next part along, so a corner sweep starts on two different things (line voltage × load)
                const p = candidates.find((x) => x.id !== part.id && !(sw?.more ?? []).some((m) => m.part === x.id)) ?? part;
                const k = sweepableParams(p)[0].key;
                set({ on: true, part: part.id, param: param.key, more: [...(sw?.more ?? []), { part: p.id, param: k, values: suggestValues(p, k) }] });
              }}
            >
              + Add a variable (every combination runs: a corner sweep; <code>mc</code> values are drawn together)
            </button>
          )}
          {sw?.on && sweepCount(sw) > 1 && (sw.more?.length ?? 0) > 0 && (
            <p className={`muted small span2${sweepCount(sw) > MAX_RUNS ? " warn" : ""}`}>
              {sweepCount(sw)} runs in all{sweepCount(sw) > MAX_RUNS ? `: only the first ${MAX_RUNS} run, so use fewer values` : ""}. The Worst case table in the Results tab shows each signal's extremes and the runs they came from.
            </p>
          )}
        </div>
      )}
    </details>
  );
}

/** Vary every part at once within its tolerance, over many runs. */
function ToleranceSection() {
  const tol = useStore((s) => toleranceOf(s.circuit));
  const commit = useStore((s) => s.commit);
  const circuit = useStore((s) => s.circuit);
  const upd = (p: Partial<typeof tol>) => commit((d) => void (d.analysis.tol = { ...tol, ...p }));
  const n = toleranceParts(circuit, tol).length;
  const sweeping = !!circuit.analysis.sweep?.on && circuit.analysis.kind !== "op";
  return (
    <details className="extra sweep">
      <summary>Tolerances{tol.on && n ? ` · ${toleranceRuns(tol)} runs` : ""}</summary>
      <label className="switch-toggle">
        <input type="checkbox" checked={tol.on} onChange={(e) => upd({ on: e.target.checked })} />
        <span>Vary all parts at random</span>
      </label>
      <div className="tol-fields">
        <Field label="Resistors ±" unit="%" value={tol.R} onCommit={(R) => upd({ R })} />
        <Field label="Capacitors ±" unit="%" value={tol.C} onCommit={(C) => upd({ C })} />
        <Field label="Inductors ±" unit="%" value={tol.L} onCommit={(L) => upd({ L })} />
        <Field label="DC sources ±" unit="%" value={tol.V} onCommit={(V) => upd({ V })} />
        <Field label="Runs" value={tol.runs} onCommit={(runs) => upd({ runs })} />
        <label className="afield">
          <span>Spread</span>
          <select className="input" aria-label="Spread of the values" value={tol.spread} onChange={(e) => upd({ spread: e.target.value as "uniform" })}>
            <option value="uniform">Even</option>
            <option value="normal">Bell curve</option>
          </select>
        </label>
      </div>
      {tol.on && (
        <p className="muted small">
          {n ? `${n} part${n > 1 ? "s" : ""} vary. The Results tab shows how far the result spreads, how many runs are within your limits, and which parts matter.` : "No part here has a value to vary."}
          {n > 0 && sweeping ? " The sweep above waits while this is on." : ""}
        </p>
      )}
    </details>
  );
}

/** Runs a sweep makes: the product of each variable's number of values. */
function sweepCount(sw: NonNullable<AnalysisConfig["sweep"]>): number {
  return runCount([sw, ...(sw.more ?? [])].map((d) => ({ values: sweepValues(d.values), random: isRandom(d.values) })).filter((d) => d.values.length));
}

/** A further sweep variable: part, parameter and values, with a remove button. */
function MoreDim({
  dim,
  candidates,
  onChange,
  onRemove,
}: {
  dim: { part: string; param: string; values: string };
  candidates: PartInstance[];
  onChange(patch: Partial<{ part: string; param: string; values: string }>): void;
  onRemove(): void;
}) {
  const part = candidates.find((p) => p.id === dim.part) ?? candidates[0];
  const params = part ? sweepableParams(part) : [];
  const param = params.find((q) => q.key === dim.param) ?? params[0];
  if (!part || !param) return null;
  return (
    <div className="sweep-more span2">
      <label className="afield">
        <span>And part</span>
        <select
          className="input"
          aria-label="Another part to sweep"
          value={part.id}
          onChange={(e) => {
            const p = candidates.find((x) => x.id === e.target.value)!;
            const k = sweepableParams(p)[0].key;
            onChange({ part: p.id, param: k, values: suggestValues(p, k) });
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
        <select className="input" aria-label="Its value to sweep" value={param.key} onChange={(e) => onChange({ param: e.target.value, values: suggestValues(part, e.target.value) })}>
          {params.map((q) => (
            <option key={q.key} value={q.key}>
              {q.label}
            </option>
          ))}
        </select>
      </label>
      <SweepValues value={dim.values} unit={param.unit} onCommit={(v) => onChange({ values: v })} />
      <button className="link" onClick={onRemove} aria-label={`Stop sweeping ${part.name}`}>
        Remove
      </button>
    </div>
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
        placeholder="1k 2.2k 4.7k · log 1k..100k 5 · 10k ±5% · 10k ±5% mc 8"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== value && onCommit(v)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        spellCheck={false}
      />
    </label>
  );
}

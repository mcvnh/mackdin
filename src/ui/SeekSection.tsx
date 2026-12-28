import { noiseOf } from "../model/types";
import { useMemo, useState } from "react";
import { parseSpice } from "../model/units";
import { getDef } from "../parts/library";
import type { PartInstance } from "../model/types";
import { numbersOf } from "../results/numbers";
import { show } from "../results/ToleranceView";
import { isExpr } from "../results/exprTraces";
import { runMain, runSignature, seekSignature, seekValue, signalName, stopSeek, vectorLabels } from "../sim/runner";
import { splitSwept, sweepableParams, TEMP_ID, TEMP_PART } from "../sim/sweep";
import { useStore, type SeekAsk } from "../store/store";

/** Ask which value of a part gives a measurement you want, and put it in. */
export function SeekSection() {
  const circuit = useStore((s) => s.circuit);
  const r = useStore((s) => s.result);
  const nl = useStore((s) => s.resultNetlist);
  const sig = useStore((s) => s.resultSig);
  const traces = useStore((s) => s.traces);
  const cursors = useStore((s) => s.plotCursors);
  const noise = useStore((s) => noiseOf(s.circuit).on);
  const ask = useStore((s) => s.seek);
  const last = useStore((s) => s.seekResult);
  const [open, setOpen] = useState(false);
  const selected = useStore((s) => s.selParts);
  const set = useStore((s) => s.set);

  // resistors, capacitors and sliders first, as in a sweep
  const rank = (p: PartInstance) => ["Passive", "Sensors"].indexOf(getDef(p.type).category) >>> 0;
  const candidates = circuit.parts.filter((p) => sweepableParams(p).length > 0).sort((a, b) => rank(a) - rank(b));
  if (candidates.length) candidates.push(TEMP_PART);
  const part = candidates.find((p) => p.id === ask.part) ?? candidates.find((p) => selected.includes(p.id)) ?? candidates[0];
  const params = part ? sweepableParams(part) : [];
  const param = params.find((q) => q.key === ask.param) ?? params[0];

  const wanted = circuit.analysis.kind === "ac" && noise ? "noise" : circuit.analysis.kind;
  const ready = !!r && r.kind === wanted;
  const labels = useMemo(() => vectorLabels(nl, circuit), [nl, circuit]);
  const signals = useMemo(() => {
    if (!r || !ready) return [];
    const names = [...new Set(r.vectors.map((v) => splitSwept(v.name).base))].filter((n) => labels[n] || isExpr(n));
    // what is on the plot, outputs first
    const shown = (n: string) => (r.vectors.some((v) => splitSwept(v.name).base === n && traces[v.name]?.visible) ? 0 : 1);
    const out = (n: string) => (/\bv?out/i.test(labels[n] ?? n) ? 0 : 1);
    return names.sort((a, b) => shown(a) - shown(b) || out(a) - out(b));
  }, [r, ready, labels, traces]);
  // chosen by name: an edit numbers the nets afresh
  const name = (n: string) => signalName(n, labels);
  const signal = signals.find((n) => name(n) === ask.signal) ?? signals[0];
  const numbers = useMemo(() => {
    const v = r?.vectors.find((q) => splitSwept(q.name).base === signal);
    return ready && v ? numbersOf(r!.kind, v, r!.x?.re, cursors) : [];
  }, [r, ready, signal, cursors]);
  const of = numbers.find((n) => n.label === ask.measure) ?? numbers.find((n) => n.label.startsWith("−3 dB")) ?? numbers[0];
  // answers belong to the rest of the circuit as it was, and to where the cursors were
  const about = useMemo(() => (last && part && param ? seekSignature(circuit, part.id, param.key, cursors) : ""), [last, circuit, part?.id, param?.key, cursors]); // eslint-disable-line react-hooks/exhaustive-deps
  const res = last && last.sig === about ? last : null;
  const want = parseSpice(ask.want);
  const stale = useMemo(() => !!sig && sig !== runSignature(circuit, "schematic", ""), [sig, circuit]);
  const swept = r?.vectors.map((v) => splitSwept(v.name)).find((v) => v.base === signal)?.run;
  const upd = (p: Partial<SeekAsk>) => set({ seek: { part: part.id, param: param.key, signal: signal ? name(signal) : "", measure: of?.label ?? "", want: ask.want, ...p }, seekResult: null });

  const use = (value: string) => {
    const st = useStore.getState();
    if (part.id === TEMP_ID) st.commit((d) => void (d.analysis.temp = value));
    else st.setParam(part.id, param.key, value);
    st.showToast(`${part.name} is now ${value}${param.unit && param.unit !== "°C" ? ` ${param.unit}` : param.unit ?? ""}.`);
    void runMain();
  };
  const busy = !!res && !res.end && !res.error;
  const unit = of?.unit ?? "";

  return (
    <details className="extra sweep" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Find a value</summary>
      {!part || !param ? (
        <p className="muted small">Add a part with a value (a resistor, capacitor, source…) first.</p>
      ) : !ready || !of || !signal ? (
        <p className="muted small">Run this analysis once. Then choose what you want it to measure, and which part to change to get there.</p>
      ) : (
        <form
          className="sweep-fields"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return stopSeek();
            if (Number.isFinite(want)) void seekValue({ part: part.id, param: param.key, signal: name(signal), measure: of.label, want: ask.want }, want, unit);
          }}
        >
          <Pick label="Change" name="Part to change" value={part.id} options={candidates.map((p) => [p.id, p.name])} onChange={(id) => upd({ part: id, param: sweepableParams(candidates.find((p) => p.id === id)!)[0].key })} />
          <Pick label="Value" name="Value to find" value={param.key} options={params.map((q) => [q.key, q.label])} onChange={(key) => upd({ param: key })} />
          <Pick label="So that" name="Signal to reach the target" value={signal} options={signals.map((n) => [n, name(n)])} onChange={(n) => upd({ signal: name(n), measure: "" })} />
          <Pick label="has a" name="Measurement to reach the target" value={of.label} options={numbers.map((n) => [n.label, n.label])} onChange={(m) => upd({ measure: m })} />
          <label className="afield">
            <span>of</span>
            <div className={`field${ask.want.trim() && !Number.isFinite(want) ? " bad" : ""}`}>
              <input className="input" aria-label="Target" value={ask.want} placeholder={show(of.value, "", 3).replace(/\s/g, "")} onChange={(e) => upd({ want: e.target.value })} spellCheck={false} />
              {unit && <span className="unit">{unit}</span>}
            </div>
          </label>
          <button className="btn seek-go" disabled={!busy && !Number.isFinite(want)}>
            {busy ? "Stop" : "Find"}
          </button>
          <p className="muted small">
            {stale ? `It was ${show(of.value, unit)} in the last run.` : `It is ${show(of.value, unit)} ${swept ? `with ${swept}, in the sweep. The search uses the board's own values.` : "now."}`}{busy ? ` Looking… ${res.runs} run${res.runs === 1 ? "" : "s"}.` : ""}
          </p>
          {res?.error && <p className="small warn">{res.error}</p>}
          {res?.end && !res.end.found && (
            <p className="small warn" role="status">
              {res.end.why === "none"
                ? `No value of ${part.name} gave this measurement.`
                : res.end.why === "same"
                  ? `${part.name} doesn't change it.`
                  : res.end.why === "jumps"
                    ? `It jumps past ${show(want, unit)} when ${part.name} is about ${show(res.end.value, param.unit ?? "", 3)}: no value gives it.`
                    : `No value of ${part.name} was found that gives it. The closest is ${show(res.end.got, unit)}, at ${show(res.end.value, param.unit ?? "", 3)}.`}
            </p>
          )}
          {res?.end?.found && (
            <table className="op-table seek-table" aria-label="Values found">
              <tbody>
                {res.offers.map((o) => (
                  <tr key={o.value}>
                    <td>
                      <b>{show(parseSpice(o.value), param.unit ?? "")}</b> <span className="muted">{o.standard ? "standard" : "exact"}</span>
                    </td>
                    <td>{show(o.got, unit)}</td>
                    <td>
                      <button type="button" className="btn small" aria-label={`Use ${o.value}`} onClick={() => use(o.value)}>
                        Use
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </form>
      )}
    </details>
  );
}

function Pick({ label, name, value, options, onChange }: { label: string; name: string; value: string; options: [string, string][]; onChange(v: string): void }) {
  return (
    <label className="afield">
      <span>{label}</span>
      <select className="input" aria-label={name} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

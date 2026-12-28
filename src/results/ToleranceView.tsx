import { useMemo } from "react";
import { useStore } from "../store/store";
import type { SimResult } from "../sim/engine";
import { influences, spreadOf } from "../sim/tolerance";
import { stopTolerance } from "../sim/runner";
import { eng, parseSpice } from "../model/units";
import { useDraft } from "../ui/useDraft";
import { numbersOf } from "./numbers";

/** dB, degrees and per cent have no prefixes: −3.01 dB, not −3010 mdB. */
const PLAIN = new Set(["dB", "°", "%", ""]);
export const show = (v: number, unit: string, digits = 4) => (!Number.isFinite(v) ? "—" : PLAIN.has(unit) ? `${Number(v.toPrecision(digits))}${unit === "°" ? "" : " "}${unit}`.trim() : eng(v, unit, digits));

const limit = (s: string) => {
  const v = parseSpice(s);
  return s.trim() && Number.isFinite(v) ? v : undefined;
};

/** The spread of one measurement over the tolerance runs: how many are within limits, and what causes it. */
export function ToleranceView({ r, label }: { r: SimResult; label(n: string): string }) {
  const t = useStore((s) => s.tolResult);
  const pick = useStore((s) => s.tolPick);
  const live = useStore((s) => s.plotCursors);
  // runs too long to keep whole were measured as they came in, with the cursors where they were then
  const fixed = !!t?.runs[0]?.numbers;
  const cursors = fixed ? t!.cursors : live;
  const traces = useStore((s) => s.traces);
  const set = useStore((s) => s.set);
  const kept = t?.runs[0]?.vectors ?? [];
  const has = (n: string) => kept.some((v) => v.name === n);
  // what is on the plot, last first: an output is usually drawn after its input
  const signals = kept.map((v) => v.name).filter((n) => r.vectors.some((v) => v.name === n) && (r.kind === "op" || traces[n]?.visible || n === pick.signal));
  const signal = has(pick.signal) ? pick.signal : (signals.find((n) => /\bv?out/i.test(label(n))) ?? signals[signals.length - 1]);
  const nominal = useMemo(() => {
    const v = r.vectors.find((q) => q.name === signal);
    return v ? numbersOf(r.kind, v, r.x?.re, cursors) : [];
  }, [r, signal, cursors]);
  const of = nominal.find((n) => n.label === pick.measure) ?? nominal.find((n) => n.label.startsWith("−3 dB")) ?? nominal[0];
  const values = useMemo(
    () =>
      of && t
        ? t.runs.map((q) => {
            const v = q.vectors.find((x) => x.name === signal);
            return (v && (q.numbers?.[v.name] ?? numbersOf(r.kind, v, q.x, cursors)).find((n) => n.label === of.label)?.value) ?? NaN;
          })
        : [],
    [t, signal, of?.label, r.kind, cursors], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [min, max] = [limit(pick.min), limit(pick.max)];
  const why = useMemo(() => (t ? influences(t.parts, t.runs, values) : []), [t, values]);
  if (!t) return null;
  const upd = (p: Partial<typeof pick>) => set({ tolPick: { ...pick, ...p } });
  const missing = Object.entries(traces).some(([n, q]) => q.visible && r.kind !== "op" && !has(n) && r.vectors.some((v) => v.name === n));
  const head = (
    <div className="tol-head">
      <b>Tolerances</b>
      <span className="muted small">
        {t.runs.length + t.failed} of {t.total} runs, {t.parts.length} part{t.parts.length === 1 ? "" : "s"} varied
      </span>
      {!t.done && (
        <button className="btn small" onClick={stopTolerance}>
          Stop
        </button>
      )}
    </div>
  );
  if (!of || !signal) return <div className="tol-view">{head}<p className="muted small">Tick a signal to see its spread.</p></div>;
  const s = spreadOf(values, { min, max });
  // a run with no result at all doesn't work either
  const all = t.runs.length + t.failed;
  const limited = min !== undefined || max !== undefined;
  return (
    <div className="tol-view" aria-label="Tolerance runs">
      {head}
      <div className="tol-pick">
        <select className="input small" aria-label="Signal to measure" value={signal} onChange={(e) => upd({ signal: e.target.value })}>
          {signals.map((n) => (
            <option key={n} value={n}>
              {label(n)}
            </option>
          ))}
        </select>
        <select className="input small" aria-label="Measurement" value={of.label} onChange={(e) => upd({ measure: e.target.value })}>
          {nominal.map((n) => (
            <option key={n.label}>{n.label}</option>
          ))}
        </select>
        <Limit label="At least" value={pick.min} unit={of.unit} onCommit={(v) => upd({ min: v })} />
        <Limit label="At most" value={pick.max} unit={of.unit} onCommit={(v) => upd({ max: v })} />
      </div>
      {s.n > 1 && <Histogram values={values.filter(Number.isFinite)} lo={s.min} hi={s.max} nominal={of.value} min={min} max={max} unit={of.unit} />}
      <table className="op-table tol-table" aria-label="Spread">
        <tbody>
          {limited && (
            <tr className={s.pass === all ? "" : "bad"}>
              <td>Within limits</td>
              <td>
                <b>{((100 * s.pass) / all).toFixed(1).replace(/\.0$/, "")} %</b> <span className="muted">({s.pass} of {all})</span>
              </td>
            </tr>
          )}
          <tr>
            <td>With exact parts</td>
            <td>{show(of.value, of.unit)}</td>
          </tr>
          <tr>
            <td>Lowest to highest</td>
            <td>
              {show(s.min, of.unit)} to {show(s.max, of.unit)}
            </td>
          </tr>
          <tr>
            <td>Average ± σ</td>
            <td>
              {show(s.mean, of.unit)} ± {show(s.sigma, of.unit, 2)}
            </td>
          </tr>
        </tbody>
      </table>
      {why.length > 0 && (
        <div className="tol-why">
          <span className="muted small">Where the spread comes from</span>
          {why.slice(0, 5).map((p) => (
            <div key={p.name} className="tol-share" title={`A higher ${p.name} ${p.up ? "raises" : "lowers"} it`}>
              <span>
                {p.name} <span className="muted">{p.up ? "↑" : "↓"}</span>
              </span>
              <span className="tol-bar">
                <span style={{ width: `${100 * Math.min(1, p.share)}%` }} />
              </span>
              <span>{Math.round(100 * p.share)} %</span>
            </div>
          ))}
        </div>
      )}
      {t.failed > 0 && <p className="small warn">{t.failed} {t.failed === 1 ? "run" : "runs"} gave no result: the simulator found no solution with those values.</p>}
      {values.length > s.n && <p className="muted small">{values.length - s.n} runs have no {of.label.toLowerCase()}: it wasn't found in their range.</p>}
      {fixed && (live.a !== t.cursors.a || live.b !== t.cursors.b) && <p className="muted small">These runs were measured before you moved the cursors. Run again to measure with the cursors where they are now.</p>}
      {missing && t.done && <p className="muted small">Run again to include the signals ticked since.</p>}
    </div>
  );
}

function Limit({ label, value, unit, onCommit }: { label: string; value: string; unit: string; onCommit(v: string): void }) {
  const d = useDraft(value, onCommit);
  const bad = d.v.trim() !== "" && Number.isNaN(parseSpice(d.v));
  return (
    <label className={`tol-limit${bad ? " bad" : ""}`}>
      <span className="muted small">
        {label}
        {unit ? ` (${unit})` : ""}
      </span>
      <input className="input small" value={d.v} placeholder="none" onChange={(e) => d.setV(e.target.value)} onBlur={() => d.commit()} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} spellCheck={false} />
    </label>
  );
}

const W = 300;
const H = 64;

function Histogram({ values, lo, hi, nominal, min, max, unit }: { values: number[]; lo: number; hi: number; nominal: number; min?: number; max?: number; unit: string }) {
  const inside = (v?: number) => v !== undefined && Number.isFinite(v);
  // the limits are in view, unless they are so far out that the spread would be a line
  const near = (v?: number) => inside(v) && v! > lo - 2 * (hi - lo) && v! < hi + 2 * (hi - lo);
  const from = Math.min(lo, ...[min, max, nominal].filter(near).map(Number));
  const to = Math.max(hi, ...[min, max, nominal].filter(near).map(Number));
  if (!(to > from)) return null;
  const n = Math.min(24, Math.max(8, Math.round(Math.sqrt(values.length) * 1.5)));
  const bins = new Array<number>(n).fill(0);
  for (const v of values) bins[Math.min(n - 1, Math.floor(((v - from) / (to - from)) * n))]++;
  const top = Math.max(...bins);
  const X = (v: number) => ((v - from) / (to - from)) * W;
  const line = (v: number | undefined, cls: string) => (near(v) ? <line x1={X(v!)} x2={X(v!)} y1={0} y2={H} className={cls} /> : null);
  const w = (to - from) / n;
  return (
    <figure className="tol-hist">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`How the runs spread, from ${show(lo, unit)} to ${show(hi, unit)}`}>
        {bins.map((b, k) => {
          const mid = from + (k + 0.5) * w;
          const out = (min !== undefined && mid < min) || (max !== undefined && mid > max);
          return b ? (
            <rect key={k} x={(k * W) / n + 0.5} width={W / n - 1} y={H - (b / top) * (H - 4)} height={(b / top) * (H - 4)} className={out ? "out" : ""}>
              <title>{`${show(from + k * w, unit, 3)} to ${show(from + (k + 1) * w, unit, 3)}: ${b} ${b === 1 ? "run" : "runs"}`}</title>
            </rect>
          ) : null;
        })}
        {line(nominal, "nom")}
        {line(min, "lim")}
        {line(max, "lim")}
      </svg>
      <figcaption className="muted small">
        <span>{show(from, unit, 3)}</span>
        <span>{show(to, unit, 3)}</span>
      </figcaption>
    </figure>
  );
}

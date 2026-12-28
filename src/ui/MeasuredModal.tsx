import { useMemo, useState } from "react";
import { eng, parseSpice } from "../model/units";
import { unitOf, xInfo } from "../results/data";
import { guessUses, guessX, heldFrom, lineUp, readTable, rowsOf, type Reading, type Table, type Use } from "../results/measured";
import type { SimResult } from "../sim/engine";
import { useStore } from "../store/store";
import { Modal } from "./Modals";

export interface MeasuredFile {
  file: string;
  text: string;
  r: SimResult;
  labels: Record<string, string>;
  /** the signals plotted now, first */
  signals: string[];
}

/** What a column of plain numbers can be in, for each unit it stands for. */
const SCALES: [string, number][] = [["", 1], ["m", 1e-3], ["µ", 1e-6], ["n", 1e-9], ["k", 1e3], ["M", 1e6]];
const timeText = (t: number) => eng(t, "", 5).replace(/\s/g, "").replace("µ", "u");

/** Compare the run with a CSV from an instrument: which column is which signal, and when it starts. */
export function MeasuredModal(props: MeasuredFile) {
  const table = useMemo(() => readTable(props.text), [props.text]);
  return (
    <Modal title="Compare with measured data" wide>
      {typeof table === "string" ? (
        <p>
          <strong>{props.file}</strong>: {table}
        </p>
      ) : (
        <Columns {...props} table={table} />
      )}
    </Modal>
  );
}

function Columns({ file, r, labels, signals, table }: MeasuredFile & { table: Table }) {
  const set = useStore((s) => s.set);
  const ac = r.kind === "ac";
  const time = r.kind === "tran";
  const [run, setRun] = useState(0);
  // units chosen here, for a heading that names none or a wrong one
  const [scales, setScales] = useState<Record<number, number>>({});
  const cols = useMemo(() => rowsOf(table.cols, table.runs[run]).map((c, k) => (scales[k] === undefined ? c : { ...c, scale: scales[k] })), [table, run, scales]);
  const [x, setX] = useState(() => guessX(cols, r.kind));
  const [uses, setUses] = useState<Use[]>(() => guessUses(cols, guessX(cols, r.kind), r.kind, signals));
  const [times, setTimes] = useState<Record<number, string>>({});

  const made = (shift: number) => {
    const list = uses.map((u) => ({ ...u, times: parseSpice(times[u.col] ?? "1") }));
    if (u0(list)) return "“Multiply by” needs a number other than 0.";
    return heldFrom(cols, x, list, r, labels, shift, file);
  };
  /** where the first signal lines up */
  const best = (): ReturnType<typeof lineUp> => {
    const h = made(0);
    if (typeof h === "string" || !r.x) return null;
    const [name, v] = Object.entries(h.signals)[0];
    return lineUp(h.x, v.re, r.x.re, r.vectors.find((q) => labels[q.name] === name)!.re);
  };
  const [start] = useState(() => (time ? best() : null));
  const [shift, setShift] = useState(() => timeText(start && !start.upsideDown ? start.shift : 0));
  const say = (b: ReturnType<typeof lineUp>) => (!b ? "The two waves aren't alike enough to line up. Set the time by hand." : b.upsideDown ? `They fit only with one of them upside down${b.shift ? `, moved by ${timeText(b.shift)} s` : ""}: is the probe the other way round? Multiply by −1 to turn it.` : "");
  const [note, setNote] = useState(() => (time && uses.length ? say(start) : ""));
  const by = parseSpice(shift || "0");
  const held = Number.isFinite(by) ? made(by) : "“Move by” needs a time, such as 1.5m.";
  const xi = xInfo(r);
  const sim = r.x!.re;
  const none = typeof held !== "string" && (held.x[0] > Math.max(sim[0], sim[sim.length - 1]) || held.x[held.x.length - 1] < Math.min(sim[0], sim[sim.length - 1]));

  const change = (col: number, to: Partial<Use> | null) =>
    setUses((us) => {
      const old = us.find((u) => u.col === col);
      const others = us.filter((u) => u.col !== col);
      return to === null ? others : [...others, { col, signal: "", as: ac && cols[col].unit === "dB" ? "dB" : ac && cols[col].unit === "°" ? "deg" : "value", times: 1, ...old, ...to } as Use].sort((a, b) => a.col - b.col);
    });
  const nameOf = (k: number) => cols[k].head || `Column ${k + 1}`;
  /** what a column of plain numbers is in, without its prefix */
  const signalUnit = (u: Use | undefined) => {
    const v = u && r.vectors.find((q) => labels[q.name] === u.signal);
    return v && !ac ? unitOf(v) : "";
  };
  const base = (k: number) => cols[k].unit || (k === x ? (xi.unit ?? "") : signalUnit(uses.find((u) => u.col === k)));
  // "V(out)" and "time" say what they are
  const unnamed = [x, ...uses.filter((u) => u.as === "value").map((u) => u.col)].filter((k) => !cols[k].unit && base(k) && scales[k] === undefined && !/^(time|freq(uency)?|[vi]\(.*\))$/i.test(cols[k].head.trim()));
  const warnings = [
    ...(table.skipped ? [`${table.skipped.toLocaleString("en")} row${table.skipped > 1 ? "s" : ""} among the data couldn't be read and ${table.skipped > 1 ? "are" : "is"} left out.`] : []),
    ...(unnamed.length ? [`No unit was found for ${unnamed.map((k) => `${nameOf(k)} (read as ${base(k)})`).join(", ")}. Check it under “In”.`] : []),
    ...uses.flatMap((u) => (u.as === "value" && cols[u.col].unit && signalUnit(u) && cols[u.col].unit !== signalUnit(u) ? [`${nameOf(u.col)} is in ${cols[u.col].unit}, and ${u.signal} in ${signalUnit(u)}: “Multiply by” has to turn one into the other.`] : [])),
    ...uses.flatMap((u) => (u.as === "dB" && /dbm/i.test(cols[u.col].head) ? [`${nameOf(u.col)} is a power in dBm, not a gain: in 50 Ω, multiply by 0.2236 to read it as volts.`] : [])),
  ];
  const inUnit = (k: number) => {
    const unit = base(k);
    if (!unit || unit === "dB" || unit === "°") return unit || "–";
    const known = SCALES.some(([, s]) => s === cols[k].scale);
    return (
      <select className="input small" aria-label={`${nameOf(k)} is in`} value={cols[k].scale} onChange={(e) => setScales({ ...scales, [k]: Number(e.target.value) })}>
        {!known && <option value={cols[k].scale}>as named</option>}
        {SCALES.map(([p, s]) => (
          <option key={p} value={s}>
            {p}
            {unit}
          </option>
        ))}
      </select>
    );
  };

  return (
    <form
      className="measured"
      onSubmit={(e) => {
        e.preventDefault();
        if (typeof held === "string" || none) return;
        set({ held, modal: null });
      }}
    >
      <p>
        <strong>{file}</strong>: {cols[x].values.length.toLocaleString("en")} rows. The file stays on this computer.
      </p>
      {table.runs.length > 1 && (
        <label className="inline">
          The file has {table.runs.length} runs. Compare with{" "}
          <select className="input small" aria-label="Run in the file" value={run} onChange={(e) => setRun(Number(e.target.value))}>
            {table.runs.map((q, k) => (
              <option key={k} value={k}>
                {q.name || `Run ${k + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="inline">
        {xi.label}{" "}
        <select
          className="input small"
          value={x}
          onChange={(e) => {
            const k = Number(e.target.value);
            setX(k);
            setUses(guessUses(cols, k, r.kind, signals));
          }}
        >
          {cols.map((_, k) => (
            <option key={k} value={k}>
              {nameOf(k)}
            </option>
          ))}
        </select>{" "}
        in {inUnit(x)}
      </label>
      <div className="measured-scroll">
        <table className="measured-table">
          <thead>
            <tr>
              <th>Column</th>
              <th>In</th>
              <th>Measured on</th>
              {ac && <th>Is a</th>}
              <th title="10 for a ×10 probe that the instrument wasn't told about">Multiply by</th>
            </tr>
          </thead>
          <tbody>
            {cols.map((c, k) => {
              if (k === x) return null;
              const u = uses.find((q) => q.col === k);
              return (
                <tr key={k}>
                  <td>{nameOf(k)}</td>
                  <td>{inUnit(k)}</td>
                  <td>
                    <select className="input small" aria-label={`${nameOf(k)} was measured on`} value={u?.signal ?? ""} onChange={(e) => change(k, e.target.value ? { signal: e.target.value } : null)}>
                      <option value="">Don't use</option>
                      {signals.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  {ac && (
                    <td>
                      <select className="input small" aria-label={`${nameOf(k)} is a`} disabled={!u} value={u?.as ?? (c.unit === "°" ? "deg" : c.unit === "dB" ? "dB" : "value")} onChange={(e) => change(k, { as: e.target.value as Reading })}>
                        <option value="dB">gain in dB</option>
                        <option value="value">gain as a ratio</option>
                        <option value="deg">phase</option>
                      </select>
                    </td>
                  )}
                  <td>
                    <input className="input small" aria-label={`Multiply ${nameOf(k)} by`} disabled={!u || u.as === "deg"} value={times[k] ?? "1"} onChange={(e) => setTimes({ ...times, [k]: e.target.value })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {time && (
        <div className="inline">
          <label className="inline">
            Move by <input className="input small" value={shift} onChange={(e) => setShift(e.target.value)} /> s
          </label>
          <button
            type="button"
            className="btn small"
            title="Find the time that lays the measured wave on the simulated one"
            onClick={() => {
              const b = best();
              if (b && !b.upsideDown) setShift(timeText(b.shift));
              setNote(say(b));
            }}
          >
            Line up
          </button>
          {note && <span className="muted small">{note}</span>}
        </div>
      )}
      {ac && <p className="muted small">The simulated signal is a gain when the source's AC amplitude is 1 V.</p>}
      {warnings.map((w) => (
        <p key={w} className="small warn">
          {w}
        </p>
      ))}
      <p className={typeof held === "string" || none ? "error-text" : "muted small"} role="status">
        {typeof held === "string"
          ? held
          : none
            ? "None of the data lies within this run."
            : `From ${eng(held.x[0], xi.unit, 3)} to ${eng(held.x[held.x.length - 1], xi.unit, 3)}: ${Object.entries(held.signals).map(([n, v]) => `${n}${ac || !unitOf(v) ? "" : ` (${unitOf(v)})`}`).join(", ")}.`}
      </p>
      <div className="btn-row">
        <button className="btn primary" disabled={typeof held === "string" || none}>
          Compare
        </button>
      </div>
    </form>
  );
}

const u0 = (list: Use[]) => list.some((u) => u.as !== "deg" && (!Number.isFinite(u.times) || u.times === 0));

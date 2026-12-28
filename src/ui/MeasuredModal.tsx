import { useMemo, useState } from "react";
import { eng, parseSpice } from "../model/units";
import { unitOf, xInfo } from "../results/data";
import { guessUses, guessX, heldFrom, lineUp, readTable, type Column, type Reading, type Use } from "../results/measured";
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

/** Compare the run with a CSV from an instrument: which column is which signal, and when it starts. */
export function MeasuredModal(props: MeasuredFile) {
  const cols = useMemo(() => readTable(props.text), [props.text]);
  return (
    <Modal title="Compare with measured data" wide>
      {typeof cols === "string" ? (
        <p>
          <strong>{props.file}</strong>: {cols}
        </p>
      ) : (
        <Columns {...props} cols={cols} />
      )}
    </Modal>
  );
}

function Columns({ file, r, labels, signals, cols }: MeasuredFile & { cols: Column[] }) {
  const set = useStore((s) => s.set);
  const ac = r.kind === "ac";
  const time = r.kind === "tran";
  const [x, setX] = useState(() => guessX(cols, r.kind));
  const [uses, setUses] = useState<Use[]>(() => guessUses(cols, guessX(cols, r.kind), r.kind, signals));
  const [times, setTimes] = useState<Record<number, string>>({});

  const made = (shift: number) => {
    const list = uses.map((u) => ({ ...u, times: parseSpice(times[u.col] ?? "1") }));
    if (u0(list)) return "“Multiply by” needs a number other than 0.";
    return heldFrom(cols, x, list, r, labels, shift, file);
  };
  /** where the first signal lines up */
  const best = (): number | null => {
    const h = made(0);
    if (typeof h === "string" || !r.x) return null;
    const [name, v] = Object.entries(h.signals)[0];
    return lineUp(h.x, v.re, r.x.re, r.vectors.find((q) => labels[q.name] === name)!.re);
  };
  const [shift, setShift] = useState(() => (time ? eng(best() ?? 0, "", 5).replace(/\s/g, "").replace("µ", "u") : "0"));
  const [note, setNote] = useState("");
  const by = parseSpice(shift || "0");
  const held = Number.isFinite(by) ? made(by) : "“Move by” needs a time, such as 1.5m.";
  const xi = xInfo(r);
  const run = r.x!.re;
  const none = typeof held !== "string" && (held.x[0] > Math.max(run[0], run[run.length - 1]) || held.x[held.x.length - 1] < Math.min(run[0], run[run.length - 1]));

  const change = (col: number, to: Partial<Use> | null) =>
    setUses((us) => {
      const old = us.find((u) => u.col === col);
      const others = us.filter((u) => u.col !== col);
      return to === null ? others : [...others, { col, signal: "", as: ac && cols[col].unit === "dB" ? "dB" : ac && cols[col].unit === "°" ? "deg" : "value", times: 1, ...old, ...to } as Use].sort((a, b) => a.col - b.col);
    });
  const nameOf = (k: number) => cols[k].head || `Column ${k + 1}`;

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
        </select>
      </label>
      <div className="measured-scroll">
        <table className="measured-table">
          <thead>
            <tr>
              <th>Column</th>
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
              if (b !== null) setShift(eng(b, "", 5).replace(/\s/g, "").replace("µ", "u"));
              setNote(b === null ? "The two waves aren't alike enough to line up." : "");
            }}
          >
            Line up
          </button>
          {note && <span className="muted small">{note}</span>}
        </div>
      )}
      {ac && <p className="muted small">The simulated signal is a gain when the source's AC amplitude is 1 V.</p>}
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

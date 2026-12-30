import { csvText } from "../model/csv";
import { useMemo, useState } from "react";
import { useStore } from "../store/store";
import { simulate } from "../sim/client";
import { formula, MAX_TRUTH_INPUTS, remembering, truthInputs, truthKey, truthOutputs, truthTable, type TruthTable } from "../sim/truth";
import { download } from "./data";

/** The last table, kept while other tabs are open. */
let last: { key: string; table: TruthTable } | null = null;

/** Every combination of the logic inputs, for a board with logic inputs and logic probes. */
export function TruthView() {
  const circuit = useStore((s) => s.circuit);
  const custom = useStore((s) => s.netlistMode === "custom");
  const operate = useStore((s) => s.operate);
  const [got, setGot] = useState(last);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const [ins, outs] = [truthInputs(circuit), truthOutputs(circuit)];
  const usable = !custom && ins.length > 0 && outs.length > 0;
  const key = useMemo(() => (usable ? truthKey(circuit) : ""), [usable, circuit]);
  if (!usable) return null;
  const memory = remembering(circuit);
  const table = got?.key === key ? got.table : null;
  const make = async () => {
    setState({ busy: true });
    try {
      last = { key, table: await truthTable(circuit, simulate) };
      setGot(last);
      setState({});
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };
  const now = ins.map((p) => (p.params.state === "1" ? "1" : "0")).join("");
  const flip = (bits: string[]) =>
    operate((d) => {
      for (const p of d.parts) {
        const k = ins.findIndex((q) => q.id === p.id);
        if (k >= 0) p.params.state = bits[k];
      }
    });
  const why = memory.length
    ? `${memory.slice(0, 3).join(", ")} ${memory.length === 1 ? "remembers a" : "remember a"} state (a flip-flop, or gates that feed back to themselves), so the outputs aren't set by the inputs alone. Use a transient run to see them step.`
    : ins.length > MAX_TRUTH_INPUTS
      ? `This works for up to ${MAX_TRUTH_INPUTS} logic inputs, and the board has ${ins.length}.`
      : null;
  return (
    <section className="truth" aria-label="Truth table">
      <div className="op-toolbar">
        <h4>Truth table</h4>
        {!table && !why && (
          <button className="btn small" onClick={make} disabled={state.busy}>
            {state.busy ? "Working…" : "Make truth table"}
          </button>
        )}
        {table && (
          <button className="btn small" onClick={() => download("truth-table.csv", [[...table.inputs, ...table.outputs].map((p) => csvText(p.name)).join(","), ...table.rows.map((r) => [...r.in, ...r.out].join(","))].join("\n"), "text/csv")}>
            Export CSV
          </button>
        )}
      </div>
      {why && <p className="muted small">{why}</p>}
      {state.error && <p className="small warn">{state.error}</p>}
      {table && (
        <>
          <table className="op-table truth-table">
            <thead>
              <tr>
                {table.inputs.map((p) => (
                  <th key={p.id}>{p.name}</th>
                ))}
                {table.outputs.map((p, k) => (
                  <th key={p.id} className={k ? "out" : "out first"}>
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r) => (
                <tr key={r.in.join("")} className={r.in.join("") === now ? "on" : ""} onClick={() => flip(r.in)} title="Set the inputs on the board to this row">
                  {r.in.map((v, k) => (
                    <td key={k}>{v}</td>
                  ))}
                  {r.out.map((v, k) => (
                    <td key={k} className={`out${k ? "" : " first"}${v === "1" ? " high" : v === "?" ? " odd" : ""}`}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="truth-sums">
            {table.outputs.map((p, k) => {
              const f = formula(table, k);
              return (
                <div key={p.id} title="The shortest sum of products: · is AND, + is OR, a bar is NOT">
                  {f ? (
                    <>
                      <b>{p.name}</b> = {f}
                    </>
                  ) : (
                    <span className="muted small">{p.name} has no level of its own in the rows marked ?, so it has no formula. Nothing drives it there, two outputs fight, its level is too low for the probe, or it depends on what came before.</span>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

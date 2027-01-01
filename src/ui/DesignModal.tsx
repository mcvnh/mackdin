import { useMemo, useState } from "react";
import { DESIGNS, type DesignField } from "../model/design";
import { useStore } from "../store/store";
import { Modal } from "./Modals";
import { fitView, showPart } from "./shortcuts";

/** what was typed in each calculator, kept until the page closes: one comes back to try another value */
const typedIn: Record<string, Record<string, string>> = {};
let lastId = DESIGNS[0].id;

/** Calculators for common circuits: values one can buy, what they give, and the circuit on the board. */
export function DesignModal() {
  const [at, setAt] = useState(lastId);
  const [, redraw] = useState(0);
  const empty = useStore((s) => !s.circuit.parts.length && !s.circuit.wires.length);
  const viewing = useStore((s) => !!s.viewing);
  const [source, setSource] = useState(empty);
  const d = DESIGNS.find((x) => x.id === at)!;
  const values = (typedIn[at] ??= Object.fromEntries(d.fields.map((f) => [f.key, f.default])));
  const text = JSON.stringify(values);
  const s = useMemo(() => d.solve(JSON.parse(text)), [d, text]);
  const put = (f: DesignField, v: string) => {
    values[f.key] = v;
    redraw((n) => n + 1);
  };
  const choose = (x: string) => {
    lastId = x;
    setAt(x);
  };
  const add = () => {
    if (typeof s === "string") return;
    const st = useStore.getState();
    st.insertCircuit(s.build(source));
    st.set({ modal: null });
    if (empty) {
      st.clearSelection();
      fitView();
    }
    else showPart(...useStore.getState().selParts);
  };

  return (
    <Modal title="Design calculators" wide className="design-modal">
      <div className="design-list" role="group" aria-label="Circuits">
        {DESIGNS.map((x) => (
          <button key={x.id} className={x.id === at ? "on" : ""} aria-pressed={x.id === at} onClick={() => choose(x.id)}>
            {x.title}
          </button>
        ))}
      </div>
      <form
        className="design-form"
        key={at}
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <p className="muted">{d.about}</p>
        <div className="design-fields">
          {d.fields.map((f) => (
            <label key={f.key}>
              <span>{f.label}</span>
              {f.options ? (
                <select className="input" value={values[f.key]} onChange={(e) => put(f, e.target.value)}>
                  {f.options.map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="field">
                  <input className="input" type="text" autoComplete="off" spellCheck={false} value={values[f.key]} onChange={(e) => put(f, e.target.value)} />
                  {f.unit && <span className="unit">{f.unit}</span>}
                </span>
              )}
            </label>
          ))}
        </div>
        <div role="status" className="design-out">
          {typeof s === "string" ? (
            <p className="error-text">{s}</p>
          ) : (
            <>
              <h3>Use</h3>
              <dl className="design-parts">
                {s.parts.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <h3>You get</h3>
              <dl>
                {s.results.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              {s.notes.map((n) => (
                <p key={n} className="note">
                  {n}
                </p>
              ))}
            </>
          )}
        </div>
        <div className="design-end">
          <label className="check">
            <input type="checkbox" checked={source} onChange={(e) => setSource(e.target.checked)} />
            With a source, to try it out
          </label>
          <button className="btn primary" type="submit" disabled={typeof s === "string" || viewing}>
            Add to the board
          </button>
        </div>
      </form>
    </Modal>
  );
}

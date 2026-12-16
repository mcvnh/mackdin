import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "../store/store";
import { SHORTCUTS, fitView } from "./shortcuts";
import { getDef, searchParts, defaultParams, PART_MAP } from "../parts/library";
import { PartIcon } from "../editor/PartSymbol";
import { EXAMPLES } from "../io/examples";
import { generateNetlist } from "../model/netlist";
import { CircuitBuilder } from "../io/examples";
import { runMain } from "../sim/runner";
import { LibraryModal } from "./LibraryModal";

export function Modal({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  const set = useStore((s) => s.set);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className={`modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={() => set({ modal: null })}>
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Modals() {
  const modal = useStore((s) => s.modal);
  if (!modal) return null;
  if (modal.kind === "shortcuts") return <ShortcutsModal />;
  if (modal.kind === "part") return PART_MAP[modal.type] ? <PartModal type={modal.type} /> : null;
  if (modal.kind === "examples") return <ExamplesModal />;
  if (modal.kind === "search") return <SearchPalette />;
  if (modal.kind === "library") return <LibraryModal />;
  return null;
}

function ShortcutsModal() {
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <Modal title="Keyboard shortcuts" wide>
      <div className="shortcut-grid">
        {groups.map((g) => (
          <section key={g}>
            <h3>{g}</h3>
            <dl>
              {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                <div key={s.keys} className="sc-row">
                  <dt>
                    {s.keys.split("  or  ").map((k, i) => (
                      <span key={k}>
                        {i > 0 && " or "}
                        {k.split(/ (?=[A-Z/+−\d]|Enter|Esc|Delete|Space|scroll|drag|pinch|Ctrl|Shift)/).map((x) => (
                          <kbd key={x}>{x}</kbd>
                        ))}
                      </span>
                    ))}
                  </dt>
                  <dd>{s.what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}

function PartModal({ type }: { type: string }) {
  const def = getDef(type);
  const set = useStore((s) => s.set);
  const example = useMemo(() => {
    if (!def.spice) return null;
    const b = new CircuitBuilder("example");
    b.add(type, 0, 0);
    return generateNetlist(b.c, { analysis: "none" })
      .text.split("\n")
      .filter((l) => l && !l.startsWith("* ") && l !== ".end" && !l.startsWith(".options"))
      .join("\n");
  }, [type, def]);
  useEffect(() => {
    const prev = location.hash;
    history.replaceState(null, "", `#/parts/${type}`);
    return () => history.replaceState(null, "", prev.startsWith("#/parts/") ? " " : prev || " ");
  }, [type]);
  return (
    <Modal title={def.title} wide>
      <div className="part-detail">
        <div className="pd-symbol">
          <PartIcon type={type} size={160} params={defaultParams(def)} />
          <span className="chip">{def.category}</span>
        </div>
        <div className="pd-info">
          <p>{def.description}</p>
          <h3>Pins</h3>
          <p>{def.pins.map((p) => p.name).join(" · ")}</p>
          {def.params.length > 0 && (
            <>
              <h3>Parameters</h3>
              <table className="op-table">
                <thead>
                  <tr>
                    <th>Parameter</th>
                    <th>Default</th>
                  </tr>
                </thead>
                <tbody>
                  {def.params.map((p) => (
                    <tr key={p.key}>
                      <td>{p.label}</td>
                      <td className="num">
                        {p.kind === "select" ? p.options?.find((o) => o.value === p.default)?.label : p.default || "—"} {p.kind !== "select" ? p.unit : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {example && (
            <>
              <h3>SPICE</h3>
              <pre className="code">{example}</pre>
            </>
          )}
          <button className="btn primary" onClick={() => set({ modal: null, tool: { kind: "place", type, rot: 0, mirror: false } })}>
            Place on canvas
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ExamplesModal() {
  const load = useStore((s) => s.loadCircuit);
  const set = useStore((s) => s.set);
  return (
    <Modal title="Example circuits" wide>
      <ul className="examples">
        {EXAMPLES.map((ex) => (
          <li key={ex.id}>
            <button
              className="example"
              onClick={() => {
                load(ex.build(), { keepHistory: true });
                set({ modal: null, traces: {} });
                requestAnimationFrame(() => {
                  fitView();
                  runMain();
                });
              }}
            >
              <b>{ex.title}</b>
              <span>{ex.blurb}</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function SearchPalette() {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const set = useStore((s) => s.set);
  const results = useMemo(() => searchParts(q).slice(0, 12), [q]);
  const pick = (type: string) => set({ modal: null, tool: { kind: "place", type, rot: 0, mirror: false }, selParts: [], selWires: [] });
  return (
    <div className="modal-backdrop top" onPointerDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="palette" role="dialog" aria-label="Find a part">
        <input
          autoFocus
          className="input big"
          placeholder="Find a part: resistor, 2N3904, op-amp…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setI(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setI((x) => Math.min(results.length - 1, x + 1)));
            if (e.key === "ArrowUp") (e.preventDefault(), setI((x) => Math.max(0, x - 1)));
            if (e.key === "Enter" && results[i]) pick(results[i].type);
            if (e.key === "Escape") set({ modal: null });
          }}
        />
        <ul>
          {results.map((d, k) => (
            <li key={d.type}>
              <button className={`pal-item${k === i ? " on" : ""}`} onMouseEnter={() => setI(k)} onClick={() => pick(d.type)}>
                <PartIcon type={d.type} size={28} />
                <span>{d.title}</span>
                <span className="muted small">{d.category}</span>
              </button>
            </li>
          ))}
          {!results.length && <li className="muted pad">No match.</li>}
        </ul>
      </div>
    </div>
  );
}

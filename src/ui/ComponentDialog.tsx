/** Making, editing and updating your own components. */
import { useMemo, useState } from "react";
import { useStore } from "../store/store";
import { uid, type Circuit, type ComponentDef, type PortSide } from "../model/types";
import { componentId, componentOf, componentType, detectParams, paramDefaults, portsOf, previewDef, validateComponent, withComponents } from "../parts/user";
import { deleteComponent, getComponent, newerVersion, saveComponent, useComponents } from "../io/components";
import { isUserType } from "../parts/library";
import type { Symbol } from "../parts/types";
import { askConfirm } from "./ConfirmDialog";
import { Modal } from "./Modals";

const SIDES: { value: PortSide; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
];

/** Draws a symbol (for previews of components that aren't registered yet). */
export function SymbolPreview({ symbol, box, size = 120 }: { symbol: Symbol; box: { x: number; y: number; w: number; h: number }; size?: number }) {
  const pad = 10;
  const side = Math.max(box.w, box.h) + pad * 2;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return (
    <svg width={size} height={size} viewBox={`${cx - side / 2} ${cy - side / 2} ${side} ${side}`} className="part-icon" aria-hidden>
      {symbol.paths.map((d, i) => (
        <path key={i} d={d} className="sym-stroke" />
      ))}
      {symbol.texts?.map((t, i) => (
        <text key={i} x={t.x} y={t.y} fontSize={t.size ?? 10} textAnchor="middle" className="sym-text">
          {t.t}
        </text>
      ))}
    </svg>
  );
}

/** In the circuit panel: turn this circuit into a component, or explain how. */
export function ComponentSection() {
  const circuit = useStore((s) => s.circuit);
  const set = useStore((s) => s.set);
  useComponents((s) => s.list);
  const pins = circuit.parts.filter((p) => p.type === "port").length;
  const linked = circuit.makes ? getComponent(circuit.makes) : null;
  return (
    <div className="comp-section">
      <h3 className="lbl">Component</h3>
      {linked && <p className="small">This is the inside of your component “{linked.name}” (version {linked.rev}).</p>}
      {pins ? (
        <button className="btn" onClick={() => set({ modal: { kind: "component" } })}>
          {linked ? "Update component…" : "Make component…"}
        </button>
      ) : (
        <p className="muted small">
          Turn this circuit into a part you can reuse: add a <b>Component pin</b> (in Probes &amp; wiring) at each outside connection, then choose Make component. Values written as <code>{"{R}"}</code> become its settings.
        </p>
      )}
    </div>
  );
}

export function MakeComponentModal() {
  const circuit = useStore((s) => s.circuit);
  const set = useStore((s) => s.set);
  const showToast = useStore((s) => s.showToast);
  const existing = circuit.makes ? getComponent(circuit.makes) : null;
  const found = useMemo(() => portsOf(circuit), [circuit]);
  const defaults = useMemo(() => paramDefaults(circuit), [circuit]);
  const [name, setName] = useState(existing?.name ?? circuit.title);
  const [prefix, setPrefix] = useState(existing?.prefix ?? "U");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [sides, setSides] = useState<Record<string, PortSide>>(() => Object.fromEntries(found.map((p) => [p.partId, existing?.ports.find((q) => q.name === p.name)?.side ?? p.side])));
  const [params, setParams] = useState<Record<string, string>>(() =>
    Object.fromEntries(detectParams(circuit).map((k) => [k, existing?.params.find((p) => p.key === k)?.default ?? defaults[k] ?? ""])),
  );
  const [asNew, setAsNew] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const draft = (): ComponentDef => {
    const keep = existing && !asNew;
    const { makes: _m, ...inside } = circuit;
    // pins in symbol order: by side, then along it
    const order: PortSide[] = ["left", "right", "top", "bottom"];
    const ports = found
      .map((p, i) => ({ name: p.name, side: sides[p.partId] ?? p.side, i }))
      .sort((a, b) => order.indexOf(a.side) - order.indexOf(b.side) || a.i - b.i)
      .map(({ name, side }) => ({ name, side }));
    return {
      id: keep ? existing.id : uid("cmp"),
      rev: keep ? existing.rev + 1 : 1,
      name: name.trim(),
      prefix: prefix.trim(),
      description: description.trim(),
      ports,
      params: Object.entries(params).map(([key, v]) => ({ key, default: v.trim() })),
      circuit: withComponents(inside as Circuit),
      updated: Date.now(),
    };
  };

  const preview = useMemo(() => {
    const d = draft();
    return d.ports.length ? previewDef(d) : null;
  }, [name, sides, params]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    const d = draft();
    const errs = validateComponent(d);
    setErrors(errs);
    if (errs.length) return;
    try {
      saveComponent(d);
    } catch (e) {
      setErrors([(e as Error).message]);
      return;
    }
    useStore.getState().commit((c) => {
      c.makes = d.id;
    });
    set({ modal: null });
    showToast(existing && !asNew ? `Updated “${d.name}” to version ${d.rev}. Circuits that use it keep their version until you update them.` : `“${d.name}” is in My components, at the top of the parts list.`);
  };

  return (
    <Modal title={existing && !asNew ? `Update “${existing.name}”` : "Make component"} wide>
      <div className="comp-dialog">
        <div className="comp-form">
          <label className="lbl">
            Name
            <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="lbl">
            Name prefix <span className="muted">(placed copies are called {prefix || "U"}1, {prefix || "U"}2…)</span>
            <input className="input" value={prefix} maxLength={4} onChange={(e) => setPrefix(e.target.value.replace(/[^A-Za-z]/g, ""))} />
          </label>
          <label className="lbl">
            Description <span className="muted">(optional)</span>
            <textarea className="input" rows={2} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="lbl">
            Pins
            <table className="comp-table">
              <tbody>
                {found.map((p) => (
                  <tr key={p.partId}>
                    <td className="mono">{p.name || <span className="bad">no name</span>}</td>
                    <td>
                      <select className="input small" aria-label={`Side for pin ${p.name}`} value={sides[p.partId]} onChange={(e) => setSides({ ...sides, [p.partId]: e.target.value as PortSide })}>
                        {SIDES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {Object.keys(params).length > 0 && (
            <div className="lbl">
              Settings <span className="muted">(each {"{name}"} used in the circuit, with its default)</span>
              <table className="comp-table">
                <tbody>
                  {Object.entries(params).map(([k, v]) => (
                    <tr key={k}>
                      <td className="mono">{k}</td>
                      <td>
                        <input className="input small mono" aria-label={`Default for ${k}`} value={v} placeholder="e.g. 1k" onChange={(e) => setParams({ ...params, [k]: e.target.value })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {existing && (
            <label className="check">
              <input type="checkbox" checked={asNew} onChange={(e) => setAsNew(e.target.checked)} /> Save as a new component instead
            </label>
          )}
        </div>
        <div className="comp-preview">
          {preview ? <SymbolPreview symbol={preview.symbol} box={preview.box} size={170} /> : <div className="muted small">No pins yet</div>}
          <span className="muted small">Symbol preview</span>
        </div>
      </div>
      {errors.length > 0 && (
        <ul className="comp-errors" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <div className="btn-row end">
        <button className="btn" onClick={() => set({ modal: null })}>
          Cancel
        </button>
        <button className="btn primary" onClick={save}>
          {existing && !asNew ? `Save version ${existing.rev + 1}` : "Make component"}
        </button>
      </div>
    </Modal>
  );
}

/** Open a component's inside on the board, to change it. */
export async function editComponent(def: ComponentDef) {
  const st = useStore.getState();
  if (st.circuit.parts.length) {
    const ok = await askConfirm({
      title: `Edit “${def.name}”?`,
      message: `Its circuit opens on the board in place of “${st.circuit.title}” (you can undo). When you're done, choose Update component in the circuit panel.`,
      ok: "Open it",
    });
    if (!ok) return;
  }
  st.loadCircuit({ ...def.circuit, title: def.name, makes: def.id }, { keepHistory: true });
}

export async function removeComponent(def: ComponentDef) {
  const ok = await askConfirm({
    title: `Delete “${def.name}”?`,
    message: "It's removed from My components in this browser. Circuits that use it keep their own copy and still work.",
    ok: "Delete",
    danger: true,
  });
  if (ok) deleteComponent(def.id);
}

/** In the inspector of a placed user component: update it, open its inside, or keep it. */
export function UserPartActions({ type }: { type: string }) {
  useComponents((s) => s.list);
  const st = useStore();
  if (!isUserType(type)) return null;
  const def = componentOf(type);
  const id = componentId(type)!;
  const newer = newerVersion(type);
  const inLibrary = !!getComponent(id);
  const [, , rev] = type.split(":");
  const count = st.circuit.parts.filter((p) => p.type === type).length;
  return (
    <div className="comp-actions">
      <p className="muted small">
        Your component, version {rev}
        {def?.description ? `: ${def.description}` : "."}
      </p>
      {newer && (
        <button
          className="btn"
          title="Pins that no longer exist lose their wires"
          onClick={() => {
            const to = componentType(newer);
            const keys = new Set(newer.params.map((p) => p.key));
            st.commit((c) => {
              for (const p of c.parts)
                if (p.type === type) {
                  p.type = to;
                  p.params = Object.fromEntries([...newer.params.map((q) => [q.key, q.default]), ...Object.entries(p.params).filter(([k]) => keys.has(k))]);
                }
            });
            st.showToast(`Updated ${count} ${count === 1 ? "copy" : "copies"} to version ${newer.rev}.`);
          }}
        >
          {count > 1 ? `Update all ${count} to version ${newer.rev}` : `Update to version ${newer.rev}`}
        </button>
      )}
      <div className="btn-row">
        {def && (
          <button className="btn small" onClick={() => void editComponent(getComponent(id) ?? def)}>
            Edit inside
          </button>
        )}
        {def && !inLibrary && (
          <button
            className="btn small"
            onClick={() => {
              saveComponent(def);
              st.showToast(`“${def.name}” is now in My components.`);
            }}
          >
            Add to My components
          </button>
        )}
      </div>
    </div>
  );
}

/** The symbol editor: pin order and sides, shape, size, pin names and label. */
import { useMemo, useState } from "react";
import type { ComponentDef, PortSide, SymbolStyle } from "../model/types";
import { mosfetPins, previewDef, validateComponent } from "../parts/user";
import { getComponent, saveComponent } from "../io/components";
import { useStore } from "../store/store";
import { Modal } from "./Modals";
import { SymbolPreview } from "./ComponentDialog";

export const SIDES: { value: PortSide; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
];

export interface PinRow {
  /** stable key for React (a Component pin's part id, or the model's node) */
  key: string;
  name: string;
  side: PortSide;
  /** imported models: the model's node */
  node?: string;
}

export const toPorts = (pins: PinRow[]): ComponentDef["ports"] => pins.map((p) => ({ name: p.name, side: p.side, ...(p.node !== undefined ? { node: p.node } : {}) }));

/** Pins (reorder, side, and name when `renamable`) and the symbol's look. */
export function SymbolEditor({
  pins,
  setPins,
  style,
  setStyle,
  name,
  renamable,
}: {
  pins: PinRow[];
  setPins: (p: PinRow[]) => void;
  style: SymbolStyle;
  setStyle: (s: SymbolStyle) => void;
  name: string;
  renamable?: boolean;
}) {
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= pins.length) return;
    const next = [...pins];
    [next[i], next[j]] = [next[j], next[i]];
    setPins(next);
  };
  const patch = (i: number, p: Partial<PinRow>) => setPins(pins.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const steps = (v: string) => Math.max(0, Math.min(20, Math.round(Number(v) || 0)));
  return (
    <>
      <div className="lbl">
        Pins <span className="muted">(order sets their place along each side)</span>
        <table className="comp-table">
          <tbody>
            {pins.map((p, i) => (
              <tr key={p.key}>
                <td className="mono">
                  {renamable ? (
                    <input className="input small mono" aria-label={`Name of pin ${i + 1}`} value={p.name} maxLength={31} onChange={(e) => patch(i, { name: e.target.value.trim() })} />
                  ) : (
                    p.name || <span className="bad">no name</span>
                  )}
                  {p.node !== undefined && p.node !== p.name && <span className="muted small"> node {p.node}</span>}
                </td>
                <td>
                  <select className="input small" aria-label={`Side for pin ${p.name}`} value={p.side} onChange={(e) => patch(i, { side: e.target.value as PortSide })}>
                    {SIDES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="comp-move">
                  <button type="button" className="icon-btn" aria-label={`Move pin ${p.name} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                    ↑
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Move pin ${p.name} down`} disabled={i === pins.length - 1} onClick={() => move(i, 1)}>
                    ↓
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="lbl">
        Symbol
        <div className="sym-controls">
          <label>
            Shape
            <select className="input small" value={style.shape ?? "box"} onChange={(e) => setStyle({ ...style, shape: e.target.value === "box" ? undefined : (e.target.value as SymbolStyle["shape"]) })}>
              <option value="box">Box</option>
              <option value="triangle">Triangle (amplifier)</option>
              {(mosfetPins(pins.map((p) => p.name)) || style.shape === "nmos" || style.shape === "pmos") && (
                <>
                  <option value="nmos">N-channel MOSFET</option>
                  <option value="pmos">P-channel MOSFET</option>
                </>
              )}
            </select>
          </label>
          <label>
            Wider
            <input className="input small" type="number" min={0} max={20} value={style.w ?? 0} onChange={(e) => setStyle({ ...style, w: steps(e.target.value) || undefined })} />
          </label>
          <label>
            Taller
            <input className="input small" type="number" min={0} max={20} value={style.h ?? 0} onChange={(e) => setStyle({ ...style, h: steps(e.target.value) || undefined })} />
          </label>
          <label>
            Label
            <input className="input small" value={style.label ?? ""} placeholder={name || "name"} maxLength={40} onChange={(e) => setStyle({ ...style, label: e.target.value || undefined })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={style.pinNames !== false} onChange={(e) => setStyle({ ...style, pinNames: e.target.checked ? undefined : false })} /> Pin names
          </label>
        </div>
      </div>
    </>
  );
}

/** Drop unset style fields (so unchanged symbols store nothing). */
export const cleanStyle = (s: SymbolStyle): SymbolStyle | undefined => {
  const out = Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) as SymbolStyle;
  return Object.keys(out).length ? out : undefined;
};

export function Preview({ draft }: { draft: ComponentDef }) {
  const def = useMemo(() => (draft.ports.length ? previewDef(draft) : null), [draft]);
  return (
    <div className="comp-preview">
      {def ? <SymbolPreview symbol={def.symbol} box={def.box} size={170} /> : <div className="muted small">No pins yet</div>}
      <span className="muted small">Symbol preview</span>
    </div>
  );
}

/** Change only a component's symbol: saves a new version with the same inside. */
export function EditSymbolModal({ def }: { def: ComponentDef }) {
  const { set, showToast } = useStore();
  const [pins, setPins] = useState<PinRow[]>(() => def.ports.map((p, i) => ({ key: `${i}`, name: p.name, side: p.side, node: p.node })));
  const [style, setStyle] = useState<SymbolStyle>(def.symbol ?? {});
  const [errors, setErrors] = useState<string[]>([]);
  // pins are matched to the inside by name (drawn components) or by node (imported models), so any order works
  const draft = useMemo<ComponentDef>(() => ({ ...def, rev: def.rev + 1, ports: toPorts(pins), symbol: cleanStyle(style), updated: Date.now() }), [pins, style, def]);

  const save = () => {
    const errs = validateComponent(draft);
    setErrors(errs);
    if (errs.length) return;
    saveComponent(draft);
    set({ modal: null });
    const inLib = !!getComponent(def.id);
    showToast(`Saved the new symbol as version ${draft.rev} of “${def.name}”${inLib ? "" : " in My components"}. Placed copies update when you choose Update on them.`);
  };

  return (
    <Modal title={`Symbol of “${def.name}”`} wide keepTyped>
      <div className="comp-dialog">
        <div className="comp-form">
          <SymbolEditor pins={pins} setPins={setPins} style={style} setStyle={setStyle} name={def.name} />
        </div>
        <Preview draft={draft} />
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
          Save version {def.rev + 1}
        </button>
      </div>
    </Modal>
  );
}

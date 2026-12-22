/** Import a SPICE model (a .subckt from a vendor's .lib file) as a component, or edit one. */
import { useMemo, useState } from "react";
import { useStore } from "../store/store";
import { emptyCircuit, uid, type ComponentDef, type PortSide, type SymbolStyle } from "../model/types";
import { mosfetShape, parseSpice, pinName, renameSpice, wrapModels } from "../parts/spiceImport";
import { mosfetPins, validateComponent } from "../parts/user";
import { saveComponent } from "../io/components";
import { Modal } from "./Modals";
import { Preview, SymbolEditor, cleanStyle, toPorts, type PinRow } from "./SymbolEditor";

/** A first guess at where a pin goes, from common node names. */
export function guessSide(node: string, i: number, n: number): PortSide {
  const s = node.toLowerCase();
  if (/^(v?cc|v?dd|v\+|vp|vpos|pwr|supply|vs\+)$/.test(s)) return "top";
  if (/^(v?ee|v?ss|v-|vn|vneg|gnd|0|vs-)$/.test(s)) return "bottom";
  if (/^(out|o|output|vout|q|y)\d*$/.test(s)) return "right";
  if (/^(in|inp|inn|in\+|in-|\+in|-in|vin|a|b|d|clk)\d*$/.test(s)) return "left";
  return i < Math.ceil(n / 2) ? "left" : "right";
}

function pinsFor(nodes: string[]): PinRow[] {
  const used = new Set<string>();
  return nodes.map((n, i) => ({ key: `${i}:${n}`, name: pinName(n, used), side: guessSide(n, i, nodes.length), node: n }));
}

export function ImportSpiceModal({ edit }: { edit?: ComponentDef }) {
  const { set, showToast } = useStore();
  const [typed, setText] = useState(edit?.spice ?? "");
  // a bare .model line becomes a subcircuit around that one device
  const text = useMemo(() => wrapModels(typed), [typed]);
  const parsed = useMemo(() => parseSpice(text), [text]);
  const [pick, setPick] = useState(0);
  const sub = parsed.subckts[Math.min(pick, parsed.subckts.length - 1)];
  const [name, setName] = useState(edit?.name ?? "");
  const [prefix, setPrefix] = useState(edit?.prefix ?? "U");
  const [description, setDescription] = useState(edit?.description ?? "");
  const [pins, setPins] = useState<PinRow[]>(() => edit?.ports.map((p, i) => ({ key: `${i}:${p.node}`, name: p.name, side: p.side, node: p.node ?? `${i}` })) ?? []);
  const [params, setParams] = useState<Record<string, string>>(() => Object.fromEntries(edit?.params.map((p) => [p.key, p.default]) ?? []));
  const [style, setStyle] = useState<SymbolStyle>(edit?.symbol ?? {});
  const [errors, setErrors] = useState<string[]>([]);
  const [forSub, setForSub] = useState(edit ? (parseSpice(edit.spice ?? "").subckts[0]?.name ?? "") : "");

  // a different subcircuit: start its pins, name and settings afresh
  if (sub && sub.name !== forSub) {
    setForSub(sub.name);
    setPins(pinsFor(sub.nodes));
    setParams(Object.fromEntries(sub.params.map((p) => [p.key, p.default])));
    if (!edit) {
      setName(sub.name);
      setStyle({ shape: mosfetPins(sub.nodes) ? mosfetShape(text, sub.name) : undefined });
    }
  }

  const draft = useMemo<ComponentDef | null>(() => {
    if (!sub) return null;
    // stored with the chosen subcircuit first: that's the one the component uses
    const { block, extra } = renameSpice(text, sub.name, sub.name);
    return {
      id: edit?.id ?? uid("cmp"),
      rev: (edit?.rev ?? 0) + 1,
      name: name.trim(),
      prefix: prefix.trim(),
      description: description.trim(),
      ports: toPorts(pins),
      params: Object.entries(params).map(([key, v]) => ({ key, default: v.trim() })),
      circuit: emptyCircuit(),
      spice: [block, ...extra].join("\n"),
      symbol: cleanStyle(style),
      updated: Date.now(),
    };
  }, [sub, text, name, prefix, description, pins, params, style, edit]);

  const loadFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".lib,.sub,.subckt,.cir,.mod,.sp,.spi,.inc,.txt,.ckt";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (f) setText(await f.text());
    };
    input.click();
  };

  const save = () => {
    if (!draft) return setErrors(parsed.errors.length ? parsed.errors : ["Paste a model first."]);
    const errs = [...parsed.errors, ...validateComponent(draft)];
    setErrors([...new Set(errs)]);
    if (errs.length) return;
    try {
      saveComponent(draft);
    } catch (e) {
      return setErrors([(e as Error).message]);
    }
    set({ modal: null });
    showToast(edit ? `Updated “${draft.name}” to version ${draft.rev}.` : `“${draft.name}” is in My components, at the top of the parts list.`);
  };

  return (
    <Modal title={edit ? `Edit model of “${edit.name}”` : "Import a SPICE model"} wide keepTyped>
      <div className="comp-dialog">
        <div className="comp-form">
          <label className="lbl">
            <span>
              Model <span className="muted">(a .subckt, or a transistor's or diode's .model line, as in a manufacturer's .lib file: paste it or load the file)</span>
            </span>
            <textarea className="input mono spice-text" rows={8} spellCheck={false} value={typed} placeholder={".subckt MYAMP inp inn out\n...\n.ends MYAMP"} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="btn-row">
            <button type="button" className="btn small" onClick={loadFile}>
              Load file…
            </button>
            {parsed.subckts.length > 1 && (
              <label className="inline">
                Subcircuit{" "}
                <select className="input small" value={pick} onChange={(e) => setPick(Number(e.target.value))}>
                  {parsed.subckts.map((s, i) => (
                    <option key={s.name} value={i}>
                      {s.name} ({s.nodes.length} pins)
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {text.trim() && parsed.errors.length > 0 && (
            <ul className="comp-errors">
              {parsed.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          {sub && (
            <>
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
              <SymbolEditor pins={pins} setPins={setPins} style={style} setStyle={setStyle} name={name} renamable />
              {Object.keys(params).length > 0 && (
                <div className="lbl">
                  Settings <span className="muted">(the model's parameters, with their defaults)</span>
                  <table className="comp-table">
                    <tbody>
                      {Object.entries(params).map(([k, v]) => (
                        <tr key={k}>
                          <td className="mono">{k}</td>
                          <td>
                            <input className="input small mono" aria-label={`Default for ${k}`} value={v} onChange={(e) => setParams({ ...params, [k]: e.target.value })} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
        {draft ? <Preview draft={draft} /> : <div className="comp-preview muted small">The symbol appears here once the model is read.</div>}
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
        <button className="btn primary" onClick={save} disabled={!sub}>
          {edit ? `Save version ${edit.rev + 1}` : "Import"}
        </button>
      </div>
    </Modal>
  );
}

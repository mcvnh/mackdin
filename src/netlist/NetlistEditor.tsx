import { useEffect, useMemo, useRef } from "react";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { NETLIST_MAX } from "../model/types";
import { useStore } from "../store/store";
import { drawnNetlist } from "./text";
import { spiceCompletions, spiceLanguage } from "./spice";
import { runMain } from "../sim/runner";

const highlight = HighlightStyle.define([
  { tag: t.comment, color: "var(--cm-comment)", fontStyle: "italic" },
  { tag: t.keyword, color: "var(--cm-keyword)", fontWeight: "600" },
  { tag: t.definition(t.variableName), color: "var(--cm-def)", fontWeight: "600" },
  { tag: t.number, color: "var(--cm-number)" },
  { tag: t.atom, color: "var(--cm-atom)" },
  { tag: t.string, color: "var(--cm-string)" },
  { tag: t.attributeName, color: "var(--cm-attr)" },
]);

export function NetlistEditor() {
  const circuit = useStore((s) => s.circuit);
  const mode = useStore((s) => s.netlistMode);
  const set = useStore((s) => s.set);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const readOnly = useRef(new Compartment());
  const undo = useRef(new Compartment());
  // typing here changes the circuit too, but nothing its drawing's netlist is made from
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const generated = useMemo(() => drawnNetlist(circuit), [circuit.title, circuit.parts, circuit.wires, circuit.analysis, circuit.components]);
  const text = mode === "custom" ? (circuit.netlist ?? generated.text) : generated.text;
  const syncing = useRef(false);
  const nodesRef = useRef<string[]>([]);
  nodesRef.current = [...generated.nets.netPoints.keys()];

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: "",
        extensions: [
          lineNumbers(),
          undo.current.of(history()),
          // a longer one couldn't be saved with the circuit
          EditorState.changeFilter.of((tr) => {
            if (syncing.current || tr.newDoc.length <= NETLIST_MAX || tr.newDoc.length < tr.startState.doc.length) return true;
            useStore.getState().showToast(`A netlist can have ${NETLIST_MAX.toLocaleString("en-US")} characters at most, so this wasn't added.`);
            return false;
          }),
          drawSelection(),
          highlightActiveLine(),
          spiceLanguage,
          syntaxHighlighting(highlight),
          autocompletion({ override: [spiceCompletions(() => nodesRef.current)] }),
          keymap.of([
            { key: "Mod-Enter", run: () => (runMain(), true) },
            ...completionKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          readOnly.current.of(EditorState.readOnly.of(true)),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !syncing.current && useStore.getState().netlistMode === "custom") useStore.getState().setNetlist(u.state.doc.toString());
          }),
          EditorView.theme({ "&": { height: "100%" }, ".cm-scroller": { fontFamily: "var(--mono)", fontSize: "12.5px" } }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, []);

  // keep the document in sync with the mode (its own typing is already there)
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    syncing.current = true;
    if (v.state.doc.toString() !== text) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
      // another text, so undo here must not bring back the one before it: that would become this circuit's own
      v.dispatch({ effects: undo.current.reconfigure([]) });
      v.dispatch({ effects: undo.current.reconfigure(history()) });
    }
    syncing.current = false;
  }, [text]);
  useEffect(() => {
    view.current?.dispatch({ effects: readOnly.current.reconfigure(EditorState.readOnly.of(mode === "schematic")) });
  }, [mode]);

  return (
    <div className="netlist">
      <div className="netlist-bar">
        <div className="seg" role="group" aria-label="Netlist source">
          <button className={mode === "schematic" ? "on" : ""} onClick={() => set({ netlistMode: "schematic" })}>
            From schematic
          </button>
          <button
            className={mode === "custom" ? "on" : ""}
            onClick={() => {
              if (circuit.netlist !== undefined && !circuit.netlist.trim()) useStore.getState().setNetlist(undefined);
              set({ netlistMode: "custom" });
            }}
          >
            Custom netlist
          </button>
        </div>
        {mode === "schematic" ? (
          <span className="muted small">{circuit.netlist?.trim()
              ? "Generated from the schematic (read-only). This circuit also has its own netlist: choose Custom netlist to see and run it."
              : "Generated from the schematic (read-only). Switch to Custom to write SPICE by hand: noise, distortion, .meas, your own models."}</span>
        ) : (
          <>
            <span className="muted small">The custom netlist is what runs, and it is saved with the circuit. Ctrl+Space for suggestions.</span>
            <button className="btn small" disabled={circuit.netlist === undefined} onClick={() => useStore.getState().setNetlist(undefined)}>
              Reset from schematic
            </button>
          </>
        )}
        <button className="btn small primary" onClick={() => runMain()}>
          Run ▶
        </button>
      </div>
      <div className="cm-host" ref={host} />
    </div>
  );
}

import { useEffect, useMemo, useRef } from "react";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { useStore } from "../store/store";
import { noiseOf } from "../model/types";
import { generateNetlist } from "../model/netlist";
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
  const custom = useStore((s) => s.customNetlist);
  const set = useStore((s) => s.set);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const readOnly = useRef(new Compartment());
  const noise = noiseOf(circuit);
  const generated = useMemo(() => generateNetlist(circuit, { analysis: "main", saveCurrents: true, ...(noise.on ? { noise } : {}) }), [circuit, noise]);
  const nodesRef = useRef<string[]>([]);
  nodesRef.current = [...generated.nets.netPoints.keys()];

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: "",
        extensions: [
          lineNumbers(),
          history(),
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
            if (u.docChanged && useStore.getState().netlistMode === "custom") useStore.setState({ customNetlist: u.state.doc.toString() });
          }),
          EditorView.theme({ "&": { height: "100%" }, ".cm-scroller": { fontFamily: "var(--mono)", fontSize: "12.5px" } }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, []);

  // keep the document in sync with the mode
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const text = mode === "schematic" ? generated.text : custom;
    if (v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
    v.dispatch({ effects: readOnly.current.reconfigure(EditorState.readOnly.of(mode === "schematic")) });
  }, [mode, generated.text, custom]);

  return (
    <div className="netlist">
      <div className="netlist-bar">
        <div className="seg" role="group" aria-label="Netlist source">
          <button className={mode === "schematic" ? "on" : ""} onClick={() => set({ netlistMode: "schematic" })}>
            From schematic
          </button>
          <button
            className={mode === "custom" ? "on" : ""}
            onClick={() => set({ netlistMode: "custom", customNetlist: custom.trim() ? custom : generated.text })}
          >
            Custom netlist
          </button>
        </div>
        {mode === "schematic" ? (
          <span className="muted small">Generated from the schematic (read-only). Switch to Custom to write SPICE by hand: noise, distortion, .meas, your own models.</span>
        ) : (
          <>
            <span className="muted small">The custom netlist is what runs. Ctrl+Space for suggestions.</span>
            <button className="btn small" onClick={() => set({ customNetlist: generated.text })}>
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

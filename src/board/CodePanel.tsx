/** The Code tab: the program of the circuit's board, what it prints, and Run and Stop. Loaded when it is first opened. */
import { useEffect, useRef, useState } from "react";
import { python } from "@codemirror/lang-python";
import { autocompletion, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers, type DecorationSet } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { boardOf, codeSize, MAX_CODE, STARTER } from "../parts/esp32";
import { eng } from "../model/units";
import { recordCode, recordLength, runCode, setPaused, stopCode, typeLine, useRunning } from "../sim/running";
import { useStore } from "../store/store";
import { clearLines, programWorks, useProgram, useRecording, type ProgramState } from "./program";

const highlight = HighlightStyle.define([
  { tag: t.comment, color: "var(--cm-comment)", fontStyle: "italic" },
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--cm-keyword)", fontWeight: "600" },
  { tag: [t.definition(t.variableName), t.function(t.definition(t.variableName)), t.className], color: "var(--cm-def)" },
  { tag: t.number, color: "var(--cm-number)" },
  { tag: [t.bool, t.null], color: "var(--cm-atom)" },
  { tag: [t.string, t.special(t.string)], color: "var(--cm-string)" },
]);

const markError = StateEffect.define<number | null>();
const errorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const e of tr.effects)
      if (e.is(markError)) return e.value && e.value <= tr.state.doc.lines ? Decoration.set([Decoration.line({ class: "cm-error-line" }).range(tr.state.doc.line(e.value).from)]) : Decoration.none;
    // the line was edited: it may be right now
    return tr.docChanged ? Decoration.none : marks;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const MEMBERS: Record<string, string[]> = {
  machine: ["Pin", "ADC", "DAC", "PWM", "I2C", "SPI", "Timer", "RTC", "WDT", "time_pulse_us", "freq"],
  time: ["sleep", "sleep_ms", "sleep_us", "ticks_ms", "ticks_us", "ticks_diff", "ticks_add", "time"],
  I2C: [],
  Pin: ["IN", "OUT", "OPEN_DRAIN", "PULL_UP", "PULL_DOWN", "IRQ_FALLING", "IRQ_RISING"],
  Timer: ["ONE_SHOT", "PERIODIC"],
  asyncio: ["run", "sleep", "sleep_ms", "create_task", "gather", "Event"],
  ADC: ["ATTN_0DB", "ATTN_2_5DB", "ATTN_6DB", "ATTN_11DB", "WIDTH_12BIT"],
};
const METHODS = ["value", "on", "off", "toggle", "irq", "write", "init", "measure", "temperature", "humidity", "read", "read_u16", "read_uv", "atten", "width", "freq", "duty", "duty_u16", "duty_ns", "deinit", "scan", "readfrom", "readfrom_mem", "writeto", "writeto_mem", "text", "fill", "pixel", "line", "rect", "fill_rect", "show"];
const WORDS = ["from machine import Pin", "from machine import Pin, ADC", "from machine import Pin, PWM", "from machine import Pin, I2C", "from ssd1306 import SSD1306_I2C", "from neopixel import NeoPixel", "import time", "import asyncio", "input", "while True:", "print", "for", "range", "if", "else", "elif", "def", "return", "True", "False", "None"];

function complete(c: CompletionContext) {
  const dot = c.matchBefore(/\w+\.\w*/);
  if (dot) {
    const [of] = dot.text.split(".");
    const list = MEMBERS[of] ?? METHODS;
    return { from: dot.from + of.length + 1, options: list.map((label) => ({ label, type: /^[A-Z]/.test(label) ? "constant" : "method" })), validFor: /^\w*$/ };
  }
  const word = c.matchBefore(/\w+/);
  if (!word && !c.explicit) return null;
  return { from: word?.from ?? c.pos, options: WORDS.map((label) => ({ label, type: "keyword" })), validFor: /^\w*$/ };
}

/** Real time without typing after which the code goes into the circuit (and its undo history). */
const SAVE_AFTER = 800;

const STATE: Record<ProgramState["phase"], string> = { off: "Not running", loading: "Starting…", running: "Running", held: "In reset", over: "Finished", error: "Stopped by an error" };

export default function CodePanel() {
  const part = useStore((s) => boardOf(s.circuit));
  const viewing = useStore((s) => !!s.viewing);
  const set = useStore((s) => s.set);
  const phase = useProgram((s) => s.phase);
  const paused = useRunning((s) => s.phase === "paused");
  const stuck = useProgram((s) => s.stuck);
  const heldBy = useProgram((s) => s.heldBy);
  const ran = useProgram((s) => s.code);
  const errorLine = useProgram((s) => s.errorLine);
  const tape = useRecording();
  const stop = useStore((s) => s.circuit.analysis.tran.stop);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const readOnly = useRef(new Compartment());
  const [size, setSize] = useState(0);
  const id = part?.id;
  const code = part?.params.code ?? "";
  /** what this editor last put in the circuit, or took from it */
  const known = useRef(code);
  const save = useRef(() => {});

  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const now = boardOf(useStore.getState().circuit)?.params.code ?? "";
    known.current = now;
    setSize(codeSize(now));
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: now,
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          highlightActiveLine(),
          python(),
          indentUnit.of("    "),
          syntaxHighlighting(highlight),
          autocompletion({ override: [complete] }),
          errorField,
          keymap.of([{ key: "Mod-Enter", run: () => (save.current(), runCode(), true) }, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          readOnly.current.of([]),
          EditorView.contentAttributes.of({ "aria-label": "Code" }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            setSize(codeSize(u.state.doc.toString()));
            clearTimeout(timer);
            timer = setTimeout(() => save.current(), SAVE_AFTER);
          }),
          EditorView.domEventHandlers({ blur: () => save.current() }),
          EditorView.theme({ "&": { height: "100%" }, ".cm-scroller": { fontFamily: "var(--mono)", fontSize: "12.5px" } }),
        ],
      }),
    });
    save.current = () => {
      clearTimeout(timer);
      const text = v.state.doc.toString();
      const st = useStore.getState();
      const p = st.circuit.parts.find((q) => q.id === id);
      if (!p || st.viewing || text === known.current || codeSize(text) > MAX_CODE) return;
      known.current = text;
      st.setParam(id, "code", text);
    };
    view.current = v;
    return () => {
      save.current();
      save.current = () => {};
      v.destroy();
      view.current = null;
    };
  }, [id]);

  // changed elsewhere: undo on the schematic, or the assistant
  useEffect(() => {
    const v = view.current;
    if (!v || code === known.current) return;
    known.current = code;
    if (v.state.doc.toString() !== code) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: code } });
  }, [code]);

  useEffect(() => void view.current?.dispatch({ effects: readOnly.current.reconfigure(viewing ? [EditorState.readOnly.of(true)] : []) }), [viewing, id]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const line = errorLine && errorLine <= v.state.doc.lines ? errorLine : null;
    v.dispatch({ effects: [markError.of(line), ...(line ? [EditorView.scrollIntoView(v.state.doc.line(line).from, { y: "center" })] : [])] });
  }, [errorLine]);

  if (!part)
    return (
      <div className="code-none">
        <p>The code runs on a programmable board, and this circuit has none.</p>
        <button className="btn small" onClick={() => set({ tool: { kind: "place", type: "esp32", rot: 0, mirror: false } })}>
          Add an ESP32 board
        </button>
      </div>
    );

  const works = programWorks(phase) || !!tape;
  const halted = paused && !tape && phase === "running";
  const tooLong = size > MAX_CODE;
  const state = halted ? "Paused" : tape && phase !== "loading" ? `Recording, ${Math.floor((tape.t / tape.stop) * 100)}%` : phase === "held" ? (heldBy === "EN" ? "In reset: EN is low" : "Off: its supply is too low") : stuck ? "Running without a pause" : STATE[phase];
  return (
    <div className="code-panel">
      <div className="netlist-bar">
        {works ? (
          <button className="btn small danger" title="Stop the program. The circuit runs on, with the pins as they are." onClick={stopCode}>
            Stop
          </button>
        ) : (
          <button
            className="btn small primary"
            disabled={tooLong}
            title="Run this code on the board (Ctrl+Enter in the code)"
            onClick={() => {
              save.current();
              runCode();
            }}
          >
            Run code
          </button>
        )}
        {!works && (
          <button
            className="btn small"
            disabled={tooLong}
            title="Run the code for the length of a transient run, as fast as the simulator can, then plot it and play it back on the schematic. Set the length under Transient, Stop time."
            onClick={() => {
              save.current();
              recordCode();
            }}
          >
            Record {eng(recordLength(stop), "s")}
          </button>
        )}
        {halted && (
          <button className="btn small primary" title="The circuit is paused, and the program with it (Shift P)" onClick={() => (setPaused(false), useRunning.setState({ scope: true }))}>
            Continue
          </button>
        )}
        {works && !tape && ran !== code && (
          <button className="btn small" title="The code has changed since it was started" onClick={() => (save.current(), runCode())}>
            Run the new code
          </button>
        )}
        <span className={`pill pill-${halted ? "idle" : phase === "running" || phase === "over" ? "done" : phase === "error" ? "error" : "idle"}`} role="status" data-testid="code-state">
          {state}
        </span>
        <span className="muted small">
          {stuck
            ? "The program is in a loop without time.sleep(), or in a long calculation: simulated time stands still until it goes on."
            : tooLong
              ? `Too long to save: ${(size / 1024).toFixed(1)} KB of ${MAX_CODE / 1024} KB.`
              : `MicroPython on ${part.name}: machine (Pin, ADC, DAC, PWM, I2C, SPI, Timer), neopixel, dht, ds18x20, asyncio, time and print().`}
        </span>
        {!viewing && !code.trim() && (
          <button className="btn small" onClick={() => useStore.getState().setParam(part.id, "code", STARTER)}>
            Insert an example
          </button>
        )}
      </div>
      <div className="code-split">
        <div className="cm-host" ref={host} />
        <Console />
      </div>
    </div>
  );
}

/** The program waits in input(): a line to type in. */
function Answer({ prompt }: { prompt: string }) {
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // unless the user is typing somewhere else
    if (!document.activeElement?.closest("input, textarea, select, .cm-editor, [contenteditable=true]")) field.current?.focus();
  }, []);
  return (
    <form
      className="console-ask"
      onSubmit={(e) => {
        e.preventDefault();
        typeLine(text);
        setText("");
      }}
    >
      <label>
        <span>{prompt.trim() || "The program waits for a line:"}</span>
        <input ref={field} value={text} maxLength={1000} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
      </label>
      <button className="btn small">Send</button>
    </form>
  );
}

function Console() {
  const asks = useProgram((s) => s.asks);
  const lines = useProgram((s) => s.lines);
  const box = useRef<HTMLDivElement>(null);
  /** follows new lines while it is scrolled to the end */
  const atEnd = useRef(true);
  useEffect(() => {
    const b = box.current;
    if (b && atEnd.current) b.scrollTop = b.scrollHeight;
  }, [lines]);
  return (
    <div className="console">
      <div className="console-head">
        <span className="muted small">Output</span>
        <button className="link small" disabled={!lines.length} onClick={clearLines}>
          Clear
        </button>
      </div>
      <div
        className="console-lines"
        ref={box}
        role="log"
        aria-label="Output"
        aria-live="off"
        tabIndex={0}
        onScroll={(e) => {
          const b = e.currentTarget;
          atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 8;
        }}
      >
        {lines.map((l) => (
          <div key={l.id} className={`cl-${l.kind}`}>
            {l.text || "\u00a0"}
          </div>
        ))}
        {!lines.length && asks === null && <span className="muted small">What the code prints appears here.</span>}
      </div>
      {asks !== null && <Answer prompt={asks} />}
    </div>
  );
}

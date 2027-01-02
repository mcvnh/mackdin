import { linkParts } from "./partLinks";
import { showPart } from "../ui/shortcuts";
import { openCode } from "../ui/SideTabs";
import { runCode } from "../sim/running";
import { cornerNumbers, cornerRows } from "./corners";
import { csvText } from "../model/csv";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { EXPR_PREFIX } from "./expr";
import { isExpr } from "./exprTraces";
import { useStore } from "../store/store";
import { CodePanel } from "../ui/SideTabs";
import { apart, withSpikes } from "./measured";
import { heldOn, heldSignal, hold, sameTurn } from "./held";
import { plotPicture } from "./picture";
import { NoiseView } from "./NoiseView";
import { show, ToleranceView } from "./ToleranceView";
import { band } from "../sim/tolerance";
import { addExpr, isInternal, lastRunWasSlow, removeExpr, runMain, runSignature, vectorLabels } from "../sim/runner";
import { Plot, type Cursors, type PlotSeries } from "./Plot";
import { download, downloadBlob, interp, isOhmic, magDb, magnitude, phaseDeg, toCSV, unitOf, xInfo } from "./data";
import { eng } from "../model/units";
import { NetlistEditor } from "../netlist/NetlistEditor";
import { NotesView } from "./NotesView";
import { LiveScope } from "./LiveScope";
import { runningOn } from "../sim/liveMode";
import { boardOf } from "../parts/esp32";
import { programWorks, useProgram } from "../board/program";
import { useRunning } from "../sim/running";
import type { SimResult, Vector } from "../sim/engine";
import { splitSwept } from "../sim/sweep";
import { overloads } from "../model/power";
import { extractNets } from "../model/nets";
import { stuckOpamps } from "../model/opamp";
import { acPeriod, spectrum, spectrumSpan } from "../model/measure";
import { acMeasures, impedanceMeasures, loopMeasures, phaseAgainst, tranMeasures, type Measure } from "./measurements";
import { isLoopGain } from "../sim/loopGain";
import { timedTripMessage, tripsIn } from "../model/fuse";
import { useTranOverloads } from "../sim/useTranStats";
import { cursorWindow, windowSlice } from "./cursors";
import { settledWindow } from "../sim/tranStats";
import { PowerView } from "./PowerView";
import { XYPlot } from "./XYPlot";
import { TruthView } from "./TruthView";
import { HarmonicsTable } from "./HarmonicsTable";

/** Phase folded into ±180°. */
const wrapDeg = (p: number) => ((((p + 180) % 360) + 360) % 360) - 180;

/** The results view's display choices, kept between visits. */
function usePref<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (localStorage.getItem(`mackdin:${key}`) as T | null) ?? initial);
  return [
    v,
    (nv: T) => {
      localStorage.setItem(`mackdin:${key}`, nv);
      setV(nv);
    },
  ];
}

export function BottomPanel() {
  // elsewhere the code is in the right panel (src/ui/SideTabs.tsx)
  const hasBoard = useStore((s) => !!s.embed && !!boardOf(s.circuit));
  const codeError = useProgram((s) => s.phase === "error");
  const asked = useStore((s) => s.bottomTab);
  // the board was deleted, or another circuit opened
  const tab = asked === "code" && !hasBoard ? "plot" : asked;
  const set = useStore((s) => s.set);
  const open = useStore((s) => s.bottomOpen);
  const status = useStore((s) => s.status);
  const simError = useStore((s) => s.simError);
  const result = useStore((s) => s.result);
  // while the circuit is still being drawn (no ground yet), loose pins are expected: no warning dot
  const warned = useStore((s) => !s.simHint && (!!s.resultNetlist?.warnings.length || !!s.result?.warnings.length));
  const hasNotes = useStore((s) => !!s.circuit.notes?.trim());
  const phase = useRunning((s) => s.phase);
  const shown = useRunning((s) => s.scope);
  const scope = useStore(runningOn) && shown;
  return (
    <section className={`bottom${open ? "" : " collapsed"}`} aria-label="Results">
      {open && <ResizeHandle />}
      <div className="tabs" role="tablist">
        {(["plot", ...(hasBoard ? (["code"] as const) : []), "netlist", "log", "notes"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? " active" : ""}`} onClick={() => set({ bottomTab: t, bottomOpen: true })}>
            {t === "plot" ? (scope ? "Scope" : "Results") : t === "code" ? "Code" : t === "netlist" ? "Netlist" : t === "log" ? "Log" : "Notes"}
            {t === "code" && codeError && <span className="dot-err" aria-label="has errors" />}
            {t === "notes" && hasNotes && tab !== "notes" && <span className="dot-note" aria-label="has notes" />}
            {t === "log" && simError && <span className="dot-err" aria-label="has errors" />}
            {t === "log" && !simError && warned && <span className="dot-warn" aria-label="has warnings" />}
          </button>
        ))}
        <div className="tabs-right">
          {result && !scope && (
            <span className="muted small">
              {result.plotName} · {result.points} pts · {result.ms.toFixed(0)} ms
            </span>
          )}
          {scope ? <RunPill phase={phase} /> : <StatusPill status={status} />}
          <button className="icon-btn" title={open ? "Collapse panel" : "Expand panel"} onClick={() => set({ bottomOpen: !open })}>
            {open ? "▾" : "▴"}
          </button>
        </div>
      </div>
      {open && (
        <div className="tab-body">
          {tab === "plot" && <ResultsView />}
          {tab === "code" && (
            <CodePanel />
          )}
          {tab === "netlist" && <NetlistEditor />}
          {tab === "log" && <LogView />}
          {tab === "notes" && <NotesView />}
        </div>
      )}
    </section>
  );
}

function ResizeHandle() {
  const set = useStore((s) => s.set);
  return (
    <div
      className="resize-handle"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize results panel"
      onPointerDown={(e) => {
        const el = e.currentTarget;
        const startY = e.clientY;
        const startH = useStore.getState().bottomH;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* the pointer is already gone */
        }
        const move = (ev: PointerEvent) => set({ bottomH: Math.min(window.innerHeight - 200, Math.max(140, startH + startY - ev.clientY)) });
        const up = () => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("lostpointercapture", up);
          el.removeEventListener("pointercancel", up);
          localStorage.setItem("mackdin:bottomH", String(useStore.getState().bottomH));
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("lostpointercapture", up);
        el.addEventListener("pointercancel", up);
      }}
    />
  );
}

/**
 * True when the circuit has been edited since the results were simulated and nothing is about to
 * refresh them: live mode re-runs a fast analysis by itself, but not a slow one.
 */
function useStale(): boolean {
  const { has, sig, circuit, mode, live, status } = useStore(
    useShallow((s) => ({ has: !!s.result, sig: s.resultSig, circuit: s.circuit, mode: s.netlistMode, live: s.live, status: s.status })),
  );
  const now = useDeferredValue(circuit);
  const differs = useMemo(() => has && sig !== null && runSignature(now, mode) !== sig, [has, sig, now, mode]);
  return differs && status !== "running" && status !== "loading" && !(live && mode !== "custom" && !lastRunWasSlow());
}

function StaleStrip() {
  if (!useStale()) return null;
  return (
    <div className="warn-strip" role="status">
      <span aria-hidden>⚠</span>
      <span className="warn-text">These results are out of date: the circuit or its settings have changed since this run.</span>
      <button className="link" onClick={() => void runMain()}>
        Run again
      </button>
    </div>
  );
}

/** The state of a running simulation. */
function RunPill({ phase }: { phase: string }) {
  const label = { loading: "Starting…", running: "Running", paused: "Paused", waiting: "Waiting", error: "Error" }[phase] ?? phase;
  return <span className={`pill pill-${phase === "running" ? "done" : phase === "error" ? "error" : "idle"}`}>{label}</span>;
}

function StatusPill({ status }: { status: string }) {
  const stale = useStale();
  // a run that only converged through a fallback, or stopped early, is not plainly "Done"
  const caveat = useStore((s) => (s.result?.convergence ? "convergence" : s.result?.stoppedAt !== undefined ? "stopped" : null));
  const set = useStore((s) => s.set);
  if (status === "done" && stale)
    return (
      <button className="pill pill-warn" title="The circuit has changed since this run. Run it again (Ctrl+Enter)" onClick={() => void runMain()}>
        Out of date
      </button>
    );
  if (status === "done" && caveat)
    return (
      <button className="pill pill-warn" title="Open the Log for the details" onClick={() => set({ bottomTab: "log", bottomOpen: true })}>
        {caveat === "convergence" ? "Done · check convergence" : "Stopped early"}
      </button>
    );
  const label = { idle: "Ready", loading: "Loading engine…", running: "Simulating…", done: "Done", error: "Error" }[status] ?? status;
  return <span className={`pill pill-${status}`}>{label}</span>;
}

/** A message whose part names lead to the parts on the schematic. */
function Message({ text }: { text: string }) {
  const parts = useStore((s) => s.circuit.parts);
  const names = useStore((s) => s.resultNetlist?.spiceNames);
  const pieces = useMemo(() => linkParts(text, parts, names), [text, parts, names]);
  return pieces.map((p, i) =>
    p.part ? (
      <button key={i} className="part-link" title={`Show ${p.text} on the schematic`} onClick={() => showPart(p.part!)}>
        {p.text}
      </button>
    ) : (
      p.text
    ),
  );
}

function LogView() {
  const simError = useStore((s) => s.simError);
  const result = useStore((s) => s.result);
  const nl = useStore((s) => s.resultNetlist);
  const trips = useTrips();
  return (
    <div className="log">
      {simError && (
        <div className="log-block err">
          <h4>Errors</h4>
          <pre>
            <Message text={simError} />
          </pre>
        </div>
      )}
      {!!trips.length && (
        <div className="log-block warn">
          <h4>Protection that opened</h4>
          <pre>
            <Message text={trips.join("\n")} />
          </pre>
        </div>
      )}
      {!!nl?.warnings.length && (
        <div className="log-block warn">
          <h4>Schematic warnings</h4>
          <pre>
            <Message text={nl.warnings.join("\n")} />
          </pre>
        </div>
      )}
      {result?.convergence && (
        <div className="log-block warn">
          <h4>Convergence</h4>
          <pre>
            <Message text={result.convergence} />
          </pre>
        </div>
      )}
      {!!result?.warnings.length && (
        <div className="log-block warn">
          <h4>Simulator messages</h4>
          <pre>
            <Message text={result.warnings.join("\n")} />
          </pre>
        </div>
      )}
      {!simError && !nl?.warnings.length && !result?.warnings.length && <p className="muted">No messages.</p>}
    </div>
  );
}

function HintBox({ msg }: { msg: string }) {
  return (
    <div className="hint-box" role="status">
      <span aria-hidden>ⓘ</span>
      <div>
        {msg.split("\n").map((l) => (
          <p key={l}>
            <Message text={l} />
          </p>
        ))}
      </div>
    </div>
  );
}

/** Fuses, breakers and RCDs that opened during the transient run, as messages. */
function useTrips(): string[] {
  const result = useStore((s) => s.result);
  const names = useStore((s) => s.resultNetlist?.spiceNames);
  const parts = useStore((s) => s.circuit.parts);
  return useMemo(() => tripsIn(result, names, parts).map((t) => timedTripMessage(t, eng)), [result, names, parts]);
}

/** Schematic warnings (loose pins…) shown with the results, not only in the Log. */
function WarningStrip() {
  const shown = useRunning((s) => s.scope);
  const running = useStore(runningOn) && shown;
  const mainWarnings = useStore((s) => s.resultNetlist?.warnings);
  const runWarnings = useRunning((s) => s.nl?.warnings);
  const schematic = running ? runWarnings : mainWarnings;
  const live = useStore((s) => s.live);
  const liveOp = useStore((s) => s.liveOp);
  const circuit = useStore((s) => s.circuit);
  const set = useStore((s) => s.set);
  // parts over their rating come first: they mean the real circuit would be damaged
  // the transient run's overloads (average power once settled) first: the operating point at t = 0
  // misses a supply's load or a switch's on-state
  const tranOver = useTranOverloads();
  const over = useMemo(() => {
    const op = live && !running ? overloads(circuit, liveOp) : new Map();
    for (const id of tranOver.keys()) op.delete(id);
    return [...tranOver.values(), ...op.values()].map((o) => o.message);
  }, [live, running, circuit, liveOp, tranOver]);
  const small = useStore((s) => s.result?.kind === "ac" || s.result?.kind === "noise");
  const stuck = useMemo(() => (small && live && !running ? stuckOpamps(circuit, liveOp?.nodeV) : []), [small, live, running, circuit, liveOp]);
  const stopped = useStore((s) => (s.result?.stoppedAt !== undefined ? s.result.warnings[0] : null));
  const conv = useStore((s) => s.result?.convergence ?? null);
  const retried = useStore((s) => s.result?.retried ?? null);
  const started = useStore((s) => s.result?.started ?? null);
  const trips = useTrips();
  const ofRun = running ? [] : [...(stopped ? [stopped] : []), ...(conv ? [conv] : []), ...trips];
  // a pin that isn't connected is the likely cause of a run that hardly converged: said first
  const loose = conv ? (schematic ?? []).filter((w) => /isn't connected/.test(w)) : [];
  const warnings = [...loose, ...ofRun, ...stuck, ...over, ...(!running && retried ? [retried] : []), ...(!running && started ? [started] : []), ...(schematic ?? []).filter((w) => !loose.includes(w))];
  if (!warnings.length) return null;
  return (
    <div className="warn-strip" role="status">
      <span aria-hidden>⚠</span>
      <span className="warn-text">
        <Message text={warnings[0]} />
        {warnings.length > 1 && <span className="muted"> (+{warnings.length - 1} more)</span>}
      </span>
      <button className="link" onClick={() => set({ bottomTab: "log" })}>
        {warnings.length > 1 ? "See all" : "Details"}
      </button>
    </div>
  );
}

function ResultsView() {
  const result = useStore((s) => s.result);
  const simError = useStore((s) => s.simError);
  const simHint = useStore((s) => s.simHint);
  const status = useStore((s) => s.status);
  const running = useStore(runningOn);
  const scope = useRunning((s) => s.scope);
  if (running && scope)
    return (
      <>
        {simError ? <ErrorBox msg={simError} compact /> : simHint ? <HintBox msg={simHint} /> : <WarningStrip />}
        <LiveScope />
      </>
    );
  if (!result) {
    return (
      <div className="results-empty">
        {simError ? (
          <ErrorBox msg={simError} />
        ) : simHint ? (
          <HintBox msg={simHint} />
        ) : status === "loading" ? (
          <p className="muted">Loading the SPICE engine…</p>
        ) : (
          <p className="muted">
            Run a simulation with <kbd>Ctrl</kbd>+<kbd>Enter</kbd>, or turn on <b>Live</b> to simulate as you edit.
          </p>
        )}
      </div>
    );
  }
  return (
    <>
      {simError && <ErrorBox msg={simError} compact />}
      {!simError && simHint && <HintBox msg={simHint} />}
      <StaleStrip />
      {!simError && !simHint && <WarningStrip />}
      <ProgramHint />
      {result.kind === "op" ? <OpTable r={result} /> : <Charts r={result} />}
    </>
  );
}

/** Run simulates the circuit, not the program: with a board on it, say where that starts. */
function ProgramHint() {
  const board = useStore((s) => boardOf(s.circuit));
  const works = useProgram((s) => programWorks(s.phase));
  const custom = useStore((s) => s.netlistMode === "custom");
  const lesson = useStore((s) => !!s.lesson);
  const recorded = useStore((s) => s.result?.kind !== "op");
  if (!board?.params.code?.trim() || works || custom || lesson || recorded) return null;
  return (
    <div className="hint-box" role="status">
      <span aria-hidden>ⓘ</span>
      <p>
        {board.name}'s program isn't running, so its pins do nothing here.{" "}
        <button className="link" onClick={() => (openCode(), runCode())}>
          Run the code
        </button>
      </p>
    </div>
  );
}

function ErrorBox({ msg, compact }: { msg: string; compact?: boolean }) {
  const set = useStore((s) => s.set);
  const first = msg.split("\n").slice(0, compact ? 1 : 4).join("\n");
  return (
    <div className={`error-box${compact ? " compact" : ""}`} role="alert">
      <pre>
        <Message text={first} />
      </pre>
      {compact && <span className="muted small"> (showing last good result)</span>}
      <button className="link" onClick={() => set({ bottomTab: "log" })}>
        Details
      </button>
    </div>
  );
}

function OpTable({ r }: { r: SimResult }) {
  const nl = useStore((s) => s.resultNetlist);
  const circuit = useStore((s) => s.circuit);
  const labels = useMemo(() => vectorLabels(nl, circuit), [nl, circuit]);
  const tol = useStore((s) => s.tolResult);
  // hide helper nodes/sources that parts create internally (e.g. a relay's control node)
  const shown = r.vectors.filter((v) => labels[v.name] || !isInternal(v.name));
  const volts = shown.filter((v) => v.type === "voltage");
  const amps = shown.filter((v) => v.type === "current");
  const name = (n: string) => labels[n] ?? n;
  const csv = () => download("operating-point.csv", ["name,value,unit", ...r.vectors.map((v) => `${csvText(name(v.name))},${v.re[0]},${unitOf(v)}`)].join("\n"), "text/csv");
  return (
    <div className="op-wrap">
      <TruthView />
      <div className="op-toolbar">
        <h4>DC operating point</h4>
        <button className="btn small" onClick={csv}>
          Export CSV
        </button>
      </div>
      <div className="op-grid">
        {tol && <ToleranceView r={r} label={name} />}
        <table className="op-table">
          <thead>
            <tr>
              <th>Node</th>
              <th>Voltage</th>
            </tr>
          </thead>
          <tbody>
            {volts.map((v) => (
              <tr key={v.name}>
                <td>{name(v.name)}</td>
                <td className="num">{eng(v.re[0], "V", 5)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="op-table">
          <thead>
            <tr>
              <th>Branch</th>
              <th>Current</th>
            </tr>
          </thead>
          <tbody>
            {amps.map((v) => (
              <tr key={v.name}>
                <td>{name(v.name)}</td>
                <td className="num">{eng(v.re[0], "A", 5)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <PowerView r={r} />
      </div>
    </div>
  );
}

/**
 * Name the net a voltage trace measures, from the signal list: "V(Q1.C)" becomes "LED_K". It puts a
 * label on one of the net's wires (as the wire Inspector does); the next run plots it by that name.
 */
function NameNetButton({ vector, shown }: { vector: string; shown: string }) {
  const nameNet = useStore((s) => s.nameNet);
  const viewing = useStore((s) => s.viewing);
  const circuit = useStore((s) => s.circuit);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const m = /^v\(([^()]+)\)$/i.exec(vector);
  if (!m || viewing) return null;
  const net = m[1].toLowerCase();
  const wire = () => [...extractNets(circuit).wireNets].find(([, n]) => n.toLowerCase() === net)?.[0];
  if (!editing)
    return (
      <button
        className="link trace-rename"
        title={msg ?? `Name this net (now ${shown})`}
        aria-label={`Name the net of ${shown}`}
        onClick={() => {
          setText("");
          setMsg(null);
          setEditing(true);
        }}
      >
        ✎
      </button>
    );
  const done = () => {
    const name = text.trim();
    setEditing(false);
    if (!name) return;
    const w = wire();
    if (!w) return setMsg("No wire on this net to put a label on: draw one, or name it from a wire.");
    const err = nameNet(w, name);
    setMsg(err ?? `Named ${name}: run again to plot it by that name.`);
  };
  return (
    <input
      className="input small trace-rename-input"
      autoFocus
      aria-label={`New name for ${shown}`}
      placeholder="e.g. Vout"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => (e.key === "Enter" ? (e.target as HTMLInputElement).blur() : e.key === "Escape" && (setText(""), setEditing(false)))}
      spellCheck={false}
    />
  );
}

/** An expression that works in this run, to show as the example: two of its own voltages. */
function exprHint(r: SimResult, labels: Record<string, string>): string {
  const names = [...new Set(r.vectors.filter((v) => v.type === "voltage" && labels[v.name] && !/ω|^P\(/.test(labels[v.name])).map((v) => labels[v.name].split(" @ ")[0]))];
  // probes first: they are the signals the reader chose
  names.sort((a, b) => Number(/[()]/.test(a)) - Number(/[()]/.test(b)));
  const find = (n: string) => names.find((x) => x.toLowerCase().replace(/^v\((.*)\)$/, "$1") === n);
  const top = find("out") ?? names[1] ?? names[0];
  const bottom = find("in") ?? names.find((n) => n !== top);
  const v = (n: string) => (/[()]/.test(n) ? n : `V(${n})`);
  return !top ? "V(out)/V(in)" : bottom ? `${v(top)}/${v(bottom)}` : `2*${v(top)}`;
}

/**
 * Add a computed trace: V(out)/V(in), V(a)-V(b), V(out)*I(R1). It is worked out again for every run,
 * and one that has no value in this run stays listed with the reason. A sweep gets one per run.
 */
function ExprBox({ r, labels }: { r: SimResult; labels: Record<string, string> }) {
  const errors = useStore((s) => s.exprErrors);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const hint = useMemo(() => exprHint(r, labels), [r, labels]);
  const add = () => {
    if (!text.trim()) return;
    const why = addExpr(text);
    setErr(why);
    if (!why) setText("");
  };
  return (
    <div className="expr-box">
      <input
        className={`input small${err ? " invalid" : ""}`}
        placeholder={`Add expression: ${hint}`}
        title={`A trace computed from others, such as ${hint}. Divide two voltages for a gain, subtract them for a differential voltage, multiply a voltage by a current for power. Functions: abs, sqrt, db. In a transient run or DC sweep, also d(…) for the slope and integ(…) for the running total.`}
        value={text}
        onChange={(e) => (setText(e.target.value), setErr(null))}
        onKeyDown={(e) => e.key === "Enter" && add()}
      />
      {err && <p className="expr-err">{err}</p>}
      {Object.entries(errors).map(([src, why]) => (
        <p key={src} className="expr-gone muted small">
          <span title={why}>
            {src}: {why}
          </span>
          <button className="link" aria-label={`Remove the expression ${src}`} title="Remove this expression" onClick={() => removeExpr(src)}>
            ✕
          </button>
        </p>
      ))}
    </div>
  );
}

function Charts({ r }: { r: SimResult }) {
  const traces = useStore((s) => s.traces);
  const set = useStore((s) => s.set);
  const plotMode = useStore((s) => s.plotMode);
  const nl = useStore((s) => s.resultNetlist);
  const circuit = useStore((s) => s.circuit);
  const cursors: Cursors = useStore((s) => s.plotCursors);
  const setCursors = (c: Cursors | ((c: Cursors) => Cursors)) => set({ plotCursors: typeof c === "function" ? c(useStore.getState().plotCursors) : c });
  const [filter, setFilter] = useState("");
  const playT = useStore((s) => (r.kind === "tran" ? s.playT : null));
  const labels = useMemo(() => vectorLabels(nl, circuit), [nl, circuit]);
  const xi = xInfo(r);
  const x = r.x?.re ?? [];

  // the spectrum and power views are for transient runs; other runs show the overlay instead
  const xyFits = r.kind === "tran" || r.kind === "dc";
  const mode = ((plotMode === "spectrum" || plotMode === "power") && r.kind !== "tran") || (plotMode === "xy" && !xyFits) ? "overlay" : plotMode;
  const [xPick, setXPick] = useState("");
  const span = useMemo(() => (r.kind === "tran" && x.length > 1 ? spectrumSpan(x, acPeriod(circuit)) : null), [r, x, circuit]);
  const visibleNames = r.vectors.filter((v) => traces[v.name]?.visible).map((v) => v.name).join("\n");
  const spectra = useMemo(() => {
    if (mode !== "spectrum" || !span) return null;
    const out = new Map<string, { f: number[]; amp: number[] }>();
    for (const v of r.vectors) if (visibleNames.split("\n").includes(v.name)) out.set(v.name, spectrum(x, v.re, span));
    return out;
  }, [mode, span, r, x, visibleNames]);

  const [magMode, setMagMode] = usePref<"dB" | "lin">("magMode", "dB");
  const [phaseMode, setPhaseMode] = usePref<"unwrap" | "wrap">("phaseMode", "unwrap");
  const [measOn, setMeasOn] = usePref<"on" | "off">("measure", "on");
  const derived = useMemo(() => {
    const m = new Map<string, { mag?: number[]; phase?: number[]; db?: number[] }>();
    if (r.complex)
      for (const v of r.vectors) {
        const db = magDb(v);
        const ph = phaseDeg(v);
        m.set(v.name, {
          db,
          mag: magMode === "lin" || isOhmic(v) ? magnitude(v) : db,
          phase: phaseMode === "wrap" ? ph.map(wrapDeg) : ph,
        });
      }
    return m;
  }, [r, magMode, phaseMode]);
  const visible = r.vectors.filter((v) => traces[v.name]?.visible);
  // the axis names a unit only when every plotted signal has it
  const magUnits = [...new Set(visible.filter((v) => !isOhmic(v)).map(unitOf))];
  const magUnit = magMode === "dB" ? "dB" : magUnits.length === 1 ? magUnits[0] : "";
  // swept runs are named "v(out) @ R1=2k": label the base vector, keep the run
  const label = (n: string) => {
    const { base, run } = splitSwept(n);
    const l = labels[base] ?? base;
    return run ? `${l} @ ${run}` : l;
  };
  const allLabels = useMemo(() => Object.fromEntries(r.vectors.map((v) => [v.name, label(v.name)])), [r, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const color = (n: string) => traces[n]?.color ?? "#888";

  const onCursor = (k: "a" | "b", v: number) => setCursors((c) => ({ ...c, [k]: v }));

  const setTrace = (name: string, p: Partial<{ visible: boolean; color: string }>) => set({ traces: { ...traces, [name]: { ...traces[name], ...p } } });

  // the spread of the tolerance runs behind each curve, once they are all in
  const tol = useStore((s) => s.tolResult);
  const bands = useMemo(() => {
    const out = new Map<string, { y: ReturnType<typeof band>; phase: ReturnType<typeof band> }>();
    if (!tol?.done || !x.length) return out;
    for (const name of visibleNames.split("\n").slice(0, 6)) {
      const runs = tol.runs.flatMap((q) => {
        const v = q.vectors.find((o) => o.name === name);
        return v && q.x ? [{ x: q.x, v }] : [];
      });
      if (!runs.length) continue;
      const mag = (v: (typeof runs)[number]["v"]) => (!r.complex ? v.re : magMode === "dB" && !isOhmic(v) ? magDb(v) : magnitude(v));
      out.set(name, {
        y: band(runs.map((q) => ({ x: q.x, y: mag(q.v) })), x),
        phase: r.complex && phaseMode === "unwrap" ? band(runs.map((q) => ({ x: q.x, y: phaseDeg(q.v) })), x) : null,
      });
    }
    return out;
  }, [tol, x, visibleNames, r.complex, magMode, phaseMode]);

  // the held run's curves, at this run's points
  const held = useStore((s) => s.held);
  const heldVisible = useMemo(() => {
    const out = new Map<string, { v: Vector; y: number[]; drawn?: number[]; phase?: number[] }>();
    if (!held || x.length < 2) return out;
    for (const name of visibleNames.split("\n")) {
      const v = heldSignal(held, r, allLabels[name]);
      if (!v) continue;
      const y = !r.complex ? v.re : magMode === "dB" && !isOhmic(v) ? magDb(v) : magnitude(v);
      const ph = r.complex && !held.noPhase?.includes(allLabels[name]) ? phaseDeg(v) : null;
      const at = heldOn(held, y, x);
      out.set(name, { v, y: at, ...(held.measured && r.kind === "tran" ? { drawn: withSpikes({ x: held.x, y }, x, at) } : {}), ...(ph ? { phase: phaseMode === "wrap" ? heldOn(held, ph.map(wrapDeg), x) : sameTurn(heldOn(held, ph, x), derived.get(name)?.phase) } : {}) });
    }
    return out;
  }, [held, r, x, visibleNames, allLabels, magMode, phaseMode]);
  /** a plot's series, each held one behind its own */
  const withHeld = (series: PlotSeries[], what: "y" | "phase" = "y"): PlotSeries[] =>
    series.flatMap((s) => {
      const of = heldVisible.get(s.key);
      const values = what === "y" ? (of?.drawn ?? of?.y) : of?.phase;
      return values ? [{ ...s, key: `${s.key} held`, label: `${s.label} ${held!.measured ? "(measured)" : "(held)"}`, values, band: null, held: true }, s] : [s];
    });

  const plotsRef = useRef<HTMLDivElement>(null);
  // the X of an X-Y plot: any signal in the list, the first one ticked to begin with
  const xBases = [...new Set(r.vectors.map((v) => splitSwept(v.name).base))].filter((n) => labels[n] || isExpr(n) || visible.some((v) => splitSwept(v.name).base === n));
  const xBase = xBases.includes(xPick) ? xPick : visible.length ? splitSwept(visible[0].name).base : "";
  let plots: React.ReactNode;
  if (!visible.length) {
    plots = <p className="muted pad">Select signals on the left to plot them.</p>;
  } else if (r.complex) {
    const magOf = (vs: typeof visible): PlotSeries[] => vs.map((v) => ({ key: v.name, label: label(v.name), color: color(v.name), values: derived.get(v.name)!.mag!, unit: magMode === "lin" || isOhmic(v) ? unitOf(v) : "dB", axis: 0, band: bands.get(v.name)?.y }));
    // impedances apart, in ohms over decades: decibels would say nothing
    const [gains, ohmic] = [visible.filter((v) => !isOhmic(v)), visible.filter(isOhmic)];
    const ohmicUnits = [...new Set(ohmic.map(unitOf))];
    const ph: PlotSeries[] = visible.map((v) => ({ key: v.name, label: label(v.name), color: color(v.name), values: derived.get(v.name)!.phase!, unit: "°", axis: 0, band: bands.get(v.name)?.phase }));
    plots = (
      <>
        {gains.length > 0 && <Plot x={x} series={withHeld(magOf(gains))} xLog xUnit="Hz" yUnits={[magUnit]} cursors={cursors} onCursor={onCursor} title={magMode === "lin" ? "Magnitude" : "Magnitude (dB)"} />}
        {ohmic.length > 0 && <Plot x={x} series={withHeld(magOf(ohmic))} xLog yLog xUnit="Hz" yUnits={[ohmicUnits.length === 1 ? ohmicUnits[0] : ""]} cursors={cursors} onCursor={onCursor} title={ohmicUnits.join() === "S" ? "Admittance" : "Impedance"} />}
        <Plot x={x} series={withHeld(ph, "phase")} xLog xUnit="Hz" yUnits={["°"]} cursors={cursors} onCursor={onCursor} title="Phase" />
      </>
    );
  } else {
    const toSeries = (v: (typeof visible)[number]): PlotSeries => ({
      key: v.name,
      label: label(v.name),
      color: color(v.name),
      values: v.re,
      unit: unitOf(v),
      axis: v.type === "current" ? 1 : 0,
      band: bands.get(v.name)?.y,
    });
    // the left axis carries everything but currents; label it with their unit when they share one
    const left = [...new Set(visible.filter((v) => v.type !== "current").map(unitOf))];
    const units: [string, string] = [left.length === 1 ? left[0] : left.length ? "" : "V", "A"];
    const first = spectra?.values().next().value;
    if (spectra && first && span) {
      // show up to the 40th harmonic of the AC sources (zoom out by double-clicking for the rest)
      const T = acPeriod(circuit);
      const fmax = T && span.periodic ? 40 / T : first.f[first.f.length - 1];
      const n = Math.max(2, first.f.findIndex((f) => f > fmax));
      const fx = first.f.slice(0, n);
      plots = (
        <Plot
          x={fx}
          series={visible.map((v) => ({ ...toSeries(v), values: spectra.get(v.name)!.amp.slice(0, n), band: null }))}
          xLog={false}
          xUnit="Hz"
          yUnits={units}
          cursors={{}}
          onCursor={() => {}}
          sync="spectrum"
          title={`Amplitude spectrum, ${eng(span.t0, "s")} to ${eng(span.t1, "s")}${span.periodic ? "" : " (Hann window)"}`}
        />
      );
    } else if (mode === "xy" && xBase) {
      const [i0, i1] = windowSlice(x, cursorWindow(x, cursors));
      const curves = visible.flatMap((v) => {
        const { base, run } = splitSwept(v.name);
        // each run of a sweep against its own run of the X signal
        const against = base === xBase ? undefined : r.vectors.find((q) => { const s = splitSwept(q.name); return s.base === xBase && s.run === run; });
        return against ? [{ key: v.name, label: label(v.name), color: color(v.name), unit: unitOf(v), x: against.re.slice(i0, i1), y: v.re.slice(i0, i1) }] : [];
      });
      const xVec = r.vectors.find((v) => splitSwept(v.name).base === xBase)!;
      plots = curves.length ? <XYPlot curves={curves} xLabel={label(xBase)} xUnit={unitOf(xVec)} at={x.slice(i0, i1)} atUnit={xi.unit} /> : <p className="muted pad">Tick another signal on the left, to plot it against {label(xBase)}.</p>;
    } else if (mode === "stack") {
      plots = visible.map((v) => <Plot key={v.name} x={x} series={withHeld([toSeries(v)])} yLog={r.kind === "noise"} xLog={xi.log} xUnit={xi.unit} yUnits={[unitOf(v), "A"]} cursors={cursors} onCursor={onCursor} marker={playT} />);
    } else {
      plots = <Plot x={x} series={withHeld(visible.map(toSeries))} yLog={r.kind === "noise"} xLog={xi.log} xUnit={xi.unit} yUnits={units} cursors={cursors} onCursor={onCursor} marker={playT} />;
    }
  }

  // helper vectors that parts create internally are listed only when you search for them
  const filtered = r.vectors.filter((v) =>
    // from a schematic every real branch current has a label (I(R1)), so unlabelled currents are internal too
    !filter
      ? isExpr(v.name) || labels[splitSwept(v.name).base] || (!isInternal(splitSwept(v.name).base) && !(nl && v.type === "current"))
      : label(v.name).toLowerCase().includes(filter.toLowerCase()) || v.name.includes(filter.toLowerCase()),
  );

  // the power table takes the place of the plot and of what is measured on it
  const tableOnly = mode === "power" && !!nl;
  const noiseTable = r.kind === "noise" && !!nl?.noise && x.length > 1;
  const swept = visible.some((v) => splitSwept(v.name).run);

  // data measured on the bench, over this run
  const compareFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv,.tsv,.txt,text/csv,text/plain";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      if (f.size > 50e6) return useStore.getState().showToast("That file is over 50 MB. Save fewer points on the instrument.");
      const plotted = visible.map((v) => allLabels[v.name]).filter(Boolean);
      const signals = [...new Set([...plotted, ...r.vectors.filter((v) => !isInternal(v.name) || /^[IPω]/.test(allLabels[v.name] ?? "")).map((v) => allLabels[v.name]).filter(Boolean)])];
      set({ modal: { kind: "measured", file: f.name, text: await f.text(), r, labels: allLabels, signals } });
    };
    input.click();
  };
  const savePicture = async () => {
    const host = plotsRef.current;
    const png = host && (await plotPicture(host, circuit.title, visible.filter((v) => mode !== "xy" || splitSwept(v.name).base !== xBase).flatMap((v) => [{ label: label(v.name), color: color(v.name) }, ...(mode !== "spectrum" && mode !== "xy" && heldVisible.has(v.name) ? [{ label: `${label(v.name)} (${held?.measured ? "measured" : "held"}, dotted)`, color: color(v.name) }] : [])])));
    if (png) downloadBlob(`${circuit.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || r.kind}-plot.png`, png);
    else useStore.getState().showToast("The picture couldn't be made.");
  };

  return (
    <div className="charts">
      <aside className="trace-list" aria-label="Signals">
        <input className="input small" placeholder="Filter signals" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <div className="trace-actions">
          <button className="link" onClick={() => set({ traces: Object.fromEntries(Object.entries(traces).map(([k, t]) => [k, { ...t, visible: filtered.some((v) => v.name === k) || t.visible }])) })}>
            All
          </button>
          <button className="link" onClick={() => set({ traces: Object.fromEntries(Object.entries(traces).map(([k, t]) => [k, { ...t, visible: false }])) })}>
            None
          </button>
        </div>
        <ExprBox r={r} labels={allLabels} />
        <ul>
          {filtered.map((v) => (
            <li key={v.name} className="trace">
              <label>
                <input type="checkbox" checked={!!traces[v.name]?.visible} onChange={(e) => setTrace(v.name, { visible: e.target.checked })} />
                <span className="trace-name" title={v.name}>
                  {label(v.name)}
                </span>
              </label>
              {isExpr(v.name) ? (
                <button className="link trace-rename" title="Remove this expression" aria-label={`Remove the expression ${splitSwept(v.name).base.slice(EXPR_PREFIX.length)}`} onClick={() => removeExpr(splitSwept(v.name).base.slice(EXPR_PREFIX.length))}>
                  ✕
                </button>
              ) : (
                <NameNetButton vector={splitSwept(v.name).base} shown={label(v.name)} />
              )}
              <input type="color" aria-label={`Color of ${label(v.name)}`} value={color(v.name)} onChange={(e) => setTrace(v.name, { color: e.target.value })} />
            </li>
          ))}
        </ul>
      </aside>
      <div className="chart-main">
        <div className="chart-toolbar">
          {!r.complex && (
            <div className="seg" role="group" aria-label="Plot layout">
              <button className={mode === "overlay" ? "on" : ""} onClick={() => set({ plotMode: "overlay" })}>
                Overlay
              </button>
              <button className={mode === "stack" ? "on" : ""} onClick={() => set({ plotMode: "stack" })}>
                Stack
              </button>
              {xyFits && (
                <button className={mode === "xy" ? "on" : ""} onClick={() => set({ plotMode: "xy" })} title="One signal against another: hysteresis, a diode's curve, Lissajous figures">
                  X-Y
                </button>
              )}
              {r.kind === "tran" && (
                <button className={mode === "spectrum" ? "on" : ""} onClick={() => set({ plotMode: "spectrum" })} title="Amplitude against frequency: harmonics and distortion">
                  Spectrum
                </button>
              )}
              {r.kind === "tran" && nl && (
                <button className={mode === "power" ? "on" : ""} onClick={() => set({ plotMode: "power" })} title="The power each part supplies or takes, and the efficiency">
                  Power
                </button>
              )}
            </div>
          )}
          {mode === "xy" && xBase && (
            <label className="xy-pick small">
              X{" "}
              <select className="input small" aria-label="X signal" value={xBase} onChange={(e) => setXPick(e.target.value)}>
                {xBases.map((n) => (
                  <option key={n} value={n}>
                    {label(n)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {r.complex && (
            <>
              <div className="seg" role="group" aria-label="Magnitude scale">
                <button className={magMode === "dB" ? "on" : ""} onClick={() => setMagMode("dB")} title="Magnitude in decibels">
                  dB
                </button>
                <button className={magMode === "lin" ? "on" : ""} onClick={() => setMagMode("lin")} title="Magnitude in volts (or amps)">
                  Linear
                </button>
              </div>
              <div className="seg" role="group" aria-label="Phase display">
                <button className={phaseMode === "unwrap" ? "on" : ""} onClick={() => setPhaseMode("unwrap")} title="Continuous phase (no jumps at ±180°)">
                  Unwrapped
                </button>
                <button className={phaseMode === "wrap" ? "on" : ""} onClick={() => setPhaseMode("wrap")} title="Phase folded into −180°…+180°">
                  ±180°
                </button>
              </div>
            </>
          )}
          {(r.complex || r.kind === "tran") && !tableOnly && (
            <button className={`btn small${measOn === "on" ? " on" : ""}`} aria-pressed={measOn === "on"} onClick={() => setMeasOn(measOn === "on" ? "off" : "on")} title={mode === "spectrum" ? "Show harmonics and distortion for the plotted signals" : "Show measurements for the plotted signals"}>
              Measure
            </button>
          )}
          <span className="muted small hint">{tableOnly || mode === "xy" ? "" : mode === "spectrum" ? "Drag: zoom · Double-click: reset" : "Click: cursor A · Shift+click: cursor B · Drag: zoom · Double-click: reset"}</span>
          {/* always there (disabled with no cursors), so the buttons never move under the pointer */}
          {!tableOnly && mode !== "spectrum" && x.length > 1 && (
            <button
              className={`btn small${held ? " on" : ""}`}
              aria-pressed={!!held}
              disabled={!held && r.vectors.some((v) => splitSwept(v.name).run)}
              onClick={() => set({ held: held ? null : hold(r, allLabels) })}
              title={held ? (held.measured ? `Stop comparing with ${held.measured}` : "Stop comparing with the held run") : "Keep this run on the plot, dashed, to compare the next ones with"}
            >
              {held ? "Release" : "Hold"}
            </button>
          )}
          {!tableOnly && mode !== "spectrum" && mode !== "xy" && x.length > 1 && (
            <button className="btn small" disabled={r.vectors.some((v) => splitSwept(v.name).run)} onClick={compareFile} title="Draw what you measured on the bench over this run: a CSV file from an oscilloscope or a network analyser">
              Import CSV
            </button>
          )}
          <button className="btn small" onClick={() => setCursors({})} disabled={cursors.a == null && cursors.b == null}>
            Clear cursors
          </button>
          {!tableOnly && visible.length > 0 && (
            <button className="btn small" onClick={savePicture} title="Download the plot as a PNG picture">
              Picture
            </button>
          )}
          <button className="btn small" onClick={() => download(`${r.kind}-results.csv`, toCSV(r, allLabels), "text/csv")}>
            Export CSV
          </button>
        </div>
        {r.kind === "tran" && !tableOnly && x.length > 1 && <PlaybackBar t0={x[0]} t1={x[x.length - 1]} />}
        {tableOnly ? (
          <div className="power-pane">
            <PowerView r={r} />
          </div>
        ) : (
          <div className={noiseTable || tol ? "beside" : "alone"}>
            <div ref={plotsRef} className={`plots n${r.complex ? 2 : mode === "stack" ? Math.min(visible.length, 6) : 1}${r.complex ? " paired" : ""}`}>{plots}</div>
            {(noiseTable || tol) && (
              <div className="side">
                {tol && <ToleranceView r={r} label={label} />}
                {noiseTable && <NoiseView r={r} />}
              </div>
            )}
          </div>
        )}
        {!tableOnly && <div className={`chart-below${swept ? " swept" : ""}`}>
          {measOn === "on" && mode === "spectrum" && visible.length > 0 && <HarmonicsTable r={r} names={visible.map((v) => v.name)} label={label} color={color} circuit={circuit} />}
          {mode !== "spectrum" && swept && <CornerTable r={r} names={visible.map((v) => v.name)} label={label} derived={derived} cursors={cursors} />}
          {measOn === "on" && mode !== "spectrum" && (r.complex || r.kind === "tran") && visible.length > 0 && (
            <MeasureStrip r={r} names={visible.map((v) => v.name)} label={label} color={color} derived={derived} cursors={cursors} />
          )}
          {mode !== "spectrum" && (cursors.a != null || cursors.b != null) && visible.length > 0 && (
            <div className="cursor-wrap">
              <CursorTable held={heldVisible} r={r} cursors={cursors} visible={visible.map((v) => v.name)} label={label} color={color} derived={derived} xUnit={xi.unit} linear={magMode === "lin"} />
            </div>
          )}
        </div>}
      </div>
    </div>
  );
}

/** What the table always has, by the names the measurements go by. */
const IN_TABLE = new Set(["Minimum", "Maximum", "Peak-to-peak", "Value"]);

/** The worst case of each plotted signal across a sweep's runs, with the measurements the user added. */
function CornerTable({
  r,
  names,
  label,
  derived,
  cursors,
}: {
  r: SimResult;
  names: string[];
  label(n: string): string;
  derived: Map<string, { db?: number[]; mag?: number[] }>;
  cursors: Cursors;
}) {
  // the columns the user chose, kept for the next sweep
  const [chosen, setChosen] = usePref<string>("cornerColumns", "");
  const picked = useMemo(() => chosen.split("|").filter(Boolean), [chosen]);
  const gate = cursorWindow(r.x?.re ?? [], cursors);
  const ohm = (base: string) => r.complex && r.vectors.some((v) => splitSwept(v.name).base === base && isOhmic(v));
  const rows = useMemo(() => cornerRows(r, names, gate, (n) => (ohm(splitSwept(n).base) ? derived.get(n)?.mag : derived.get(n)?.db)), [r, names.join("\n"), gate?.[0], gate?.[1], derived]); // eslint-disable-line react-hooks/exhaustive-deps
  const numbers = useMemo(() => cornerNumbers(r, names, cursors), [r, names.join("\n"), cursors.a, cursors.b]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return null;
  const unitFor = (base: string) => (r.complex && !ohm(base) ? "dB" : unitOf(r.vectors.find((v) => splitSwept(v.name).base === base) ?? { name: base, type: "voltage", re: [] }));
  const all = [...new Set([...numbers.values()].flatMap((m) => [...m.keys()]))].filter((l) => !IN_TABLE.has(l));
  const extra = picked.filter((l) => all.includes(l));
  const offered = all.filter((l) => !extra.includes(l));
  return (
    <div className="corner-wrap">
      <table className="corner-table" aria-label="Worst case across the sweep">
        <thead>
          <tr>
            <th>Worst case{gate ? " (between cursors)" : ""}</th>
            {rows[0].cols.map((c) => (
              <th key={c.what}>{c.what}</th>
            ))}
            {extra.map((l) => (
              <th key={l}>
                {l}
                <button className="corner-less" aria-label={`Remove ${l} from the table`} title="Remove this column" onClick={() => setChosen(picked.filter((q) => q !== l).join("|"))}>
                  ×
                </button>
              </th>
            ))}
            {offered.length > 0 && (
              <th>
                <select className="input small" aria-label="Add a measurement to the table" value="" onChange={(e) => setChosen([...picked, e.target.value].join("|"))}>
                  <option value="">+ Add a measurement</option>
                  {offered.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.base}>
              <td>
                {label(row.base)} <span className="muted">· {row.runs} {row.runs === 1 ? "run" : "runs"}</span>
              </td>
              {row.cols.map((c) => (
                <td key={c.what}>
                  <b>{unitFor(row.base) === "dB" ? `${c.value.toFixed(2)} dB` : eng(c.value, unitFor(row.base), 4)}</b>
                  <span className="muted small"> at {c.run}</span>
                </td>
              ))}
              {extra.map((l) => {
                const n = numbers.get(row.base)?.get(l);
                return (
                  <td key={l}>
                    {!n ? (
                      <span className="muted">—</span>
                    ) : (
                      <>
                        <b>{show(n.lo.value, n.unit)}</b>
                        <span className="muted small"> at {n.lo.run}</span> to <b>{show(n.hi.value, n.unit)}</b>
                        <span className="muted small"> at {n.hi.run}</span>
                        {n.runs < row.runs && <span className="muted small"> ({n.runs} of {row.runs} runs have one)</span>}
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Measurements for up to four plotted signals: corner frequencies, swing, RMS, rise time… */
function MeasureStrip({
  r,
  names,
  label,
  color,
  derived,
  cursors,
}: {
  r: SimResult;
  names: string[];
  label(n: string): string;
  color(n: string): string;
  derived: Map<string, { db?: number[] }>;
  cursors: Cursors;
}) {
  const x = r.x?.re ?? [];
  // like a scope's gated measurements: with both cursors placed, measure only between them
  const gate = cursorWindow(x, cursors);
  const held = useStore((s) => s.held);
  const rows = useMemo(() => {
    const [i0, i1] = windowSlice(x, gate);
    const xs = x.slice(i0, i1);
    // the first signal that repeats, or keeps in step with one that does: a short window can hold too few of its edges to say
    const own = (n: string) => r.vectors.find((q) => q.name === n)!.re.slice(i0, i1);
    const four = names.slice(0, 4);
    const sure = r.kind === "tran" ? four.find((n) => tranMeasures(xs, own(n), "").some(([k]) => k === "Frequency")) : undefined;
    const ref = sure && four.find((n) => n === sure || phaseAgainst(xs, own(n), own(sure)));
    return names.slice(0, 4).map((n) => {
      const v = r.vectors.find((q) => q.name === n)!;
      return { was: heldMeasures(n), off: offBy(n), n, m: isLoopGain(n) ? loopMeasures(xs, magDb(v).slice(i0, i1), phaseDeg(v).slice(i0, i1)) : r.complex && isOhmic(v) ? impedanceMeasures(xs, magnitude(v).slice(i0, i1), unitOf(v)) : r.complex ? acMeasures(xs, (derived.get(n)?.db ?? []).slice(i0, i1)) : [...tranMeasures(xs, v.re.slice(i0, i1), unitOf(v)), ...phase(n, (q) => r.vectors.find((w) => w.name === q), x)] };
    });
    // how far a signal is behind the first one listed that repeats, in this run or in the held one
    function phase(n: string, find: (n: string) => Vector | null | undefined, xs: number[]): Measure[] {
      if (r.kind !== "tran") return [];
      const [k0, k1] = windowSlice(xs, gate);
      const t = xs.slice(k0, k1);
      const [v, w] = [find(n), ref && find(ref)];
      if (!ref || ref === n || !v || !w) return [];
      const p = phaseAgainst(t, v.re.slice(k0, k1), w.re.slice(k0, k1));
      if (!p) return [];
      const when = Math.abs(p.deg) < 0.05 ? "in step" : p.delay === null ? "between the fundamentals" : `${eng(Math.abs(p.delay), "s", 3)} ${p.delay > 0 ? "later" : "earlier"}`;
      return [[`Phase from ${label(ref)}`, `${p.deg.toFixed(1)}° (${when})`, p.deg, "°"]];
    }
    // how far the simulation is from what was measured
    function offBy(n: string): [string, string] | null {
      const v = held?.measured ? heldSignal(held, r, label(n)) : null;
      const now = r.vectors.find((q) => q.name === n)!;
      if (!v || !held) return null;
      const db = r.complex && !isOhmic(now);
      const read = (q: Vector) => (db ? magDb(q) : r.complex ? magnitude(q) : q.re);
      // a sweep from high to low, turned round
      const down = xs.length > 1 && xs[0] > xs[xs.length - 1];
      const turn = (a: number[]) => (down ? [...a].reverse() : a);
      const d = apart(turn(xs), turn(read(now).slice(i0, i1)), { x: held.x, y: read(v) }, db);
      return d && (d.at !== undefined ? ["Most apart", `${d.value > 0 ? "+" : ""}${d.value.toFixed(2)} dB @ ${eng(d.at, "Hz", 3)}`] : ["RMS difference", `${eng(d.value, unitOf(now), 3)}${held.moved ? ` (moved by ${eng(held.moved, "s", 3)})` : ""}`]);
    }
    // the held run's own samples, over the same window
    function heldMeasures(n: string): Map<string, string> {
      const v = heldSignal(held, r, label(n));
      if (!v || !held) return new Map();
      // an instrument's record goes on past the run: only the part they share is compared
      const [h0, h1] = windowSlice(held.x, gate ?? (held.measured ? [Math.min(x[0], x[x.length - 1]), Math.max(x[0], x[x.length - 1])] : null));
      const hx = held.x.slice(h0, h1);
      const cut = (ys: number[]) => ys.slice(h0, h1);
      // a gain that was measured without its phase has a crossover, and no margins
      const bare = !!held.noPhase?.includes(label(n));
      const m = isLoopGain(n) ? loopMeasures(hx, cut(magDb(v)), cut(phaseDeg(v))).filter(([k]) => !bare || k === "Crossover" || k === "Low-frequency loop gain") : r.complex && isOhmic(v) ? impedanceMeasures(hx, cut(magnitude(v)), unitOf(v)) : r.complex ? acMeasures(hx, cut(magDb(v))) : [...tranMeasures(hx, cut(v.re), unitOf(v)), ...phase(n, (q) => heldSignal(held, r, label(q)), held.x)];
      return new Map(m.map(([k, val]) => [k, val]));
    }
  }, [r, x, names, derived, held, gate?.[0], gate?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="measure-strip" aria-label="Measurements">
      {gate && (
        <span className="muted small">
          Measured between the cursors, {eng(gate[0], r.complex ? "Hz" : "s", 3)} to {eng(gate[1], r.complex ? "Hz" : "s", 3)}. Clear the cursors to measure the whole run.
        </span>
      )}
      {!gate && r.kind === "tran" && x.length > 2 && (
        <span className="muted small">
          Measured over the whole run, start-up included.{" "}
          <button
            className="link"
            title="Place the cursors on the second half of the run, in whole cycles of the AC or pulse source: ripple instead of 0 → peak"
            onClick={() => {
              const [a, b] = settledWindow(x, useStore.getState().circuit);
              useStore.getState().set({ plotCursors: { a, b } });
            }}
          >
            Measure once settled
          </button>
        </span>
      )}
      {rows.map(({ n, m, was, off }) => (
        <div key={n} className="measure-row">
          <span className="measure-name">
            <span className="swatch" style={{ background: color(n) }} /> {label(n)}
          </span>
          {m.length ? (
            m.map(([k, val]) => (
              <span key={k} className="measure">
                <span className="muted">{k}</span> {val}
                {was.has(k) && was.get(k) !== val && <span className="muted"> ({held?.measured ? "measured" : "was"} {was.get(k)})</span>}
              </span>
            ))
          ) : (
            <span className="muted">—</span>
          )}
          {off && (
            <span className="measure" title="Between the simulation and what was measured">
              <span className="muted">{off[0]}</span> {off[1]}
            </span>
          )}
        </div>
      ))}
      {names.length > 4 && <span className="muted small">Measuring the first 4 signals.</span>}
    </div>
  );
}

function CursorTable({
  r,
  cursors,
  visible,
  label,
  color,
  derived,
  xUnit,
  linear,
  held,
}: {
  held: Map<string, { v: Vector; y: number[]; phase?: number[] }>;
  /** a frequency response's magnitudes are in the signals' own units, not dB */
  linear?: boolean;
  r: SimResult;
  cursors: Cursors;
  visible: string[];
  label(n: string): string;
  color(n: string): string;
  derived: Map<string, { mag?: number[]; phase?: number[] }>;
  xUnit: string;
}) {
  
  const heldAs = useStore((q) => (q.held?.measured ? "measured" : "held"));const x = r.x?.re ?? [];
  const at = (vals: number[], c?: number) => (c == null ? undefined : interp(x, vals, c));
  const f = (v: number | undefined, u: string) => (v == null || Number.isNaN(v) ? "—" : eng(v, u, 4));
  const dx = cursors.a != null && cursors.b != null ? cursors.b - cursors.a : undefined;
  const rows: { name: string; color: string; unit: string; vals: number[] }[] = [];
  for (const n of visible) {
    const v = r.vectors.find((q) => q.name === n)!;
    if (r.complex) {
      rows.push({ name: `${label(n)} ${isOhmic(v) ? "size" : "|gain|"}`, color: color(n), unit: linear || isOhmic(v) ? unitOf(v) : "dB", vals: derived.get(n)!.mag! });
      rows.push({ name: `${label(n)} phase`, color: color(n), unit: "°", vals: derived.get(n)!.phase! });
    } else rows.push({ name: label(n), color: color(n), unit: unitOf(v), vals: v.re });
    const h = held.get(n);
    if (!h) continue;
    rows.push({ name: `${label(n)}${r.complex ? (isOhmic(v) ? " size" : " |gain|") : ""} (${heldAs})`, color: color(n), unit: r.complex && !linear && !isOhmic(v) ? "dB" : unitOf(v), vals: h.y });
    if (h.phase) rows.push({ name: `${label(n)} phase (${heldAs})`, color: color(n), unit: "°", vals: h.phase });
  }
  return (
    <table className="cursor-table">
      <thead>
        <tr>
          <th />
          <th className="ca">A = {f(cursors.a, xUnit)}</th>
          <th className="cb">B = {f(cursors.b, xUnit)}</th>
          <th>
            Δ = {f(dx, xUnit)}
            {dx && xUnit === "s" ? ` (1/Δ = ${eng(1 / Math.abs(dx), "Hz", 4)})` : ""}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const a = at(row.vals, cursors.a);
          const b = at(row.vals, cursors.b);
          return (
            <tr key={row.name}>
              <td>
                <span className="swatch" style={{ background: row.color }} /> {row.name}
              </td>
              <td className="num">{f(a, row.unit)}</td>
              <td className="num">{f(b, row.unit)}</td>
              <td className="num">{a != null && b != null ? f(b - a, row.unit) : "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const SPEEDS: [string, string][] = [
  ["fit", "Whole run in 10 s"],
  ["1", "Real time"],
  ["0.1", "1/10 speed"],
  ["0.01", "1/100 speed"],
  ["0.001", "1/1000 speed"],
];

/**
 * Plays a transient run back on the schematic: the slider picks the moment shown, and Play sweeps
 * it through the run. Stop returns the schematic to its live values.
 */
function PlaybackBar({ t0, t1 }: { t0: number; t1: number }) {
  const playT = useStore((s) => s.playT);
  const playing = useStore((s) => s.playing);
  const set = useStore((s) => s.set);
  const [speed, setSpeed] = useState("fit");
  const span = t1 - t0;
  const rate = speed === "fit" ? span / 10 : Number(speed); // simulated seconds per real second

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const cur = useStore.getState().playT ?? t0;
      const next = cur + dt * rate;
      if (next >= t1) {
        set({ playT: t1, playing: false });
        return;
      }
      set({ playT: next });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, t0, t1, set]);

  const play = () => {
    // from the end, start again
    const from = playT === null || playT >= t1 ? t0 : playT;
    set({ playT: from, playing: true });
  };
  const steps = 1000;
  const pos = playT === null ? 0 : Math.round(((playT - t0) / span) * steps);
  return (
    <div className="playback" role="group" aria-label="Play back on the schematic">
      {playing ? (
        <button className="btn small" onClick={() => set({ playing: false })} aria-label="Pause playback">
          ❚❚ Pause
        </button>
      ) : (
        <button className="btn small primary" onClick={play} aria-label="Play back on the schematic" title="Show this run on the schematic, moment by moment">
          ▶ Play on schematic
        </button>
      )}
      <input
        type="range"
        min={0}
        max={steps}
        value={pos}
        aria-label="Playback time"
        onChange={(e) => set({ playT: t0 + (Number(e.target.value) / steps) * span, playing: false })}
      />
      <span className="mono small playback-time">{playT === null ? "—" : `${eng(playT, "s")} / ${eng(t1, "s")}`}</span>
      <select className="input small" aria-label="Playback speed" value={speed} onChange={(e) => setSpeed(e.target.value)}>
        {SPEEDS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      {playT !== null && (
        <button className="btn small" onClick={() => set({ playT: null, playing: false })} aria-label="Stop playback">
          ■ Stop
        </button>
      )}
    </div>
  );
}

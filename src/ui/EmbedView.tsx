import { lazyPart } from "./lazyPart";
import { useEffect } from "react";
import { create } from "zustand";
import { Canvas } from "../editor/Canvas";
import { BottomPanel } from "../results/Results";
import { useStore } from "../store/store";
import { runMain } from "../sim/runner";
import { runCode, stopCode } from "../sim/running";
import { programWorks, useProgram } from "../board/program";
import { hasProgram } from "../parts/esp32";
import { LINK_EMBED, openEmbedded, openUrl, type EmbedStart } from "../io/shares";
import type { Circuit } from "../model/types";
import { showBoard, useBoard } from "../perfboard/state";
import { fitView } from "./shortcuts";
import { Icon } from "./Icon";
import { ActionsPanel } from "./ActionsPanel";
import { openCode } from "./SideTabs";

const useEmbed = create<{ state: "loading" | "ready" | "error"; error: string }>(() => ({ state: "loading", error: "" }));

// loaded only for circuits with a layout
const BoardView = lazyPart(() => import("../perfboard/BoardView"));

const VIEWS: { id: EmbedStart; label: string }[] = [
  { id: "schematic", label: "Schematic" },
  { id: "perfboard", label: "Perfboard" },
  { id: "breadboard", label: "Breadboard" },
];
/** The schematic, and the layouts that were saved with the circuit. */
const viewsOf = (c: Circuit) => VIEWS.filter((v) => v.id === "schematic" || c[v.id]);

function show(view: EmbedStart) {
  showBoard(view !== "schematic", view === "schematic" ? undefined : view === "breadboard" ? "bread" : "perf");
}

const viewNow = (): EmbedStart => {
  const { open, kind } = useBoard.getState();
  return open ? (kind === "bread" ? "breadboard" : "perfboard") : "schematic";
};

/** Load (or reload, for Reset) the shared circuit into the embed view. */
export async function loadEmbed(id: string) {
  // the first time, the view the address asks for; after Reset, the one being looked at
  const asked = useStore.getState().circuit.parts.length ? viewNow() : new URLSearchParams(location.search).get("view");
  useEmbed.setState({ state: "loading" });
  try {
    useStore.getState().loadCircuit(await openEmbedded(id));
    useEmbed.setState({ state: "ready" });
    show(viewsOf(useStore.getState().circuit).find((v) => v.id === asked)?.id ?? "schematic");
    requestAnimationFrame(fitView);
  } catch (e) {
    useEmbed.setState({ state: "error", error: (e as Error).message });
  }
}

/**
 * The embed view (/e/<id>): a share link's snapshot, or a shared circuit as it is now, inside another site's iframe. People can try it (flip
 * switches, move parts, run it), but nothing is saved; "Open in MackDin" opens it in the editor.
 */
export function EmbedView({ id }: { id: string }) {
  const { state, error } = useEmbed();
  const title = useStore((s) => s.circuit.title);
  const bottomOpen = useStore((s) => s.bottomOpen);
  const bottomH = useStore((s) => s.bottomH);
  const circuit = useStore((s) => s.circuit);
  const boardOpen = useBoard((s) => s.open);
  const fitBoard = useBoard((s) => s.fit);
  useBoard((s) => s.kind);
  const views = viewsOf(circuit);
  // a board does nothing without its program, so that is what Run runs
  const program = hasProgram(circuit);
  const works = useProgram((s) => programWorks(s.phase));
  const failed = useProgram((s) => s.phase === "error");
  // Run is pressed with the code out of sight: show what went wrong
  useEffect(() => {
    if (failed) openCode();
  }, [failed]);
  return (
    <div className={`embed${window.self !== window.top ? " in-page" : ""}${id === LINK_EMBED ? " in-post" : ""}${bottomOpen ? "" : " bottom-collapsed"}`} style={{ ["--bottom-h" as string]: `${Math.min(bottomH, 260)}px` }}>
      <header className="embed-bar">
        <a className="embed-brand" href={openUrl(id)} target="_blank" rel="noreferrer" title="Open in MackDin">
          <svg viewBox="0 0 32 32" width="20" height="20" aria-hidden>
            <rect width="32" height="32" rx="7" fill="var(--accent)" />
            <path d="M4 16h6l2-6 4 12 4-12 2 6h6" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
        </a>
        <span className="embed-title">{state === "ready" ? title : ""}</span>
        {state === "ready" && views.length > 1 && (
          <div className="seg" role="radiogroup" aria-label="View">
            {views.map((v) => (
              <button key={v.id} role="radio" aria-checked={viewNow() === v.id} className={viewNow() === v.id ? "on" : ""} onClick={() => show(v.id)}>
                {v.label}
              </button>
            ))}
          </div>
        )}
        <button className="tbtn icon" title="Fit to view" aria-label="Fit to view" onClick={() => (boardOpen ? fitBoard() : fitView())}>
          <Icon name="fit" />
        </button>
        <button className="tbtn labeled" title="Go back to the circuit as it was shared" onClick={() => loadEmbed(id)}>
          Reset
        </button>
        <a className="tbtn labeled" href={openUrl(id)} target="_blank" rel="noreferrer">
          Open in MackDin ↗
        </a>
        {program && works ? (
          <button className="btn danger" disabled={state !== "ready"} title="Stop the program. The circuit runs on, with the pins as they are." onClick={stopCode}>
            Stop
          </button>
        ) : (
          <button className="btn primary" disabled={state !== "ready"} title={program ? "Run the program on the board" : undefined} onClick={() => (program ? runCode() : runMain())}>
            <Icon name="run" size={14} filled />
            Run
          </button>
        )}
      </header>
      <main className="stage">
        {state === "ready" ? <div className="canvas-host" inert={boardOpen}><Canvas /></div> : <div className="embed-msg">{state === "loading" ? "Loading circuit…" : error}</div>}
        {state === "ready" && !boardOpen && <ActionsPanel embed />}
        {state === "ready" && boardOpen && (
          <BoardView className="board-view" fallback={<div className="board-view" />} />
        )}
      </main>
      <BottomPanel />
    </div>
  );
}

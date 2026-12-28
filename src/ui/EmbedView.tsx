import { create } from "zustand";
import { Canvas } from "../editor/Canvas";
import { BottomPanel } from "../results/Results";
import { useStore } from "../store/store";
import { runMain } from "../sim/runner";
import { LINK_EMBED, openEmbedded, openUrl } from "../io/shares";
import { fitView } from "./shortcuts";
import { Icon } from "./Icon";
import { ActionsPanel } from "./ActionsPanel";

const useEmbed = create<{ state: "loading" | "ready" | "error"; error: string }>(() => ({ state: "loading", error: "" }));

/** Load (or reload, for Reset) the shared circuit into the embed view. */
export async function loadEmbed(id: string) {
  useEmbed.setState({ state: "loading" });
  try {
    useStore.getState().loadCircuit(await openEmbedded(id));
    useEmbed.setState({ state: "ready" });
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
        <button className="tbtn icon" title="Fit to view" aria-label="Fit to view" onClick={fitView}>
          <Icon name="fit" />
        </button>
        <button className="tbtn labeled" title="Go back to the circuit as it was shared" onClick={() => loadEmbed(id)}>
          Reset
        </button>
        <a className="tbtn labeled" href={openUrl(id)} target="_blank" rel="noreferrer">
          Open in MackDin ↗
        </a>
        <button className="btn primary" disabled={state !== "ready"} onClick={() => runMain()}>
          <Icon name="run" size={14} filled />
          Run
        </button>
      </header>
      <main className="stage">
        {state === "ready" ? <Canvas /> : <div className="embed-msg">{state === "loading" ? "Loading circuit…" : error}</div>}
        {state === "ready" && <ActionsPanel embed />}
      </main>
      <BottomPanel />
    </div>
  );
}

import { useStore } from "../store/store";
import { openFile, serialize, shareUrl } from "../io/persist";
import { download } from "../results/data";
import { fitView } from "./shortcuts";
import { emptyCircuit } from "../model/types";
import { runMain } from "../sim/runner";
import { LABEL, NEXT } from "./theme";

const THEME_ICON = {
  light: <path d="M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z" />,
  dark: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />,
  system: <path d="M3 5h18v11H3zM8 20h8M12 16v4" />,
};

export function Header() {
  const st = useStore();
  const { tool, past, future, circuit } = st;

  const share = async () => {
    const url = shareUrl(circuit);
    history.replaceState(null, "", url);
    try {
      await navigator.clipboard.writeText(url);
      st.showToast("Share link copied. The whole circuit is in the link.");
    } catch {
      st.showToast("Share link is in the address bar.");
    }
  };

  return (
    <header className="header">
      <div className="brand">
        <svg viewBox="0 0 32 32" width="24" height="24" aria-hidden>
          <rect width="32" height="32" rx="7" fill="var(--accent)" />
          <path d="M4 16h6l2-6 4 12 4-12 2 6h6" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        <span>OpenCircuit</span>
      </div>
      <div className="title-box" title="Circuit title">
        {circuit.title}
      </div>
      <nav className="toolbar" aria-label="Editor tools">
        <div className="group">
          <button className="tbtn" onClick={() => confirm("Start a new, empty circuit? (You can undo.)") && st.loadCircuit(emptyCircuit(), { keepHistory: true })}>
            New
          </button>
          <button
            className="tbtn"
            onClick={() =>
              openFile()
                .then((c) => {
                  st.loadCircuit(c, { keepHistory: true });
                  requestAnimationFrame(fitView);
                })
                .catch((e) => e.message !== "No file" && st.showToast(`Could not open: ${e.message}`))
            }
          >
            Open
          </button>
          <button className="tbtn" title="Download as a file (Ctrl+S)" onClick={() => download(`${circuit.title.replace(/[^\w-]+/g, "-") || "circuit"}.json`, serialize(circuit), "application/json")}>
            Save
          </button>
          <button className="tbtn" onClick={() => st.set({ modal: { kind: "examples" } })}>
            Examples
          </button>
        </div>
        <div className="group">
          <button className="tbtn icon" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!past.length} onClick={st.undo}>
            ↶
          </button>
          <button className="tbtn icon" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!future.length} onClick={st.redo}>
            ↷
          </button>
        </div>
        <div className="group">
          <button className={`tbtn${tool.kind === "select" ? " on" : ""}`} title="Select (Esc)" onClick={() => st.set({ tool: { kind: "select" } })}>
            Select
          </button>
          <button className={`tbtn${tool.kind === "wire" ? " on" : ""}`} title="Wire (W)" onClick={() => st.set({ tool: { kind: "wire" } })}>
            Wire
          </button>
          <button className="tbtn" title="Rotate (R)" onClick={st.rotateSelection}>
            Rotate
          </button>
          <button className="tbtn" title="Mirror (M)" onClick={st.mirrorSelection}>
            Mirror
          </button>
          <button className="tbtn" title="Fit to view (F)" onClick={fitView}>
            Fit
          </button>
        </div>
        <div className="group right">
          <button className="tbtn" onClick={share} title="Copy a link containing this circuit">
            Share
          </button>
          <button
            className="tbtn icon"
            title={`${LABEL[st.themePref]}: click for ${LABEL[NEXT[st.themePref]].toLowerCase()} (Shift+T)`}
            aria-label={`${LABEL[st.themePref]}. Switch to ${LABEL[NEXT[st.themePref]].toLowerCase()}`}
            onClick={() => st.setTheme(NEXT[st.themePref])}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {THEME_ICON[st.themePref]}
            </svg>
          </button>
          <button className="tbtn icon" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => st.set({ modal: { kind: "shortcuts" } })}>
            ?
          </button>
          <button className="btn primary" onClick={() => runMain()} title="Run simulation (Ctrl+Enter)">
            Run ▶
          </button>
        </div>
      </nav>
    </header>
  );
}

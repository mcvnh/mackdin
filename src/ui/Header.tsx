import { useStore } from "../store/store";
import { shareUrl } from "../io/persist";
import { useUnsaved } from "./LibraryModal";
import { fitView } from "./shortcuts";
import { emptyCircuit } from "../model/types";
import { runMain } from "../sim/runner";
import { LABEL, NEXT, type ThemePref } from "./theme";
import { Icon, type IconName } from "./Icon";

const THEME_ICON: Record<ThemePref, IconName> = { light: "sun", dark: "moon", system: "monitor" };

export function Header() {
  const st = useStore();
  const { tool, past, future, circuit } = st;
  const unsaved = useUnsaved();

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
        <span>OpenCircuits</span>
      </div>
      <div className="title-box" title={unsaved ? "Unsaved changes" : "Circuit title"}>
        <span className="title-text">{circuit.title}</span>
        {unsaved && (
          <span className="unsaved-dot" role="img" aria-label="unsaved changes">
            •
          </span>
        )}
      </div>
      <nav className="toolbar" aria-label="Editor tools">
        <div className="group">
          <button className="tbtn labeled" onClick={() => confirm("Start a new, empty circuit? (You can undo.)") && st.loadCircuit(emptyCircuit(), { keepHistory: true })}>
            <Icon name="new" />
            <span className="tlabel">New</span>
          </button>
          <button className="tbtn labeled" title="My circuits: saved in this browser (Ctrl+O)" onClick={() => st.set({ modal: { kind: "library" } })}>
            <Icon name="open" />
            <span className="tlabel">Open</span>
          </button>
          <button className="tbtn labeled" title={unsaved ? "Save to My circuits in this browser (Ctrl+S): unsaved changes" : "Saved in My circuits (Ctrl+S)"} onClick={() => st.saveToLibrary()}>
            <Icon name="save" />
            <span className="tlabel">Save</span>
          </button>
          <button className="tbtn labeled" onClick={() => st.set({ modal: { kind: "examples" } })}>
            <Icon name="examples" />
            <span className="tlabel">Examples</span>
          </button>
        </div>
        <div className="group">
          <button className="tbtn icon" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!past.length} onClick={st.undo}>
            <Icon name="undo" />
          </button>
          <button className="tbtn icon" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!future.length} onClick={st.redo}>
            <Icon name="redo" />
          </button>
        </div>
        <div className="group">
          <button className={`tbtn labeled${tool.kind === "select" ? " on" : ""}`} title="Select (Esc)" onClick={() => st.set({ tool: { kind: "select" } })}>
            <Icon name="select" />
            <span className="tlabel">Select</span>
          </button>
          <button className={`tbtn labeled${tool.kind === "wire" ? " on" : ""}`} title="Wire (W)" onClick={() => st.set({ tool: { kind: "wire" } })}>
            <Icon name="wire" />
            <span className="tlabel">Wire</span>
          </button>
          <button className="tbtn labeled" title="Rotate (R)" onClick={st.rotateSelection}>
            <Icon name="rotate" />
            <span className="tlabel">Rotate</span>
          </button>
          <button className="tbtn labeled" title="Mirror (M)" onClick={st.mirrorSelection}>
            <Icon name="mirror" />
            <span className="tlabel">Mirror</span>
          </button>
          <button className="tbtn labeled" title="Fit to view (F)" onClick={fitView}>
            <Icon name="fit" />
            <span className="tlabel">Fit</span>
          </button>
        </div>
        <div className="group right">
          <button className="tbtn labeled" onClick={share} title="Copy a link containing this circuit">
            <Icon name="share" />
            <span className="tlabel">Share</span>
          </button>
          <button
            className="tbtn icon"
            title={`${LABEL[st.themePref]}: click for ${LABEL[NEXT[st.themePref]].toLowerCase()} (Shift+T)`}
            aria-label={`${LABEL[st.themePref]}. Switch to ${LABEL[NEXT[st.themePref]].toLowerCase()}`}
            onClick={() => st.setTheme(NEXT[st.themePref])}
          >
            <Icon name={THEME_ICON[st.themePref]} />
          </button>
          <button className="tbtn icon" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => st.set({ modal: { kind: "shortcuts" } })}>
            <Icon name="help" />
          </button>
          <button className="btn primary" onClick={() => runMain()} title="Run simulation (Ctrl+Enter)">
            <Icon name="run" size={14} filled />
            Run
          </button>
        </div>
      </nav>
    </header>
  );
}

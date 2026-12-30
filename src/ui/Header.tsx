import { duplicateToEdit } from "./duplicate";
import { useStore } from "../store/store";
import { askChoice, askConfirm } from "./ConfirmDialog";
import { useUnsaved } from "./LibraryModal";
import { fitView } from "./shortcuts";
import { emptyCircuit } from "../model/types";
import { runMain } from "../sim/runner";
import { LABEL, NEXT, type ThemePref } from "./theme";
import { Icon, type IconName } from "./Icon";
import { useAuth } from "../io/auth";
import { Avatar } from "./AccountModal";
import { useChat } from "../ai/agent";
import { setChatOpen } from "./ChatPanel";
import { showBoard, useBoard } from "../perfboard/state";

const THEME_ICON: Record<ThemePref, IconName> = { light: "sun", dark: "moon", system: "monitor" };

const REPO_URL = "https://github.com/mcvnh/mackdin";
// Sites without accounts: a new GitHub issue, prefilled as a feature request (the "enhancement" label exists in every new repo).
const FEATURE_URL =
  `${REPO_URL}/issues/new?labels=enhancement&title=${encodeURIComponent("Feature request: ")}` +
  `&body=${encodeURIComponent("**What would you like MackDin to do?**\n\n\n**Why would it help?** (what you're building, what's missing today)\n\n")}`;

export function Header() {
  const st = useStore();
  const { tool, past, future, circuit } = st;
  const unsaved = useUnsaved();
  const auth = useAuth();
  const target = st.doc?.where ?? (auth.status === "signedIn" ? "cloud" : "local");
  const saveWhere = target === "cloud" ? "your account" : target === "drive" ? "your Google Drive" : "My circuits in this browser";

  const share = () => st.set({ modal: { kind: "share" } });
  // short links belong to an account; with no accounts on the site (static hosting) the link carries the circuit
  const canShare = auth.status === "signedIn" || auth.status === "unavailable";
  /** a share link open read-only: no editing tools, a way to make an editable copy instead */
  const viewing = !!st.viewing;
  const board = useBoard((s) => s.open);

  return (
    <header className="header">
      <div className="brand">
        <a className="brand-home" href="/" title="MackDin home page">
          <svg viewBox="0 0 32 32" width="24" height="24" aria-hidden>
            <rect width="32" height="32" rx="7" fill="var(--accent)" />
            <path d="M4 16h6l2-6 4 12 4-12 2 6h6" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
          <span>MackDin</span>
        </a>
        <a
          className="tbtn icon brand-gh"
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-tip="Source code on GitHub"
          aria-label="Source code on GitHub (opens in a new tab)"
        >
          <svg className="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
          </svg>
        </a>
      </div>
      <div className="title-box" title={unsaved && !viewing ? "Unsaved changes" : undefined}>
        {/* for screen readers only: the name shows in the properties panel */}
        <span className="title-text">{circuit.title}</span>
        {viewing && (
          <span className="readonly-badge" title={`${st.viewing === "example" ? "An example" : "A shared circuit"}: you can run it and look around. Duplicate it to change it.`}>
            Read-only
          </span>
        )}
        {unsaved && !viewing && (
          <span className="unsaved-dot" role="img" aria-label="unsaved changes">
            •
          </span>
        )}
      </div>
      <nav className="toolbar" aria-label="Editor tools">
        <div className="group mobile-only">
{!viewing && !board && (
          <button
            className={`tbtn icon${st.drawer === "parts" ? " on" : ""}`}
            aria-label="Parts"
            aria-expanded={st.drawer === "parts"}
            onClick={() => st.set({ drawer: st.drawer === "parts" ? null : "parts" })}
          >
            <Icon name="parts" />
          </button>
          )}
          <button
            className={`tbtn icon mobile-only props-btn${st.drawer === "side" ? " on" : ""}${st.selParts.length + st.selWires.length ? " has-sel" : ""}`}
            aria-label="Properties and simulation settings"
            aria-expanded={st.drawer === "side"}
            onClick={() => st.set({ drawer: st.drawer === "side" ? null : "side" })}
          >
            <Icon name="sliders" />
          </button>
        </div>
        <div className="group">
          {viewing && (
            <button className="btn primary duplicate-btn" data-tip="Duplicate to edit: make your own copy to change and save" aria-label="Duplicate to edit" onClick={() => void duplicateToEdit()}>
              <Icon name="new" />
            </button>
          )}
          {!viewing && (
          <button className="tbtn labeled" data-tip="New circuit" onClick={async () => {
            if (st.circuit.parts.length || st.circuit.wires.length) {
              if (unsaved) {
                // unsaved work: offer to keep it before clearing the board
                const pick = await askChoice({
                  title: "Start a new circuit?",
                  message: `“${st.circuit.title}” has unsaved changes. Save it first, or clear it from the board (you can undo).`,
                  ok: "Save & start new",
                  alt: "Don't save",
                });
                if (!pick) return;
                if (pick === "ok" && !(await useStore.getState().saveToLibrary())) return;
              } else {
                const yes = await askConfirm({ title: "Start a new circuit?", message: `This clears “${st.circuit.title}” from the board. You can undo it.`, ok: "Start new" });
                if (!yes) return;
              }
            }
            useStore.getState().loadCircuit(emptyCircuit(), { keepHistory: true });
          }}>
            <Icon name="new" />
            <span className="tlabel">New</span>
          </button>
          )}
          <button className="tbtn labeled" data-tip="Open my circuits (Ctrl+O)" onClick={() => st.set({ modal: { kind: "library" } })}>
            <Icon name="open" />
            <span className="tlabel">Open</span>
          </button>
          {!viewing && (
          <button className="tbtn labeled" data-tip={unsaved ? `Save to ${saveWhere} (Ctrl+S)` : `Saved in ${saveWhere}`} onClick={() => void st.saveToLibrary()}>
            <Icon name="save" />
            <span className="tlabel">Save</span>
          </button>
          )}
          <button className="tbtn labeled" data-tip="Examples" onClick={() => st.set({ modal: { kind: "examples" } })}>
            <Icon name="examples" />
            <span className="tlabel">Examples</span>
          </button>
          <button className="tbtn labeled" data-tip="Export for PCB (KiCad netlist)" onClick={() => st.set({ modal: { kind: "kicad" } })}>
            <Icon name="pcb" />
            <span className="tlabel">PCB</span>
          </button>
          <button className={`tbtn labeled${board ? " on" : ""}`} data-tip={board ? "Back to the schematic (B)" : "Perfboard and breadboard (B)"} aria-pressed={board} onClick={() => showBoard(!board)}>
            <Icon name="perfboard" />
            <span className="tlabel">Perfboard</span>
          </button>
        </div>
        {!viewing && (
        <div className="group">
          <button className="tbtn icon" data-tip="Undo (Ctrl+Z)" aria-label="Undo" disabled={!past.length} onClick={st.undo}>
            <Icon name="undo" />
          </button>
          <button className="tbtn icon" data-tip="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!future.length} onClick={st.redo}>
            <Icon name="redo" />
          </button>
        </div>
        )}
        <div className="group">
          {!viewing && !board && (
          <>
          <button className={`tbtn labeled${tool.kind === "select" ? " on" : ""}`} data-tip="Select (Esc)" onClick={() => st.set({ tool: { kind: "select" } })}>
            <Icon name="select" />
            <span className="tlabel">Select</span>
          </button>
          <button className={`tbtn labeled${tool.kind === "wire" ? " on" : ""}`} data-tip="Wire (W)" onClick={() => st.set({ tool: { kind: "wire" } })}>
            <Icon name="wire" />
            <span className="tlabel">Wire</span>
          </button>
          <button className="tbtn labeled" data-tip="Rotate (R)" onClick={st.rotateSelection}>
            <Icon name="rotate" />
            <span className="tlabel">Rotate</span>
          </button>
          <button className="tbtn labeled" data-tip="Mirror (M)" onClick={st.mirrorSelection}>
            <Icon name="mirror" />
            <span className="tlabel">Mirror</span>
          </button>
          </>
          )}
          <button className="tbtn labeled" data-tip="Fit to view (F)" onClick={() => (board ? useBoard.getState().fit() : fitView())}>
            <Icon name="fit" />
            <span className="tlabel">Fit</span>
          </button>
        </div>
        <div className="group right">
          <div className="group desktop-only panel-toggles">
            {!viewing && !board && (
              <button
                className={`tbtn icon${st.hideParts ? "" : " on"}`}
                data-tip={`${st.hideParts ? "Show" : "Hide"} parts list ([)`}
                aria-label="Parts list"
                aria-pressed={!st.hideParts}
                onClick={() => st.set({ hideParts: !st.hideParts })}
              >
                <Icon name="panelLeft" />
              </button>
            )}
            <button
              className={`tbtn icon${st.hideSide ? "" : " on"}`}
              data-tip={`${st.hideSide ? "Show" : "Hide"} properties panel (])`}
              aria-label="Properties and simulation panel"
              aria-pressed={!st.hideSide}
              onClick={() => st.set({ hideSide: !st.hideSide })}
            >
              <Icon name="panelRight" />
            </button>
            <button
              className={`tbtn icon${st.bottomOpen ? " on" : ""}`}
              data-tip={`${st.bottomOpen ? "Hide" : "Show"} bottom panel (\\)`}
              aria-label="Bottom panel"
              aria-pressed={st.bottomOpen}
              onClick={() => st.set({ bottomOpen: !st.bottomOpen })}
            >
              <Icon name="panelBottom" />
            </button>
          </div>
          {!viewing && <AiButton />}
          {auth.status === "unavailable" ? (
            // no accounts on this site (static hosting): requests go to GitHub instead
            <a
              className="tbtn labeled feature-req"
              href={FEATURE_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-tip="Request a feature"
              aria-label="Request a feature on GitHub (opens in a new tab)"
            >
              <Icon name="idea" />
              <span className="tlabel">Request feature</span>
            </a>
          ) : (
            <button
              className="tbtn labeled feature-req"
              data-tip={auth.status === "signedIn" ? "Feature requests" : "Sign in to request features"}
              aria-label="Feature requests"
              onClick={() => st.set({ modal: { kind: "requests" } })}
            >
              <Icon name="idea" />
              <span className="tlabel">Request feature</span>
            </button>
          )}
          {!viewing && (
            <button
              className="tbtn labeled"
              onClick={share}
              data-tip={canShare ? "Share a link or embed" : "Share (needs an account)"}
            >
              <Icon name="share" />
              <span className="tlabel">Share</span>
            </button>
          )}
          {auth.status === "signedOut" && (
            <button className="tbtn labeled" data-tip="Sign in to save circuits to your account" onClick={() => st.set({ modal: { kind: "account" } })}>
              <Icon name="user" />
              <span className="tlabel">Sign in</span>
            </button>
          )}
          {auth.status === "signedIn" && auth.user && (
            <button className="tbtn icon account-btn" data-tip="Account" aria-label={`Account: ${auth.user.email}`} onClick={() => st.set({ modal: { kind: "account" } })}>
              <Avatar />
            </button>
          )}
          <button
            className="tbtn icon"
            data-tip={`${LABEL[st.themePref]} (Shift+T)`}
            aria-label={`${LABEL[st.themePref]}. Switch to ${LABEL[NEXT[st.themePref]].toLowerCase()}`}
            onClick={() => st.setTheme(NEXT[st.themePref])}
          >
            <Icon name={THEME_ICON[st.themePref]} />
          </button>
          <button className="tbtn icon" data-tip="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => st.set({ modal: { kind: "shortcuts" } })}>
            <Icon name="help" />
          </button>
          <button className="btn primary" onClick={() => runMain()} data-tip="Run simulation (Ctrl+Enter)" aria-label="Run">
            <Icon name="run" filled />
          </button>
        </div>
      </nav>
    </header>
  );
}

function AiButton() {
  const open = useChat((s) => s.open);
  const busy = useChat((s) => s.busy);
  const drawer = useStore((s) => s.drawer);
  const mobile = () => matchMedia("(max-width: 900px)").matches;
  const shown = open && (!mobile() || drawer === "chat");
  return (
    <button
      className={`tbtn labeled ai-btn${shown ? " on" : ""}${busy ? " busy" : ""}`}
      data-tip="AI assistant"
      aria-pressed={shown}
      onClick={() => setChatOpen(!shown)}
    >
      <Icon name="sparkle" />
      <span className="tlabel">AI</span>
    </button>
  );
}

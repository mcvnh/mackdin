import { useStore } from "../store/store";
import { askConfirm } from "./ConfirmDialog";
import { useUnsaved } from "./LibraryModal";
import { fitView } from "./shortcuts";
import { emptyCircuit } from "../model/types";
import { runMain } from "../sim/runner";
import { LABEL, NEXT, type ThemePref } from "./theme";
import { Icon, type IconName } from "./Icon";
import { useEffect, useRef, useState } from "react";
import { exportImage } from "../io/image";
import { useAuth } from "../io/auth";
import { Avatar } from "./AccountModal";
import { useChat } from "../ai/agent";
import { setChatOpen } from "./ChatPanel";

const THEME_ICON: Record<ThemePref, IconName> = { light: "sun", dark: "moon", system: "monitor" };

const REPO_URL = "https://github.com/mcvnh/open-circuits";
// New GitHub issue, prefilled as a feature request (the "enhancement" label exists in every new repo).
const FEATURE_URL =
  `${REPO_URL}/issues/new?labels=enhancement&title=${encodeURIComponent("Feature request: ")}` +
  `&body=${encodeURIComponent("**What would you like OpenCircuits to do?**\n\n\n**Why would it help?** (what you're building, what's missing today)\n\n")}`;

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
        {viewing && (
          <span className="readonly-badge" title="A shared circuit: you can run it and look around. Duplicate it to change it.">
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
{!viewing && (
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
            <button className="btn primary duplicate-btn" title="Make your own copy of this shared circuit to change and save" onClick={st.duplicateShared}>
              <Icon name="new" size={14} />
              Duplicate to edit
            </button>
          )}
          {!viewing && (
          <button className="tbtn labeled" onClick={async () => {
            if (st.circuit.parts.length || st.circuit.wires.length) {
              const yes = await askConfirm({ title: "Start a new circuit?", message: `This clears “${st.circuit.title}” from the board. You can undo it.`, ok: "Start new" });
              if (!yes) return;
            }
            useStore.getState().loadCircuit(emptyCircuit(), { keepHistory: true });
          }}>
            <Icon name="new" />
            <span className="tlabel">New</span>
          </button>
          )}
          <button className="tbtn labeled" title={auth.status === "signedIn" ? "My circuits: in your account and this browser (Ctrl+O)" : "My circuits: saved in this browser (Ctrl+O)"} onClick={() => st.set({ modal: { kind: "library" } })}>
            <Icon name="open" />
            <span className="tlabel">Open</span>
          </button>
          {!viewing && (
          <button className="tbtn labeled" title={unsaved ? `Save to ${saveWhere} (Ctrl+S): unsaved changes` : `Saved in ${saveWhere} (Ctrl+S)`} onClick={() => void st.saveToLibrary()}>
            <Icon name="save" />
            <span className="tlabel">Save</span>
          </button>
          )}
          <button className="tbtn labeled" onClick={() => st.set({ modal: { kind: "examples" } })}>
            <Icon name="examples" />
            <span className="tlabel">Examples</span>
          </button>
        </div>
        {!viewing && (
        <div className="group">
          <button className="tbtn icon" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!past.length} onClick={st.undo}>
            <Icon name="undo" />
          </button>
          <button className="tbtn icon" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!future.length} onClick={st.redo}>
            <Icon name="redo" />
          </button>
        </div>
        )}
        <div className="group">
          {!viewing && (
          <>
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
          </>
          )}
          <button className="tbtn labeled" title="Fit to view (F)" onClick={fitView}>
            <Icon name="fit" />
            <span className="tlabel">Fit</span>
          </button>
        </div>
        <div className="group right">
          {!viewing && <AiButton />}
          <a
            className="tbtn labeled feature-req"
            href={FEATURE_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="Request a feature on GitHub"
            aria-label="Request a feature on GitHub (opens in a new tab)"
          >
            <Icon name="idea" />
            <span className="tlabel">Request feature</span>
          </a>
          <ExportImageMenu />
          {!viewing && (
            <button
              className="tbtn labeled"
              onClick={share}
              disabled={!canShare}
              title={canShare ? "Share a link to this circuit, or embed it in a web page" : "Sign in to share a link to this circuit"}
            >
              <Icon name="share" />
              <span className="tlabel">Share</span>
            </button>
          )}
          <a
            className="tbtn icon"
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="Source code on GitHub"
            aria-label="Source code on GitHub (opens in a new tab)"
          >
            <svg className="icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
            </svg>
          </a>
          {auth.status === "signedOut" && (
            <button className="tbtn labeled" title="Sign in to save circuits to your account" onClick={() => st.set({ modal: { kind: "account" } })}>
              <Icon name="user" />
              <span className="tlabel">Sign in</span>
            </button>
          )}
          {auth.status === "signedIn" && auth.user && (
            <button className="tbtn icon account-btn" title={`Account: ${auth.user.email}`} aria-label={`Account: ${auth.user.email}`} onClick={() => st.set({ modal: { kind: "account" } })}>
              <Avatar />
            </button>
          )}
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

/** "Image" button: download the schematic as PNG or SVG. */
function ExportImageMenu() {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !(e.target as Element).closest?.(".export-menu, .export-btn") && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const pick = (f: "png" | "svg") => {
    setOpen(false);
    void exportImage(f);
  };
  return (
    <>
      <button
        ref={btn}
        className="tbtn labeled export-btn"
        title="Download the schematic as an image"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          const r = btn.current!.getBoundingClientRect();
          setAt({ x: Math.min(r.left, window.innerWidth - 220), y: r.bottom + 4 });
          setOpen((o) => !o);
        }}
      >
        <Icon name="image" />
        <span className="tlabel">Image</span>
      </button>
      {open && (
        <div className="export-menu" role="menu" style={{ left: at.x, top: at.y }}>
          <button role="menuitem" onClick={() => pick("png")}>
            <b>PNG</b> <span className="muted small">picture, for documents and chat</span>
          </button>
          <button role="menuitem" onClick={() => pick("svg")}>
            <b>SVG</b> <span className="muted small">vector, sharp at any size</span>
          </button>
        </div>
      )}
    </>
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
      title="AI assistant: design circuits by describing them"
      aria-pressed={shown}
      onClick={() => setChatOpen(!shown)}
    >
      <Icon name="sparkle" />
      <span className="tlabel">AI</span>
    </button>
  );
}

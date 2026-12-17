import { useEffect } from "react";
import { Header } from "./ui/Header";
import { PartsPanel } from "./ui/PartsPanel";
import { Canvas } from "./editor/Canvas";
import { Inspector } from "./ui/Inspector";
import { AnalysisPanel } from "./ui/AnalysisPanel";
import { BottomPanel } from "./results/Results";
import { Modals } from "./ui/Modals";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { ChatPanel } from "./ui/ChatPanel";
import { useChat } from "./ai/agent";
import { useShortcuts, fitView } from "./ui/shortcuts";
import { useStore } from "./store/store";
import { autosave, fromShareHash, loadAutosave } from "./io/persist";
import { fingerprint, getSaved } from "./io/library";
import { initAuth, useAuth } from "./io/auth";
import { onSignedIn, onSignedOut, restoreCloudDoc } from "./io/account";
import { EXAMPLES } from "./io/examples";
import { initSimulation } from "./sim/runner";
import { initComponents } from "./io/components";
import { applyTheme, onSystemThemeChange } from "./ui/theme";

let booted = false;

let pendingCloudDoc: string | null = null;

function boot() {
  if (booted) return;
  booted = true;
  const st = useStore.getState();
  // your components first, so circuits that use them open with the same versions
  initComponents();
  const partMatch = /^#\/parts\/([\w-]+)/.exec(location.hash);
  const shared = fromShareHash(location.hash);
  if (shared) st.loadCircuit(shared);
  else {
    const auto = loadAutosave();
    if (auto) {
      // keep the link to its saved entry (if it still exists), and compare against what was saved there
      const saved = auto.doc?.where === "local" ? getSaved(auto.doc.id) : null;
      st.loadCircuit(auto.circuit);
      if (saved) useStore.setState({ doc: { id: saved.id, where: "local", updated: saved.updated, saved: fingerprint(saved.circuit) } });
      // an account entry can only be linked again once we know who is signed in
      if (auto.doc?.where === "cloud") pendingCloudDoc = auto.doc.id;
    } else st.loadCircuit(EXAMPLES[0].build());
  }
  let wasSignedIn = false;
  useAuth.subscribe((a) => {
    if (a.status === "loading") return;
    if (pendingCloudDoc !== null) {
      const id = pendingCloudDoc;
      pendingCloudDoc = null;
      if (a.status === "signedIn") void restoreCloudDoc(id);
    }
    if (a.status === "signedIn" && !wasSignedIn) void onSignedIn();
    if (a.status !== "signedIn" && wasSignedIn) onSignedOut();
    wasSignedIn = a.status === "signedIn";
  });
  void initAuth();
  if (partMatch) st.set({ modal: { kind: "part", type: partMatch[1] } });
  initSimulation();
  useStore.setState({ theme: applyTheme(st.themePref) });
  onSystemThemeChange(() => {
    const { themePref } = useStore.getState();
    if (themePref === "system") useStore.setState({ theme: applyTheme("system", true) });
  });
  window.addEventListener("hashchange", () => {
    const part = /^#\/parts\/([\w-]+)/.exec(location.hash);
    if (part) return useStore.getState().set({ modal: { kind: "part", type: part[1] } });
    const c = fromShareHash(location.hash);
    if (c) {
      useStore.getState().loadCircuit(c, { keepHistory: true });
      requestAnimationFrame(fitView);
    }
  });
  let t: ReturnType<typeof setTimeout>;
  const flush = () => {
    clearTimeout(t);
    const { circuit, doc } = useStore.getState();
    autosave(circuit, doc ? { id: doc.id, where: doc.where } : null);
  };
  useStore.subscribe((s, p) => {
    // a different circuit was opened (or its entry changed): write at once; edits are batched
    if (s.doc?.id !== p.doc?.id) flush();
    else if (s.circuit !== p.circuit) {
      clearTimeout(t);
      t = setTimeout(flush, 400);
    }
  });
  // never lose the last edit to a reload or closed tab
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  requestAnimationFrame(fitView);
}

export function App() {
  useEffect(boot, []);
  useShortcuts();
  const tool = useStore((s) => s.tool);
  const toast = useStore((s) => s.toast);
  const bottomOpen = useStore((s) => s.bottomOpen);
  const bottomH = useStore((s) => s.bottomH);
  const drawer = useStore((s) => s.drawer);
  const set = useStore((s) => s.set);
  const chatOpen = useChat((s) => s.open);
  return (
    <div className={`app${bottomOpen ? "" : " bottom-collapsed"}${drawer ? ` drawer-${drawer}` : ""}${chatOpen ? " chat-open" : ""}`} style={{ ["--bottom-h" as string]: `${bottomH}px` }}>
      <Header />
      <PartsPanel />
      <main className="stage">
        <Canvas />
        <div className="status-bar" aria-live="polite">
          {tool.kind === "place" && (
            <span>
              Placing <b>{tool.type}</b>: click to place<span className="desktop-only"> · <kbd>R</kbd> rotate · <kbd>M</kbd> mirror · <kbd>Esc</kbd> done</span>
              <button className="link mobile-only" onClick={() => set({ tool: { kind: "select" } })}>
                Done
              </button>
            </span>
          )}
          {tool.kind === "wire" && (
            <span>
              Wire: click a start point, click to bend or finish (ends on a pin or wire)<span className="desktop-only"> · <kbd>Esc</kbd> stop</span>
              <button className="link mobile-only" onClick={() => set({ tool: { kind: "select" } })}>
                Done
              </button>
            </span>
          )}
          {tool.kind === "select" && (
            <span className="muted">
              Drag from a pin to wire<span className="desktop-only"> · <kbd>/</kbd> find parts · <kbd>?</kbd> shortcuts</span>
              <span className="mobile-only"> · drag empty space to pan, pinch to zoom</span>
            </span>
          )}
        </div>
      </main>
      <aside className="side" aria-label="Properties and simulation">
        <button className="drawer-close mobile-only" aria-label="Close panel" onClick={() => set({ drawer: null })}>
          ×
        </button>
        <Inspector />
        <AnalysisPanel />
      </aside>
      {chatOpen && <ChatPanel />}
      {drawer && <div className="drawer-backdrop mobile-only" onClick={() => set({ drawer: null })} aria-hidden />}
      <BottomPanel />
      <Modals />
      <ConfirmDialog />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

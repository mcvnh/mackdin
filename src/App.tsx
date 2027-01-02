import { lazy, Suspense, useEffect } from "react";
import { Header } from "./ui/Header";
import { PartsPanel } from "./ui/PartsPanel";
import { Canvas } from "./editor/Canvas";
import { useFileDrop } from "./ui/openFiles";
import { Inspector } from "./ui/Inspector";
import { AnalysisPanel } from "./ui/AnalysisPanel";
import { BottomPanel } from "./results/Results";
import { Modals } from "./ui/Modals";
import { duplicateToEdit, untouched } from "./ui/duplicate";
import { askChoice, ConfirmDialog } from "./ui/ConfirmDialog";
import { ChatPanel } from "./ui/ChatPanel";
import { useChat } from "./ai/agent";
import { useKeepInView, useShortcuts, fitView } from "./ui/shortcuts";
import { atRest, BOTTOM_OPEN_KEY, HIDDEN_PANELS_KEY, useStore } from "./store/store";
import { autosave, fromShareHash, loadAutosave, type Autosaved } from "./io/persist";
import { fingerprint, getSaved } from "./io/library";
import { initAuth, signedIn, useAuth } from "./io/auth";
import { onSignedIn, onSignedOut, restoreCloudDoc } from "./io/account";
import { EXAMPLES } from "./io/examples";
import { LESSONS } from "./lessons/lessons";
import type { Circuit } from "./model/types";
import { initSimulation, runMain } from "./sim/runner";
import { runningOn } from "./sim/liveMode";
import { initComponents } from "./io/components";
import { applyTheme, onSystemThemeChange } from "./ui/theme";
import { LINK_EMBED, openShare, openSharedCircuit, shareRoute } from "./io/shares";
import { circuitPath, circuitRoute } from "./io/circuitId";
import { cloudStore } from "./io/cloud";
import { initSync } from "./io/sync";
import { initBoardCount } from "./io/boardCount";
import { PART_MAP } from "./parts/library";
import { requestRoute } from "./io/requests";
import { brokenLink } from "./io/links";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { lazyPart } from "./ui/lazyPart";
import { CodePanel, SideResize, SideTabs } from "./ui/SideTabs";
import { boardOf } from "./parts/esp32";
import { EmbedView, loadEmbed } from "./ui/EmbedView";
import { ActionsPanel } from "./ui/ActionsPanel";
import { Landing } from "./ui/Landing";
import { keepLesson, LessonPanel, startLesson } from "./ui/LessonPanel";
import { useBoard } from "./perfboard/state";

let booted = false;

/**
 * The site's home page (/) is the landing page; the editor is at /app and each board's /c/<id>. Links
 * made before the landing page existed still open the editor: a circuit in the hash (/#c=…) and the
 * part and request pages (/#/parts/…, /#/requests).
 */
const landing = location.pathname === "/" && !/[#&]c=/.test(location.hash) && !location.hash.startsWith("#/");

/** The owner's dashboard. Nothing links to it, and anyone else who opens it lands in the editor (src/admin/). */
const admin = /^\/admin\/?$/.test(location.pathname);
const Admin = lazy(() => import("./admin/Admin"));
// loaded when someone first opens the perfboard
const BoardView = lazyPart(() => import("./perfboard/BoardView"));
const BoardPanel = lazyPart(() => import("./perfboard/BoardPanel"));

const EDITOR_TITLE = "MackDin — circuit simulator in your browser";

/** Settles once a reloaded board is linked to its account entry again, so a save goes there. */
let cloudDocRestored: Promise<void> = Promise.resolve();
let pendingCloudDoc: { id: string; updated?: number; dirty?: boolean } | null = null;

const CIRCUIT_HASH = /[#&]c=/;

/** The address's query without the example or lesson it opened, so a reload doesn't open that again. */
function withoutOpened() {
  const q = new URLSearchParams(location.search);
  if (!q.has("example") && !q.has("lesson")) return location.search;
  q.delete("example");
  q.delete("lesson");
  return q.size ? `?${q}` : "";
}

/** While a /c/<id> address is being opened, the page keeps that address (not the board's). */
let holdAddress = false;

/** The page address is the board's own (/c/<cid>), except while a share link is being viewed. */
function syncAddress() {
  const { cid, viewing } = useStore.getState();
  if (holdAddress || viewing) return;
  const path = circuitPath(cid);
  // a circuit in the address (#c=…) is only for viewing it: kept, a reload would open it over your copy
  const hash = CIRCUIT_HASH.test(location.hash) ? "" : location.hash;
  const search = withoutOpened();
  if (location.pathname !== path || location.search !== search || location.hash !== hash) history.replaceState(null, "", path + search + hash);
  // the page may have come with a shared circuit's title, for link previews
  document.title = EDITOR_TITLE;
}

const authSettled = () =>
  new Promise<void>((resolve) => {
    if (useAuth.getState().status !== "loading") return resolve();
    const off = useAuth.subscribe((a) => a.status !== "loading" && (off(), resolve()));
  });

/**
 * /c/<id> that isn't the board this browser had open: the signed-in owner gets it to edit; anyone
 * else sees it read-only if its owner shared it.
 */
async function openCircuitAddress(id: string) {
  const { showToast, loadCircuit } = useStore.getState();
  holdAddress = true;
  try {
    await authSettled();
    if (signedIn()) {
      const e = await cloudStore.get(id).catch(() => null);
      if (e) {
        loadCircuit(e.circuit, { keepHistory: true, doc: { id: e.id, where: "cloud", updated: e.updated } });
        requestAnimationFrame(fitView);
        return;
      }
    }
    try {
      loadCircuit(await openSharedCircuit(id), { keepHistory: true, viewing: id, cid: id });
      requestAnimationFrame(fitView);
    } catch {
      showToast(signedIn() ? "That circuit doesn't exist, or its owner hasn't shared it." : "That circuit isn't shared, or it's in someone's account. Sign in if it's yours.");
    }
  } finally {
    holdAddress = false;
    syncAddress();
  }
}

/** The embed view: the shared circuit only. No account, no autosave, nothing written to storage. */
function bootEmbed(id: string) {
  const st = useStore.getState();
  useStore.setState({ embed: id, bottomOpen: false });
  initSimulation();
  useStore.setState({ theme: applyTheme(st.themePref) });
  const loaded = loadEmbed(id);
  // a blog post's circuit shows its plot by itself: the reader has already pressed Run on the page
  if (id === LINK_EMBED)
    void loaded.then(() => {
      const { circuit } = useStore.getState();
      if (!circuit.parts.length || circuit.analysis.kind === "op") return;
      useStore.setState({ bottomOpen: true });
      requestAnimationFrame(fitView);
      runWhenReady();
    });
}

/**
 * /s/<id>: show a short share link read-only, keeping its address so it can be reloaded and passed
 * on. Duplicate makes an editable copy; undo after that brings back what was on the board before.
 */
async function openShortLink(id: string) {
  const { showToast, loadCircuit } = useStore.getState();
  holdAddress = true;
  try {
    loadCircuit(await openShare(id), { keepHistory: true, viewing: id });
    requestAnimationFrame(fitView);
  } catch (e) {
    showToast((e as Error).message);
  } finally {
    holdAddress = false;
    if (!useStore.getState().viewing) leaveShareAddress();
  }
}

/**
 * A link with the whole circuit in it (#c=…): shown read-only, like a share link. Opening a link never
 * replaces your own board, which stays in the autosave until you choose Duplicate.
 */
const viewCircuitLink = (c: Circuit) => useStore.getState().loadCircuit(c, { keepHistory: true, viewing: "link" });

/**
 * /app?example=<id> (the landing page's "Open in editor"): that example, read-only like a share link, so
 * your own board stays in the autosave until you choose Duplicate. /app?lesson=<id>: a lesson, on a new
 * board, since its tasks change the circuit; it asks first if that would replace unsaved work.
 */
function openExampleParam(auto: Autosaved | null) {
  const q = new URLSearchParams(location.search);
  const id = q.get("example");
  const lesson = q.get("lesson");
  if (id === null && lesson === null) return;
  const ex = EXAMPLES.find((e) => e.id === id);
  if (lesson !== null) {
    history.replaceState(null, "", location.pathname + withoutOpened() + location.hash);
    void openLesson(lesson, auto);
  } else if (ex) {
    useStore.getState().loadCircuit(ex.build(), { keepHistory: true, viewing: "example" });
    useStore.setState({ traces: {} });
    runWhenReady();
  }
}

/** Is the board this browser had open work that isn't saved anywhere? An example nobody changed isn't. */
function unsavedWork(auto: Autosaved | null): boolean {
  const { circuit, doc } = useStore.getState();
  if (!auto || !circuit.parts.length) return false;
  if (doc) return fingerprint(circuit) !== doc.saved;
  // in the account, but not linked to it yet: that waits for the sign-in check
  if (auto.doc?.where === "cloud") return !!auto.doc.dirty;
  return !untouched(circuit);
}

async function openLesson(id: string, auto: Autosaved | null) {
  const lesson = LESSONS.find((l) => l.id === id);
  if (!lesson) return;
  if (unsavedWork(auto)) {
    const pick = await askChoice({
      title: `Start the lesson “${lesson.title}”?`,
      message: `It opens on a new board in place of “${useStore.getState().circuit.title}”, which has unsaved changes. Save it first?`,
      ok: "Save & start",
      alt: "Don't save",
    });
    if (!pick) return;
    if (pick === "ok") {
      await authSettled();
      await cloudDocRestored;
      if (!(await useStore.getState().saveToLibrary())) return;
    }
  }
  startLesson(id);
  // some keep their results back until you have guessed
  if (useStore.getState().bottomOpen) runWhenReady();
}

/** Its results too (a transient's plot), as Examples does, once the engine is there. */
function runWhenReady() {
  if (useStore.getState().engineReady) void runMain({ fromLive: runningOn(useStore.getState()) });
  else {
    const off = useStore.subscribe((s) => {
      if (!s.engineReady) return;
      off();
      void runMain({ fromLive: runningOn(useStore.getState()) });
    });
  }
}

/** Back to the board's own address and the editor's title (the page came with the link's, for link previews). */
function leaveShareAddress() {
  syncAddress();
}

/** The full editor inside someone else's frame could be used to trick signed-in people into clicks. */
const framed = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();

function boot() {
  if (booted || landing || admin) return;
  booted = true;
  const route = shareRoute();
  if (route?.mode === "embed") return bootEmbed(route.id);
  if (framed) return;
  const st = useStore.getState();
  // read before the address changes to the board's own; said once the board is up
  const broken = brokenLink(location);
  // your components first, so circuits that use them open with the same versions
  initComponents();
  const partMatch = /^#\/parts\/([\w-]+)/.exec(location.hash);
  const shared = fromShareHash(location.hash);
  const auto = loadAutosave();
  if (shared) {
    st.loadCircuit(auto?.circuit ?? EXAMPLES[0].build());
    viewCircuitLink(shared);
  } else {
    const addressed = circuitRoute(location.pathname);
    // the board's own address: what this browser had open there, or the circuit in an account
    if (addressed && auto?.cid !== addressed) void openCircuitAddress(addressed);
    if (auto && route?.mode === "open") {
      // a share link goes on top read-only; what was here stays one undo away once it's duplicated
      st.loadCircuit(auto.circuit);
    } else if (auto) {
      // keep the link to its saved entry (if it still exists), and compare against what was saved there
      const saved = auto.doc?.where === "local" ? getSaved(auto.doc.id) : null;
      st.loadCircuit(auto.circuit, auto.cid ? { cid: auto.cid } : undefined);
      if (saved) useStore.setState({ doc: { id: saved.id, where: "local", updated: saved.updated, saved: fingerprint(saved.circuit) } });
      // an account entry can only be linked again once we know who is signed in
      if (auto.doc?.where === "cloud") pendingCloudDoc = auto.doc;
    } else st.loadCircuit(EXAMPLES[0].build());
    // before a link or an example goes on top of the board
    keepLesson();
    openExampleParam(auto);
  }
  let wasSignedIn = false;
  useAuth.subscribe((a) => {
    if (a.status === "loading") return;
    if (pendingCloudDoc !== null) {
      const d = pendingCloudDoc;
      pendingCloudDoc = null;
      if (a.status === "signedIn") cloudDocRestored = restoreCloudDoc(d.id, d.updated, d.dirty);
    }
    if (a.status === "signedIn" && !wasSignedIn) void onSignedIn();
    if (a.status !== "signedIn" && wasSignedIn) onSignedOut();
    wasSignedIn = a.status === "signedIn";
  });
  void initAuth();
  if (partMatch && Object.hasOwn(PART_MAP, partMatch[1])) st.set({ modal: { kind: "part", type: partMatch[1] } });
  const req = requestRoute();
  if (req !== null) st.set({ modal: { kind: "requests", id: req || undefined } });
  if (route?.mode === "open") void openShortLink(route.id);
  if (broken) st.showToast(broken);
  initSimulation();
  useStore.setState({ theme: applyTheme(st.themePref) });
  onSystemThemeChange(() => {
    const { themePref } = useStore.getState();
    if (themePref === "system") useStore.setState({ theme: applyTheme("system", true) });
  });
  window.addEventListener("hashchange", () => {
    const part = /^#\/parts\/([\w-]+)/.exec(location.hash);
    if (part && Object.hasOwn(PART_MAP, part[1])) return useStore.getState().set({ modal: { kind: "part", type: part[1] } });
    const req = requestRoute();
    if (req !== null) return useStore.getState().set({ modal: { kind: "requests", id: req || undefined } });
    const c = fromShareHash(location.hash);
    if (c) {
      viewCircuitLink(c);
      requestAnimationFrame(fitView);
      return;
    }
    const wrong = brokenLink(location);
    if (wrong) useStore.getState().showToast(wrong);
  });
  let t: ReturnType<typeof setTimeout>;
  const flush = () => {
    clearTimeout(t);
    const { doc, viewing, cid } = useStore.getState();
    const circuit = atRest(useStore.getState());
    // a share link being viewed isn't your work: the last autosave (your board) stays as it was
    if (viewing) return;
    autosave(circuit, doc ? { id: doc.id, where: doc.where, ...(doc.where !== "local" ? { updated: doc.updated, dirty: fingerprint(circuit) !== doc.saved } : {}) } : null, cid);
  };
  useStore.subscribe((s, p) => {
    if (s.bottomOpen !== p.bottomOpen)
      try {
        sessionStorage.setItem(BOTTOM_OPEN_KEY, s.bottomOpen ? "1" : "0");
      } catch {
        /* storage blocked: the panel just starts closed after a reload */
      }
    if (s.hideParts !== p.hideParts || s.hideSide !== p.hideSide)
      try {
        const hidden = [s.hideParts && "parts", s.hideSide && "side"].filter(Boolean).join(",");
        localStorage.setItem(HIDDEN_PANELS_KEY, hidden);
      } catch {
        /* storage blocked: the panels just come back after a reload */
      }
    // the read-only view was left (Duplicate, New, Open…): the address is the editor's again
    if (p.viewing && !s.viewing) {
      leaveShareAddress();
      return flush();
    }
    if (s.cid !== p.cid) syncAddress();
    // a different circuit was opened (or its entry changed): write at once; edits are batched
    if (s.doc?.id !== p.doc?.id || s.cid !== p.cid || s.doc?.updated !== p.doc?.updated) flush();
    else if (s.circuit !== p.circuit) {
      clearTimeout(t);
      t = setTimeout(flush, 400);
    }
  });
  // never lose the last edit to a reload or closed tab
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  initSync();
  initBoardCount();
  syncAddress();
  requestAnimationFrame(fitView);
}

export function App() {
  useEffect(boot, []);
  const embed = useStore((s) => s.embed);
  if (embed) return <EmbedView id={embed} />;
  if (landing) return <Landing />;
  if (framed)
    return (
      <div className="framed">
        <p>The MackDin editor can't run inside another page. To embed a circuit, use Share in the editor to get embed code.</p>
        <a className="btn primary" href={location.href} target="_blank" rel="noreferrer">
          Open MackDin ↗
        </a>
      </div>
    );
  if (admin)
    return (
      <Suspense fallback={null}>
        <Admin />
      </Suspense>
    );
  return (
    <ErrorBoundary>
      <Editor />
    </ErrorBoundary>
  );
}

function Editor() {
  useShortcuts();
  useKeepInView();
  useFileDrop();
  const tool = useStore((s) => s.tool);
  const toast = useStore((s) => s.toast);
  const bottomOpen = useStore((s) => s.bottomOpen);
  const bottomH = useStore((s) => s.bottomH);
  const drawer = useStore((s) => s.drawer);
  const set = useStore((s) => s.set);
  const viewing = useStore((s) => !!s.viewing);
  const example = useStore((s) => s.viewing === "example");
  const chatOpen = useChat((s) => s.open) && !viewing;
  const hideParts = useStore((s) => s.hideParts);
  const hideSide = useStore((s) => s.hideSide);
  const boardOpen = useBoard((s) => s.open);
  const hasBoard = useStore((s) => !!boardOf(s.circuit));
  const codeOpen = useStore((s) => s.sideTab === "code") && hasBoard;
  const codeW = useStore((s) => s.codeW);
  const closeSide = (
    <button className="drawer-close mobile-only" aria-label="Close panel" onClick={() => set({ drawer: null })}>
      ×
    </button>
  );
  return (
    <div className={`app${bottomOpen ? "" : " bottom-collapsed"}${drawer ? ` drawer-${drawer}` : ""}${chatOpen ? " chat-open" : ""}${viewing ? " viewing" : ""}${hideParts ? " hide-parts" : ""}${hideSide ? " hide-side" : ""}${boardOpen ? " board-open" : ""}${codeOpen ? " side-code" : ""}`} style={{ ["--bottom-h" as string]: `${bottomH}px`, ["--code-w" as string]: `${codeW}px` }}>
      <Header />
      {!viewing && !boardOpen && <PartsPanel />}
      <main className="stage">
        {/* it stays under the board: pictures for share links are drawn from it */}
        <div className="canvas-host" inert={boardOpen}>
          <Canvas />
        </div>
        {!boardOpen && <LessonPanel />}
        {!boardOpen && <ActionsPanel />}
        {boardOpen && (
          <BoardView className="board-view" fallback={<div className="board-view" />} />
        )}
        <div className="status-bar" aria-live="polite" inert={boardOpen}>
          {viewing && (
            <span>
              {example ? "Example" : "Shared circuit"}, read-only<span className="desktop-only">: run it, double-click switches to flip them, hold buttons to press them, drag to pan</span> ·{" "}
              <button className="link" onClick={() => void duplicateToEdit()}>
                Duplicate to edit
              </button>
            </span>
          )}
          {!viewing && tool.kind === "place" && (
            <span>
              Placing <b>{tool.type}</b>: click to place<span className="desktop-only"> · <kbd>R</kbd> rotate · <kbd>M</kbd> mirror · <kbd>Esc</kbd> done</span>
              <button className="link mobile-only" onClick={() => set({ tool: { kind: "select" } })}>
                Done
              </button>
            </span>
          )}
          {!viewing && tool.kind === "wire" && (
            <span>
              Wire: click a start point, click to bend or finish (ends on a pin or wire)<span className="desktop-only"> · <kbd>Esc</kbd> stop</span>
              <button className="link mobile-only" onClick={() => set({ tool: { kind: "select" } })}>
                Done
              </button>
            </span>
          )}
          {!viewing && tool.kind === "select" && (
            <span className="muted">
              Drag from a pin to wire<span className="desktop-only"> · <kbd>/</kbd> find parts · <kbd>?</kbd> shortcuts</span>
              <span className="mobile-only"> · drag empty space to pan, pinch to zoom</span>
            </span>
          )}
        </div>
      </main>
      <aside className="side" aria-label="Properties and simulation">
        {hasBoard && closeSide}
        {codeOpen && <SideResize />}
        {hasBoard && <SideTabs first={boardOpen ? "Board" : "Properties"} />}
        {codeOpen ? (
          <CodePanel />
        ) : (
          <div className="side-body">
            {!hasBoard && closeSide}
            {boardOpen ? (
              <BoardPanel />
            ) : (
              <>
                <Inspector />
                <AnalysisPanel />
              </>
            )}
          </div>
        )}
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

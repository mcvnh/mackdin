import { useCallback, useEffect, useMemo, useState } from "react";
import { askConfirm } from "./ConfirmDialog";
import { useStore } from "../store/store";
import { fingerprint, type SavedInfo } from "../io/library";
import { localStore, type Where } from "../io/circuitStore";
import { useAuth } from "../io/auth";
import { connectDrive, disconnectDrive, hasToken, useDrive } from "../io/drive";
import { LIMITS } from "../io/limits";
import { storeFor } from "../store/store";
import { serialize } from "../io/persist";
import { download } from "../results/data";
import { fitView } from "./shortcuts";
import { runMain } from "../sim/runner";
import { Modal } from "./Modals";
import { CIRCUIT_FILES, changesNote, readCircuitFile, showNotes } from "./openFiles";
import { Icon } from "./Icon";

const fileName = (title: string) => `${title.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "circuit"}.json`;

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} day${d > 1 ? "s" : ""} ago`;
  return new Date(t).toLocaleDateString();
}

const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`);

/** True when the working copy has changes not saved to its library entry (or was never saved). */
export function useUnsaved() {
  const circuit = useStore((s) => s.circuit);
  const doc = useStore((s) => s.doc);
  return useMemo(() => (doc ? fingerprint(circuit) !== doc.saved : circuit.parts.length > 0), [circuit, doc]);
}

export function LibraryModal() {
  const st = useStore();
  const auth = useAuth();
  const unsaved = useUnsaved();
  const drive = useDrive();
  const [tab, setTab] = useState<Where>(() => st.doc?.where ?? (auth.status === "signedIn" ? "cloud" : "local"));
  const where: Where = tab === "cloud" && auth.status === "signedIn" ? "cloud" : tab === "drive" && drive.available ? "drive" : "local";
  const store = storeFor(where);
  // Drive asks Google for access in a small window, which browsers allow only after a click
  const [driveReady, setDriveReady] = useState(hasToken);
  const needsClick = where === "drive" && (!drive.connected || !driveReady);
  const [list, setList] = useState<SavedInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const refresh = useCallback(() => {
    let live = true;
    setError(null);
    if (needsClick) {
      setList([]);
      return () => {
        live = false;
      };
    }
    store.list().then(
      (l) => live && setList(l),
      (e) => live && (setList([]), setError((e as Error).message)),
    );
    return () => {
      live = false;
    };
  }, [store, needsClick]);
  useEffect(() => {
    setList(null);
    return refresh();
  }, [refresh, st.doc?.id, st.doc?.updated]);
  const guard = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      st.showToast((e as Error).message);
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const isCurrent = (id: string) => st.doc?.id === id && st.doc.where === where;

  const open = async (id: string, title: string) => {
    if (
      unsaved &&
      !isCurrent(id) &&
      st.circuit.parts.length &&
      !(await askConfirm({ title: `Open “${title}”?`, message: `Unsaved changes to “${st.circuit.title}” are kept in undo history only.`, ok: "Open" }))
    )
      return;
    let e;
    try {
      e = await store.get(id);
    } catch (err) {
      return st.showToast((err as Error).message);
    }
    if (!e) return refresh();
    st.loadCircuit(e.circuit, { keepHistory: true, doc: { id: e.id, where, updated: e.updated } });
    st.set({ modal: null, traces: {} });
    requestAnimationFrame(() => {
      fitView();
      runMain({ fromLive: true });
    });
  };

  const importFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = CIRCUIT_FILES;
    input.multiple = true;
    input.onchange = async () => {
      const added: { id: string; title: string }[] = [];
      let changes = 0;
      setBusy(true);
      for (const f of Array.from(input.files ?? [])) {
        try {
          const file = await readCircuitFile(f);
          added.push(...(await store.importText(file.text)));
          changes += file.changes;
        } catch (e) {
          st.showToast(`${f.name}: ${(e as Error).message}`);
        }
      }
      setBusy(false);
      refresh();
      if (!added.length) return;
      // a single circuit opens straight away, like opening a file; a library export is just added to the list
      if (added.length === 1) {
        await open(added[0].id, added[0].title);
        if (changes) showNotes();
        st.showToast(`Opened “${added[0].title}”. It is now saved in My circuits.${changesNote(changes)}`);
      } else st.showToast(`Imported ${added.length} circuits into My circuits.`);
    };
    input.click();
  };

  const row = (e: SavedInfo) => {
    const current = isCurrent(e.id);
    return (
      <li key={e.id} className={`lib-row${current ? " current" : ""}`}>
        {renaming === e.id ? (
          <form
            className="lib-rename"
            onSubmit={(ev) => {
              ev.preventDefault();
              const title = String(new FormData(ev.currentTarget).get("title") ?? "");
              setRenaming(null);
              void guard(async () => {
                await store.rename(e.id, title);
                // keep the open circuit's title in step with its entry
                if (current && title.trim()) {
                  st.commit((d) => {
                    d.title = title.trim();
                  });
                  const saved = await store.get(e.id);
                  if (saved) st.set({ doc: { id: e.id, where, updated: saved.updated, saved: fingerprint(saved.circuit) } });
                }
              });
            }}
          >
            <input name="title" className="input" defaultValue={e.title} autoFocus aria-label="New name" onKeyDown={(k) => k.key === "Escape" && (k.stopPropagation(), setRenaming(null))} />
            <button className="btn small primary">Rename</button>
          </form>
        ) : (
          <button className="lib-open" onClick={() => open(e.id, e.title)} title="Open this circuit">
            <b>{e.title}</b>
            {current && <span className="lib-badge">{unsaved ? "open · unsaved changes" : "open"}</span>}
            <span className="muted small">
              {e.parts} parts · {e.wires} wires · saved {ago(e.updated)}
            </span>
          </button>
        )}
        <div className="lib-actions">
          <button className="icon-btn" title="Rename" aria-label={`Rename ${e.title}`} onClick={() => setRenaming(e.id)}>
            ✎
          </button>
          <button className="icon-btn" title="Duplicate" aria-label={`Duplicate ${e.title}`} onClick={() => guard(() => store.duplicate(e.id))}>
            ⧉
          </button>
          <button
            className="icon-btn"
            title="Download as a file"
            aria-label={`Download ${e.title}`}
            onClick={() =>
              guard(async () => {
                const s = await store.get(e.id);
                if (s) download(fileName(s.title), serialize(s.circuit), "application/json");
              })
            }
          >
            <Icon name="download" size={14} />
          </button>
          <button
            className="icon-btn danger"
            title="Delete"
            aria-label={`Delete ${e.title}`}
            onClick={async () => {
              const message =
                where === "drive"
                  ? "It will be moved to your Google Drive's trash, where you can restore it for 30 days."
                  : `It will be removed from ${where === "cloud" ? "your account" : "My circuits in this browser"}. This can't be undone (download it first to keep a copy).`;
              if (!(await askConfirm({ title: `Delete “${e.title}”?`, message, ok: "Delete", danger: true }))) return;
              await guard(() => store.remove(e.id));
              if (current) st.set({ doc: null });
            }}
          >
            ✕
          </button>
        </div>
      </li>
    );
  };

  const n = list?.length ?? 0;
  const here = st.doc?.where === where;
  return (
    <Modal title="My circuits" wide>
      {(auth.status === "signedIn" || drive.available) && (
        <div className="lib-tabs" role="tablist" aria-label="Where circuits are saved">
          {auth.status === "signedIn" && (
            <button role="tab" aria-selected={where === "cloud"} className={`lib-tab${where === "cloud" ? " on" : ""}`} onClick={() => setTab("cloud")}>
              Your account
            </button>
          )}
          {drive.available && (
            <button role="tab" aria-selected={where === "drive"} className={`lib-tab${where === "drive" ? " on" : ""}`} onClick={() => setTab("drive")}>
              Google Drive
            </button>
          )}
          <button role="tab" aria-selected={where === "local"} className={`lib-tab${where === "local" ? " on" : ""}`} onClick={() => setTab("local")}>
            This browser
          </button>
        </div>
      )}
      {needsClick ? (
        <div className="drive-connect">
          <p>
            <b>{drive.connected ? "Open your Google Drive circuits" : "Keep as many circuits as you like in your Google Drive"}</b>
          </p>
          {!drive.connected && (
            <ul className="muted small">
              <li>No limits on boards, parts or components: they use your own Drive space.</li>
              <li>They're saved in an “MackDin” folder. MackDin can only see the files it makes there, nothing else in your Drive.</li>
              <li>Your Google access stays in this browser tab; our server never sees it.</li>
            </ul>
          )}
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              guard(async () => {
                await connectDrive();
                setDriveReady(true);
              })
            }
          >
            {drive.connected ? "Continue with Google Drive" : "Connect Google Drive"}
          </button>
        </div>
      ) : (
        <>
      <div className="lib-toolbar">
        <button className="btn primary" disabled={busy} onClick={() => guard(() => st.saveToLibrary({ where }))} title="Save the open circuit (Ctrl+S)">
          {here ? "Save changes" : where === "cloud" ? "Save current circuit to account" : "Save current circuit"}
        </button>
        {here && (
          <button className="btn" disabled={busy} onClick={() => guard(() => st.saveToLibrary({ asNew: true, where }))} title="Save the open circuit as a new entry">
            Save as copy
          </button>
        )}
        <span className="grow" />
        <button className="btn" disabled={busy} onClick={importFile} title="Add circuits from a file: an Export all file, a single circuit, or a schematic from LTspice (.asc) or KiCad (.kicad_sch)">
          Import…
        </button>
        <button className="btn" disabled={!st.circuit.parts.length} onClick={() => st.set({ modal: { kind: "ltspice" } })} title="Save the open circuit as an LTspice schematic (.asc)">
          Export to LTspice…
        </button>
        <button
          className="btn"
          disabled={!n || busy}
          onClick={() => guard(async () => download(`mackdin-library-${new Date().toISOString().slice(0, 10)}.json`, await store.exportAll(), "application/json"))}
          title="Download every saved circuit as one file"
        >
          Export all
        </button>
      </div>
      {list === null ? (
        <p className="lib-empty muted">Loading…</p>
      ) : error ? (
        <p className="lib-empty error-text">{error}</p>
      ) : n ? (
        <ul className="lib-list" aria-label="Saved circuits">
          {list.map(row)}
        </ul>
      ) : (
        <p className="lib-empty muted">
          No saved circuits{where === "cloud" ? " in your account" : where === "drive" ? " in your Google Drive" : ""} yet. Press Save (Ctrl+S) to keep the open circuit here.
        </p>
      )}
        </>
      )}
      <p className="muted small lib-note">
        {where === "cloud" ? (
          <>
            {n > LIMITS.circuits ? n : `${n} of ${LIMITS.circuits}`} boards · Saved in your account ({auth.user?.email}) and open on any device where you're signed in.
            {n <= LIMITS.circuits && ` Your account keeps ${LIMITS.circuits} boards of up to ${LIMITS.parts} parts each.`}
            {n <= LIMITS.circuits && drive.available && (
              <>
                {" "}
                For more, use{" "}
                <button className="link-btn" onClick={() => setTab("drive")}>
                  Google Drive
                </button>
                .
              </>
            )}
          </>
        ) : where === "drive" ? (
          drive.connected ? (
            <>
              {needsClick ? "" : `${n} circuit${n === 1 ? "" : "s"} · `}In the MackDin folder of your Google Drive. My components are kept there too.{" "}
              <button
                className="link-btn"
                onClick={async () => {
                  if (!(await askConfirm({ title: "Disconnect Google Drive?", message: "Your circuits stay in your Drive. Connect again any time to open them.", ok: "Disconnect" }))) return;
                  await disconnectDrive();
                  setDriveReady(false);
                  if (st.doc?.where === "drive") st.set({ doc: null });
                }}
              >
                Disconnect
              </button>
            </>
          ) : (
            <>Connecting asks Google for access to files MackDin makes in your Drive.</>
          )
        ) : (
          <>
            {n} circuit{n === 1 ? "" : "s"} · {kb(localStore.size?.() ?? 0)} · Stored only in this browser. Clearing site data removes them, so use Export all to back up or to move them to another browser.
            {auth.status === "signedOut" && (
              <>
                {" "}
                <button className="link-btn" onClick={() => st.set({ modal: { kind: "account" } })}>
                  Sign in
                </button>{" "}
                to keep circuits in an account and open them on any device.
              </>
            )}
          </>
        )}
      </p>
    </Modal>
  );
}

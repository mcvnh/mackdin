import { useMemo, useState } from "react";
import { askConfirm } from "./ConfirmDialog";
import { useStore } from "../store/store";
import {
  deleteSaved,
  duplicateSaved,
  exportAll,
  fingerprint,
  getSaved,
  importText,
  librarySize,
  listSaved,
  renameSaved,
  type SavedInfo,
} from "../io/library";
import { serialize } from "../io/persist";
import { download } from "../results/data";
import { fitView } from "./shortcuts";
import { runMain } from "../sim/runner";
import { Modal } from "./Modals";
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
  const unsaved = useUnsaved();
  const [rev, setRev] = useState(0); // bump to re-read storage after a change
  const [renaming, setRenaming] = useState<string | null>(null);
  const list = useMemo(() => listSaved(), [rev, st.doc]);
  const size = useMemo(() => librarySize(), [rev, st.doc]);
  const refresh = () => setRev((r) => r + 1);
  const guard = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      st.showToast((e as Error).message);
    }
    refresh();
  };

  const open = async (id: string) => {
    const e = getSaved(id);
    if (!e) return refresh();
    if (
      unsaved &&
      st.doc?.id !== id &&
      st.circuit.parts.length &&
      !(await askConfirm({ title: `Open “${e.title}”?`, message: `Unsaved changes to “${st.circuit.title}” are kept in undo history only.`, ok: "Open" }))
    )
      return;
    st.loadCircuit(e.circuit, { keepHistory: true, docId: e.id });
    st.set({ modal: null, traces: {} });
    requestAnimationFrame(() => {
      fitView();
      runMain({ fromLive: true });
    });
  };

  const importFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.multiple = true;
    input.onchange = async () => {
      const added: { id: string; title: string }[] = [];
      for (const f of Array.from(input.files ?? [])) {
        try {
          added.push(...importText(await f.text()));
        } catch (e) {
          st.showToast(`${f.name}: ${(e as Error).message}`);
        }
      }
      refresh();
      if (!added.length) return;
      // a single circuit opens straight away, like opening a file; a library export is just added to the list
      if (added.length === 1) {
        open(added[0].id);
        st.showToast(`Opened “${added[0].title}”. It is now saved in My circuits.`);
      } else st.showToast(`Imported ${added.length} circuits into My circuits.`);
    };
    input.click();
  };

  const row = (e: SavedInfo) => {
    const current = st.doc?.id === e.id;
    return (
      <li key={e.id} className={`lib-row${current ? " current" : ""}`}>
        {renaming === e.id ? (
          <form
            className="lib-rename"
            onSubmit={(ev) => {
              ev.preventDefault();
              const title = String(new FormData(ev.currentTarget).get("title") ?? "");
              guard(() => renameSaved(e.id, title));
              // keep the open circuit's title in step with its entry
              if (current && title.trim()) {
                st.commit((d) => {
                  d.title = title.trim();
                });
                st.set({ doc: { id: e.id, saved: fingerprint(getSaved(e.id)!.circuit) } });
              }
              setRenaming(null);
            }}
          >
            <input name="title" className="input" defaultValue={e.title} autoFocus aria-label="New name" onKeyDown={(k) => k.key === "Escape" && (k.stopPropagation(), setRenaming(null))} />
            <button className="btn small primary">Rename</button>
          </form>
        ) : (
          <button className="lib-open" onClick={() => open(e.id)} title="Open this circuit">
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
          <button className="icon-btn" title="Duplicate" aria-label={`Duplicate ${e.title}`} onClick={() => guard(() => duplicateSaved(e.id))}>
            ⧉
          </button>
          <button
            className="icon-btn"
            title="Download as a file"
            aria-label={`Download ${e.title}`}
            onClick={() => {
              const s = getSaved(e.id);
              if (s) download(fileName(s.title), serialize(s.circuit), "application/json");
            }}
          >
            <Icon name="download" size={14} />
          </button>
          <button
            className="icon-btn danger"
            title="Delete"
            aria-label={`Delete ${e.title}`}
            onClick={async () => {
              if (!(await askConfirm({ title: `Delete “${e.title}”?`, message: "It will be removed from My circuits. This can't be undone (export it first to keep a copy).", ok: "Delete", danger: true }))) return;
              guard(() => deleteSaved(e.id));
              if (current) st.set({ doc: null });
            }}
          >
            ✕
          </button>
        </div>
      </li>
    );
  };

  return (
    <Modal title="My circuits" wide>
      <div className="lib-toolbar">
        <button className="btn primary" onClick={() => st.saveToLibrary() && refresh()} title="Save the open circuit (Ctrl+S)">
          {st.doc ? "Save changes" : "Save current circuit"}
        </button>
        {st.doc && (
          <button className="btn" onClick={() => st.saveToLibrary({ asNew: true }) && refresh()} title="Save the open circuit as a new entry">
            Save as copy
          </button>
        )}
        <span className="grow" />
        <button className="btn" onClick={importFile} title="Add circuits from a file: an Export all file or a single circuit">
          Import…
        </button>
        <button
          className="btn"
          disabled={!list.length}
          onClick={() => download(`opencircuits-library-${new Date().toISOString().slice(0, 10)}.json`, exportAll(), "application/json")}
          title="Download every saved circuit as one file"
        >
          Export all
        </button>
      </div>
      {list.length ? (
        <ul className="lib-list" aria-label="Saved circuits">
          {list.map(row)}
        </ul>
      ) : (
        <p className="lib-empty muted">No saved circuits yet. Press Save (Ctrl+S) to keep the open circuit here.</p>
      )}
      <p className="muted small lib-note">
        {list.length} circuit{list.length === 1 ? "" : "s"} · {kb(size)} · Stored only in this browser. Clearing site data removes them, so use Export all to back up or to move them to another browser.
      </p>
    </Modal>
  );
}

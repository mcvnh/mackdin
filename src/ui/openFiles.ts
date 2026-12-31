/** Circuit files from disk: MackDin's own (.json), and LTspice (.asc) and KiCad (.kicad_sch) schematics, chosen or dropped on the editor. */
import { useEffect } from "react";
import { fingerprint, importText, parseImport } from "../io/library";
import { serialize } from "../io/persist";
import { runMain } from "../sim/runner";
import { useStore } from "../store/store";
import { askConfirm } from "./ConfirmDialog";
import { fitView } from "./shortcuts";

export const CIRCUIT_FILES = ".json,.asc,.kicad_sch,application/json";

/** The readers are loaded only when needed. A file's text in MackDin's own format, and how many things an import from LTspice or KiCad changed. */
export async function readCircuitFile(f: File): Promise<{ text: string; changes: number }> {
  if (/\.(kicad_sch|sch)$/i.test(f.name)) {
    const { importKicadSch } = await import("../io/kicadSch");
    const { circuit, report } = importKicadSch(await f.text(), f.name.replace(/\.\w+$/, "") || undefined);
    return { text: serialize(circuit), changes: report.length };
  }
  if (!/\.asc$/i.test(f.name)) return { text: await f.text(), changes: 0 };
  const { decodeAsc, importLtspice } = await import("../io/ltspice");
  const { circuit, report } = importLtspice(decodeAsc(await f.arrayBuffer()), f.name.replace(/\.asc$/i, "") || undefined);
  return { text: serialize(circuit), changes: report.length };
}

/** Said after an LTspice or KiCad schematic opened: the details are in its notes. */
export const changesNote = (n: number) => (n ? ` ${n === 1 ? "One thing changed or needs a look" : `${n} things changed or need a look`}: see Notes.` : "");

/** Show the notes, where the import says what it changed. */
export const showNotes = () => useStore.getState().set({ bottomTab: "notes", bottomOpen: true });

/** Open one dropped file on the board, or add a library export to My circuits. */
async function openDropped(f: File) {
  const st = useStore.getState();
  const { text, changes } = await readCircuitFile(f);
  const found = parseImport(text);
  if (found.length > 1) {
    importText(text);
    return st.showToast(`Added ${found.length} circuits to My circuits in this browser.`);
  }
  const { circuit } = found[0];
  const unsaved = !st.viewing && st.circuit.parts.length > 0 && (st.doc ? fingerprint(st.circuit) !== st.doc.saved : true);
  if (unsaved && !(await askConfirm({ title: `Open “${circuit.title}”?`, message: `It takes the place of “${st.circuit.title}”, which has unsaved changes. You can undo it.`, ok: "Open" }))) return;
  st.loadCircuit(circuit, { keepHistory: true });
  st.set({ traces: {}, modal: null });
  if (changes) showNotes();
  st.showToast(`Opened “${circuit.title}”.${changesNote(changes)}`);
  requestAnimationFrame(() => {
    fitView();
    void runMain({ fromLive: true });
  });
}

/** Files dropped anywhere on the editor open there; without this the browser would leave the page to show them. */
export function useFileDrop() {
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (files(e)) e.preventDefault();
    };
    const drop = async (e: DragEvent) => {
      if (!files(e) || e.defaultPrevented) return;
      e.preventDefault();
      const { modal, showToast } = useStore.getState();
      const f = e.dataTransfer!.files[0];
      // a dialog is open: opening a circuit behind it would go unnoticed
      if (!f || (modal && modal.kind !== "library")) return;
      if (!/\.(json|asc|kicad_sch|sch)$/i.test(f.name)) return showToast(`${f.name}: drop a circuit file here (.json, .asc from LTspice, or .kicad_sch from KiCad).`);
      try {
        await openDropped(f);
      } catch (err) {
        showToast(`${f.name}: ${(err as Error).message}`);
      }
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
}

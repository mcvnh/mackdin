/**
 * "Duplicate to edit": the copy of a shared circuit or an example takes the place of your own board. While
 * the link is viewed, that board is only in this browser's autosave, which the copy then overwrites. So
 * unsaved work is offered to be saved first.
 */
import { shareUrl, type Autosaved, loadAutosave, parseCircuit } from "../io/persist";
import { fingerprint, getSaved } from "../io/library";
import { EXAMPLES } from "../io/examples";
import { LESSONS } from "../lessons/lessons";
import { signedIn } from "../io/auth";
import { storeFor, useStore } from "../store/store";
import type { Circuit } from "../model/types";
import { askChoice } from "./ConfirmDialog";

/** An example or a lesson as it comes. Compared as links, which leave out the ids that differ each time one is built. */
export function untouched(circuit: Circuit): boolean {
  const same = (c: Circuit) => c.title === circuit.title && shareUrl(parseCircuit(c)) === shareUrl(circuit);
  return [...EXAMPLES, ...LESSONS].some((e) => same(e.build()));
}

/** Does the autosave hold work that isn't saved anywhere else? */
export function onlyHere(auto: Autosaved | null): auto is Autosaved {
  if (!auto || (!auto.circuit.parts.length && !auto.circuit.wires.length)) return false;
  if (auto.doc?.where === "local") {
    const saved = getSaved(auto.doc.id);
    return !saved || fingerprint(saved.circuit) !== fingerprint(auto.circuit);
  }
  // (records from before Drive boards kept track of this have no `updated`)
  if (auto.doc) return !!auto.doc.dirty || auto.doc.updated === undefined;
  return !untouched(auto.circuit);
}

/** Does the board hold work that isn't saved? Behind a link that is viewed, that is the board in the autosave. */
function unsavedTitle(): string | null {
  const { circuit, doc, viewing, lesson, cid } = useStore.getState();
  if (viewing) {
    const auto = loadAutosave();
    return onlyHere(auto) ? auto.circuit.title : null;
  }
  // a lesson's board is an exercise
  if ((!circuit.parts.length && !circuit.wires.length) || lesson?.cid === cid) return null;
  return (doc ? fingerprint(circuit) !== doc.saved : !untouched(circuit)) ? circuit.title : null;
}

/** Before something else takes the board's place: offers to save unsaved work. False: leave everything as it is. */
export async function mayReplace(title: string, ok: string): Promise<boolean> {
  const mine = unsavedTitle();
  if (mine === null) return true;
  const pick = await askChoice({ title, message: `It opens in place of “${mine}”, which has unsaved changes. Save it first?`, ok, alt: "Don't save" });
  if (!pick) return false;
  if (pick === "alt") return true;
  if (!useStore.getState().viewing) return useStore.getState().saveToLibrary();
  const auto = loadAutosave();
  if (auto && !(await keep(auto))) {
    useStore.getState().showToast(`“${mine}” couldn't be saved, so nothing was opened.`);
    return false;
  }
  return true;
}

/** Save it where it belongs; in this browser when that place can't take it. Says where, or null when nothing worked. */
async function keep({ circuit, doc }: Autosaved): Promise<string | null> {
  const where = doc?.where ?? (signedIn() ? "cloud" : "local");
  try {
    if (where !== "local") {
      await storeFor(where).save(circuit, doc?.id ?? null, doc?.updated);
      return where === "cloud" ? "your account" : "your Google Drive";
    }
    await storeFor("local").save(circuit, doc?.id ?? null, doc?.updated);
    return "My circuits (this browser)";
  } catch {
    try {
      await storeFor("local").save(circuit, null);
      return "My circuits (this browser)";
    } catch {
      return null;
    }
  }
}

export async function duplicateToEdit() {
  const { viewing } = useStore.getState();
  if (!viewing) return;
  const auto = loadAutosave();
  let kept = "";
  if (onlyHere(auto)) {
    const { title } = auto.circuit;
    const pick = await askChoice({
      title: "Replace your own circuit?",
      message: `The copy opens in place of “${title}”, which has unsaved changes. Save it first?`,
      ok: "Save & duplicate",
      alt: "Don't save",
    });
    // it may have been closed meanwhile
    if (!pick || useStore.getState().viewing !== viewing) return;
    if (pick === "ok") {
      const where = await keep(auto);
      if (!where) return useStore.getState().showToast(`“${title}” couldn't be saved, so it was left as it is.`);
      if (useStore.getState().viewing !== viewing) return;
      kept = `Saved “${title}” to ${where}. `;
    }
  }
  useStore.getState().duplicateShared();
  if (kept) useStore.getState().showToast(`${kept}This copy is yours to change.`);
}

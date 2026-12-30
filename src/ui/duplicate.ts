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
  if (auto.doc) return !!auto.doc.dirty;
  return !untouched(auto.circuit);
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

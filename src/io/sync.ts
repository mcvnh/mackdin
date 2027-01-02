/**
 * Keeps the open board in the signed-in user's account as it changes, under its own address
 * (/c/<cid>): no Save needed. A board that isn't in the account yet is added once it's worked on
 * (opening an example or a file alone doesn't use up one of the account's few boards). Boards saved
 * in this browser or Google Drive stay there; Save still moves them.
 *
 * It stops for a board the account has no room for (it stays in this browser, as before) and for one
 * changed on another device since it was opened (Save then asks which version to keep).
 */
import type { Circuit } from "../model/types";
import { atRest, useStore } from "../store/store";
import { signedIn, useAuth } from "./auth";
import { cloudStore } from "./cloud";
import { ConflictError, LimitError } from "./circuitStore";
import { fingerprint } from "./library";
import { useDrive } from "./drive";

/** after the last edit */
const DELAY = 1500;

let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
/** boards that won't sync again this session, by address */
const stopped = new Set<string>();
/** boards the account had no room for, by address */
const full = new Set<string>();
export const accountFull = (cid: string) => full.has(cid);
/** boards already looked up in the account, by address */
const checked = new Set<string>();
/** the board as it was opened: a new board syncs only once it differs */
let opened: { cid: string; circuit: Circuit } | null = null;

function wanted(): boolean {
  const s = useStore.getState();
  if (!signedIn() || s.viewing || s.embed || stopped.has(s.cid)) return false;
  if (s.doc) return s.doc.where === "cloud" && fingerprint(atRest(s)) !== s.doc.saved;
  return s.circuit.parts.length > 0 && opened?.cid === s.cid && atRest(s) !== opened.circuit;
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), DELAY);
}

/** Save the open board to the account now, if it should be and has changes. */
export async function syncNow(): Promise<void> {
  if (running || !wanted()) return;
  running = true;
  const { showToast } = useStore.getState();
  let { doc, cid } = useStore.getState();
  // without what is held down at this moment
  let circuit = atRest(useStore.getState());
  /** still the same board, open for editing */
  const same = () => {
    const s = useStore.getState();
    return s.cid === cid && !s.viewing;
  };
  try {
    // a board not linked to the account may still be in it (signed out and in again, another tab)
    if (!doc && !checked.has(cid)) {
      checked.add(cid);
      const e = await cloudStore.get(cid);
      if (e && same() && !useStore.getState().doc) {
        doc = { id: e.id, where: "cloud", updated: e.updated, saved: fingerprint(e.circuit) };
        useStore.setState({ doc });
      }
      circuit = atRest(useStore.getState());
    }
    const saved = fingerprint(circuit);
    const e = doc ? await cloudStore.put(circuit, doc.id, { base: doc.updated }) : await cloudStore.put(circuit, cid, { create: true });
    if (same()) useStore.setState({ doc: { id: e.id, where: "cloud", updated: e.updated, saved }, cid: e.id });
  } catch (err) {
    if (err instanceof LimitError) {
      stopped.add(cid);
      full.add(cid);
      const drive = useDrive.getState().available ? " Save it to Google Drive from My circuits, or delete" : " Delete";
      showToast(`${err.message} “${circuit.title}” stays in this browser.${drive} a board in your account to make room.`);
    } else if (err instanceof ConflictError) {
      stopped.add(cid);
      showToast(`“${circuit.title}” was changed on another device. Press Save to choose which version to keep.`);
    }
    // offline or a server error: the next edit tries again
  } finally {
    running = false;
    if (wanted()) schedule();
  }
}

/** Start syncing: on edits, on opening a board and on signing in. Call once the first board is open. */
export function initSync() {
  const s = useStore.getState();
  opened = { cid: s.cid, circuit: s.circuit };
  useStore.subscribe((s, p) => {
    if (s.cid !== p.cid) {
      opened = { cid: s.cid, circuit: s.circuit };
      // Save may have resolved what stopped it; a new address starts fresh
      stopped.delete(s.cid);
    }
    if (s.circuit !== p.circuit || s.cid !== p.cid || s.viewing !== p.viewing) schedule();
    // a Save that went to the account lets a stopped board sync again
    else if (s.doc !== p.doc && s.doc?.where === "cloud" && s.doc.saved === fingerprint(s.circuit)) stopped.delete(s.cid);
  });
  useAuth.subscribe((a, p) => {
    if (a.status === "signedIn" && p.status !== "signedIn") schedule();
    if (a.status !== "signedIn") checked.clear();
  });
}

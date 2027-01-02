/**
 * Tells the site how many boards are made outside accounts, for the owner's dashboard. Only a number
 * and the kind of place are sent (worker/boardCounts.ts): never the board, its title or its address.
 * Boards in an account are counted there.
 *
 * A board counts once it's worked on or saved; opening an example or a link doesn't count. Which ones
 * were counted is remembered in this browser only. Without the Worker, nothing is sent.
 */
import { atRest, useStore } from "../store/store";
import { useAuth } from "./auth";
import { MAX_COUNT, type Place } from "./boardPlaces";
import { listSaved } from "./library";
import { accountFull } from "./sync";

export const COUNTED_KEY = "mackdin:counted";
/** after the last edit: longer than an account board takes to sync */
const DELAY = 3000;

/** Boards already counted, by address and by saved entry; null when storage is blocked. */
function counted(): Set<string> | null {
  try {
    const d = JSON.parse(localStorage.getItem(COUNTED_KEY) ?? "[]");
    return new Set(Array.isArray(d) ? d : []);
  } catch {
    return null;
  }
}

function change(ids: string[], add: boolean): boolean {
  const all = counted();
  if (!all) return false;
  const before = all.size;
  for (const id of ids) all[add ? "add" : "delete"](id);
  if (all.size === before) return true;
  try {
    localStorage.setItem(COUNTED_KEY, JSON.stringify([...all]));
    return true;
  } catch {
    return false;
  }
}

/** Count `n` boards known by `ids`. Remembered first, so another tab doesn't count them too. */
async function send(ids: string[], place: Place, n: number, earlier = false) {
  // what can't be remembered would be counted again on every edit
  if (!change(ids, true)) return;
  try {
    const res = await fetch("/api/board-counts", {
      method: "POST",
      keepalive: true,
      credentials: "omit",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ place, n, ...(earlier ? { earlier } : {}) }),
    });
    if (!res.ok) throw new Error(String(res.status));
  } catch {
    change(ids, false); // offline: the next edit tries again
  }
}

const ready = () => ["signedIn", "signedOut"].includes(useAuth.getState().status);
const here = (): Place => (useAuth.getState().status === "signedIn" ? "browser" : "guest");

/** The board as it was opened: a new one counts only once it differs. */
let opened = useStore.getState().circuit;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Count the open board if it's new. `copy`: it was just saved as a second entry. */
function check(copy = false) {
  const s = useStore.getState();
  if (!ready() || s.viewing || s.embed) return;
  const { doc, cid } = s;
  const ids = doc ? [cid, doc.id] : [cid];
  // the account counts it, also once it's signed out of
  if (doc?.where === "cloud") return void change(ids, true);
  if (!doc) {
    if (!s.circuit.parts.length || atRest(s) === opened) return;
    // it is about to sync, unless the account has no room for it
    if (here() === "browser" && !accountFull(cid)) return;
  }
  const known = counted();
  if (!known) return;
  if (ids.some((id) => known.has(id)) && !(copy && doc && !known.has(doc.id))) return void change(ids, true);
  void send(ids, doc?.where === "drive" ? "drive" : here(), 1);
}

/** Boards saved in this browser that were never counted: from before the count began, copies and imports. */
function countSaved() {
  const known = counted();
  if (!known) return;
  const ids = listSaved().map((e) => e.id).filter((id) => !known.has(id)).slice(0, MAX_COUNT);
  if (ids.length) void send(ids, here(), ids.length, true);
}

/** Start counting. Call once the first board is open. Returns a function that stops it. */
export function initBoardCount(): () => void {
  opened = useStore.getState().circuit;
  const offStore = useStore.subscribe((s, p) => {
    if (s.cid !== p.cid) {
      opened = s.circuit;
      // one opened from Drive was counted where it was made, maybe on another device
      if (s.doc?.where === "drive") change([s.cid, s.doc.id], true);
    }
    if (s.doc?.id !== p.doc?.id && s.doc) check(s.cid === p.cid && s.doc.where === p.doc?.where);
    if (s.circuit !== p.circuit) {
      clearTimeout(timer);
      timer = setTimeout(check, DELAY);
    }
  });
  let started = false;
  const start = () => {
    if (started || !ready()) return;
    started = true;
    countSaved();
    check();
  };
  const offAuth = useAuth.subscribe(start);
  start();
  return () => {
    clearTimeout(timer);
    offStore();
    offAuth();
  };
}

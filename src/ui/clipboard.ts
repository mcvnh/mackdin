/**
 * Copy, cut and paste through the system clipboard, so parts can move between tabs and windows.
 * The payload is JSON with a prefix (it reads as text anywhere else). Ctrl C / X / V still work
 * when the browser fires no clipboard events: the keys update the in-app clipboard directly.
 */
import { useStore, type Clip } from "../store/store";
import { PART_MAP } from "../parts/library";
import { confirmOpen } from "./ConfirmDialog";
import type { Group, PartInstance, Wire } from "../model/types";
import { useBoard } from "../perfboard/state";

export const CLIP_PREFIX = "mackdin-clipboard:";
/** Copied by a tab still running the app from when it was called OpenCircuits. */
const LEGACY_CLIP_PREFIX = "opencircuits-clipboard:";


let lastWritten = "";
let keyCopyAt = -1e9;
let pendingPaste: ReturnType<typeof setTimeout> | null = null;
/** When Ctrl V's fallback pasted on its own: a paste event arriving after that is the same keypress. */
let keyPastedAt = -1e9;
/** How long Ctrl V waits for the browser's paste event, which can arrive well after the key. */
const PASTE_WAIT_MS = 300;

/** Not ours to handle: a text field, or the schematic is behind an open dialog or the perfboard. */
const editable = (t: EventTarget | null) => !!useStore.getState().modal || useBoard.getState().open || confirmOpen() || !!(t as HTMLElement)?.closest?.("input, textarea, select, .cm-editor, [contenteditable=true]");
const hasSelection = () => {
  const s = useStore.getState();
  return s.selParts.length + s.selWires.length > 0;
};

export const encodeClip = (c: Clip) => CLIP_PREFIX + JSON.stringify({ v: 1, parts: c.parts, wires: c.wires, ...(c.groups?.length ? { groups: c.groups } : {}) });

/** The parts and wires in clipboard text, or null when it isn't ours (unknown part types are dropped). */
export function decodeClip(text: string): Clip | null {
  const prefix = [CLIP_PREFIX, LEGACY_CLIP_PREFIX].find((p) => text.startsWith(p));
  if (!prefix) return null;
  try {
    const d = JSON.parse(text.slice(prefix.length));
    if (!Array.isArray(d.parts) || !Array.isArray(d.wires)) return null;
    const parts = (d.parts as PartInstance[]).filter((p) => p && typeof p.type === "string" && PART_MAP[p.type] && Number.isFinite(p.x) && Number.isFinite(p.y));
    const wires = (d.wires as Wire[]).filter((w) => Array.isArray(w?.points) && w.points.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)));
    const str = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : []);
    // paste drops members that aren't in the clip, and groups left with fewer than two
    const groups: Group[] = Array.isArray(d.groups) ? (d.groups as Group[]).map((g) => ({ id: String(g?.id), ...(typeof g?.name === "string" && g.name ? { name: g.name } : {}), parts: str(g?.parts), wires: str(g?.wires) })) : [];
    return parts.length || wires.length ? { parts: parts.map((p) => ({ ...p, params: { ...p.params } })), wires, ...(groups.length ? { groups } : {}) } : null;
  } catch {
    return null;
  }
}

function write(e: ClipboardEvent) {
  const clip = useStore.getState().clipboard;
  if (!clip || !e.clipboardData) return;
  lastWritten = encodeClip(clip);
  e.clipboardData.setData("text/plain", lastWritten);
  e.preventDefault();
}

/** Called from the key handler for Ctrl C / X / V. */
export function keyClipboard(k: "c" | "x" | "v") {
  const st = useStore.getState();
  if (k === "c") st.copy();
  if (k === "x") st.cut();
  if (k !== "v") return void (keyCopyAt = performance.now());
  // the paste event (if the browser sends one) comes after and takes over; only one of them pastes
  if (pendingPaste) clearTimeout(pendingPaste);
  pendingPaste = setTimeout(() => {
    pendingPaste = null;
    keyPastedAt = performance.now();
    useStore.getState().paste();
  }, PASTE_WAIT_MS);
}

export function installClipboard() {
  const recentKey = () => performance.now() - keyCopyAt < 200;
  const onCopy = (e: ClipboardEvent) => {
    if (editable(e.target) || document.getSelection()?.toString()) return;
    if (hasSelection()) useStore.getState().copy();
    else if (!recentKey()) return;
    write(e);
  };
  const onCut = (e: ClipboardEvent) => {
    if (editable(e.target) || document.getSelection()?.toString()) return;
    if (hasSelection()) useStore.getState().cut();
    else if (!recentKey()) return;
    write(e);
  };
  const onPaste = (e: ClipboardEvent) => {
    if (editable(e.target)) return;
    if (pendingPaste) clearTimeout(pendingPaste);
    pendingPaste = null;
    // a late event for a Ctrl V that already pasted: don't paste a second copy
    if (performance.now() - keyPastedAt < 1000) {
      keyPastedAt = -1e9;
      return void e.preventDefault();
    }
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const st = useStore.getState();
    // our own last copy: keep the in-app clipboard so repeated pastes cascade
    const clip = text && text !== lastWritten ? decodeClip(text) : null;
    if (clip) {
      lastWritten = text;
      st.set({ clipboard: clip });
    }
    // someone else's text (a copied sentence): leave it alone rather than paste old parts
    if (!clip && text && text !== lastWritten) return;
    e.preventDefault();
    st.paste();
  };
  document.addEventListener("copy", onCopy);
  document.addEventListener("cut", onCut);
  document.addEventListener("paste", onPaste);
  return () => {
    document.removeEventListener("copy", onCopy);
    document.removeEventListener("cut", onCut);
    document.removeEventListener("paste", onPaste);
  };
}

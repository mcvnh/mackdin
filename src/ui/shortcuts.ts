import { useEffect } from "react";
import { joinMessage, LOST_CONNECTION, pinPositions, reattachWires, useStore, type View } from "../store/store";
import { GRID, snap, type Circuit, type Pt } from "../model/types";
import { runMain } from "../sim/runner";
import { runningOn } from "../sim/liveMode";
import { setPaused, useRunning } from "../sim/running";
import { circuitBounds } from "../editor/hit";
import { download } from "../results/data";
import { serialize } from "../io/persist";
import { installClipboard, keyClipboard } from "./clipboard";
import { confirmOpen } from "./ConfirmDialog";
import { showBoard, useBoard } from "../perfboard/state";

export const SHORTCUTS: { keys: string; what: string; group: string }[] = [
  { group: "Editing", keys: "/  or  Ctrl K", what: "Search parts and place one" },
  { group: "Editing", keys: "Ctrl F", what: "Find a part or a net on the board, by name or value" },
  { group: "Editing", keys: "W", what: "Wire tool (click to start, click to bend/finish)" },
  { group: "Editing", keys: "drag from a pin", what: "Draw an auto-routed wire" },
  { group: "Editing", keys: "R", what: "Rotate selection (or the part being placed)" },
  { group: "Editing", keys: "M", what: "Mirror selection" },
  { group: "Editing", keys: "Delete / Backspace", what: "Delete selection" },
  { group: "Editing", keys: "Ctrl C / X / V", what: "Copy, cut, paste" },
  { group: "Editing", keys: "Ctrl D", what: "Duplicate" },
  { group: "Editing", keys: "Ctrl A", what: "Select all" },
  { group: "Editing", keys: "Ctrl G / Ctrl Shift G", what: "Group the selection, ungroup" },
  { group: "Editing", keys: "Alt click, double-click", what: "Pick one part inside a group" },
  { group: "Editing", keys: "Ctrl Z / Ctrl Shift Z / Ctrl Y", what: "Undo, redo" },
  { group: "Editing", keys: "Esc", what: "Cancel tool, clear selection" },
  { group: "Editing", keys: "double-click switch / fuse", what: "Toggle a switch, replace a blown fuse" },
  { group: "Quick place", keys: "G", what: "Ground" },
  { group: "Quick place", keys: "L", what: "Net label" },
  { group: "Quick place", keys: "P", what: "Voltage probe" },
  { group: "Quick place", keys: "Shift R / C / I / V / D", what: "Resistor, capacitor, inductor, DC source, diode" },
  { group: "View", keys: "F", what: "Fit circuit to view" },
  { group: "View", keys: "+ / −", what: "Zoom in / out" },
  { group: "View", keys: "Space + drag, middle drag, scroll", what: "Pan" },
  { group: "View", keys: "Ctrl + scroll, pinch", what: "Zoom at cursor" },
  { group: "Perfboard", keys: "B", what: "Switch between the schematic and the perfboard or breadboard" },
  { group: "Perfboard", keys: "T / J", what: "Draw a solder trace / a wire jumper" },
  { group: "Perfboard", keys: "X", what: "Switch between the component side and the solder side" },
  { group: "Perfboard", keys: "R", what: "Rotate the selected parts" },
  { group: "Perfboard", keys: "arrow keys", what: "Move the selected parts by a hole" },
  { group: "Perfboard", keys: "Delete / Backspace", what: "Delete wiring, or take parts off the board" },
  { group: "Simulation", keys: "Ctrl Enter", what: "Run simulation" },
  { group: "Simulation", keys: "Shift L", what: "Toggle live simulation" },
  { group: "Simulation", keys: "Shift S", what: "Live values: steady, or running in time" },
  { group: "Simulation", keys: "Shift P", what: "Pause a running simulation, or go on" },
  { group: "Simulation", keys: "1 to 9, 0 (then Shift 1 to 0)", what: "Do the action with that number in the Actions panel (hold it for a push button)" },
  { group: "View", keys: "A", what: "Open the Actions panel, or fold it away" },
  { group: "Editing", keys: "Arrow keys", what: "Move what is selected by one step of the grid (five with Shift)" },
  { group: "Editing", keys: "Enter", what: "While placing a part: put it in the middle of the view" },
  { group: "File", keys: "Ctrl S", what: "Save to My circuits (your account when signed in, else this browser)" },
  { group: "File", keys: "Ctrl O", what: "My circuits: open, rename, export all, import" },
  { group: "File", keys: "Ctrl Shift S", what: "Download the circuit as a file" },
  { group: "View", keys: "Shift T", what: "Switch theme: system, light, dark" },
  { group: "View", keys: "[  /  ]  /  \\", what: "Hide or show the parts list / the properties panel / the bottom panel" },
  { group: "Help", keys: "?", what: "This list" },
];

/** Labels sit to the right of their symbols, outside circuitBounds: room for them, in schematic units. */
const LABEL_ROOM = 44;

export const fitView = () => fit(0);
/** Fit with the labels at the right edge in view too, for a canvas with nothing beside it to pan from. */
export const fitWithLabels = () => fit(LABEL_ROOM);

function fit(labelRoom: number) {
  const st = useStore.getState();
  const bounds = circuitBounds(st.circuit);
  const el = document.querySelector<SVGSVGElement>("svg.canvas");
  if (!bounds || !el) return;
  const b = { ...bounds, x2: bounds.x2 + labelRoom };
  const pad = labelRoom ? 36 : 60;
  // a lesson's card lies over the board: use the part it leaves free, beside it or, on a phone, under it
  const card = document.querySelector<HTMLElement>(".lesson:not(.folded)");
  const beside = el.clientWidth >= 700;
  const head = card && !beside ? Math.min(card.offsetHeight, el.clientHeight / 2) : 0;
  // the Actions panel lies there too, left of a lesson's card
  const cover = beside ? [card, document.querySelector<HTMLElement>(".actions-panel.open")].filter((x) => !!x?.getClientRects().length) : [];
  const right = el.getBoundingClientRect().right;
  const strip = Math.max(0, ...cover.map((x) => right - x!.getBoundingClientRect().left));
  const above = Math.max(0, ...cover.map((x) => x!.getBoundingClientRect().bottom - el.getBoundingClientRect().top));
  // left of the cards or below them, whichever shows it bigger
  const scale = (w: number, h: number) => Math.min(3, Math.max(0.3, Math.min((w - pad * 2) / (b.x2 - b.x1 || 1), (h - Math.min(pad, h * 0.12) * 2) / (b.y2 - b.y1 || 1))));
  const under = strip > 0 && scale(el.clientWidth, el.clientHeight - above) > scale(el.clientWidth - strip, el.clientHeight);
  const W = el.clientWidth - (under ? 0 : strip);
  const top = under ? above : head;
  const H = el.clientHeight - top;
  const k = scale(W, H);
  st.set({ view: { k, x: W / 2 - ((b.x1 + b.x2) / 2) * k, y: top + H / 2 - ((b.y1 + b.y2) / 2) * k } });
}

/**
 * Keep the circuit in view when the canvas gets smaller: a panel opened, or was made wider. Only when all of
 * it was in view before, so a view the user chose stays. The view from before comes back with the room.
 */
export function useKeepInView() {
  useEffect(() => {
    const el = document.querySelector<SVGSVGElement>("svg.canvas");
    if (!el) return;
    let [W, H] = [el.clientWidth, el.clientHeight];
    // the view from before the canvas got smaller, and the one that took its place
    let was: { view: View; fitted: View } | null = null;
    const seen = new ResizeObserver(() => {
      const [w, h] = [el.clientWidth, el.clientHeight];
      const [w0, h0] = [W, H];
      // nothing to measure while it is hidden
      if (!w || !h || (w === w0 && h === h0)) return;
      [W, H] = [w, h];
      if (!w0 || !h0) return;
      const { view, circuit, set } = useStore.getState();
      const b = circuitBounds(circuit);
      if (!b) return;
      const within = (v: View, width: number, height: number) => b.x1 * v.k + v.x >= 0 && b.y1 * v.k + v.y >= 0 && b.x2 * v.k + v.x <= width && b.y2 * v.k + v.y <= height;
      // moved or zoomed by the user since: theirs now
      if (was && was.fitted !== view) was = null;
      if (was && within(was.view, w, h)) {
        set({ view: was.view });
        was = null;
      } else if (was || (within(view, w0, h0) && !within(view, w, h))) {
        fitView();
        was = { view: was?.view ?? view, fitted: useStore.getState().view };
      }
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
}

/** Select parts, and bring them into view if they aren't. The zoom stays, unless they don't fit. */
export function showPart(...ids: string[]) {
  const st = useStore.getState();
  const parts = st.circuit.parts.filter((p) => ids.includes(p.id));
  if (!parts.length) return;
  st.select(parts.map((p) => p.id), [], false, { single: true });
  const el = document.querySelector<SVGSVGElement>("svg.canvas");
  const b = circuitBounds({ ...st.circuit, parts, wires: [] });
  if (!el?.clientWidth || !b) return;
  const v = st.view;
  const [W, H] = [el.clientWidth, el.clientHeight];
  if (b.x1 * v.k + v.x >= 0 && b.y1 * v.k + v.y >= 0 && b.x2 * v.k + v.x <= W && b.y2 * v.k + v.y <= H) return;
  const k = Math.min(v.k, Math.max(0.2, 0.9 * Math.min(W / (b.x2 - b.x1), H / (b.y2 - b.y1))));
  st.set({ view: { k, x: W / 2 - ((b.x1 + b.x2) / 2) * k, y: H / 2 - ((b.y1 + b.y2) / 2) * k } });
}

export function zoomBy(f: number) {
  const st = useStore.getState();
  const el = document.querySelector<SVGSVGElement>("svg.canvas");
  const W = el?.clientWidth ?? 800;
  const H = el?.clientHeight ?? 600;
  const v = st.view;
  const k = Math.min(6, Math.max(0.2, v.k * f));
  st.set({ view: { k, x: W / 2 - ((W / 2 - v.x) / v.k) * k, y: H / 2 - ((H / 2 - v.y) / v.k) * k } });
}

const ARROWS: Record<string, Pt> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };

/** The circuit after the last step, to know that a key is still held. */
let nudged: Circuit | null = null;

/** Move what is selected by steps of the grid. A key held down is one move, and one undo step. */
function nudge(dir: Pt, steps: number, repeat: boolean) {
  const { past } = useStore.getState();
  const goesOn = repeat && nudged === useStore.getState().circuit;
  const { circuit, selParts, selWires, commit, showToast } = useStore.getState();
  const parts = new Set(selParts);
  const wires = new Set(selWires);
  const delta = { x: dir.x * steps * GRID, y: dir.y * steps * GRID };
  const before = new Map(circuit.parts.filter((p) => parts.has(p.id)).map((p) => [p.id, pinPositions(p)]));
  let kept = true;
  commit((d) => {
    for (const p of d.parts)
      if (parts.has(p.id)) {
        p.x += delta.x;
        p.y += delta.y;
      }
    for (const w of d.wires) if (wires.has(w.id)) w.points = w.points.map((q) => ({ x: q.x + delta.x, y: q.y + delta.y }));
    kept = reattachWires(d as Circuit, before, wires, delta);
  });
  if (goesOn) useStore.setState({ past });
  nudged = useStore.getState().circuit;
  const note = kept ? joinMessage(circuit, useStore.getState().circuit, parts) : LOST_CONNECTION;
  if (note) showToast(note);
}

/** Enter puts the part in the middle of the view, or beside what is there. The arrow keys then move it. */
function placeInView() {
  const { tool, view, circuit, addPart, set } = useStore.getState();
  const el = document.querySelector<SVGSVGElement>("svg.canvas");
  if (tool.kind !== "place" || !el) return;
  const at = { x: snap((el.clientWidth / 2 - view.x) / view.k), y: snap((el.clientHeight / 2 - view.y) / view.k) };
  for (let n = 0; n < 50 && circuit.parts.some((p) => Math.abs(p.x - at.x) < 80 && Math.abs(p.y - at.y) < 60); n++) at.x += 100;
  addPart(tool.type, at, tool.rot, tool.mirror, tool.params);
  set({ tool: { kind: "select" } });
}

const QUICK: Record<string, string> = { g: "ground", l: "label", p: "vprobe" };
const SHIFT_QUICK: Record<string, string> = { R: "resistor", C: "capacitor", I: "inductor", V: "vdc", D: "diode" };

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // Ctrl+Enter runs from a field too, once leaving it has saved its value (dialogs, the parts
      // search and the plot's own boxes use Enter themselves; the netlist editor has its own shortcut)
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.defaultPrevented && !confirmOpen() && t?.closest?.("input, textarea, select") && !t.closest("[role=dialog], .parts-panel, .bottom, .cm-editor")) {
        e.preventDefault();
        t.blur();
        return void runMain();
      }
      if (t?.closest?.("input, textarea, select, .cm-editor, [contenteditable=true]") || confirmOpen()) return;
      const st = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key;
      // a dialog is open: keys mustn't change the board behind it, where nobody would notice. Esc closes
      // the dialog and Ctrl S (which My circuits suggests) only saves; the browser's own actions for
      // our other shortcuts (bookmark, open a file) stay off, but copying text works.
      if (st.modal && k !== "Escape" && !(mod && !e.shiftKey && k.toLowerCase() === "s")) {
        if (mod && ["s", "o", "d", "g", "k"].includes(k.toLowerCase())) e.preventDefault();
        return;
      }
      const board = useBoard.getState().open;
      // the perfboard covers the schematic, so nothing may change that from here. It has its own keys
      // (src/perfboard/BoardView.tsx) for what isn't let through
      if (board && !st.modal) {
        const low = k.toLowerCase();
        if (mod && ["d", "g", "k", "a"].includes(low)) return e.preventDefault();
        if (mod ? ["c", "x", "v", "f"].includes(low) : !(e.shiftKey || ["?", "]", "\\", "b"].includes(k)) || (e.shiftKey && SHIFT_QUICK[k])) return;
      }
      const place = (type: string) => st.set({ tool: { kind: "place", type, rot: 0, mirror: false }, selParts: [], selWires: [] });

      if (mod && k === "Enter") return e.preventDefault(), void runMain();
      if (mod && k.toLowerCase() === "z") return e.preventDefault(), e.shiftKey ? st.redo() : st.undo();
      if (mod && k.toLowerCase() === "y") return e.preventDefault(), st.redo();
      if (mod && !e.shiftKey && ["c", "x", "v"].includes(k.toLowerCase())) return keyClipboard(k.toLowerCase() as "c");
      if (mod && k.toLowerCase() === "d") return e.preventDefault(), st.duplicate();
      if (mod && k.toLowerCase() === "a") return e.preventDefault(), st.select(st.circuit.parts.map((p) => p.id), st.circuit.wires.map((w) => w.id));
      if (mod && k.toLowerCase() === "g") return e.preventDefault(), e.shiftKey ? st.ungroupSelection() : st.groupSelection();
      if (mod && k.toLowerCase() === "k") return e.preventDefault(), st.set({ modal: { kind: "search" } });
      if (mod && !e.shiftKey && !e.altKey && k.toLowerCase() === "f") return e.preventDefault(), st.set({ modal: { kind: "find" } });
      if (mod && k.toLowerCase() === "o") return e.preventDefault(), st.set({ modal: { kind: "library" } });
      if (mod && !e.shiftKey && k.toLowerCase() === "s") return e.preventDefault(), void st.saveToLibrary();
      if (mod && k.toLowerCase() === "s") return e.preventDefault(), download(`${st.circuit.title.replace(/[^\w-]+/g, "-") || "circuit"}.json`, serialize(st.circuit), "application/json");
      if (mod || e.altKey) return;

      if (!board && !st.viewing && ARROWS[k] && !e.defaultPrevented && (t === document.body || t?.closest?.("svg.canvas")) && (st.selParts.length || st.selWires.length)) {
        e.preventDefault();
        return nudge(ARROWS[k], e.shiftKey ? 5 : 1, e.repeat);
      }
      if (!board && k === "Enter" && st.tool.kind === "place" && !t?.closest?.("button, a, summary")) {
        e.preventDefault();
        return placeInView();
      }

      if (k === "Escape") {
        if (st.modal) return st.set({ modal: null });
        return st.set({ tool: { kind: "select" }, selParts: [], selWires: [] });
      }
      if (k === "Delete" || k === "Backspace") return e.preventDefault(), st.deleteSelection();
      if (k === "/") return e.preventDefault(), st.set({ modal: { kind: "search" } });
      if (k === "?") return st.set({ modal: { kind: "shortcuts" } });
      if (k === "[") return st.set({ hideParts: !st.hideParts });
      if (k === "]") return st.set({ hideSide: !st.hideSide });
      if (k === "\\") return st.set({ bottomOpen: !st.bottomOpen });
      if (e.shiftKey && SHIFT_QUICK[k]) return place(SHIFT_QUICK[k]);
      if (e.shiftKey && k === "L") return st.set({ live: !st.live });
      if (e.shiftKey && k === "S") return st.set({ live: true, liveMode: runningOn(st) ? "steady" : "running" });
      if (e.shiftKey && k === "P") return setPaused(useRunning.getState().phase === "running");
      if (e.shiftKey && k === "T") {
        const order = { system: "light", light: "dark", dark: "system" } as const;
        return st.setTheme(order[st.themePref]);
      }
      if (e.shiftKey) return;
      if (k === "r") return st.rotateSelection();
      if (k === "m") return st.mirrorSelection();
      if (k === "w") return st.set({ tool: st.tool.kind === "wire" ? { kind: "select" } : { kind: "wire" } });
      if (k === "b") return showBoard(!board);
      if (k === "f") return fitView();
      if (k === "+" || k === "=") return zoomBy(1.25);
      if (k === "-") return zoomBy(0.8);
      if (QUICK[k]) return place(QUICK[k]);
    };
    window.addEventListener("keydown", onKey);
    const uninstall = installClipboard();
    return () => {
      window.removeEventListener("keydown", onKey);
      uninstall();
    };
  }, []);
}

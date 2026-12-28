import { create } from "zustand";
import { useStore } from "../store/store";
import type { View } from "../store/store";

/**
 * What the perfboard and breadboard view shows. Kept apart from the board code, which is only loaded when the view is
 * opened; the layouts themselves are part of the circuit
 * (circuit.perfboard and circuit.breadboard), so undo and saving cover it.
 */
/** solder it, or plug it in */
export type BoardKind = "perf" | "bread";
export type BoardTool = "select" | "trace" | "jumper";

interface BoardState {
  open: boolean;
  kind: BoardKind;
  /** the side whose wiring is in front. Both are seen from above, so a hole stays where it is */
  side: "parts" | "solder";
  tool: BoardTool;
  /** selected parts, by the key of their place, and links by id */
  parts: string[];
  links: string[];
  /** the net to point out */
  net: string | null;
  /** k is px per hole */
  view: View;
  /** set by the view while it is there */
  fit: () => void;
}

export const useBoard = create<BoardState>(() => ({ open: false, kind: "perf", side: "parts", tool: "select", parts: [], links: [], net: null, view: { x: 40, y: 40, k: 24 }, fit: () => {} }));

/** Open the board, or go back to the schematic. The kind stays as it was, or is the one the circuit has a layout for. */
export const showBoard = (open: boolean, kind?: BoardKind) => {
  const { perfboard, breadboard } = useStore.getState().circuit;
  const only: BoardKind | undefined = perfboard && !breadboard ? "perf" : breadboard && !perfboard ? "bread" : undefined;
  const was = useBoard.getState();
  useBoard.setState({ open, kind: kind ?? (open && !was.open && only ? only : was.kind), side: "parts", tool: "select", parts: [], links: [], net: null });
  if (open) useStore.setState({ tool: { kind: "select" }, selParts: [], selWires: [], drawer: null });
};

useStore.subscribe((s, p) => {
  if (!useBoard.getState().open || s.circuit === p.circuit) return;
  const same = s.circuit.parts === p.circuit.parts && s.circuit.wires === p.circuit.wires;
  // another circuit was opened: back to its schematic (a copy of the same one keeps the view)
  if (s.cid !== p.cid) {
    if (!same) showBoard(false);
    return;
  }
  // one history for both views: say so when a step changes what can't be seen from here
  const undone = s.future.length > p.future.length && s.past.length < p.past.length;
  const redone = s.future.length < p.future.length && s.past.length > p.past.length && s.circuit === p.future[0];
  if (!same && (undone || redone)) s.showToast(`${undone ? "Undid" : "Redid"} a change to the schematic.`);
});

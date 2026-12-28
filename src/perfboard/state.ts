import { create } from "zustand";
import { useStore } from "../store/store";
import type { View } from "../store/store";

/**
 * What the perfboard view shows. Kept apart from the board code, which is only loaded when the view is
 * opened; the layout itself is part of the circuit (circuit.perfboard), so undo and saving cover it.
 */
export type BoardTool = "select" | "trace" | "jumper";

interface BoardState {
  open: boolean;
  /** seen from the parts, or from the solder: that side is mirrored, as when the board is turned over */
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

export const useBoard = create<BoardState>(() => ({ open: false, side: "parts", tool: "select", parts: [], links: [], net: null, view: { x: 40, y: 40, k: 24 }, fit: () => {} }));

export const showBoard = (open: boolean) => {
  useBoard.setState({ open, tool: "select", parts: [], links: [], net: null });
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

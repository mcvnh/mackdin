import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { BoardLink, Pt } from "../model/types";
import { useStore } from "../store/store";
import { confirmOpen } from "../ui/ConfirmDialog";
import { at, checkBoard, type BoardCheck } from "./check";
import { BoardDrawing, MARGIN } from "./Drawing";
import { addLink, dragParts, nudge, removeSelection, rotateParts } from "./edit";
import { holeName, isBread, same, stripOf } from "./layout";
import { boardNetlist, type Placed } from "./parts";
import { boardOf } from "./place";
import { rectOnBoard } from "./shapes";
import { showBoard, useBoard, type BoardTool } from "./state";

/** The board of the open circuit, checked against its schematic. */
export function useBoardCheck() {
  const circuit = useStore((s) => s.circuit);
  const kind = useBoard((s) => s.kind);
  return useMemo(() => {
    const board = boardOf(circuit, kind);
    const nl = boardNetlist(circuit);
    return { circuit, board, nl, check: checkBoard(nl, board) };
  }, [circuit, kind]);
}

/** Someone else's circuit, or one embedded in a page: to look at only. */
export const readOnly = (s: { viewing: unknown; embed: unknown }) => !!s.viewing || !!s.embed;

const TOOLS: { id: BoardTool; label: string; tip: string }[] = [
  { id: "select", label: "Select", tip: "Select and move parts (Esc)" },
  { id: "trace", label: "Trace", tip: "Solder trace on the underside, from hole to hole (T)" },
  { id: "jumper", label: "Jumper", tip: "Insulated wire on the component side (J)" },
];

type Gesture =
  | { kind: "none" }
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "pinch"; d0: number; mx: number; my: number; view: { x: number; y: number; k: number } }
  | { kind: "drag"; start: Pt; from: Placed[]; last: Pt; moved: boolean }
  /** drawing a wire: pressed at this hole, which may be the start or the next bend */
  | { kind: "draw"; down: Pt; fresh: boolean };

const K = { min: 6, max: 80 };

/** Bend once, the longer way first. */
const bend = (a: Pt, b: Pt): Pt[] => (a.x === b.x || a.y === b.y ? [b] : Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? [{ x: b.x, y: a.y }, b] : [{ x: a.x, y: b.y }, b]);

function hitLink(links: BoardLink[], w: Pt, reach: number): BoardLink | null {
  let best: { d: number; l: BoardLink } | null = null;
  for (const l of links)
    for (let i = 1; i < l.points.length; i++) {
      const [a, b] = [l.points[i - 1], l.points[i]];
      const len = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = Math.max(0, Math.min(1, ((w.x - a.x) * (b.x - a.x) + (w.y - a.y) * (b.y - a.y)) / len));
      const d = Math.hypot(w.x - a.x - t * (b.x - a.x), w.y - a.y - t * (b.y - a.y));
      if (d < reach && (!best || d < best.d)) best = { d, l };
    }
  return best?.l ?? null;
}

function hitPart(check: BoardCheck, w: Pt): Placed | null {
  const size = (r: { x1: number; y1: number; x2: number; y2: number }) => (r.x2 - r.x1) * (r.y2 - r.y1);
  return (
    check.placed
      .map((p) => ({ p, r: rectOnBoard(p.shape.room, p.place) }))
      .filter(({ r }) => w.x >= r.x1 && w.x <= r.x2 && w.y >= r.y1 && w.y <= r.y2)
      .sort((a, b) => size(a.r) - size(b.r))[0]?.p ?? null
  );
}

export default function BoardView() {
  const { board, check, nl } = useBoardCheck();
  const { side, tool, parts, links, net, view } = useBoard();
  const viewing = useStore(readOnly);
  const svg = useRef<SVGSVGElement>(null);
  /** the user has pressed on the board since it was last fitted by itself */
  const touched = useRef(false);
  const gesture = useRef<Gesture>({ kind: "none" });
  const touches = useRef(new Map<number, Pt>());
  const space = useRef(false);
  const [draft, setDraft] = useState<Pt[]>([]);
  const [hover, setHover] = useState<Pt | null>(null);
  /** in an embed, its own bar has the views */
  const embed = useStore((s) => !!s.embed);
  const bread = isBread(board);
  const solder = side === "solder";
  const last = board.cols - 1;

  const screenPt = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toBoard = (e: { clientX: number; clientY: number }): Pt => {
    const s = screenPt(e);
    const x = (s.x - view.x) / view.k;
    return { x, y: (s.y - view.y) / view.k };
  };
  const holeAt = (w: Pt): Pt => ({ x: Math.max(0, Math.min(last, Math.round(w.x))) + 0, y: Math.max(0, Math.min(board.rows - 1, Math.round(w.y))) + 0 });

  const { cols, rows, kind } = board;
  const fit = useCallback(() => {
    const el = svg.current;
    if (!el?.clientWidth) return;
    const [w, h] = [cols - 1 + 2 * MARGIN, rows - 1 + 2 * MARGIN];
    // the tools lie over the top of the view
    const top = 52;
    const k = Math.max(K.min, Math.min(44, (el.clientWidth - 24) / w, (el.clientHeight - top - 12) / h));
    useBoard.setState({ view: { k, x: (el.clientWidth - (cols - 1) * k) / 2, y: top + (el.clientHeight - top - h * k) / 2 + MARGIN * k } });
  }, [cols, rows, kind]);
  useEffect(() => {
    useBoard.setState({ fit });
    fit();
    touched.current = false;
    // follow the size of the pane until the user pans, zooms or works on the board: it must not
    // jump under the pointer when a run ends and its results open
    let fitted = useBoard.getState().view;
    const seen = new ResizeObserver(() => {
      if (touched.current || useBoard.getState().view !== fitted) return;
      fit();
      fitted = useBoard.getState().view;
    });
    if (svg.current) seen.observe(svg.current);
    return () => seen.disconnect();
  }, [fit]);

  const zoomAt = (p: Pt, f: number) => {
    const { view: v } = useBoard.getState();
    const k = Math.min(K.max, Math.max(K.min, v.k * f));
    useBoard.setState({ view: { k, x: p.x - ((p.x - v.x) / v.k) * k, y: p.y - ((p.y - v.y) / v.k) * k } });
  };

  useEffect(() => {
    const el = svg.current!;
    const onWheel = (e: WheelEvent) => {
      // in another page, a plain wheel scrolls that page, as over the schematic
      if (useStore.getState().embed && window.self !== window.top && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const { view: v } = useBoard.getState();
      if (e.ctrlKey || e.metaKey) zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, Math.exp(-e.deltaY * 0.01));
      else useBoard.setState({ view: { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY } });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => setDraft([]), [tool, side]);

  // the board's keys; src/ui/shortcuts.ts leaves these to it while it is showing
  const hasDraft = draft.length > 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = true;
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select, .cm-editor, [contenteditable=true]") || confirmOpen() || useStore.getState().modal) return;
      if (e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && e.key !== "+")) return;
      const st = useBoard.getState();
      const edits = !readOnly(useStore.getState());
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const mid = { x: svg.current!.clientWidth / 2, y: svg.current!.clientHeight / 2 };
      const k = e.key;
      if (k === "Escape") {
        if (hasDraft) setDraft([]);
        else useBoard.setState({ tool: "select", parts: [], links: [], net: null });
      } else if (k === "f") st.fit();
      else if (k === "x" && st.kind === "perf") useBoard.setState({ side: st.side === "parts" ? "solder" : "parts" });
      else if (k === "+" || k === "=") zoomAt(mid, 1.25);
      else if (k === "-") zoomAt(mid, 0.8);
      else if (edits && k === "r") rotateParts();
      else if (edits && k === "t" && st.kind === "perf") useBoard.setState({ tool: st.tool === "trace" ? "select" : "trace" });
      else if (edits && k === "j") useBoard.setState({ tool: st.tool === "jumper" ? "select" : "jumper" });
      else if (edits && (k === "Delete" || k === "Backspace")) removeSelection();
      else if (edits && arrows[k] && st.parts.length) nudge(...arrows[k]);
      else return;
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && (space.current = false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", up);
    };
  }, [hasDraft]);

  /** Go on with the wire being drawn to a hole; it ends on copper, at the same hole again, or when `end` says so. */
  const extend = (from: Pt[], h: Pt, end: boolean) => {
    const tail = from[from.length - 1];
    if (same(tail, h)) {
      if (from.length > 1) addLink("trace", from);
      return setDraft([]);
    }
    if (tool === "jumper") {
      if (!stripOf(board, from[0]) || !stripOf(board, h)) {
        useStore.getState().showToast("There is no hole there.");
        return setDraft([]);
      }
      addLink("jumper", [from[0], h]);
      return setDraft([]);
    }
    const next = [...from, ...bend(tail, h)];
    if (end || check.netsAt.has(at(h))) {
      addLink("trace", next);
      setDraft([]);
    } else setDraft(next);
  };

  const abandon = () => {
    const g = gesture.current;
    if (g.kind === "drag") useStore.getState().cancelGesture();
    if (g.kind === "draw" && g.fresh) setDraft([]);
    gesture.current = { kind: "none" };
  };

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    touched.current = true;
    try {
      svg.current!.setPointerCapture(e.pointerId);
    } catch {
      // the pointer is already gone (or synthetic)
    }
    const active = document.activeElement as HTMLElement | null;
    if (active?.closest?.("input, textarea, select")) active.blur();
    svg.current!.focus({ preventScroll: true });
    const s = screenPt(e);
    const touch = e.pointerType === "touch";
    const pan = () => (gesture.current = { kind: "pan", sx: s.x, sy: s.y, vx: view.x, vy: view.y });
    if (touch) {
      touches.current.set(e.pointerId, s);
      if (touches.current.size === 2) {
        abandon();
        const [a, b] = [...touches.current.values()];
        gesture.current = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, view };
        return;
      }
      if (touches.current.size > 2) return;
    }
    if (e.button === 1 || e.button === 2 || space.current) return void pan();
    if (e.button !== 0) return;
    const w = toBoard(e);
    if (tool !== "select" && !viewing) {
      const h = holeAt(w);
      const fresh = !draft.length;
      if (fresh) setDraft([h]);
      gesture.current = { kind: "draw", down: h, fresh };
      return;
    }
    const reach = Math.max(0.35, (touch ? 14 : 5) / view.k);
    // what is on top on the side being looked at comes first
    const link = hitLink(solder ? board.links : board.links.filter((l) => l.kind === "jumper"), w, reach);
    const part = link ? null : hitPart(check, w);
    const under = link || part ? null : hitLink(board.links, w, reach);
    const l = link ?? under;
    const more = e.shiftKey || e.ctrlKey || e.metaKey;
    const toggle = (xs: string[], id: string) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]);
    if (l) {
      useBoard.setState(more ? { links: toggle(links, l.id) } : { links: [l.id], parts: [], net: check.linkNets.get(l.id)?.[0] ?? null });
      return;
    }
    if (part) {
      const sel = more ? toggle(parts, part.key) : parts.includes(part.key) ? parts : [part.key];
      const pad = part.pads.find((q) => Math.hypot(q.x - w.x, q.y - w.y) < 0.4);
      useBoard.setState({ parts: sel, ...(more ? {} : { links: [] }), net: pad?.net ?? null });
      if (viewing || !sel.includes(part.key)) return;
      gesture.current = { kind: "drag", start: w, from: check.placed.filter((p) => sel.includes(p.key)), last: { x: 0, y: 0 }, moved: false };
      return;
    }
    if (!more) useBoard.setState({ parts: [], links: [], net: null });
    pan();
  };

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    const s = screenPt(e);
    const g = gesture.current;
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, s);
    if (g.kind === "pinch") {
      if (touches.current.size < 2) return;
      const [a, b] = [...touches.current.values()];
      const k = Math.min(K.max, Math.max(K.min, (g.view.k * Math.hypot(a.x - b.x, a.y - b.y)) / g.d0));
      useBoard.setState({ view: { k, x: (a.x + b.x) / 2 - ((g.mx - g.view.x) / g.view.k) * k, y: (a.y + b.y) / 2 - ((g.my - g.view.y) / g.view.k) * k } });
      return;
    }
    if (g.kind === "pan") return useBoard.setState({ view: { ...view, x: g.vx + s.x - g.sx, y: g.vy + s.y - g.sy } });
    const w = toBoard(e);
    if (g.kind === "drag") {
      const d = { x: Math.round(w.x - g.start.x) + 0, y: Math.round(w.y - g.start.y) + 0 };
      if (same(d, g.last)) return;
      const st = useStore.getState();
      if (!g.moved) st.beginGesture();
      // each step starts from the board before the drag, so wiring it only passed over stays
      else st.set({ circuit: st.gestureBase ?? st.circuit });
      g.moved = true;
      g.last = d;
      if (d.x || d.y) dragParts(g.from, d.x, d.y);
      return;
    }
    const h = holeAt(w);
    if (!hover || !same(h, hover)) setHover(h);
  };

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    touches.current.delete(e.pointerId);
    if (g.kind === "pinch") {
      if (!touches.current.size) gesture.current = { kind: "none" };
      return;
    }
    gesture.current = { kind: "none" };
    if (g.kind === "drag" && g.moved) useStore.getState().endGesture();
    if (g.kind === "draw") {
      const h = holeAt(toBoard(e));
      const pts = draft.length ? draft : [g.down];
      // pressed, dragged and let go: the whole wire at once. Clicked: the start, or the next bend
      if (g.fresh) same(h, g.down) || extend(pts, h, true);
      else extend(pts, h, false);
    }
  };

  const drawing = tool !== "select" && !viewing;
  const preview = drawing && draft.length && hover ? (tool === "jumper" ? [draft[0], hover] : [...draft, ...bend(draft[draft.length - 1], hover)]) : null;
  const hoverNets = hover ? (check.netsAt.get(at(hover)) ?? []) : [];
  // what the parts on the board need: those still waiting are counted apart
  const off = new Map<string, number>();
  for (const p of check.waiting) for (const q of p.pins.values()) off.set(q.net, (off.get(q.net) ?? 0) + 1);
  const total = [...nl.nets].reduce((s, [net, n]) => s + Math.max(0, n - (off.get(net) ?? 0) - 1), 0);

  return (
    <div className="board-view">
      <svg
        ref={svg}
        className={`board-svg${drawing ? " drawing" : ""}`}
        tabIndex={-1}
        role="application"
        aria-label={bread ? "Breadboard editor" : "Perfboard editor"}
        data-testid="board"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => {
          touches.current.delete(e.pointerId);
          abandon();
        }}
        onPointerLeave={() => setHover(null)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          <BoardDrawing board={board} check={check} side={side} net={net} selParts={parts} selLinks={links} missing />
          <g pointerEvents="none">
            {check.problems.flatMap((p, i) => (p.kind === "short" ? p.at.slice(0, 40) : p.at).map((q) => <circle key={`${i}.${at(q)}`} cx={q.x} cy={q.y} r={0.46} fill="none" stroke="#dc2626" strokeWidth={0.12} />))}
            {preview && <path d={`M${preview.map((p) => `${p.x} ${p.y}`).join("L")}`} fill="none" stroke="#0ea5e9" strokeWidth={0.3} strokeLinecap="round" strokeLinejoin="round" opacity={0.7} />}
            {drawing && hover && <circle cx={hover.x} cy={hover.y} r={0.44} fill="none" stroke="#0ea5e9" strokeWidth={0.1} />}
          </g>
        </g>
      </svg>
      <div className="board-tools">
        {!embed && <div className="seg" role="radiogroup" aria-label="Kind of board">
          {(["perf", "bread"] as const).map((k) => (
            <button key={k} role="radio" aria-checked={bread === (k === "bread")} className={bread === (k === "bread") ? "on" : ""} title={k === "perf" ? "Solder it together" : "Plug it together, without soldering"} onClick={() => showBoard(true, k)}>
              {k === "perf" ? "Perfboard" : "Breadboard"}
            </button>
          ))}
        </div>}
        {!viewing && (
          <div className="seg" role="radiogroup" aria-label="Board tool">
            {TOOLS.filter((t) => !bread || t.id !== "trace").map((t) => (
              <button key={t.id} role="radio" aria-checked={tool === t.id} className={tool === t.id ? "on" : ""} title={t.tip} onClick={() => useBoard.setState({ tool: t.id })}>
                {t.label}
              </button>
            ))}
          </div>
        )}
        {!bread && <div className="seg" role="radiogroup" aria-label="Side of the board">
          {(["parts", "solder"] as const).map((s) => (
            <button key={s} role="radio" aria-checked={side === s} className={side === s ? "on" : ""} title={s === "parts" ? "The side the parts are on (X)" : "The wiring on the underside, seen through the board: every hole stays in place (X)"} onClick={() => useBoard.setState({ side: s })}>
              {s === "parts" ? "Component side" : "Solder side"}
            </button>
          ))}
        </div>}
      </div>
      <div className="status-bar board-status" aria-live="polite">
        <span>
          {hover && stripOf(board, hover) && <b className="num">{holeName(hover, board)}</b>} {hoverNets.length > 0 && <span className="muted">{hoverNets.join(", ")} · </span>}
          {drawing ? (
            <>
              {tool === "trace" ? "Trace: drag from hole to hole, or click to bend and end on copper" : "Jumper: drag from hole to hole"}
              <span className="desktop-only">
                {" "}
                · <kbd>Esc</kbd> stop
              </span>
            </>
          ) : (
            <span className="muted">
              {total - check.missing.length} of {total} connections made
              {check.waiting.length > 0 && ` · ${check.waiting.length} part${check.waiting.length === 1 ? "" : "s"} not on the board`}
              {!viewing && (
                <span className="desktop-only">
                  {" "}
                  · drag parts, <kbd>R</kbd> rotate, {!bread && <><kbd>T</kbd> trace, </>}<kbd>J</kbd> jumper
                </span>
              )}
            </span>
          )}{" "}
          {!embed && (
            <button className="link" onClick={() => showBoard(false)}>
              Back to schematic
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

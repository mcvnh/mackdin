import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { produce } from "immer";
import { openCode } from "../ui/SideTabs";
import { atRest, useStore, joinMessage, LOST_CONNECTION, reattachWires, pinPositions } from "../store/store";
import { extractNets } from "../model/nets";
import { groupOf } from "../model/groups";
import { flowBranches, flowSolver, type FlowSegment } from "../model/flow";
import { FlowCanvas, type Rotor, type Wave } from "./FlowCanvas";
import { useBuzzerSound } from "./sound";
import { spiceName } from "../model/netlist";
import { buzzerOn, defaultParams, getDef, isRelay, lampResistance, logicLevel, motorNode, PARK_CENTRE, relayEnergized, seg7Lit, wipesPerMinute } from "../parts/library";
import { GRID, snap, toLocal, toWorld, eq, type Circuit, type PartInstance, type Pt } from "../model/types";
import { labelAnchors, routeWire, partBox, sideLabels } from "./router";
import { isNetLabel, labelObstacles, netLabelBox, placeOnWire, wireSegments, type PlacedText, type Rect } from "./labels";
import { hitLooseEnd, hitPart, hitPin, hitWire, rectHits } from "./hit";
import { SymbolShapes } from "./PartSymbol";
import { NOTE_FONT, NOTE_LINE, NOTE_PAD, noteColors, noteLines } from "../parts/note";
import { usePlayback } from "../sim/playback";
import { showsRunning } from "../sim/liveMode";
import { runCode, useRunning } from "../sim/running";
import { usePixels, useProgram, useScreens, type ProgramPhase } from "../board/program";
import { ESP32, hasProgram } from "../parts/esp32";
import { LCD, LCD_SCREEN, OLED, SCREEN } from "../parts/i2c";
import { NEOPIXEL, pixelCells, pixelCount } from "../parts/neopixel";
import { maySpare } from "../parts/types";
import { SERVO, servoNode } from "../parts/servo";
import { STEPPER, stepperNode } from "../parts/stepper";
import { RunControls } from "./RunControls";
import { tripsIn } from "../model/fuse";
import { LED_COLORS } from "../parts/models";
import { eng, liveEng, parseSpice } from "../model/units";
import { overloads } from "../model/power";
import { useTranOverloads } from "../sim/useTranStats";
import { useMeterReadings } from "./meters";
import type { MeterReading } from "../model/measure";

type Gesture =
  | { kind: "none" }
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "drag"; start: Pt; base: Circuit; before: Map<string, Pt[]>; moved: boolean; last: Pt; press?: string; rest?: Circuit }
  | { kind: "marquee"; start: Pt; additive: boolean }
  | { kind: "pinwire"; start: Pt; sx: number; sy: number }
  // touch only: two fingers zoom and pan; a tap (not a drag) places a part
  | { kind: "pinch"; d0: number; mx: number; my: number; view: { x: number; y: number; k: number } }
  | { kind: "tapplace"; sx: number; sy: number; at: Pt }
  // a push button held down on a read-only share link: let go and it springs back to `base`
  | { kind: "press"; id: string };


/** A finger that moves less than this (px) taps. */
const TAP = 10;

/** An embedded circuit inside another page: scrolling over it is meant for that page. */
const inPage = () => !!useStore.getState().embed && window.self !== window.top;

/** `pageScroll`: a plain wheel scrolls the page instead of panning (a canvas inside a longer page, like the landing page's demo). Embeds do the same (inPage). */
export function Canvas({ pageScroll = false }: { pageScroll?: boolean } = {}) {
  const circuit = useStore((s) => s.circuit);
  const view = useStore((s) => s.view);
  const tool = useStore((s) => s.tool);
  const selParts = useStore((s) => s.selParts);
  const selWires = useStore((s) => s.selWires);
  const liveValues = useStore((s) => s.liveOp);
  const liveOn = useStore((s) => s.live);
  // transient playback draws the run's values at the chosen time in place of the live ones
  const play = usePlayback();
  // a running simulation gives two sets of values: this frame's, for what moves and glows, and `play`'s
  // calmer ones, for text
  const running = useStore(showsRunning);
  const frame = useRunning((s) => s.op);
  const vheld = useRunning((s) => s.vmax);
  const liveOp = (running ? frame : null) ?? play?.op ?? liveValues;
  const textOp = play?.op ?? liveOp;
  const live = liveOn || !!play;
  // a fuse or breaker that opens during the run is drawn open from that moment on
  const run = useStore((s) => (s.playT === null ? null : s.result));
  const runNames = useStore((s) => s.resultNetlist?.spiceNames);
  const trips = useMemo(() => (run ? tripsIn(run, runNames, circuit.parts) : []), [run, runNames, circuit.parts]);
  const opened = new Map(play && !running ? trips.filter((t) => t.t <= play.t).map((t) => [t.id, t.state]) : []);
  const flow = useStore((s) => s.flow);
  const traces = useStore((s) => s.traces);
  const mainNetlist = useStore((s) => s.resultNetlist);
  const runNetlist = useRunning((s) => s.nl);
  const resultNetlist = running ? runNetlist : mainNetlist;

  const svgRef = useRef<SVGSVGElement>(null);
  const gesture = useRef<Gesture>({ kind: "none" });
  const spaceDown = useRef(false);
  /** touch points currently on the canvas (screen coordinates) */
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [hoverPin, setHoverPin] = useState<Pt | null>(null);
  const [hoverPart, setHoverPart] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [wireStart, setWireStart] = useState<Pt | null>(null);
  const [wirePreview, setWirePreview] = useState<Pt[] | null>(null);
  const [screenPos, setScreenPos] = useState<{ x: number; y: number } | null>(null);
  // a new or opened circuit starts with nothing hovered: no pin marker left where a pin used to be
  const cid = useStore((s) => s.cid);
  useEffect(() => {
    setHoverPin(null);
    setHoverPart(null);
  }, [cid]);

  const nets = useMemo(() => extractNets(circuit), [circuit]);
  const readings = useMeterReadings(circuit, nets.pinNets);
  // flow geometry follows the circuit the simulation ran on, so it is recomputed per result, not per edit
  const flowOn = live && flow !== "off" && !!liveOp?.pinI && !!liveOp.circuit;
  const flowCircuit = flowOn ? liveOp.circuit : undefined;
  const flows = useMemo(() => (flowCircuit ? flowSolver(flowCircuit, extractNets(flowCircuit)) : null), [flowCircuit]);
  const flowSegs = useMemo<FlowSegment[]>(() => (flows && liveOp?.pinI ? flows(liveOp.pinI) : []), [flows, liveOp]);
  const textSegs = useMemo<FlowSegment[]>(
    () => (textOp === liveOp ? flowSegs : flows && textOp?.pinI && textOp.circuit === flowCircuit ? flows(textOp.pinI) : []),
    // the frames in between don't concern the text
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flows, textOp, running ? null : flowSegs],
  );
  const rotors = useMemo<Rotor[]>(() => {
    if (!live || !liveOp) return [];
    const out: Rotor[] = [];
    for (const p of circuit.parts)
      if (p.type === "motor" || p.type === "wiper_motor") {
        const rpm = motorRpm(p, liveOp.nodeV);
        if (rpm !== undefined && Math.abs(rpm) > 1) out.push({ at: { x: p.x, y: p.y }, rpm });
      }
    return out;
  }, [live, liveOp, circuit]);
  // buzzers that are sounding: sound waves on the canvas, and a tone for those with Sound on
  const buzzing = useMemo(
    () => (live && textOp ? circuit.parts.filter((p) => p.type === "buzzer" && buzzerOn(p.params, textOp.partI[p.id])) : []),
    [live, textOp, circuit],
  );
  const waves = useMemo<Wave[]>(() => buzzing.map((p) => ({ at: { x: p.x, y: p.y }, sideways: p.rot % 2 === 0 })), [buzzing]);
  useBuzzerSound(buzzing.filter((p) => p.params.sound === "on").map((p) => ({ id: p.id, freq: parseSpice(p.params.freq) || 2300 })));
  const selP = useMemo(() => new Set(selParts), [selParts]);
  const selW = useMemo(() => new Set(selWires), [selWires]);

  const toWorldPt = useCallback(
    (e: { clientX: number; clientY: number }): Pt => {
      const r = svgRef.current!.getBoundingClientRect();
      return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k };
    },
    [view],
  );
  const tol = 7 / view.k;

  /** snap target: a nearby pin, a nearby wire point, or the grid */
  const target = useCallback(
    (w: Pt): { pt: Pt; connects: boolean } => {
      const s = useStore.getState().circuit;
      const pin = hitPin(s, w, tol);
      if (pin) return { pt: pin.pos, connects: true };
      const wire = hitWire(s, w, tol * 0.8);
      if (wire) return { pt: wire.at, connects: true };
      return { pt: { x: snap(w.x), y: snap(w.y) }, connects: false };
    },
    [tol],
  );

  // keyboard state for space-pan and Esc in wire mode
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target as HTMLElement).closest("input,textarea,.cm-editor,select")) {
        spaceDown.current = true;
      }
      if (e.key === "Escape") {
        setWireStart(null);
        setWirePreview(null);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") spaceDown.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  useEffect(() => {
    if (tool.kind !== "wire") {
      setWireStart(null);
      setWirePreview(null);
    }
  }, [tool.kind]);

  // wheel: pan, ctrl/cmd+wheel (and trackpad pinch): zoom at cursor
  useEffect(() => {
    const el = svgRef.current!;
    const onWheel = (e: WheelEvent) => {
      if ((pageScroll || inPage()) && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const { view: v, set } = useStore.getState();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const mx = e.clientX - r.left;
        const my = e.clientY - r.top;
        // a trackpad pinch sends many small steps, a wheel with notches a few of 100 or more: at most a quarter each
        const by = Math.max(-22, Math.min(22, e.deltaY * (e.deltaMode ? 16 : 1)));
        const k = Math.min(6, Math.max(0.2, v.k * Math.exp(-by * 0.01)));
        set({ view: { k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k } });
      } else {
        set({ view: { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY } });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pageScroll]);

  /** Add a routed wire; without a route that keeps clear of other pins, say so. True when there was one. */
  const finishWire = (pts: Pt[] | null) => {
    if (!pts) useStore.getState().showToast("There's no room for that wire: it would touch another pin or wire. Move the parts apart, or press W to draw it bend by bend.");
    else if (pts.length >= 2) useStore.getState().addWire(pts);
    return !!pts;
  };

  /** Abandon whatever one finger started (a part drag, a wire, a selection box) when a second one lands. */
  const cancelGesture = () => {
    const g = gesture.current;
    const st = useStore.getState();
    if (g.kind === "drag" && g.moved) st.set({ circuit: g.base });
    if (g.kind === "press") st.release(g.id);
    if (g.kind === "drag" && g.press) st.release(g.press);
    if (g.kind === "marquee") setMarquee(null);
    if (g.kind === "pinwire") {
      setWireStart(null);
      setWirePreview(null);
    }
    gesture.current = { kind: "none" };
  };

  const startPinch = () => {
    const [a, b] = [...touches.current.values()];
    const r = svgRef.current!.getBoundingClientRect();
    gesture.current = {
      kind: "pinch",
      d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mx: (a.x + b.x) / 2 - r.left,
      my: (a.y + b.y) / 2 - r.top,
      view: { ...useStore.getState().view },
    };
  };

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    try {
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } catch {
      // the pointer is already gone (or synthetic): carry on without capture
    }
    setHoverPart(null);
    // a field being edited in the panel saves now, before this click changes the selection or a
    // drag takes its snapshot of the circuit (letting go without moving puts that snapshot back)
    const active = document.activeElement as HTMLElement | null;
    if (active?.closest?.("input, textarea, select, [contenteditable=true]")) active.blur();
    // the board takes the keyboard once clicked, so the shortcuts (/, R, M, Delete) reach it
    svgRef.current?.focus({ preventScroll: true });
    const st = useStore.getState();
    const w = toWorldPt(e);
    const touch = e.pointerType === "touch";
    if (touch) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2) {
        cancelGesture();
        startPinch();
        return;
      }
      if (touches.current.size > 2) return;
    }
    // fingers are less precise than a mouse
    const tl = touch ? tol * 2.2 : tol;
    if (e.button === 1 || e.button === 2 || spaceDown.current) {
      gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: st.view.x, vy: st.view.y };
      return;
    }
    if (e.button !== 0) return;

    if (st.viewing) {
      // a read-only share link: click to select and inspect, drag to pan, operate switches and push
      // buttons; nothing moves or gets wired
      const part = hitPart(st.circuit, w);
      const wire = part ? null : hitWire(st.circuit, w, tl);
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      if (part || wire) st.select(part ? [part.id] : [], wire ? [wire.wireId] : [], additive);
      const press = part && !additive ? pressAt(part, w) : undefined;
      if (press && part) {
        gesture.current = { kind: "press", id: part.id };
        st.press(part.id, press);
      }
      if (part || wire) return;
      st.clearSelection();
      gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: st.view.x, vy: st.view.y };
      return;
    }

    if (tool.kind === "place" && touch) {
      // placed when the finger lifts, so a pinch or pan doesn't drop parts
      gesture.current = { kind: "tapplace", sx: e.clientX, sy: e.clientY, at: { x: snap(w.x), y: snap(w.y) } };
      return;
    }
    if (tool.kind === "place") {
      // stays in place mode for repeated placement; Esc returns to select
      st.addPart(tool.type, { x: snap(w.x), y: snap(w.y) }, tool.rot, tool.mirror, tool.params);
      // a note is placed once, then written
      if (tool.type === "note") {
        st.set({ tool: { kind: "select" } });
        editNoteText();
      }
      return;
    }

    if (tool.kind === "wire") {
      const t = target(w);
      if (!wireStart) {
        setWireStart(t.pt);
        return;
      }
      const pts = routeWire(st.circuit, wireStart, t.pt);
      if (!finishWire(pts)) return;
      if (t.connects || eq(t.pt, wireStart)) {
        setWireStart(null);
        setWirePreview(null);
      } else setWireStart(t.pt);
      return;
    }

    // select tool
    const pin = hitPin(st.circuit, w, tl);
    const part = hitPart(st.circuit, w);
    if (pin && !(part && st.selParts.includes(part.id) && st.selParts.length > 1)) {
      gesture.current = { kind: "pinwire", start: pin.pos, sx: e.clientX, sy: e.clientY };
      setWireStart(pin.pos);
      return;
    }
    const end = part || touch || e.shiftKey || e.metaKey || e.ctrlKey ? null : hitLooseEnd(st.circuit, w, tl);
    if (end) {
      // the loose end of a wire goes on from there, like a pin; a click only selects the wire
      gesture.current = { kind: "pinwire", start: end, sx: e.clientX, sy: e.clientY };
      setWireStart(end);
      return;
    }
    const wire = part ? null : hitWire(st.circuit, w, tl);
    if (part || wire) {
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      // Alt picks the one part or wire inside a group instead of the whole group
      const single = e.altKey;
      const isSel = part ? st.selParts.includes(part.id) : st.selWires.includes(wire!.wireId);
      if (additive) st.select(part ? [part.id] : [], wire ? [wire.wireId] : [], true, { single });
      else if (!isSel || single) st.select(part ? [part.id] : [], wire ? [wire.wireId] : [], false, { single });
      const cur = useStore.getState();
      const before = new Map(cur.circuit.parts.filter((p) => cur.selParts.includes(p.id)).map((p) => [p.id, pinPositions(p)]));
      gesture.current = { kind: "drag", start: { x: snap(w.x), y: snap(w.y) }, base: cur.circuit, before, moved: false, last: { x: 0, y: 0 } };
      // momentary parts (push buttons) are pressed while the mouse is held on them
      const press = part && !additive ? pressAt(part, w) : undefined;
      if (press && part) {
        cur.press(part.id, press);
        gesture.current.press = part.id;
      }
      return;
    }
    if (touch) {
      // on a touch screen, dragging empty space pans (pinch zooms); a tap clears the selection
      st.clearSelection();
      gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: st.view.x, vy: st.view.y };
      return;
    }
    gesture.current = { kind: "marquee", start: w, additive: e.shiftKey };
    if (!e.shiftKey) st.clearSelection();
  };

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    const w = toWorldPt(e);
    const st = useStore.getState();
    const r = svgRef.current!.getBoundingClientRect();
    setScreenPos({ x: e.clientX - r.left, y: e.clientY - r.top });
    const g = gesture.current;
    if (e.pointerType === "touch" && touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.kind === "pinch") {
      if (touches.current.size < 2) return;
      const [a, b] = [...touches.current.values()];
      const mx = (a.x + b.x) / 2 - r.left;
      const my = (a.y + b.y) / 2 - r.top;
      const v = g.view;
      const k = Math.min(6, Math.max(0.2, (v.k * Math.hypot(a.x - b.x, a.y - b.y)) / g.d0));
      // keep the world point under the starting midpoint under the fingers' midpoint
      st.set({ view: { k, x: mx - ((g.mx - v.x) / v.k) * k, y: my - ((g.my - v.y) / v.k) * k } });
      return;
    }
    if (g.kind === "tapplace") {
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) <= TAP) return;
      // the finger moved: it's a pan from where it touched down, not a placement
      const pan: Gesture = { kind: "pan", sx: g.sx, sy: g.sy, vx: st.view.x, vy: st.view.y };
      gesture.current = pan;
      st.set({ view: { ...st.view, x: pan.vx + e.clientX - pan.sx, y: pan.vy + e.clientY - pan.sy } });
      return;
    }
    if (g.kind === "pan") {
      st.set({ view: { ...st.view, x: g.vx + e.clientX - g.sx, y: g.vy + e.clientY - g.sy } });
      return;
    }
    if (g.kind === "drag") {
      const delta = { x: snap(w.x) - g.start.x, y: snap(w.y) - g.start.y };
      if (eq(delta, g.last)) return;
      g.last = delta;
      if (!g.moved) {
        // from here on it is moved, not pressed. What changed while it was held stays
        if (g.press) st.release(g.press);
        g.base = useStore.getState().circuit;
        g.rest = atRest(useStore.getState());
        g.moved = true;
      }
      const sp = new Set(st.selParts);
      const sw = new Set(st.selWires);
      const next = produce(g.base, (d) => {
        for (const p of d.parts)
          if (sp.has(p.id)) {
            p.x += delta.x;
            p.y += delta.y;
          }
        for (const wi of d.wires) if (sw.has(wi.id)) wi.points = wi.points.map((q) => ({ x: q.x + delta.x, y: q.y + delta.y }));
        reattachWires(d as Circuit, g.before, sw, delta, 15000);
      });
      st.set({ circuit: next });
      return;
    }
    if (g.kind === "marquee") {
      setMarquee({ x1: Math.min(g.start.x, w.x), y1: Math.min(g.start.y, w.y), x2: Math.max(g.start.x, w.x), y2: Math.max(g.start.y, w.y) });
      return;
    }
    const t = target(w);
    setCursor(t.pt);
    setHoverPin(hitPin(st.circuit, w, tol)?.pos ?? null);
    setHoverPart(tool.kind === "select" ? (hitPart(st.circuit, w)?.id ?? null) : null);
    if (wireStart && (tool.kind === "wire" || g.kind === "pinwire")) {
      setWirePreview(routeWire(st.circuit, wireStart, t.pt, { budget: 30000 }));
    }
  };

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    const st = useStore.getState();
    if (e.pointerType === "touch") {
      touches.current.delete(e.pointerId);
      // lifting one finger of a pinch ends it; the other finger does nothing until lifted
      if (g.kind === "pinch") {
        if (!touches.current.size) gesture.current = { kind: "none" };
        return;
      }
      if (touches.current.size) return;
    }
    gesture.current = { kind: "none" };
    if (g.kind === "tapplace") {
      if (tool.kind === "place") st.addPart(tool.type, g.at, tool.rot, tool.mirror, tool.params);
      return;
    }
    setHoverPart(tool.kind === "select" ? (hitPart(st.circuit, toWorldPt(e))?.id ?? null) : null);
    if (g.kind === "press") {
      st.release(g.id);
      return;
    }
    if (g.kind === "drag") {
      if (!g.moved || eq(g.last, { x: 0, y: 0 })) {
        if (g.moved) st.set({ circuit: g.base });
        else if (g.press) st.release(g.press);
        return;
      }
      // final, full-quality reroute
      const sp = new Set(st.selParts);
      const sw = new Set(st.selWires);
      const delta = g.last;
      let kept = true;
      const next = produce(g.base, (d) => {
        for (const p of d.parts)
          if (sp.has(p.id)) {
            p.x += delta.x;
            p.y += delta.y;
          }
        for (const wi of d.wires) if (sw.has(wi.id)) wi.points = wi.points.map((q) => ({ x: q.x + delta.x, y: q.y + delta.y }));
        kept = reattachWires(d as Circuit, g.before, sw, delta);
      });
      st.set({ circuit: next, past: [...st.past, g.rest ?? g.base].slice(-200), future: [] });
      const note = kept ? joinMessage(g.base, next, sp) : LOST_CONNECTION;
      if (note) st.showToast(note);
      return;
    }
    if (g.kind === "marquee") {
      if (marquee) {
        const h = rectHits(st.circuit, marquee);
        st.select(h.parts, h.wires, g.additive);
      }
      setMarquee(null);
      return;
    }
    if (g.kind === "pinwire") {
      const t = target(toWorldPt(e));
      // a finger finds a pin from further off than a wire's end does: a tap beside one isn't a wire
      const tap = e.pointerType === "touch" && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) <= TAP;
      if (!tap && !eq(t.pt, g.start)) {
        finishWire(routeWire(st.circuit, g.start, t.pt));
      } else {
        // a click on a pin without dragging: select its part
        const part = hitPart(st.circuit, g.start, 4);
        const wire = part ? null : hitWire(st.circuit, g.start, 4);
        if (part || wire) st.select(part ? [part.id] : [], wire ? [wire.wireId] : []);
      }
      setWireStart(null);
      setWirePreview(null);
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const st = useStore.getState();
    const part = hitPart(st.circuit, toWorldPt(e));
    if (part?.type === "note" && tool.kind === "select") {
      st.select([part.id], [], false, { single: true });
      editNoteText();
    } else if (part?.type === ESP32 && tool.kind === "select") {
      openCode();
    } else if (part && getDef(part.type).toggle) st.toggleSwitch(part.id);
    // inside a group: a double-click picks just this part
    else if (part && tool.kind === "select" && groupOf(st.circuit, part.id)) st.select([part.id], [], false, { single: true });
    if (tool.kind === "wire") {
      setWireStart(null);
      setWirePreview(null);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    const type = e.dataTransfer.getData("application/x-mackdin-part");
    if (!type) return;
    e.preventDefault();
    const w = toWorldPt(e);
    useStore.getState().addPart(type, { x: snap(w.x), y: snap(w.y) });
    useStore.getState().set({ tool: { kind: "select" } });
  };

  // voltage colouring
  const vmax = useMemo(() => {
    if (running) return vheld;
    if (!liveOp) return 1;
    return Math.max(1e-9, ...Object.values(liveOp.nodeV).map((v) => Math.abs(v)));
  }, [running, vheld, liveOp]);
  const netColor = (net: string | undefined) => {
    if (!live || !liveOp || !net) return undefined;
    const v = net === "0" ? 0 : liveOp.nodeV[net.toLowerCase()];
    if (v === undefined) return undefined;
    const t = Math.max(-1, Math.min(1, v / vmax));
    return t >= 0 ? `color-mix(in srgb, #dc2626 ${Math.round(t * 85)}%, var(--wire))` : `color-mix(in srgb, #2563eb ${Math.round(-t * 85)}%, var(--wire))`;
  };

  const probeColor = (label: string) => {
    const v = resultNetlist?.probes.find((p) => p.label === label)?.vector;
    return v ? traces[v]?.color : undefined;
  };

  // the preview is drawn with the part's defaults, like the part it will place (summaries and symbols read them)
  const ghostType = tool.kind === "place" ? tool.type : null;
  const toolParams = tool.kind === "place" ? tool.params : undefined;
  const ghostParams = useMemo(() => (ghostType ? { ...defaultParams(getDef(ghostType)), ...toolParams } : {}), [ghostType, toolParams]);
  const ghost = tool.kind === "place" && cursor ? { id: "ghost", type: tool.type, name: "", x: cursor.x, y: cursor.y, rot: tool.rot, mirror: tool.mirror, params: ghostParams } : null;

  const obstacles = useMemo(() => labelObstacles(circuit), [circuit]);
  // where each net's live voltage goes: on its longest clear stretch of wire. Placed for a full-width
  // value, so a label doesn't jump about as its digits change
  const known = live && textOp ? circuit.wires.map((w) => (textOp.nodeV[nets.wireNets.get(w.id)?.toLowerCase() ?? ""] === undefined ? 0 : 1)).join("") : null;
  const places = useMemo(() => {
    const taken = [...obstacles];
    const out: { net: string; at: PlacedText }[] = [];
    if (known === null) return { out, taken };
    const byNet = new Map<string, Pt[][]>();
    circuit.wires.forEach((w, k) => {
      const net = nets.wireNets.get(w.id);
      if (net && net !== "0" && known[k] === "1") byNet.set(net, [...(byNet.get(net) ?? []), w.points]);
    });
    for (const [net, wires] of byNet) {
      const segs = wires.flatMap(wireSegments).sort((p, q) => segLen(q) - segLen(p));
      const at = placeOnWire(segs, { w: 36, h: 8 }, taken, "above");
      if (at) out.push({ net, at });
    }
    return { out, taken };
  }, [known, circuit.wires, nets, obstacles]);

  const hovered = hoverPart ? circuit.parts.find((p) => p.id === hoverPart) : null;
  // a dashed outline around each group that is selected (or partly), under the mouse, or named
  const groupBoxes = useMemo(() => {
    if (!circuit.groups?.length) return [];
    const parts = new Map(circuit.parts.map((p) => [p.id, p]));
    const wires = new Map(circuit.wires.map((w) => [w.id, w]));
    return circuit.groups.flatMap((g) => {
      const selected = g.parts.some((id) => selP.has(id)) || g.wires.some((id) => selW.has(id));
      const hover = !!hoverPart && g.parts.includes(hoverPart);
      if (!selected && !hover && !g.name) return [];
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      const add = (x: number, y: number) => ((x1 = Math.min(x1, x)), (y1 = Math.min(y1, y)), (x2 = Math.max(x2, x)), (y2 = Math.max(y2, y)));
      for (const id of g.parts) {
        const p = parts.get(id);
        if (!p) continue;
        const b = partBox(p);
        add(b.x1, b.y1);
        add(b.x2, b.y2);
      }
      for (const id of g.wires) for (const q of wires.get(id)?.points ?? []) add(q.x, q.y);
      if (!Number.isFinite(x1)) return [];
      const pad = 12;
      // room above the parts for the name
      const top = g.name ? 14 : 0;
      return [{ id: g.id, name: g.name, x: x1 - pad, y: y1 - pad - top, w: x2 - x1 + pad * 2, h: y2 - y1 + pad * 2 + top, selected, active: selected || hover }];
    });
  }, [circuit, selP, selW, hoverPart]);
  // ratings are judged on steady values, not on one instant of a waveform: the operating point, and
  // the transient run's averages once settled (which hold during playback too)
  const tranOver = useTranOverloads();
  const over = useMemo(() => {
    const m = liveOn && !running && !play ? overloads(circuit, liveValues) : new Map();
    for (const [id, o] of tranOver) m.set(id, o);
    return m;
  }, [liveOn, running, play, circuit, liveValues, tranOver]);

  return (
    <div className="canvas-wrap" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <svg
        tabIndex={-1}
        ref={svgRef}
        className={`canvas tool-${tool.kind}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => {
          touches.current.delete(e.pointerId);
          if (!touches.current.size) cancelGesture();
        }}
        onPointerLeave={() => {
          setCursor(null);
          setScreenPos(null);
          setHoverPart(null);
          setHoverPin(null);
        }}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        role="application"
        aria-label="Schematic editor"
        data-testid="canvas"
      >
        <defs>
          <pattern id="grid-minor" width={GRID * view.k} height={GRID * view.k} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
            <circle cx={0.5} cy={0.5} r={view.k > 0.7 ? 0.7 : 0} className="grid-dot" />
          </pattern>
          <pattern id="grid-major" width={GRID * 10 * view.k} height={GRID * 10 * view.k} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
            <circle cx={0.75} cy={0.75} r={1.1} className="grid-dot major" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid-minor)" />
        <rect width="100%" height="100%" fill="url(#grid-major)" />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {circuit.wires.map((w) => (
            <WireLine key={w.id} points={w.points} selected={selW.has(w.id)} stroke={netColor(nets.wireNets.get(w.id))} />
          ))}
          {nets.junctions.map((j) => (
            <circle key={`j${j.x},${j.y}`} cx={j.x} cy={j.y} r={3} className="junction" />
          ))}
          {groupBoxes.map((b) => (
            <g key={b.id} className={`group-box${b.selected ? " selected" : ""}${b.active ? " active" : ""}`} pointerEvents="none">
              <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={6} />
              {b.name && (
                <text x={b.x + 7} y={b.y + 12} className="group-name">
                  {b.name}
                </text>
              )}
            </g>
          ))}
          {flowOn && <FlowLabels segs={textSegs} electrons={flow === "electron"} taken={places.taken} />}
          {circuit.parts.map((p) => (
            <PartView
              key={p.id}
              part={opened.has(p.id) ? { ...p, params: { ...p.params, state: opened.get(p.id)! } } : p}
              selected={selP.has(p.id)}
              glow={live ? glowOf(p, liveOp?.partI[p.id], liveOp?.partCh?.[p.id], p.type === "logicprobe" ? pinVolt(nets.pinNets.get(p.id)?.[0], liveOp?.nodeV) : undefined) : undefined}
              energized={isRelay(p.type) && live ? relayEnergized(p.params, liveOp?.partI[p.id]) : undefined}
              lit={p.type === "seg7" && live ? seg7Lit(p.params, liveOp?.partCh?.[p.id]) : undefined}
              overload={over.has(p.id)}
              rpm={(p.type === "motor" || p.type === "wiper_motor") && live ? motorRpm(p, textOp?.nodeV) : undefined}
              angle={(p.type === SERVO || p.type === STEPPER) && live ? shaftAngle(p, liveOp?.nodeV) : undefined}
              probeColor={p.type === "vprobe" ? probeColor(p.name) : undefined}
              reading={readings.get(p.id)?.display}
              pinNets={nets.pinNets.get(p.id)}
              dangling={nets.dangling}
            />
          ))}
          {live && liveOp && <WiperArms parts={circuit.parts} nodeV={liveOp.nodeV} />}
          {ghost && (
            <g opacity={0.5} pointerEvents="none" className="ghost">
              <PartView part={ghost} selected={false} />
            </g>
          )}
          {wirePreview && <polyline points={wirePreview.map((p) => `${p.x},${p.y}`).join(" ")} className="wire preview" />}
          {hoverPin && <circle cx={hoverPin.x} cy={hoverPin.y} r={5} className="pin-hover" />}
          {tool.kind === "wire" && cursor && !hoverPin && <circle cx={cursor.x} cy={cursor.y} r={2.5} className="cursor-dot" />}
          {textOp && <VoltageBadges places={places.out} nodeV={textOp.nodeV} />}
          {marquee && <rect x={marquee.x1} y={marquee.y1} width={marquee.x2 - marquee.x1} height={marquee.y2 - marquee.y1} className="marquee" />}
        </g>
      </svg>
      <FlowCanvas segs={flowSegs} rotors={rotors} waves={waves} electrons={flow === "electron"} />
      {hovered && screenPos && (
        <HoverCard part={hovered} pos={screenPos} pinNets={nets.pinNets.get(hovered.id) ?? []} reading={readings.get(hovered.id)} />
      )}
      {circuit.parts.length === 0 && tool.kind !== "place" && <EmptyHint />}
      {live && !pageScroll && circuit.parts.length > 0 && <ViewBadge />}
    </div>
  );
}

function EmptyHint() {
  const set = useStore((s) => s.set);
  return (
    <div className="empty-hint">
      <h2>Start a circuit</h2>
      <p>
        Drag parts from the left panel or press <kbd>/</kbd> to search, then drag from one pin to another to wire them.
      </p>
      <button className="btn primary" onClick={() => set({ modal: { kind: "examples" } })}>
        Open an example
      </button>{" "}
      <button className="btn" onClick={() => set({ modal: { kind: "examples", tab: "lessons" } })}>
        Try a lesson
      </button>
    </div>
  );
}

const SOURCES = new Set(["vdc", "vsin", "vpulse", "vpwl", "idc", "isin"]);

function HoverCard({ part, pos, pinNets, reading }: { part: PartInstance; pos: { x: number; y: number }; pinNets: string[]; reading?: MeterReading }) {
  const play = usePlayback();
  const liveValues = useStore((s) => s.liveOp);
  const liveOn = useStore((s) => s.live);
  const liveOp = play?.op ?? liveValues;
  const live = liveOn || !!play;
  const def = getDef(part.type);
  const card = useRef<HTMLDivElement>(null);
  // near the right or lower edge it moves back onto the board
  useLayoutEffect(() => {
    const el = card.current;
    const room = el?.offsetParent;
    if (!el || !room) return;
    const over = (at: number, size: number, max: number) => Math.max(0, Math.min(at - 4, at + size + 4 - max));
    el.style.transform = `translate(${-over(el.offsetLeft, el.offsetWidth, room.clientWidth)}px, ${-over(el.offsetTop, el.offsetHeight, room.clientHeight)}px)`;
  });
  if (part.type === "ground" || part.type === "label" || part.type === "port" || part.type === "note") return null;
  const v = (n: string) => (n === "0" ? 0 : liveOp?.nodeV[n.toLowerCase()]);
  const i = liveOp?.partI[part.id];
  const va = pinNets.length >= 2 ? v(pinNets[0]) : undefined;
  const vb = pinNets.length >= 2 ? v(pinNets[1]) : undefined;
  const vd = va !== undefined && vb !== undefined ? va - vb : undefined;
  return (
    <div className="hover-card" ref={card} style={{ left: pos.x + 16, top: pos.y + 16 }}>
      <div className="hc-title">
        <b>{part.name}</b> <span>{def.title}</span>
      </div>
      {def.summary && <div>{def.summary(part.params)}</div>}
      {reading ? (
        <div className="hc-vals">
          <table className="hc-meter">
            <tbody>
              {reading.rows.map(([k, v]) => (
                <tr key={k}>
                  <th>{k}</th>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {reading.note && <p className="hc-note">{reading.note}</p>}
        </div>
      ) : live && liveOp?.ok && (
        <div className="hc-vals">
          {part.type === "vprobe" && v(pinNets[0]) !== undefined && <div>V = {liveEng(v(pinNets[0])!, "V")}</div>}
          {vd !== undefined && pinNets.length === 2 && <div>V = {liveEng(vd, "V")}</div>}
          {i !== undefined && <div>I = {liveEng(i, "A")}</div>}
          {i !== undefined && vd !== undefined && pinNets.length === 2 && <div>P = {liveEng(Math.abs(i * vd), "W")}</div>}
          {i !== undefined && vd !== undefined && pinNets.length === 2 && i * vd > 0 && Math.abs(i) > 1e-9 && !SOURCES.has(part.type) && (
            <div>R = V/I = {eng(Math.abs(vd / i), "Ω")}</div>
          )}
          {pinNets.length > 2 &&
            // only the pins that are on something: a board has dozens
            def.pins.map((pin, k) => {
              const volts = v(pinNets[k]);
              return (
                volts !== undefined && (
                  <div key={k}>
                    V({pin.name}) = {liveEng(volts, "V")}
                  </div>
                )
              );
            })}
        </div>
      )}
    </div>
  );
}

/** Open the selected note's text for editing, in the properties panel (or its drawer on a phone). */
function editNoteText() {
  const st = useStore.getState();
  st.set({ sideTab: "props" });
  if (window.matchMedia("(max-width: 900px)").matches) st.set({ drawer: "side" });
  else if (st.hideSide) st.set({ hideSide: false });
  // after React has shown the panel for the newly selected note
  setTimeout(() => {
    const el = document.querySelector<HTMLTextAreaElement>('textarea[data-note-text]');
    el?.focus();
    el?.select();
  }, 50);
}

/** A note on the board: its text on a sticky-note card, upright whatever its rotation. */
function NoteView({ part, selected }: { part: PartInstance; selected: boolean }) {
  const b = partBox(part);
  const lines = noteLines(part.params.text ?? "");
  const { bg, text } = noteColors(part.params);
  return (
    <g className={`part note${selected ? " selected" : ""}`} data-part="note">
      <rect x={b.x1} y={b.y1} width={b.x2 - b.x1} height={b.y2 - b.y1} rx={3} className="note-card" style={bg ? { fill: bg, stroke: `color-mix(in srgb, ${bg} 70%, #808080)` } : undefined} />
      {selected && <rect x={b.x1 - 4} y={b.y1 - 4} width={b.x2 - b.x1 + 8} height={b.y2 - b.y1 + 8} rx={5} className="sel-box" />}
      <text className="note-text" fontSize={NOTE_FONT} style={text ? { fill: text } : undefined}>
        {lines.map((l, i) => (
          <tspan key={i} x={b.x1 + NOTE_PAD} y={b.y1 + NOTE_PAD + NOTE_FONT - 1 + i * NOTE_LINE}>
            {l || "\u00a0"}
          </tspan>
        ))}
      </text>
    </g>
  );
}

/** Canvas labels are compact: "12 V 5 W" -> "12V 5W", "1 kΩ" -> "1kΩ". */
const compact = (s: string) => s.replace(/(\d)\s+(?=[a-zA-Zµμ°Ω%])/g, "$1");

/** Live motor speed in rpm (its mechanical node holds ω in rad/s). */
function motorRpm(p: PartInstance, nodeV: Record<string, number> | undefined): number | undefined {
  const w = nodeV?.[motorNode(spiceName(p, getDef(p.type).prefix)).toLowerCase()];
  return w === undefined ? undefined : (w * 60) / (2 * Math.PI);
}

/** What holding a part at a place on the board does: a push button, or one key of a keypad. */
function pressAt(p: PartInstance, w: Pt): Record<string, string> | undefined {
  const def = getDef(p.type);
  const at = toLocal(p, w);
  return def.press ?? def.keys?.find((k) => at.x >= k.x && at.x <= k.x + k.w && at.y >= k.y && at.y <= k.y + k.h)?.press;
}

/** Where the shaft of a servo or a stepper stands, in whole degrees. */
function shaftAngle(p: PartInstance, nodeV: Record<string, number> | undefined): number | undefined {
  const a = nodeV?.[(p.type === SERVO ? servoNode : stepperNode)(spiceName(p, getDef(p.type).prefix)).toLowerCase()];
  return a === undefined ? undefined : Math.round(a);
}

/**
 * The blade each wiper motor drives, drawn above it at the shaft's simulated angle. The crank and
 * linkage turn one shaft revolution into one sweep out and back, resting flat at the park position.
 */
function WiperArms({ parts, nodeV }: { parts: PartInstance[]; nodeV: Record<string, number> }) {
  const SWEEP = (110 * Math.PI) / 180;
  const L = 56;
  return (
    <g pointerEvents="none" className="wiper-arms">
      {parts
        .filter((p) => p.type === "wiper_motor")
        .map((p) => {
          const th = nodeV[`${spiceName(p, getDef(p.type).prefix)}_th`.toLowerCase()];
          if (th === undefined) return null;
          // below and right of the motor, clear of its pins: the blade parks pointing right and sweeps up
          const pivot = { x: p.x + 60, y: p.y + 90 };
          const a = SWEEP * (0.5 - 0.5 * Math.cos(th - PARK_CENTRE));
          const end = { x: pivot.x + L * Math.cos(a), y: pivot.y - L * Math.sin(a) };
          const arcEnd = { x: pivot.x + L * Math.cos(SWEEP), y: pivot.y - L * Math.sin(SWEEP) };
          return (
            <g key={p.id}>
              <path d={`M${pivot.x + L} ${pivot.y} A${L} ${L} 0 0 0 ${arcEnd.x} ${arcEnd.y}`} className="wiper-screen" />
              <line x1={pivot.x} y1={pivot.y} x2={end.x} y2={end.y} className="wiper-blade" />
              <circle cx={pivot.x} cy={pivot.y} r={3} className="wiper-pivot" />
            </g>
          );
        })}
    </g>
  );
}

/** A meter's reading, in a small display beside it (below a horizontal meter, right of a vertical one). */
const meterHeight = (lines: string[]) => lines.length * 11 + 5;

function MeterDisplay({ lines, box, horizontal, above }: { lines: string[]; box: { x1: number; y1: number; x2: number; y2: number }; horizontal: boolean; above?: boolean }) {
  // 8.5 px monospace is about 5.1 px a character
  const w = Math.max(...lines.map((l) => l.length)) * 5.2 + 6;
  const h = meterHeight(lines);
  const x = horizontal ? (box.x1 + box.x2) / 2 - w / 2 : box.x2 + 5;
  const y = above ? box.y1 - 4 - h : horizontal ? box.y2 + 4 : (box.y1 + box.y2) / 2 - h / 2;
  return (
    <g className="meter-lcd" pointerEvents="none">
      <rect x={x} y={y} width={w} height={h} rx={2.5} />
      {lines.map((l, k) => (
        <text key={k} x={x + w / 2} y={y + 11 + k * 11} textAnchor="middle" className={k ? "sub" : undefined}>
          {l}
        </text>
      ))}
    </g>
  );
}

/** The live voltage of each net, written on its wire. */
const VoltageBadges = memo(function VoltageBadges({ places, nodeV }: { places: { net: string; at: PlacedText }[]; nodeV: Record<string, number> }) {
  return places.map(({ net, at }) => {
    const v = nodeV[net.toLowerCase()];
    return v === undefined ? null : (
      <g key={net} transform={`translate(${at.x} ${at.y})`} className="v-badge" pointerEvents="none">
        <text textAnchor={at.anchor}>{liveEng(v, "V").replace(" ", "")}</text>
      </g>
    );
  });
});

const WireLine = memo(function WireLine({ points, selected, stroke }: { points: Pt[]; selected: boolean; stroke?: string }) {
  return <polyline points={points.map((p) => `${p.x},${p.y}`).join(" ")} className={`wire${selected ? " selected" : ""}`} style={selected ? undefined : { stroke }} />;
});

const segLen = (s: { a: Pt; b: Pt }) => Math.abs(s.a.x - s.b.x) + Math.abs(s.a.y - s.b.y);

/** Current written on each wire branch that has room for it (static SVG text; the moving dots are on FlowCanvas). */
const FlowLabels = memo(function FlowLabels({ segs, electrons, taken }: { segs: FlowSegment[]; electrons: boolean; taken: Rect[] }) {
  const labels = useMemo(() => {
    const used = [...taken];
    return flowBranches(segs).flatMap((l) => {
      const at = placeOnWire([l], { w: 32, h: 7 }, used, "below", true);
      return at ? [{ at, i: l.i }] : [];
    });
  }, [segs, taken]);
  return (
    <g pointerEvents="none">
      {labels.map((l, k) => (
        <text
          key={k}
          x={l.at.x}
          y={l.at.y}
          textAnchor={l.at.anchor}
          className={electrons ? "flow-label electron" : "flow-label"}
        >
          {compact(liveEng(l.i, "A"))}
        </text>
      ))}
    </g>
  );
});

/** Live voltage of a net (ground is 0). */
const pinVolt = (net: string | undefined, nodeV: Record<string, number> | undefined) => (net === undefined || !nodeV ? undefined : net === "0" ? 0 : nodeV[net.toLowerCase()]);

/** Brightness (0..1+) of light-emitting parts from their live current. */
function glowOf(p: PartInstance, i: number | undefined, ch?: number[], pinV?: number): { color: string; level: number } | undefined {
  if (p.type === "rgbled") {
    // each colour's brightness relative to the rated current; the glow is their additive mix
    if (!ch) return undefined;
    const ir = parseSpice(p.params.irated) || 0.02;
    const lv = ch.map((x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x / ir)) : 0));
    const m = Math.max(...lv);
    if (!(m > 0)) return { color: "#000", level: 0 };
    const [r, g, b] = lv.map((x) => Math.round(255 * Math.sqrt(x / m)));
    return { color: `rgb(${r},${g},${b})`, level: m };
  }
  if (p.type === "logicprobe") return logicLevel(p.params, pinV) === "1" ? { color: "#ef4444", level: 1 } : undefined;
  if (i === undefined) return undefined;
  if (p.type === "led") return { color: (LED_COLORS[p.params.color] ?? LED_COLORS.red).color, level: i / (parseSpice(p.params.irated) || 0.02) };
  if (p.type === "lamp") return { color: "#fbbf24", level: (i * i * lampResistance(p.params)) / (parseSpice(p.params.P) || 5) };
  return undefined;
}

interface PartViewProps {
  part: PartInstance;
  selected: boolean;
  glow?: { color: string; level: number };
  energized?: boolean;
  lit?: string;
  overload?: boolean;
  rpm?: number;
  /** the shaft of a servo or a stepper (°) */
  angle?: number;
  probeColor?: string;
  /** a meter's display lines */
  reading?: string[];
  pinNets?: string[];
  dangling?: Set<string>;
}

/** Bright enough to draw. */
const glows = (g: PartViewProps["glow"]) => (g?.level ?? 0) > 0.005;

/** The same drawing: brightness within a step the eye can't see, a speed that rounds to the same text. */
function sameLook(a: PartViewProps, b: PartViewProps): boolean {
  return (
    a.part === b.part &&
    a.selected === b.selected &&
    a.energized === b.energized &&
    a.lit === b.lit &&
    a.overload === b.overload &&
    a.probeColor === b.probeColor &&
    a.pinNets === b.pinNets &&
    a.dangling === b.dangling &&
    a.glow?.color === b.glow?.color &&
    Math.abs((a.glow?.level ?? 0) - (b.glow?.level ?? 0)) < 0.01 &&
    glows(a.glow) === glows(b.glow) &&
    a.angle === b.angle &&
    (a.rpm === undefined) === (b.rpm === undefined) &&
    Math.abs((a.rpm ?? 0) - (b.rpm ?? 0)) < 0.5 &&
    (a.reading === b.reading || a.reading?.join("|") === b.reading?.join("|"))
  );
}

const BOARD_STATE: Record<ProgramPhase, string> = { off: "", loading: "starting…", running: "running", held: "in reset", over: "finished", error: "error" };

/** On a board: its power light, and what its program is doing. */
function BoardState({ part, at }: { part: PartInstance; at: Pt }) {
  const phase = useProgram((s) => s.phase);
  const live = useStore((s) => s.live);
  const on = live && phase !== "held" && (part.params.usb !== "no" || phase === "running" || phase === "over");
  return (
    <g className="board-state">
      <circle cx={at.x} cy={at.y - 24} r={2.6} className={on ? "power-on" : "power-off"} />
      {BOARD_STATE[phase] && (
        <text x={at.x} y={at.y + 26} textAnchor="middle" className={`board-${phase}`}>
          {BOARD_STATE[phase]}
        </text>
      )}
    </g>
  );
}

/** The dots of a display: a rectangle for each run of lit pixels in a row. */
function useDots(screen: { on: boolean; bits: Uint8Array } | undefined, always = false) {
  return useMemo(() => {
    if (!screen || (!screen.on && !always)) return "";
    const out: string[] = [];
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 128; x++) {
        const from = x;
        while (x < 128 && (screen.bits[y * 16 + (x >> 3)] << (x & 7)) & 0x80) x++;
        if (x > from) out.push(`M${from} ${y}h${x - from}v1h${from - x}z`);
      }
    return out.join("");
  }, [screen, always]);
}

/** An LCD's text is there without its backlight too, only hard to see. */
function LcdPicture({ part }: { part: PartInstance }) {
  const screen = useScreens((s) => s[part.id]);
  const d = useDots(screen, true);
  const { x, y, w, h, dot } = LCD_SCREEN;
  return (
    <g className={`lcd${screen?.on ? " on" : ""}`}>
      <rect x={x - 4} y={y - 5} width={w + 8} height={h + 10} className="lcd-glass" />
      <path d={d} className="lcd-dots" data-testid="lcd" transform={`translate(${x} ${y}) scale(${dot})`} />
    </g>
  );
}

/** The picture on an OLED display. */
function OledPicture({ part }: { part: PartInstance }) {
  const screen = useScreens((s) => s[part.id]);
  const d = useDots(screen);
  return (
    <>
      <rect x={SCREEN.x - 2} y={SCREEN.y - 2} width={SCREEN.w + 4} height={SCREEN.h + 4} className="oled-glass" />
      <path d={d} className="oled-pixels" data-testid="oled" transform={`translate(${SCREEN.x} ${SCREEN.y}) scale(${SCREEN.w / 128} ${SCREEN.h / 64})`} />
    </>
  );
}

/** The LEDs of a strip in their colours. The eye sees a tenth of the light as about a third: drawn that way too. */
function StripPicture({ part }: { part: PartInstance }) {
  const rgb = usePixels((s) => s[part.id]);
  const { size, at } = useMemo(() => pixelCells(pixelCount(part)), [part]);
  const seen = (v: number) => Math.round(255 * (v / 255) ** (1 / 2.2));
  return (
    <g data-testid="pixels">
      {at.map(({ x, y }, k) => {
        const c = rgb?.subarray(3 * k, 3 * k + 3);
        const lit = !!c?.some((v) => v > 0);
        return <rect key={k} x={x} y={y} width={size} height={size} rx={size / 6} className={lit ? "pixel lit" : "pixel"} fill={lit ? `rgb(${Array.from(c!, seen).join(",")})` : undefined} />;
      })}
    </g>
  );
}

export const PartView = memo(function PartView({
  part,
  selected,
  glow,
  energized,
  lit,
  overload,
  rpm,
  angle,
  probeColor,
  reading,
  pinNets,
  dangling,
}: PartViewProps) {
  if (part.type === "note") return <NoteView part={part} selected={selected} />;
  const def = getDef(part.type);
  const b = partBox(part);
  const symParams = energized || lit || angle !== undefined ? { ...part.params, ...(angle !== undefined ? { angle: String(angle) } : {}), ...(energized ? { energized: "1" } : {}), ...(lit ? { lit } : {}) } : part.params;
  const transform = `translate(${part.x} ${part.y}) rotate(${part.rot * 90}) scale(${part.mirror ? -1 : 1} 1)`;
  // a board or a tall chip has pins down both sides: its name goes above it too
  const horizontal = b.x2 - b.x1 >= b.y2 - b.y1 || (def.pins.length > 8 && [b.x1, b.x2].every((x) => def.pins.filter((pin) => Math.abs(toWorld(pin, part).x - x) < 0.5).length > 1));
  const summary =
    angle !== undefined
      ? `${angle}°`
      : rpm !== undefined
      ? part.type === "wiper_motor"
        ? Math.abs(rpm) > 1
          ? `${Math.round(wipesPerMinute(part.params, (rpm * 2 * Math.PI) / 60))} wipes/min`
          : "parked"
        : `${Math.round(rpm).toLocaleString("en-US")} rpm`
      : reading
        ? undefined
        : compact(def.summary?.(part.params) ?? "") || undefined;
  const showName = part.type !== "ground" && part.type !== "label" && part.type !== "port";
  // a meter with a lead out of its bottom (a wattmeter's N) shows its reading above, under its name
  const readingAbove =
    !!reading &&
    horizontal &&
    def.pins.some((pin) => {
      const w = toWorld(pin, part);
      return w.y >= b.y2 - 0.5 && w.x > b.x1 + 0.5 && w.x < b.x2 - 0.5;
    });
  const nameY = readingAbove ? b.y1 - 4 - meterHeight(reading!) - 5 : b.y1 - 5;
  // beside a lead that leaves the top or bottom (an op-amp's supplies), not on top of it
  const anchors = labelAnchors(part);
  const side = sideLabels(part);
  const center = toWorld({ x: def.box.x + def.box.w / 2, y: def.box.y + def.box.h / 2 }, part);

  let labelEl = null;
  if (isNetLabel(part)) {
    const { x1: lx, y1: ly, x2, dir, text } = netLabelBox(part);
    const w = x2 - lx;
    labelEl = (
      <g className={`net-label${part.type === "port" ? " port-label" : ""}${selected ? " selected" : ""}`}>
        {part.type === "port" ? (
          // a pin flag: pointed on the side away from the wire
          <path d={dir.x < 0 ? `M${lx + w} ${ly}H${lx + 6}L${lx} ${ly + 7}L${lx + 6} ${ly + 14}H${lx + w}Z` : dir.x > 0 ? `M${lx} ${ly}H${lx + w - 6}L${lx + w} ${ly + 7}L${lx + w - 6} ${ly + 14}H${lx}Z` : `M${lx} ${ly}H${lx + w}V${ly + 14}H${lx}Z`} />
        ) : (
          <rect x={lx} y={ly} width={w} height={14} rx={3} />
        )}
        <text x={lx + w / 2} y={ly + 10.5} textAnchor="middle">
          {text}
        </text>
      </g>
    );
  }

  return (
    <g className={`part${selected ? " selected" : ""}`} data-part={part.type}>
      {glow && glows(glow) && (
        <circle cx={center.x} cy={center.y} r={16} fill={glow.color} opacity={Math.min(0.85, 0.15 + glow.level * 0.7)} className="led-glow" />
      )}
      {overload && <rect x={b.x1 - 6} y={b.y1 - 6} width={b.x2 - b.x1 + 12} height={b.y2 - b.y1 + 12} rx={5} className="overload-box" />}
      {selected && <rect x={b.x1 - 4} y={b.y1 - 4} width={b.x2 - b.x1 + 8} height={b.y2 - b.y1 + 8} rx={4} className="sel-box" />}
      <g transform={transform} style={probeColor ? { color: probeColor } : undefined} className={probeColor ? "probe-colored" : undefined}>
        <SymbolShapes type={part.type} params={symParams} rot={part.rot} mirror={part.mirror} />
      </g>
      {part.type === ESP32 && <BoardState part={part} at={center} />}
      {part.type === NEOPIXEL && (
        <g transform={`translate(${part.x} ${part.y}) rotate(${part.rot * 90}) scale(${part.mirror ? -1 : 1} 1)`}>
          <StripPicture part={part} />
        </g>
      )}
      {part.type === OLED && (
        <g transform={`translate(${part.x} ${part.y}) rotate(${part.rot * 90})`}>
          <OledPicture part={part} />
        </g>
      )}
      {part.type === LCD && (
        <g transform={`translate(${part.x} ${part.y}) rotate(${part.rot * 90})`}>
          <LcdPicture part={part} />
        </g>
      )}
      {labelEl}
      {reading && <MeterDisplay lines={reading} box={b} horizontal={horizontal} above={readingAbove} />}
      {showName &&
        (horizontal ? (
          <>
            <text x={readingAbove ? (b.x1 + b.x2) / 2 : anchors.nameX} y={nameY} textAnchor={readingAbove ? "middle" : anchors.nameAnchor} className="part-name">
              {part.name}
            </text>
            {summary && (
              <text x={anchors.valueX} y={b.y2 + 10} textAnchor={anchors.valueAnchor} className="part-value">
                {summary}
              </text>
            )}
          </>
        ) : (
          <>
            <text x={b.x2 + 5} y={side.nameY} className="part-name">
              {part.name}
            </text>
            {summary && (
              <text x={b.x2 + 5} y={side.valueY} className="part-value">
                {summary}
              </text>
            )}
          </>
        ))}
      {pinNets &&
        dangling &&
        def.pins.map((pin, i) =>
          dangling.has(pinNets[i]) && part.type !== "vprobe" && !maySpare(def, def.pins[i].name) ? (
            <circle key={i} {...(() => {
              const w = toWorld(pin, part);
              return { cx: w.x, cy: w.y };
            })()} r={2.5} className="pin-open" />
          ) : null,
        )}
    </g>
  );
}, sameLook);

/**
 * What moment the values on the schematic belong to. With a transient (or sweep) selected, live
 * values are still the DC operating point, so a blinking LED looks dead until the run is played back.
 */
function ViewBadge() {
  const kind = useStore((s) => s.circuit.analysis.kind);
  const playT = useStore((s) => s.playT);
  const playing = useStore((s) => s.playing);
  const tranRun = useStore((s) => (s.result?.kind === "tran" && s.result.x?.re.length ? s.result.x.re : null));
  const embed = useStore((s) => s.embed);
  // the editor has its Code tab in sight; in an embed the program would seem not to be there
  const program = useStore((s) => !!s.embed && hasProgram(s.circuit));
  const set = useStore((s) => s.set);
  if (useStore(showsRunning)) return <RunControls />;
  if (playT !== null)
    return (
      <div className="view-badge playback" role="status">
        Showing t = {eng(playT, "s")} of the run{playing ? " ▶" : ""}
        <button className="link" onClick={() => set({ playT: null, playing: false })}>
          Back to live
        </button>
      </div>
    );
  const runLive = (
    <button className="link" title="Let the circuit run on in time, as on a bench" onClick={() => (program ? runCode() : set({ liveMode: "running" }))}>
      Run live
    </button>
  );
  // the editor offers it in the simulation panel, which an embed doesn't have
  if (kind === "op") return embed ? <div className="view-badge">{runLive}</div> : null;
  return (
    <div className="view-badge" role="status" title="Live values on the schematic are the DC operating point (sources at their t = 0 / DC values)">
      Schematic shows DC op (t = 0)
      {kind === "tran" && tranRun && (
        <button className="link" onClick={() => set({ playT: tranRun[0], playing: true, bottomOpen: true, bottomTab: "plot" })}>
          ▶ Play the run
        </button>
      )}
      {runLive}
    </div>
  );
}

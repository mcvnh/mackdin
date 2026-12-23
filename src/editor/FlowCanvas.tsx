import { useEffect, useRef } from "react";
import type { FlowSegment } from "../model/flow";
import type { Pt } from "../model/types";
import { useStore } from "../store/store";

export interface Rotor {
  at: Pt;
  rpm: number;
}

/** A sounding buzzer: arcs ripple out from it, to the sides (or up and down when it is turned). */
export interface Wave {
  at: Pt;
  sideways: boolean;
}

const GAP = 14; // world units between dots

/** Dot speed (world units / s) on a log scale: 1 µA ≈ 3, 1 mA ≈ 16, 1 A ≈ 30, i.e. one to two dots a second. */
export const flowSpeed = (amps: number) => Math.max(2.5, Math.min(30, 3 + 4.5 * Math.log10(Math.abs(amps) / 1e-6)));

/** A motor marker turns once every 4 s at 1,000 rpm, capped so fast motors stay readable. */
const rotorPeriod = (rpm: number) => Math.max(0.6, Math.min(8, 4000 / Math.abs(rpm)));

/**
 * Moving things on the schematic (current-flow dots, spinning motors), drawn on their own
 * <canvas> above the SVG. Animating elements inside the SVG would make the browser repaint
 * the whole schematic every frame; this layer repaints only itself.
 */
export function FlowCanvas({ segs, rotors, waves, electrons }: { segs: FlowSegment[]; rotors: Rotor[]; waves: Wave[]; electrons: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useStore((s) => s.view);
  const theme = useStore((s) => s.theme);
  // the animation loop reads the latest props from here, so it never restarts on re-render
  const state = useRef({ segs, rotors, waves, electrons, view, colors: { dot: "#0369a1", halo: "#fff", rotor: "#0d9488" } });
  state.current = { ...state.current, segs, rotors, waves, electrons, view };

  useEffect(() => {
    const css = getComputedStyle(ref.current!);
    const get = (n: string, d: string) => css.getPropertyValue(n).trim() || d;
    state.current.colors = {
      dot: electrons ? get("--flow-electron", "#0369a1") : get("--flow-dot", "#d97706"),
      halo: get("--canvas", "#fff"),
      rotor: get("--accent", "#0d9488"),
    };
  }, [theme, electrons]);

  const active = segs.some((s) => Math.abs(s.i) > 1e-7) || rotors.length > 0 || waves.length > 0;

  useEffect(() => {
    if (!active) {
      const cv = ref.current!;
      const ctx = cv.getContext("2d")!;
      // the last frame left the view's pan/zoom transform set; clear in pixel space or part of it stays
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      return;
    }
    const cv = ref.current!;
    const ctx = cv.getContext("2d")!;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let before = 0;
    // how far each segment's dots, and each motor, have moved: added up frame by frame, so they carry on
    // smoothly when their speed changes (with the clock times the speed they would jump)
    let moved = new Map<string, number>();
    let turned = new Map<string, number>();
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const dt = still || !before ? 0 : Math.min(0.1, (now - before) / 1000);
      before = now;
      const kept = new Map<string, number>();
      const kept2 = new Map<string, number>();
      const { segs, rotors, waves, electrons, view, colors } = state.current;
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);
      const t = still ? 0 : now / 1000;
      // visible world rectangle, to skip off-screen segments
      const x0 = -view.x / view.k - GAP;
      const y0 = -view.y / view.k - GAP;
      const x1 = (w - view.x) / view.k + GAP;
      const y1 = (h - view.y) / view.k + GAP;

      const dots: number[] = [];
      for (const f of segs) {
        if (!(Math.abs(f.i) > 1e-7)) continue;
        if (Math.max(f.a.x, f.b.x) < x0 || Math.min(f.a.x, f.b.x) > x1 || Math.max(f.a.y, f.b.y) < y0 || Math.min(f.a.y, f.b.y) > y1) continue;
        // conventional current runs a→b when i > 0; electrons drift the other way
        const forward = f.i > 0 !== electrons;
        const { a, b } = f;
        const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
        const dx = (b.x - a.x) / len;
        const dy = (b.y - a.y) / len;
        const id = `${a.x},${a.y},${b.x},${b.y}`;
        const phase = ((moved.get(id) ?? 0) + (forward ? 1 : -1) * flowSpeed(f.i) * dt) % GAP;
        kept.set(id, phase);
        // the dot pattern is anchored to world position, so dots line up across segment joins
        const anchor = (a.x * dx + a.y * dy) % GAP;
        let d = (((phase - anchor) % GAP) + GAP) % GAP;
        for (; d <= len; d += GAP) dots.push(a.x + dx * d, a.y + dy * d);
      }
      const ring = (r: number) => {
        ctx.beginPath();
        for (let k = 0; k < dots.length; k += 2) {
          ctx.moveTo(dots[k] + r, dots[k + 1]);
          ctx.arc(dots[k], dots[k + 1], r, 0, Math.PI * 2);
        }
        ctx.fill();
      };
      ctx.fillStyle = colors.halo;
      ring(3.3);
      ctx.fillStyle = colors.dot;
      ring(2.3);

      ctx.strokeStyle = colors.rotor;
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      for (const r of rotors) {
        const id = `${r.at.x},${r.at.y}`;
        const a = ((turned.get(id) ?? 0) + (dt / rotorPeriod(r.rpm)) * Math.PI * 2 * Math.sign(r.rpm)) % (Math.PI * 2);
        kept2.set(id, a);
        ctx.beginPath();
        ctx.arc(r.at.x, r.at.y, 11, a, a + 0.8);
        ctx.stroke();
      }

      // buzzer: three arcs per side moving outwards (one ring every 1/3 s), fading as they go
      ctx.lineWidth = 1.6;
      for (const wv of waves) {
        const base = wv.sideways ? 0 : Math.PI / 2;
        for (let k = 0; k < 3; k++) {
          const ph = still ? k / 3 : (t * 1.2 + k / 3) % 1;
          const r = 20 + ph * 16;
          ctx.globalAlpha = 1 - ph;
          for (const side of [0, Math.PI]) {
            ctx.beginPath();
            ctx.arc(wv.at.x, wv.at.y, r, base + side - 0.55, base + side + 0.55);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      }
      moved = kept;
      turned = kept2;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active]);

  // the direction of motion of each moving segment, for tests and debugging ("x1,y1>x2,y2;…")
  const moving = segs
    .filter((f) => Math.abs(f.i) > 1e-7)
    .map((f) => (f.i > 0 !== electrons ? `${f.a.x},${f.a.y}>${f.b.x},${f.b.y}` : `${f.b.x},${f.b.y}>${f.a.x},${f.a.y}`))
    .join(";");
  return <canvas ref={ref} className="flow-canvas" aria-hidden data-flow={moving} data-waves={waves.length || undefined} />;
}

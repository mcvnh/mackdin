import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { eng } from "../model/units";

export interface XYCurve {
  key: string;
  label: string;
  color: string;
  unit: string;
  x: number[];
  y: number[];
}

/** Round steps (1, 2, 5 × 10ⁿ) that cut a range into about `n`. */
export function ticks(lo: number, hi: number, n: number): number[] {
  const raw = (hi - lo) / n;
  if (!(raw > 0)) return [lo];
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw * 0.999)!;
  const from = Math.ceil(lo / step - 1e-9);
  return Array.from({ length: Math.max(0, Math.floor(hi / step + 1e-9) - from + 1) }, (_, k) => (from + k) * step);
}

/** A range with a little room round it, and some width when all its values are one. */
export function range(values: number[][]): [number, number] {
  let [lo, hi] = [Infinity, -Infinity];
  for (const ys of values)
    for (const y of ys)
      if (Number.isFinite(y)) {
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
  if (lo > hi) return [0, 1];
  const room = hi > lo ? (hi - lo) * 0.05 : Math.abs(hi) * 0.1 || 1;
  return [lo - room, hi + room];
}

/** The curve as an SVG path, leaving out points that can't be told apart (a run may have 100,000). */
export function pathOf(xs: number[], ys: number[], X: (v: number) => number, Y: (v: number) => number): string {
  const out: string[] = [];
  let [px, py, pen] = [NaN, NaN, false];
  for (let k = 0; k < xs.length; k++) {
    if (!Number.isFinite(xs[k]) || !Number.isFinite(ys[k])) {
      pen = false;
      continue;
    }
    const [x, y] = [X(xs[k]), Y(ys[k])];
    if (pen && k < xs.length - 1 && Math.abs(x - px) < 0.4 && Math.abs(y - py) < 0.4) continue;
    out.push(`${pen ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`);
    [px, py, pen] = [x, y, true];
  }
  return out.join("");
}

const M = { left: 70, right: 16, top: 12, bottom: 40 };

/** One signal against another: a hysteresis loop, a diode's curve, a Lissajous figure. */
export function XYPlot({ curves, xLabel, xUnit, at, atUnit }: { curves: XYCurve[]; xLabel: string; xUnit: string; /** time or swept value of each point */ at: number[]; atUnit: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 260 });
  const [near, setNear] = useState<{ c: number; k: number } | null>(null);
  useLayoutEffect(() => {
    const el = host.current!;
    const fit = () => setSize({ w: Math.max(200, el.clientWidth), h: Math.max(90, el.clientHeight) });
    fit();
    const o = new ResizeObserver(fit);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const { w, h } = size;
  const units = [...new Set(curves.map((c) => c.unit))];
  const yUnit = units.length === 1 ? units[0] : "";
  const [[x0, x1], [y0, y1]] = useMemo(() => [range(curves.map((c) => c.x)), range(curves.map((c) => c.y))], [curves]);
  const X = (v: number) => M.left + ((v - x0) / (x1 - x0)) * (w - M.left - M.right);
  const Y = (v: number) => h - M.bottom - ((v - y0) / (y1 - y0)) * (h - M.top - M.bottom);
  const paths = useMemo(() => curves.map((c) => pathOf(c.x, c.y, X, Y)), [curves, w, h]); // eslint-disable-line react-hooks/exhaustive-deps
  const find = (e: React.MouseEvent) => {
    const b = host.current!.getBoundingClientRect();
    const [mx, my] = [e.clientX - b.left, e.clientY - b.top];
    let best = 30 ** 2;
    let hit: typeof near = null;
    curves.forEach((c, i) => {
      for (let k = 0; k < c.x.length; k++) {
        const d = (X(c.x[k]) - mx) ** 2 + (Y(c.y[k]) - my) ** 2;
        if (d < best) [best, hit] = [d, { c: i, k }];
      }
    });
    setNear(hit);
  };
  const c = near && curves[near.c];
  const spot = c && near.k < c.x.length ? { x: c.x[near.k], y: c.y[near.k] } : null;
  return (
    <div className="xy-plot">
      <div className="xy-host" ref={host} onMouseMove={find} onMouseLeave={() => setNear(null)}>
        <svg width={w} height={h} role="img" aria-label={`${curves.map((q) => q.label).join(", ")} against ${xLabel}`}>
          {ticks(x0, x1, Math.max(3, Math.floor(w / 110))).map((v) => (
            <g key={v}>
              <line className="grid" x1={X(v)} x2={X(v)} y1={M.top} y2={h - M.bottom} />
              <text x={X(v)} y={h - M.bottom + 15} textAnchor="middle">
                {Math.abs(v) < (x1 - x0) * 1e-9 ? `0 ${xUnit}` : eng(v, xUnit, 4)}
              </text>
            </g>
          ))}
          {ticks(y0, y1, Math.max(3, Math.floor(h / 45))).map((v) => (
            <g key={v}>
              <line className="grid" x1={M.left} x2={w - M.right} y1={Y(v)} y2={Y(v)} />
              <text x={M.left - 8} y={Y(v) + 4} textAnchor="end">
                {Math.abs(v) < (y1 - y0) * 1e-9 ? `0 ${yUnit}` : eng(v, yUnit, 4)}
              </text>
            </g>
          ))}
          <text x={(M.left + w - M.right) / 2} y={h - 6} textAnchor="middle" className="axis">
            {xLabel}
          </text>
          {paths.map((d, k) => (
            <path key={curves[k].key} d={d} fill="none" stroke={curves[k].color} strokeWidth={1.5} strokeLinejoin="round" />
          ))}
          {spot && c && <circle cx={X(spot.x)} cy={Y(spot.y)} r={4} fill={c.color} />}
        </svg>
      </div>
      <div className="xy-legend">
        {curves.map((q) => (
          <span key={q.key}>
            <i style={{ background: q.color }} />
            {q.label}
          </span>
        ))}
        <span className="muted">{spot && c ? `${c.label} = ${eng(spot.y, c.unit, 4)} where ${xLabel} = ${eng(spot.x, xUnit, 4)}, at ${eng(at[near.k], atUnit, 4)}` : "Point at a curve to read it"}</span>
      </div>
    </div>
  );
}

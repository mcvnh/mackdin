import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { eng } from "../model/units";
import { interp, logLabels, tickLabels } from "./data";
import { useStore } from "../store/store";

export interface PlotSeries {
  key: string;
  label: string;
  color: string;
  values: number[];
  unit: string;
  axis: 0 | 1;
  /** the lowest and highest of the tolerance runs, drawn as a band behind the curve */
  band?: { lo: number[]; hi: number[] } | null;
  /** from the held run: dashed and thinner */
  held?: boolean;
}

export interface Cursors {
  a?: number;
  b?: number;
}

interface Props {
  x: number[];
  series: PlotSeries[];
  xLog: boolean;
  xUnit: string;
  yUnits: [string, string?];
  cursors: Cursors;
  onCursor(which: "a" | "b", x: number): void;
  sync?: string;
  title?: string;
  /** playback position on the x axis: a solid line */
  marker?: number | null;
  /** a logarithmic left axis, for a density that covers decades */
  yLog?: boolean;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";

/** Axis width for its labels (about 6.3 px a character), so a longer one isn't cut off. */
const labelRoom = (_u: uPlot, labels: string[] | null) => Math.max(62, Math.ceil(Math.max(0, ...(labels ?? []).map((l) => l?.length ?? 0)) * 6.3) + 16);

const bandsOn = (series: PlotSeries[], axis: 0 | 1) => series.filter((s) => s.band && s.axis === axis);

/** uPlot's own range for the data, stretched to hold the bands too. */
const withBands =
  (series: { current: PlotSeries[] }, axis: 0 | 1, log: boolean): uPlot.Scale.Range =>
  (u, min, max) => {
    let [lo, hi] = [min, max];
    const [x0, x1] = [u.scales.x.min ?? -Infinity, u.scales.x.max ?? Infinity];
    const xs = u.data[0];
    for (const s of bandsOn(series.current, axis))
      for (let k = 0; k < xs.length; k++) {
        if (xs[k] < x0 || xs[k] > x1) continue;
        if (s.band!.lo[k] < lo) lo = s.band!.lo[k];
        if (s.band!.hi[k] > hi) hi = s.band!.hi[k];
      }
    return log ? uPlot.rangeLog(lo, hi, 10, true) : uPlot.rangeNum(lo, hi, 0.1, true);
  };

function drawBands(u: uPlot, series: PlotSeries[], css: (name: string) => string) {
  const xs = u.data[0];
  const { ctx } = u;
  ctx.save();
  ctx.beginPath();
  ctx.rect(u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height);
  ctx.clip();
  series.forEach((s, i) => {
    if (!s.band || !xs.length) return;
    const scale = u.series[i + 1]?.scale;
    if (!scale) return;
    ctx.beginPath();
    for (let k = 0; k < xs.length; k++) ctx.lineTo(u.valToPos(xs[k], "x", true), u.valToPos(s.band.hi[k], scale, true));
    for (let k = xs.length - 1; k >= 0; k--) ctx.lineTo(u.valToPos(xs[k], "x", true), u.valToPos(s.band.lo[k], scale, true));
    ctx.closePath();
    ctx.fillStyle = s.color || css("--accent");
    ctx.globalAlpha = 0.2;
    ctx.fill();
  });
  ctx.restore();
}

/** A logarithmic axis has no place for zero, nor a held run for points it didn't reach: leave a gap there. */
const onAxis = (ys: number[], log: boolean) => (log ? ys.map((y) => (y > 0 ? y : null)) : ys.some(Number.isNaN) ? ys.map((y) => (Number.isNaN(y) ? null : y)) : ys);

export function Plot({ x, series, xLog, xUnit, yUnits, cursors, onCursor, sync = "oc", title, marker = null, yLog = false }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const cur = useRef(cursors);
  const onCur = useRef(onCursor);
  const mark = useRef(marker);
  const all = useRef(series);
  all.current = series;
  const xs = useRef(x);
  xs.current = x;
  cur.current = cursors;
  onCur.current = onCursor;
  mark.current = marker;

  const theme = useStore((s) => s.theme);
  const banded = series.some((s) => s.band);
  const structure = JSON.stringify([series.map((s) => [s.key, s.label, s.color, s.axis, s.unit, s.held]), xLog, xUnit, yUnits, title, theme, yLog, banded]);

  useEffect(() => {
    const host = el.current!;
    const grid = css("--plot-grid");
    const text = css("--muted");
    const axisBase = { stroke: text, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid, width: 1 }, font: "11px Inter, system-ui, sans-serif", space: 24 };
    const twoAxes = series.some((s) => s.axis === 1) && series.some((s) => s.axis === 0);
    const onlyRight = series.length > 0 && series.every((s) => s.axis === 1);
    const opts: uPlot.Options = {
      width: host.clientWidth || 400,
      height: host.clientHeight || 200,
      title,
      legend: { show: true, live: true },
      cursor: { sync: { key: sync }, drag: { x: true, y: false, setScale: true }, points: { size: 6 } },
      scales: {
        x: { time: false, distr: xLog ? 3 : 1 },
        V: { auto: true, ...(yLog ? { distr: 3 as const } : {}), ...(banded ? { range: withBands(all, 0, yLog) } : {}) },
        A: { auto: true, ...(banded ? { range: withBands(all, 1, false) } : {}) },
      },
      axes: [
        {
          ...axisBase,
          space: 60,
          // on log axes only label decades (1, 10, 100...) to avoid clutter
          values: (_u, vals) => (xLog ? vals.map((v) => (v == null || Math.abs(Math.log10(Math.abs(v)) % 1) > 1e-6 ? "" : eng(v, xUnit, 3))) : tickLabels(vals, xUnit)),
          size: 30,
        },
        {
          ...axisBase,
          scale: onlyRight ? "A" : "V",
          values: (_u, vals) => (yLog ? logLabels(vals, yUnits[0]) : tickLabels(vals, onlyRight ? (yUnits[1] ?? "") : yUnits[0])),
          size: labelRoom,
        },
        ...(twoAxes
          ? [
              {
                ...axisBase,
                scale: "A",
                side: 1 as const,
                grid: { show: false },
                values: (_u: uPlot, vals: number[]) => tickLabels(vals, yUnits[1] ?? ""),
                size: labelRoom,
              },
            ]
          : []),
      ],
      series: [
        { label: xUnit === "s" ? "time" : xUnit === "Hz" ? "freq" : "sweep", value: (_u, v) => (v == null ? "—" : eng(v, xUnit, 4)) },
        ...series.map((s) => ({
          label: s.label,
          stroke: s.color,
          width: s.held ? 1.25 : 1.75,
          // currents dashed, so a V and an A trace of similar colour still read apart
          ...(s.held ? { dash: [2, 3] } : s.unit === "A" ? { dash: [6, 3] } : {}),
          scale: s.axis === 1 ? "A" : "V",
          value: (_u: uPlot, v: number | null) => (v == null ? "—" : eng(v, s.unit, 4)),
          points: { show: false },
        })),
      ],
      hooks: {
        drawAxes: [(u) => drawBands(u, all.current, css)],
        draw: [
          (u) => {
            const ctx = u.ctx;
            const { top, height } = u.bbox;
            if (mark.current != null) {
              const px = u.valToPos(mark.current, "x", true);
              if (px >= u.bbox.left && px <= u.bbox.left + u.bbox.width) {
                ctx.save();
                ctx.strokeStyle = css("--accent");
                ctx.lineWidth = 2 * devicePixelRatio;
                ctx.beginPath();
                ctx.moveTo(px, top);
                ctx.lineTo(px, top + height);
                ctx.stroke();
                ctx.restore();
              }
            }
            for (const [k, colr] of [
              ["a", "#f59e0b"],
              ["b", "#8b5cf6"],
            ] as const) {
              const v = cur.current[k];
              if (v == null) continue;
              const px = u.valToPos(v, "x", true);
              if (px < u.bbox.left || px > u.bbox.left + u.bbox.width) continue;
              ctx.save();
              ctx.strokeStyle = colr;
              ctx.lineWidth = 1.5 * devicePixelRatio;
              ctx.setLineDash([5 * devicePixelRatio, 4 * devicePixelRatio]);
              ctx.beginPath();
              ctx.moveTo(px, top);
              ctx.lineTo(px, top + height);
              ctx.stroke();
              ctx.fillStyle = colr;
              ctx.font = `${11 * devicePixelRatio}px Inter, sans-serif`;
              ctx.fillText(k.toUpperCase(), px + 4 * devicePixelRatio, top + 12 * devicePixelRatio);
              // the value the cursor table reads, as a dot on each trace
              ctx.setLineDash([]);
              for (let si = 1; si < u.series.length; si++) {
                const ys = u.data[si] as number[];
                const sc = u.series[si].scale!;
                const y = interp(u.data[0] as number[], ys, v);
                if (!Number.isFinite(y)) continue;
                const py = u.valToPos(y, sc, true);
                if (py < top || py > top + height) continue;
                ctx.beginPath();
                ctx.arc(px, py, 3.5 * devicePixelRatio, 0, 2 * Math.PI);
                ctx.fillStyle = series[si - 1]?.color ?? colr;
                ctx.fill();
                ctx.lineWidth = 1.5 * devicePixelRatio;
                ctx.strokeStyle = colr;
                ctx.stroke();
              }
              ctx.restore();
            }
          },
        ],
      },
    };
    const data: uPlot.AlignedData = [x, ...series.map((s) => onAxis(s.values, yLog))];
    const u = new uPlot(opts, data, host);
    plot.current = u;

    let down: { x: number; y: number } | null = null;
    const md = (e: MouseEvent) => (down = { x: e.clientX, y: e.clientY });
    const click = (e: MouseEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 3) return;
      const left = e.clientX - u.over.getBoundingClientRect().left;
      if (left < 0 || left > u.over.clientWidth) return;
      onCur.current(e.shiftKey || e.altKey ? "b" : "a", u.posToVal(left, "x"));
    };
    u.over.addEventListener("mousedown", md);
    u.over.addEventListener("click", click);
    // ← → step cursor A one sample (Shift: cursor B); click the plot first to give it the keys
    const key = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const which = e.shiftKey ? "b" : "a";
      const xv = xs.current;
      if (!xv.length) return;
      const c = cur.current[which];
      let i: number;
      if (c == null) i = e.key === "ArrowLeft" ? xv.length - 1 : 0;
      else {
        // the sample at (or next past) the cursor, then one step
        let k = xv.findIndex((v) => v >= c);
        if (k < 0) k = xv.length - 1;
        const onSample = Math.abs(xv[k] - c) <= 1e-12 * Math.max(1, Math.abs(c));
        i = e.key === "ArrowRight" ? (onSample ? k + 1 : k) : k - 1;
      }
      i = Math.max(0, Math.min(xv.length - 1, i));
      e.preventDefault();
      onCur.current(which, xv[i]);
    };
    host.addEventListener("keydown", key);

    // fit the chart (plus its title and legend) inside the host element
    const fit = () => {
      if (!host.clientWidth || !host.clientHeight) return;
      const extra = (u.root.querySelector(".u-legend") as HTMLElement | null)?.offsetHeight ?? 0;
      const titleH = (u.root.querySelector(".u-title") as HTMLElement | null)?.offsetHeight ?? 0;
      u.setSize({ width: host.clientWidth - 16, height: Math.max(70, host.clientHeight - extra - titleH - 4) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    return () => {
      host.removeEventListener("keydown", key);
      ro.disconnect();
      u.destroy();
      plot.current = null;
    };
    // structure changes rebuild the chart; data changes are applied below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure, sync]);

  // push new data (same structure) without rebuilding the chart
  const lastData = useRef<unknown[]>([]);
  useEffect(() => {
    const arr = [x, ...series.map((s) => s.values), ...series.map((s) => s.band)];
    const prev = lastData.current;
    if (arr.length === prev.length && arr.every((a, i) => a === prev[i])) return;
    lastData.current = arr;
    plot.current?.setData([x, ...series.map((s) => onAxis(s.values, yLog))] as uPlot.AlignedData, true);
  });

  useEffect(() => {
    plot.current?.redraw(false);
  }, [cursors.a, cursors.b, marker]);

  return <div ref={el} className="plot" tabIndex={0} aria-label={`${title ?? "Plot"}: click to place cursor A, arrow keys step it`} />;
}

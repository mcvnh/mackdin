/** The scope of a running simulation: the chosen signals over the last seconds, scrolling as they are made. */
import { useEffect, useMemo, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { useStore } from "../store/store";
import { eng } from "../model/units";
import { isInternal, vectorLabels } from "../sim/runner";
import { currentRun, HISTORY, setPaused, useRunning } from "../sim/running";
import { waveforms } from "../sim/liveView";
import { tickLabels } from "./data";

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";

/** Widths of the screen, in real seconds. */
const WIDTHS = [2, 5, HISTORY];

/** A line that only shows the solver's noise around a steady value is drawn flat, not blown up into a signal. */
export function axisRange(_u: unknown, min: number | null, max: number | null): [number, number] {
  if (min === null || max === null || !Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const size = Math.max(Math.abs(min), Math.abs(max));
  if (max - min > Math.max(1e-10, 1e-4 * size)) return uPlot.rangeNum(min, max, 0.1, true) as [number, number];
  const mid = size < 1e-10 ? 0 : (min + max) / 2;
  const half = mid ? Math.abs(mid) * 0.1 : 1;
  return [mid - half, mid + half];
}

export function LiveScope() {
  const nl = useRunning((s) => s.nl);
  const rate = useRunning((s) => s.rate);
  const phase = useRunning((s) => s.phase);
  const traces = useStore((s) => s.traces);
  const circuit = useStore((s) => s.circuit);
  const theme = useStore((s) => s.theme);
  const set = useStore((s) => s.set);
  const [width, setWidth] = useState(5);
  const labels = useMemo(() => vectorLabels(nl, circuit), [nl, circuit]);
  // what there is to show: every net and part current that has a name, whatever a part keeps to itself aside
  // The probes come first, then the voltages
  const probed = new Set(nl?.probes.map((p) => p.vector));
  const rank = (n: string) => (probed.has(n) ? 0 : /^v\(/.test(n) ? 1 : 2);
  const names = Object.keys(traces)
    .filter((n) => labels[n] && (!isInternal(n) || /^[IPω]/.test(labels[n])))
    .sort((a, b) => rank(a) - rank(b) || labels[a].localeCompare(labels[b], "en", { numeric: true }));
  const shown = names.filter((n) => traces[n].visible);
  const key = JSON.stringify([shown.map((n) => [n, traces[n].color, labels[n]]), theme]);

  const host = useRef<HTMLDivElement>(null);
  const span = useRef(width * rate);
  span.current = width * rate;

  useEffect(() => {
    const el = host.current!;
    const list = (JSON.parse(key) as [[string, string, string][], string])[0];
    const unit = (n: string, label: string) => (/^i\(/.test(n) ? "A" : label.startsWith("P(") ? "W" : label.startsWith("ω") ? "rad/s" : "V");
    const units = list.map(([n, , l]) => unit(n, l));
    const first = units[0] ?? "V";
    // one axis on the left; whatever is in another unit goes on the right
    const second = units.find((u) => u !== first);
    const line = { stroke: css("--muted"), grid: { stroke: css("--plot-grid"), width: 1 }, ticks: { stroke: css("--plot-grid"), width: 1 }, font: "11px Inter, system-ui, sans-serif", space: 24 };
    const room = (_u: uPlot, l: string[] | null) => Math.max(62, Math.ceil(Math.max(0, ...(l ?? []).map((x) => x?.length ?? 0)) * 6.3) + 16);
    const plot = new uPlot(
      {
        width: el.clientWidth || 400,
        height: el.clientHeight || 200,
        legend: { show: false },
        cursor: { drag: { x: false, y: false }, points: { size: 6 } },
        scales: { x: { time: false }, L: { auto: true, range: axisRange }, R: { auto: true, range: axisRange } },
        axes: [
          { ...line, space: 70, size: 30, values: (_u, v) => tickLabels(v, "s") },
          { ...line, scale: "L", size: room, values: (_u, v) => tickLabels(v, first) },
          ...(second ? [{ ...line, scale: "R", side: 1 as const, grid: { show: false }, size: room, values: (_u: uPlot, v: number[]) => tickLabels(v, second) }] : []),
        ],
        series: [{}, ...list.map(([, color, label], i) => ({ label, stroke: color, width: 1.75, scale: units[i] === first ? "L" : "R", points: { show: false }, ...(units[i] === "A" ? { dash: [6, 3] } : {}) }))],
      },
      [[], ...list.map(() => [])] as uPlot.AlignedData,
      el,
    );
    const vectors = list.map(([n]) => n);
    let drawn: unknown = null;
    let wide = 0;
    const draw = () => {
      const run = currentRun();
      const { t, op } = useRunning.getState();
      // each time the schematic gets new values
      if (!run || (op === drawn && wide === span.current)) return;
      drawn = op;
      wide = span.current;
      // it fills from the left first, then scrolls
      const from = Math.max(0, t - span.current);
      const data = waveforms(run, vectors, from, t, Math.max(200, Math.round(el.clientWidth)));
      plot.batch(() => {
        plot.setData(data as uPlot.AlignedData, false);
        plot.setScale("x", { min: from, max: from + span.current });
      });
    };
    const stop = useRunning.subscribe(draw);
    const size = new ResizeObserver(() => plot.setSize({ width: el.clientWidth || 400, height: el.clientHeight || 200 }));
    size.observe(el);
    draw();
    return () => {
      stop();
      size.disconnect();
      plot.destroy();
    };
  }, [key]);

  // a change of width shows at once while paused too
  useEffect(() => {
    if (phase === "paused") useRunning.setState({});
  }, [width, phase]);

  return (
    <div className="scope" data-testid="scope">
      <div className="scope-bar">
        <div className="seg small" role="radiogroup" aria-label="Time shown">
          {WIDTHS.map((w) => (
            <button key={w} role="radio" aria-checked={w === width} className={w === width ? "on" : ""} onClick={() => setWidth(w)}>
              {eng(w * rate, "s", 3)}
            </button>
          ))}
        </div>
        {phase === "running" && (
          <button className="btn small" onClick={() => setPaused(true)}>
            Hold
          </button>
        )}
        {phase === "paused" && (
          <button className="btn small" onClick={() => setPaused(false)}>
            Go on
          </button>
        )}
        <div className="scope-signals" role="group" aria-label="Signals">
          {names.map((n) => (
            <button
              key={n}
              className={`scope-signal${traces[n].visible ? " on" : ""}`}
              aria-pressed={traces[n].visible}
              onClick={() => set({ traces: { ...traces, [n]: { ...traces[n], visible: !traces[n].visible } } })}
            >
              <i style={{ background: traces[n].visible ? traces[n].color : undefined }} />
              {labels[n]}
            </button>
          ))}
        </div>
      </div>
      <div className="scope-plot" ref={host} role="img" aria-label={`Waveforms of ${shown.map((n) => labels[n]).join(", ") || "no signals"}`} />
      {!shown.length && <p className="scope-none muted">Pick a signal above, or put a voltage probe on a net.</p>}
    </div>
  );
}

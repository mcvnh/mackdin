/** The controls of a running simulation: on the schematic, so they are there on a phone and in an embed too. */
import { useStore } from "../store/store";
import { eng } from "../model/units";
import { autoRate } from "../sim/liveDeck";
import { restart, setPaused, setSpeed, useRunning } from "../sim/running";

const SPEEDS = [0.01, 0.1, 0.25, 0.5, 1, 2, 5, 10];

const perSecond = (rate: number) => `${eng(rate, "s", 3)}/s`;

export function RunControls() {
  const phase = useRunning((s) => s.phase);
  const speed = useRunning((s) => s.speed);
  const rate = useRunning((s) => s.rate);
  // text for a clock that is read, not watched: three digits, ten times a second at most
  const clock = useRunning((s) => eng(s.t, "s", 3));
  // the speed reached, when it is well short of the one asked for
  const slow = useRunning((s) => (s.phase === "running" && s.actual > 0 && s.actual < 0.8 * s.rate ? perSecond(Number(s.actual.toPrecision(2))) : null));
  const circuit = useStore((s) => s.circuit);
  const viewOnly = useStore((s) => s.lesson);
  const set = useStore((s) => s.set);
  if (viewOnly) return null;
  const auto = autoRate(circuit);
  const paused = phase === "paused";
  /** the choice that is real time, when one of them is */
  const real = SPEEDS.find((m) => Math.abs(auto * m - 1) < 1e-9);
  const what = phase === "loading" ? "Starting…" : phase === "waiting" ? "Waiting for a complete circuit" : phase === "error" ? "Stopped by an error" : `t = ${clock}`;
  return (
    <div className="view-badge running" role="group" aria-label="Running simulation">
      <button className="run-btn" disabled={phase !== "running" && !paused} title={paused ? "Go on" : "Pause"} aria-label={paused ? "Go on" : "Pause"} onClick={() => setPaused(!paused)}>
        {paused ? "▶" : "❚❚"}
      </button>
      <button className="run-btn restart" title="Start again from time 0" aria-label="Restart" onClick={restart}>
        ⟲
      </button>
      <span className="run-clock" data-testid="run-clock">
        {what}
      </span>
      <select
        className="run-speed"
        aria-label="Speed"
        title="Simulated time per second"
        value={speed === "real" && real !== undefined ? String(real) : String(speed)}
        onChange={(e) => setSpeed(e.target.value === "real" ? "real" : Number(e.target.value))}
      >
        {SPEEDS.map((m) => (
          <option key={m} value={m}>
            {perSecond(auto * m)}
          </option>
        ))}
        {real === undefined && <option value="real">Real time</option>}
      </select>
      {slow && (
        <span className="run-slow" title={`This circuit takes longer to simulate: it runs at ${slow} instead of ${perSecond(rate)}. Its results are as accurate as ever.`}>
          runs at {slow}
        </span>
      )}
      <button className="link" title="Show the DC operating point again" onClick={() => set({ liveMode: "steady" })}>
        Steady
      </button>
    </div>
  );
}

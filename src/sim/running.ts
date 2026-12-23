/**
 * Running mode: keeps a simulation (liveRun.ts) a little ahead of the time shown, moves that time on with
 * the clock, and publishes what the schematic and the scope draw. It has a store of its own: its values
 * change many times a second, and the editor's store has readers that needn't notice.
 */
import { create } from "zustand";
import { useStore, type LiveOp } from "../store/store";
import type { NetlistResult } from "../model/netlist";
import { tripMessage, type Trip } from "../model/fuse";
import { meterReadings, type MeterReading } from "../model/measure";
import type { Overload } from "../model/power";
import { eng, parseSpice } from "../model/units";
import { autoRate, sourcePeriods, stepFor } from "./liveDeck";
import { runningOn } from "./liveMode";
import { LiveRun, NotReady } from "./liveRun";
import { LiveEngineLost } from "./liveSession";
import { WorkerEngine } from "./liveClient";
import { asResult, liveValues } from "./liveView";
import { updateTraces } from "./runner";
import { setupState, wiringHint } from "./simState";
import { tranOverloads, tranStats, type TranStats } from "./tranStats";

export type RunPhase = "off" | "loading" | "running" | "paused" | "waiting" | "error";

/** Times the starting speed, or real time. */
export type Speed = number | "real";

export interface RunningState {
  phase: RunPhase;
  /** the moment shown (s of simulated time) */
  t: number;
  speed: Speed;
  /** simulated seconds per real second asked for, and what the computer manages */
  rate: number;
  actual: number;
  /** what the schematic draws, many times a second */
  op: LiveOp | null;
  /** steadier values for text: averages over a quarter of a second, renewed as often */
  calm: LiveOp | null;
  /** the voltage that gives a wire its full colour */
  vmax: number;
  nl: NetlistResult | null;
  /** meters, part statistics and parts over their rating, measured over the last stretch */
  readings: Map<string, MeterReading>;
  stats: TranStats | null;
  over: Map<string, Overload>;
  /** a stretch only got through with looser tolerances */
  loosened: boolean;
  /** the results panel shows the scope; false while it shows an analysis the user ran meanwhile */
  scope: boolean;
}

const OFF: RunningState = { phase: "off", t: 0, speed: 1, rate: 1, actual: 0, op: null, calm: null, vmax: 1, nl: null, readings: new Map(), stats: null, over: new Map(), loosened: false, scope: true };

export const useRunning = create<RunningState>(() => OFF);

/** Real seconds the scope can look back. */
export const HISTORY = 10;

/** Real seconds between frames, texts and measurements. */
const FRAME = 1 / 30;
const CALM = 0.25;
const MEASURE = 0.5;

let engine: WorkerEngine | null = null;
let run: LiveRun | null = null;
let job: "start" | "edit" | null = null;
let busy = false;
/** real seconds one slice stands for: shorter for a circuit that is slow to simulate, so the picture keeps moving */
let slice = 0.1;
/** engines lost since a stretch last went well */
let lost = 0;
/** when the circuit running now started, or was last edited (simulated time) */
let since = 0;
let raf = 0;
const last = { tick: 0, frame: 0, calm: 0, measure: 0 };

/** The samples behind the picture, for the scope. */
export const currentRun = () => run;

const now = () => performance.now() / 1000;
const wantedRate = (speed: Speed) => (speed === "real" ? 1 : autoRate(useStore.getState().circuit) * speed);
const still = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The editor's circuit changed, or the mode did. Called by the store subscription (runner.ts). */
export function followStore(changed: { mode: boolean; opened: boolean; circuit: boolean }) {
  const on = runningOn(useStore.getState());
  if (!on) return stop();
  if (changed.mode || changed.opened || useRunning.getState().phase === "off") return begin();
  if (changed.circuit) scheduleEdit();
}

let editTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleEdit() {
  clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    // a restart that is still to come takes the edited circuit anyway
    job ??= "edit";
    void pump();
  }, 60);
}

/** Start (again) at time 0, from the operating point. */
export function begin() {
  clearTimeout(editTimer);
  const { speed } = useRunning.getState();
  useRunning.setState({ ...OFF, speed, phase: "loading", rate: wantedRate(speed) });
  useStore.setState({ liveOp: null, playT: null, playing: false });
  engine ??= new WorkerEngine();
  lost = 0;
  slice = 0.1;
  job = "start";
  if (!raf) raf = requestAnimationFrame(tick);
  void pump();
}

function stop() {
  clearTimeout(editTimer);
  if (useRunning.getState().phase === "off") return;
  cancelAnimationFrame(raf);
  raf = 0;
  job = null;
  run = null;
  const old = engine;
  engine = null;
  useRunning.setState({ ...OFF, speed: useRunning.getState().speed });
  old?.stop();
}

export function setPaused(paused: boolean) {
  const { phase } = useRunning.getState();
  if (paused && phase === "running") useRunning.setState({ phase: "paused", actual: 0 });
  if (!paused && phase === "paused") {
    useRunning.setState({ phase: "running", scope: true });
    last.tick = now();
    void pump();
  }
}

export function setSpeed(speed: Speed) {
  useRunning.setState({ speed });
  if (useRunning.getState().phase === "off") return;
  // another speed needs another time step: carry on from here with it
  job ??= "edit";
  void pump();
}

/** Do the pending start or edit, then simulate until there is enough in hand. One at a time. */
async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (engine) {
      const mine = engine;
      try {
        if (job) await apply(mine);
        else {
          const { phase, t, rate } = useRunning.getState();
          if (phase !== "running" || !run || run.end - t > Math.max(0.25, 2 * slice) * rate) return;
          const t0 = now();
          await run.extend(slice * rate);
          if (engine !== mine) continue;
          pace(now() - t0, run.fixed);
          lost = 0;
          if (run.loosened !== useRunning.getState().loosened) useRunning.setState({ loosened: run.loosened });
        }
      } catch (e) {
        if (engine !== mine) continue;
        if (!failed(e)) return;
      }
    }
  } finally {
    busy = false;
  }
}

/**
 * Choose the next slice so it takes about a tenth of a second or less to simulate, besides what every slice
 * costs: a shorter one doesn't save that, so where it is high the slices must be longer, not shorter.
 */
function pace(took: number, fixed: number) {
  const work = Math.max(0, took - fixed);
  const goal = Math.max(0.1, fixed);
  if (work > 1.2 * goal) slice = Math.max(0.004, slice * Math.max(0.3, goal / work));
  else if (work < 0.5 * goal) slice = Math.min(Math.max(0.1, 3 * fixed), slice * 1.4);
}

async function apply(mine: WorkerEngine) {
  const what = job;
  job = null;
  const st = useStore.getState();
  const view = useRunning.getState();
  const rate = wantedRate(view.speed);
  const step = stepFor(st.circuit, rate);
  // a first look soon, so a click on a switch shows at once
  const first = Math.min(slice, Math.max(0.05, 2 * (run?.fixed ?? 0))) * rate;
  if (what === "start" || !run) {
    const fresh = new LiveRun(mine);
    await fresh.start(st.circuit, step, first);
    if (engine !== mine || job === "start") return;
    run = fresh;
    useRunning.setState({ t: 0 });
    last.tick = now();
  } else {
    if (view.phase !== "error" && rate === view.rate && !run.differs(st.circuit)) {
      run.redraw(st.circuit);
      useRunning.setState({ nl: run.netlist, ...(view.phase === "waiting" ? { phase: "running" as const } : {}) });
      if (view.phase === "waiting") useStore.setState({ simError: null, simHint: null, status: "idle" });
      last.frame = 0;
      publish(now());
      return;
    }
    await run.edit(st.circuit, step, view.t, first);
    if (engine !== mine || job === "start") return;
  }
  // show the circuit as it is now, not the last moment of the old one
  const c = run.chunks.at(-1)!;
  since = c.t[0];
  const phase = useRunning.getState().phase;
  useRunning.setState({ t: Math.max(useRunning.getState().t, c.t[0]), rate, phase: phase === "paused" ? "paused" : "running", nl: run.netlist, readings: new Map(), stats: null, over: new Map(), loosened: run.loosened });
  useStore.setState({ simError: null, simHint: null, status: "idle", engineReady: true });
  const r = asResult(run, c.t[0], c.t[c.t.length - 1]);
  if (r) updateTraces(r, run.netlist, st.circuit);
  last.frame = last.calm = last.measure = 0;
  publish(now());
}

/** What to do about an error; true to carry on. */
function failed(e: unknown): boolean {
  if (e instanceof NotReady) {
    // still being drawn: keep the state, and go on from it when the circuit is whole again
    useRunning.setState({ phase: "waiting", actual: 0 });
    useStore.setState(setupState(e.errors));
    return !!job;
  }
  if (e instanceof LiveEngineLost && lost++ < 1) {
    job ??= run ? "edit" : "start";
    return true;
  }
  const nl = useRunning.getState().nl;
  const why = e instanceof LiveEngineLost ? "The simulator got stuck on this circuit and had to be stopped. Change the circuit, or restart the simulation." : (e as Error).message;
  useRunning.setState({ phase: "error", actual: 0 });
  useStore.setState(wiringHint(nl) ?? { status: "error", simError: why, simHint: null });
  return !!job;
}

function tick() {
  raf = requestAnimationFrame(tick);
  const t1 = now();
  const dt = Math.min(0.25, t1 - last.tick);
  last.tick = t1;
  const { phase, t, rate, actual } = useRunning.getState();
  if (phase !== "running" || !run) return;
  const ahead = run.end - t;
  // with little in hand, slow down rather than run into the end and stutter
  const by = Math.min(rate * dt, Math.max(0, ahead) * Math.min(1, dt / 0.15));
  // smoothed over about a second
  const from = actual || rate;
  const speed = from + ((by / dt || 0) - from) * Math.min(1, dt);
  useRunning.setState({ t: t + by, actual: speed });
  if (t1 - last.frame >= (still() ? CALM : FRAME)) publish(t1);
  if (ahead - by < Math.max(0.25, 2 * slice) * rate) void pump();
}

const isLatch = { fuse: "intact", breaker: "on", rcd: "on" } as Record<string, string>;

/** Work out and publish what is due: a frame, and now and then the texts and the measurements. */
function publish(t1: number) {
  if (!run) return;
  const { t, rate, vmax } = useRunning.getState();
  const next: Partial<RunningState> = {};
  const span = Math.min(0.1, Math.max(FRAME, t1 - last.frame)) * rate;
  last.frame = t1;
  const op = liveValues(run, Math.max(since, t - span), t);
  if (!op) return;
  next.op = op;
  if (t1 - last.calm >= CALM) {
    last.calm = t1;
    next.calm = liveValues(run, Math.max(since, t - CALM * rate), t, false);
    let most = 1e-9;
    for (const v of Object.values(op.nodeV)) most = Math.max(most, Math.abs(v));
    // rises at once and falls over a few seconds, so the colours don't pulse with the wave
    next.vmax = Math.max(most, vmax === OFF.vmax ? 0 : vmax * 0.93);
    run.trim(t - (HISTORY + 1) * rate);
  }
  const period = Math.max(0, ...sourcePeriods(op.circuit!).filter((T) => T < HISTORY * rate));
  if (t1 - last.measure >= MEASURE && t - since >= Math.max(period, rate * 0.5)) {
    last.measure = t1;
    Object.assign(next, measure(Math.max(since, t - Math.max(rate, 2 * period)), t));
  }
  useRunning.setState(next);
  trip(op, t);
}

/** Meters, and what each part goes through, over the last stretch. */
function measure(t0: number, t: number): Partial<RunningState> {
  const at = run!.find(t);
  const r = at && asResult(run!, t0, t);
  if (!at || !r) return {};
  const { nl, circuit } = at.c;
  const s = tranStats(r, nl, circuit);
  const stats = s && { ...s, basis: "running" as const };
  return { readings: meterReadings({ kind: "tran", r, nl, circuit, t, running: true }), stats, over: tranOverloads(circuit, stats) };
}

/** A fuse, breaker or RCD whose latch has gone over opens on the board too. */
function trip(op: LiveOp, t: number) {
  const st = useStore.getState();
  if (st.gestureBase || !run) return;
  const { nl, rate } = useRunning.getState();
  const gone: Trip[] = [];
  for (const p of st.circuit.parts) {
    if (!(p.type in isLatch) || p.params.state !== isLatch[p.type]) continue;
    const el = nl?.spiceNames.get(p.id)?.toLowerCase();
    // the part as it was simulated: one just replaced isn't running yet
    if (!el || op.circuit?.parts.find((q) => q.id === p.id)?.params.state !== p.params.state || !((op.nodeV[`${el}_tr`] ?? 0) >= 0.5)) continue;
    const rating = parseSpice(p.type === "rcd" ? p.params.idn : p.params.rating);
    gone.push({ id: p.id, name: p.name, current: peak(nl!.currents.get(p.id) ?? "", t - rate, t), limit: rating, rating, state: p.type === "fuse" ? "blown" : "tripped", rcd: p.type === "rcd" });
  }
  if (!gone.length) return;
  st.operate((d) => {
    for (const p of d.parts) {
      const g = gone.find((x) => x.id === p.id);
      if (g) p.params.state = g.state;
    }
  });
  st.showToast(gone.map((g) => tripMessage(g, eng)).join(" · "));
}

/** Largest magnitude of a vector between two moments. */
function peak(name: string, t0: number, t1: number): number {
  let m = 0;
  for (const c of run!.chunks) {
    const d = c.data[c.index.get(name) ?? -1];
    if (!d || c.t[c.t.length - 1] < t0) continue;
    for (let k = 0; k < d.length && c.t[k] <= t1; k++) if (c.t[k] >= t0) m = Math.max(m, Math.abs(d[k]));
  }
  return m;
}

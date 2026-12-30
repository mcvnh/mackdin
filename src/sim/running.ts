/**
 * Running mode: keeps a simulation (liveRun.ts) a little ahead of the time shown, moves that time on with
 * the clock, and publishes what the schematic and the scope draw. It has a store of its own: its values
 * change many times a second, and the editor's store has readers that needn't notice.
 */
import { boardWarnings } from "../parts/esp32";
import { extractNets } from "../model/nets";
import { create } from "zustand";
import { BoardClient, Stopped } from "../board/client";
import type { HostEvent } from "../board/host";
import { clearLines, errorLine, programIn, programWorks, say, useProgram, useRecording, usePixels, useScreens } from "../board/program";
import { boardOf, codeSize, MAX_CODE } from "../parts/esp32";
import { useStore, type LiveOp } from "../store/store";
import type { NetlistResult } from "../model/netlist";
import { tripMessage, type Trip } from "../model/fuse";
import { meterReadings, type MeterReading } from "../model/measure";
import type { Overload } from "../model/power";
import { defaultAnalysis } from "../model/types";
import { eng, parseSpice } from "../model/units";
import { autoRate, sourcePeriods, stepFor } from "./liveDeck";
import { runningOn } from "./liveMode";
import { LiveRun, NotReady } from "./liveRun";
import { LiveEngineLost } from "./liveSession";
import { WorkerEngine } from "./liveClient";
import { asResult, liveValues } from "./liveView";
import { keepResult, runSignature, updateTraces } from "./runner";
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
/** instead of the engine, when the circuit has a board with a program: the simulation is then in its hands */
let board: BoardClient | null = null;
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
    if (useRecording.getState()) return giveUp("The circuit changed, so the recording was given up.");
    if (board) return editBoard();
    // a restart that is still to come takes the edited circuit anyway
    job ??= "edit";
    void pump();
  }, 60);
}

/** Start (again) at time 0, from the operating point. A program on the board stops. */
export function begin() {
  clearTimeout(editTimer);
  closeBoard();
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

/** The Restart button: a program that is there runs again, from its start too. */
export function restart() {
  const { phase, code } = useProgram.getState();
  if (programIn(phase) && code !== null) startBoard(code);
  else begin();
}

function stop() {
  clearTimeout(editTimer);
  closeBoard();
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
  if (phase === "running" || phase === "paused") board?.pause(paused);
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
  if (board) return editBoard();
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
  taken(rate);
}

/** The simulation is of the circuit on the board now: show that, not the last moment of the old one. */
function taken(rate: number) {
  if (!run) return;
  const c = run.chunks.at(-1)!;
  since = c.t[0];
  const phase = useRunning.getState().phase;
  useRunning.setState({ t: Math.max(useRunning.getState().t, c.t[0]), rate, phase: phase === "paused" ? "paused" : "running", nl: run.netlist, readings: new Map(), stats: null, over: new Map(), loosened: run.loosened });
  useStore.setState({ simError: null, simHint: null, status: "idle", engineReady: true });
  const r = asResult(run, c.t[0], c.t[c.t.length - 1]);
  if (r) updateTraces(r, run.netlist, c.circuit);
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
  if (board) {
    // the program has already seen what is in hand, so stay close behind it, or jump after a long gap
    const by = ahead > rate ? ahead : Math.max(0, Math.min(ahead, rate * dt + (ahead - rate * (dt + BOARD_LAG)) * Math.min(1, dt / 0.1)));
    const from = actual || rate;
    useRunning.setState({ t: t + by, actual: from + ((by / dt || 0) - from) * Math.min(1, dt) });
    if (t1 - last.frame >= (still() ? CALM : FRAME)) publish(t1);
    return;
  }
  // with little in hand, slow down rather than run into the end and stutter
  const by = Math.min(rate * dt, Math.max(0, ahead) * Math.min(1, dt / 0.15));
  // smoothed over about a second
  const from = actual || rate;
  const speed = from + ((by / dt || 0) - from) * Math.min(1, dt);
  useRunning.setState({ t: t + by, actual: speed });
  if (t1 - last.frame >= (still() ? CALM : FRAME)) publish(t1);
  if (ahead - by < Math.max(0.25, 2 * slice) * rate) void pump();
}

// ---------- a program on the board (src/board/) ----------

/** Real seconds the picture stays behind the simulation, so that it moves evenly. */
const BOARD_LAG = 0.03;

/** The code to run, or null when it can't. */
function codeToRun(): string | null {
  const st = useStore.getState();
  const part = boardOf(st.circuit);
  if (!part) return null;
  const code = part.params.code ?? "";
  const no = st.lesson ? "Leave the lesson to run code." : codeSize(code) > MAX_CODE ? `The code is too long: ${MAX_CODE / 1024} KB at most.` : null;
  if (no) st.showToast(no);
  return no ? null : code;
}

/** Run the code of the circuit's board, from time 0. Turns the running simulation on if it is off. */
export function runCode() {
  const st = useStore.getState();
  const code = codeToRun();
  if (code === null) return;
  if (!runningOn(st)) st.set({ live: true, liveMode: "running", netlistMode: "schematic", playT: null, playing: false });
  // a program is written for real time: a button or a second of sleep would make no sense at another speed
  if (!programIn(useProgram.getState().phase)) useRunning.setState({ speed: "real" });
  startBoard(code);
}

/** Most values a recording may hold: about 160 MB. */
const TAPE = 2e7;

/** How long to record (s): the transient run's stop time, or 3 s while that is still the 10 ms every circuit starts with. */
export function recordLength(stop: string): number {
  const s = parseSpice(stop);
  return s > 0 && stop !== defaultAnalysis().tran.stop ? s : 3;
}

/**
 * Run the code for the length of the circuit's transient run, as fast as the simulator goes, and make the
 * samples its result: plotted, measured and played back on the schematic like any other transient run.
 */
export function recordCode() {
  const st = useStore.getState();
  const code = codeToRun();
  if (code === null) return;
  const { tran } = st.circuit.analysis;
  const stop = recordLength(tran.stop);
  if (!runningOn(st)) st.set({ live: true, liveMode: "running", netlistMode: "schematic", playT: null, playing: false });
  const step = parseSpice(tran.step);
  startBoard(code, { stop, step: Math.min(1e-3, stop / 200, Math.max(step > 0 ? step : 0, stop / 4000)) });
}

function giveUp(why: string) {
  say("note", [why]);
  begin();
}

/** The recording is there: show it as the result of a transient run. */
function recorded(stop: number) {
  const done = run!;
  const { circuit } = useStore.getState();
  const nl = done.netlist;
  const r = asResult(done, 0, stop, Infinity);
  const { phase } = useProgram.getState();
  if (!r) return giveUp("Nothing was recorded.");
  updateTraces(r, nl, circuit);
  keepResult();
  // ends the running simulation, and the board with it
  useStore.setState({
    liveMode: "steady",
    result: { ...r, plotName: "Transient" },
    resultSig: runSignature(circuit, "schematic"),
    resultNetlist: nl,
    status: "done",
    simError: null,
    simHint: null,
    bottomOpen: true,
    bottomTab: "plot",
    playT: null,
    playing: false,
  });
  useProgram.setState({ phase: phase === "error" ? "error" : "over" });
}

/** Stop the program: the circuit runs on, with the board's pins as they are. */
export function stopCode() {
  if (useRecording.getState()) return giveUp("Stopped.");
  if (!programWorks(useProgram.getState().phase)) return;
  board?.halt();
  useProgram.setState({ phase: "off", stuck: false, asks: null });
  say("note", ["Stopped."]);
  // stopped before anything ran
  if (useRunning.getState().phase === "loading") begin();
}

function closeBoard() {
  if (!board) return;
  board.close();
  board = null;
  useRecording.setState(null, true);
  useScreens.setState({}, true);
  usePixels.setState({}, true);
  useProgram.setState({ phase: "off", stuck: false, asks: null });
}

/** The user has typed a line for the program's input(). */
export const typeLine = (line: string) => board?.type(line);

const boardStep = (rate: number) => Math.min(1e-3 * Math.min(1, rate), stepFor(useStore.getState().circuit, rate));

function startBoard(code: string, record?: { stop: number; step: number }) {
  clearTimeout(editTimer);
  // the simulation without a program makes way
  const old = engine;
  engine = null;
  job = null;
  old?.stop();
  board?.close();
  const { speed } = useRunning.getState();
  const rate = wantedRate(speed);
  useRunning.setState({ ...OFF, speed, phase: "loading", rate });
  useStore.setState({ liveOp: null, playT: null, playing: false });
  clearLines();
  useProgram.setState({ phase: "loading", code, stuck: false, errorLine: null, asks: null });
  const mine: BoardClient = new BoardClient((e) => board === mine && heard(e), record?.stop);
  board = mine;
  run = mine.run;
  since = 0;
  if (!raf) raf = requestAnimationFrame(tick);
  useScreens.setState({}, true);
  usePixels.setState({}, true);
  useRecording.setState(record ? { t: 0, stop: record.stop } : null, true);
  // what is wrong with the board's wiring, where the program's output is
  const { circuit } = useStore.getState();
  say("note", boardWarnings(circuit, extractNets(circuit)));
  startProgram(mine, code, () => mine.start(useStore.getState().circuit, record?.step ?? boardStep(rate), rate));
}

/** go: starts the circuit, once the program is ready to */
function startProgram(mine: BoardClient, code: string, go?: () => void) {
  useProgram.setState({ phase: "loading" });
  mine.program(code, go).then(
    () => board === mine && useProgram.setState({ phase: "running" }),
    (e: Error) => {
      if (board !== mine || e instanceof Stopped) return;
      say("error", [e.message]);
      if (useRecording.getState()) {
        begin();
        return useProgram.setState({ phase: "error" });
      }
      useProgram.setState({ phase: "error" });
      // the circuit runs without it
      go?.();
    },
  );
}

function editBoard() {
  const { circuit } = useStore.getState();
  // the board was deleted
  if (!boardOf(circuit)) return begin();
  // Python is still getting ready: the start that is to come takes the edited circuit
  if (useRunning.getState().phase === "loading" && !board!.started) return;
  const rate = wantedRate(useRunning.getState().speed);
  // after an error it takes a new start
  if (useRunning.getState().phase === "error") return restart();
  board!.edit(circuit, boardStep(rate), rate);
}

/** What the board worker reports. */
function heard(e: HostEvent) {
  const works = programWorks(useProgram.getState().phase);
  if (e.type === "screen") return useScreens.setState({ [e.screen.id]: e.screen });
  if (e.type === "pixels") return usePixels.setState({ [e.pixels.id]: e.pixels.rgb });
  const tape = useRecording.getState();
  if (tape) {
    if (e.type === "done") return recorded(tape.stop);
    if (e.type === "took") return;
    if (e.type === "chunk") {
      useRecording.setState({ t: run!.end });
      if (run!.chunks.reduce((n, c) => n + c.t.length * c.data.length, 0) > TAPE) {
        say("note", [`The recording is full at ${eng(run!.end, "s")}. Shorten the Stop time, or slow down what switches fast.`]);
        recorded(run!.end);
      }
      return;
    }
    // held in reset, or without a program: the circuit goes on being recorded
  }
  switch (e.type) {
    case "took":
      if (e.redrawn) taken(wantedRate(useRunning.getState().speed));
      return;
    case "chunk": {
      const { nl } = useRunning.getState();
      // the first samples of an edited circuit
      if (run!.netlist !== nl || useRunning.getState().phase === "loading") taken(wantedRate(useRunning.getState().speed));
      return;
    }
    case "notready":
      useRunning.setState({ phase: "waiting", actual: 0 });
      useStore.setState(setupState(e.errors));
      return;
    case "failed":
      board?.close();
      if (works) {
        say("error", ["Stopped: the simulation of the circuit came to a halt."]);
        useProgram.setState({ phase: "error", stuck: false });
      }
      useRunning.setState({ phase: "error", actual: 0 });
      useStore.setState(wiringHint(useRunning.getState().nl) ?? { status: "error", simError: e.message, simHint: null });
      return;
  }
  if (!works) return;
  if (e.type === "out") say("out", e.lines);
  else if (e.type === "note") say("note", [e.text]);
  else if (e.type === "asks") useProgram.setState({ asks: e.prompt });
  else if (e.type === "stuck") useProgram.setState({ stuck: e.on });
  else if (e.type === "over" || e.type === "cut") {
    const error = e.type === "cut" ? e.why : e.error;
    board!.halt();
    if (error) say("error", error.split("\n"));
    useProgram.setState({ phase: error ? "error" : "over", stuck: false, errorLine: error ? errorLine(error) : null });
  } else if (e.type === "held") {
    board!.halt();
    useProgram.setState({ phase: "held", heldBy: e.by, stuck: false });
  } else if (e.type === "released") {
    const { code } = useProgram.getState();
    if (code !== null) startProgram(board!, code);
  }
}

// a page out of sight draws nothing, so the board waits too: its program isn't far ahead when you come back
if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => {
    if (useRunning.getState().phase !== "paused" && !useRecording.getState()) board?.pause(document.hidden);
  });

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

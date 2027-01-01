import { customText } from "../netlist/text";
import { useStore, PALETTE, type SeekAsk, type SeekResult, type TraceStyle } from "../store/store";
import { generateNetlist, type NetlistResult } from "../model/netlist";
import { EngineRestarted, simulate, warm } from "./client";
import type { SimResult } from "./engine";
import { fusesToBlow, tripMessage } from "../model/fuse";
import { eng, parseSpice } from "../model/units";
import { getDef, motorNode, powerNode } from "../parts/library";
import type { Circuit } from "../model/types";
import { numbersOf } from "../results/numbers";
import { draw, keepOf, offValue, random, toleranceParts, toleranceRuns, type ToleranceRun, type ToleranceSettings } from "./tolerance";
import { mergeRuns, splitSwept, sweepCombos, sweepLabel, spiceNum, sweepableParams, sweepTarget, TEMP_ID, TEMP_PART, withValue } from "./sweep";
import { rangeFor, seek, standardValues, type Sought } from "./seek";
import { opFromValues } from "./snapshot";
import { keepCursors, type CursorPair } from "../results/cursors";
import { EXPR_PREFIX } from "../results/expr";
import { isAcZero } from "../results/data";
import { isExpr, namedNets, withExprs } from "../results/exprTraces";
import { isLoopGain, withLoopGains } from "./loopGain";
import { isPush, pushedNetlist, startedMessage, upset } from "./balance";
import { mainOptions as options } from "./mainOptions";
import { toleranceOf } from "../model/types";
import { pinNetName } from "../model/netNames";
import { NOISE_LABELS, noiseVector, withNoise } from "./noise";
import { setupState, wiringHint } from "./simState";
import { runningOn } from "./liveMode";
import { followStore, setPaused, useRunning } from "./running";
import { undefinedMessage, undefinedNames } from "../model/undefinedNames";

/**
 * A transient that stops early ("timestep too small": a rectifier charging a big capacitor, a fast
 * switch) usually gets through with looser tolerances: retry once with them (same step, so it costs
 * no more than the first run) and say what changed. The user's own settings stay as they were.
 */
export const RETRY_OPTIONS = ".options reltol=0.003 abstol=1e-10 vntol=1e-5 chgtol=1e-12 itl4=100";

export function retryDeck(text: string): string | null {
  const m = /^(\s*\.tran\s.*)$/im.exec(text);
  return m ? text.replace(m[0], `${RETRY_OPTIONS}\n${m[1]}`) : null;
}

async function simulateWithRetry(text: string): Promise<SimResult> {
  const r = await simulate(text);
  if (!r.ok || r.stoppedAt === undefined) return r;
  const retry = retryDeck(text);
  if (!retry) return r;
  let r2: SimResult;
  try {
    r2 = await simulate(retry);
  } catch {
    // a retry that times out or fails leaves the first run's partial result, which is still useful
    return r;
  }
  if (!r2.ok || (r2.stoppedAt !== undefined && r2.stoppedAt <= r.stoppedAt)) return r;
  const note = `The first run stopped early at ${eng(r.stoppedAt, "s")}, so MackDin ran it again with looser tolerances (reltol 0.3%, more iterations per step)${r2.stoppedAt === undefined ? ", and it finished" : ""}. Values are slightly less precise.`;
  return { ...r2, warnings: [...(r2.stoppedAt !== undefined ? r2.warnings.slice(0, 1) : []), ...(r2.stoppedAt !== undefined ? r2.warnings.slice(1) : r2.warnings)], ms: r.ms + r2.ms, retried: note };
}

/** A transient run; again with a push when it only stood still on a point where it is exactly balanced. */
async function simulateStarted(nl: NetlistResult, c: Circuit): Promise<SimResult> {
  const r = await simulateWithRetry(nl.text);
  if (!r.ok || r.kind !== "tran" || r.stoppedAt !== undefined || !r.x) return r;
  try {
    const signals = (q: SimResult) => {
      const at = new Map(q.vectors.map((v) => [v.name, v.re]));
      return (name: string) => at.get(name);
    };
    const u = await upset(c, nl, signals(r), { at: 0, step: parseSpice(c.analysis.tran.step) }, async (push) => {
      const text = pushedNetlist(c, options(c), push);
      const q = text === null ? null : await simulateWithRetry(text);
      return q?.ok && q.x && q.stoppedAt === undefined ? { result: q, x: q.x.re, at: signals(q) } : null;
    });
    if (!u) return r;
    return { ...u.result, vectors: u.result.vectors.filter((v) => !isPush(v.name)), ms: r.ms + u.result.ms, started: startedMessage(u.started) };
  } catch (e) {
    // a newer run took the engine: that one counts. Any other trouble leaves the first run, which was fine
    if (e instanceof EngineRestarted) throw e;
    return r;
  }
}

/** The main analysis of a netlist: its run, the loop gains its loop probes ask for, and each part's noise. */
const simulateMain = async (nl: NetlistResult, c: Circuit) => withNoise(await withLoopGains(await simulateStarted(nl, c), nl, simulate), nl, c);

/**
 * Everything a run's results depend on, as text: the netlist (moving or renaming nothing electrical
 * leaves it alone) and the sweep, or the custom netlist.
 */
export function runSignature(circuit: Circuit, mode: string): string {
  if (mode === "custom") return `custom\n${customText(circuit)}`;
  const nl = generateNetlist(circuit, options(circuit));
  const sweep = sweepTarget(circuit)?.dims.map((d) => `${d.part.name}.${d.param.key}=${d.values.join(" ")}`);
  // the first line is the circuit's title
  const tol = toleranceOf(circuit);
  const off = tol.on ? [JSON.stringify(tol)] : (sweep ?? []);
  return [...nl.errors, nl.text.slice(nl.text.indexOf("\n") + 1), ...off].join("\n");
}

export { options as mainOptions, pinNetName };

let seq = 0;
let liveSeq = 0;
let lastMainMs = 0;

/** What a simulation of the drawing doesn't depend on: board layouts, and the user's own netlist. */
const NOT_ELECTRIC: (keyof Circuit)[] = ["perfboard", "breadboard", "netlist"];
/**
 * Did only one of those change? Everything else counts, also fields added later. Edits keep the parts of a
 * circuit that they don't touch.
 */
export const sameElectrics = (a: Circuit, b: Circuit) =>
  a === b ||
  (NOT_ELECTRIC.some((k) => a[k] !== b[k]) && ([...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof Circuit)[]).every((k) => NOT_ELECTRIC.includes(k) || a[k] === b[k]));

/** Pretty names for result vectors: probe labels, I(R1), etc. */
export function vectorLabels(nl: NetlistResult | null, circuit = useStore.getState().circuit): Record<string, string> {
  const out: Record<string, string> = { ...NOISE_LABELS };
  if (!nl) return out;
  if (nl.noise) for (const p of circuit.parts) out[noiseVector(p.name)] = `Noise of ${p.name}`;
  for (const net of nl.nets.netPoints.keys()) if (net !== "0") out[`v(${net.toLowerCase()})`] = `V(${pinNetName(net, nl, circuit) ?? net})`;
  for (const [id, vec] of nl.currents) {
    const p = circuit.parts.find((x) => x.id === id);
    if (p) out[vec] = `I(${p.name})`;
  }
  for (const p of nl.probes) if (p.vector) out[p.vector] = p.label;
  for (const [id, vecs] of nl.channelVectors) {
    const p = circuit.parts.find((x) => x.id === id);
    const def = p && getDef(p.type);
    if (p && def?.channelNames) vecs.forEach((v, k) => (out[v] = `I(${p.name}.${def.channelNames![k]})`));
  }
  for (const p of circuit.parts)
    if (p.type === "motor") {
      const sn = nl.spiceNames.get(p.id);
      if (sn) out[`v(${motorNode(sn).toLowerCase()})`] = `ω(${p.name}) rad/s`;
    } else if (p.type === "wattmeter") {
      const sn = nl.spiceNames.get(p.id);
      if (sn) out[`v(${powerNode(sn)})`] = `P(${p.name})`;
    }
  return out;
}

/** A sweep's runs of one signal in one hue, light (first value) to dark (last). */
export function shade(hex: string, k: number, n: number): string {
  if (n < 2) return hex;
  const t = 0.6 * (1 - k / (n - 1)); // share of white mixed in
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mixed = c.map((v) => Math.round(v + (255 - v) * t));
  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Helper nodes the user didn't draw: sense sources, hidden nodes, sweep runs, and nodes inside components ("xu1.n001"). */
export const isInternal = (name: string) => /_|#|sweep|\.|^v\(ocp\d+\)$|^i\(vocp\d+\)$/.test(name);

const nodeVector = (net: string) => `v(${net.toLowerCase()})`;

/** The circuit whose node names the plot's traces are kept under, and its probes that have had a reading. */
let traced: { pinNets: Map<string, string[]>; probes: Set<string> } | null = null;

/** Voltage probes, and voltmeters to ground, which mark a node the same way: [part id, net]. */
const probedNets = (c: Circuit, pinNets: Map<string, string[]>) =>
  c.parts.flatMap((p): [string, string][] => {
    const nets = pinNets.get(p.id);
    return nets && nets[0] !== "0" && (p.type === "vprobe" || (p.type === "voltmeter" && nets[1] === "0")) ? [[p.id, nets[0]]] : [];
  });

/**
 * Nodes are numbered afresh whenever the circuit changes, so v(n002) can be another signal after an
 * edit. Each signal keeps its colour and tick: a trace goes with its probe, and one without a probe
 * with the net that has most of its pins.
 */
export function renameTraces(traces: Record<string, TraceStyle>, was: Map<string, string[]>, is: Map<string, string[]>, probes: Iterable<string>): Record<string, TraceStyle> {
  const to = new Map<string, string>();
  const taken = new Set<string>();
  const pair = (a: string | undefined, b: string | undefined) => {
    if (!a || !b || a === "0" || b === "0" || to.has(a) || taken.has(b)) return;
    to.set(a, b);
    taken.add(b);
  };
  for (const id of probes) pair(was.get(id)?.[0], is.get(id)?.[0]);
  const shared = new Map<string, { a: string; b: string; n: number }>();
  for (const [id, nets] of was)
    nets.forEach((a, i) => {
      const b = is.get(id)?.[i];
      if (!b) return;
      const k = `${a} ${b}`;
      shared.set(k, { a, b, n: (shared.get(k)?.n ?? 0) + 1 });
    });
  for (const { a, b } of [...shared.values()].sort((p, q) => q.n - p.n)) pair(a, b);

  const old = new Map([...was.values()].flat().map((n) => [nodeVector(n), n]));
  const current = new Set([...is.values()].flat().map(nodeVector));
  const out: Record<string, TraceStyle> = {};
  for (const [name, t] of Object.entries(traces)) {
    const { base } = splitSwept(name);
    const net = old.get(base);
    const now = net === undefined ? undefined : to.get(net);
    if (now) out[nodeVector(now) + name.slice(base.length)] = t;
    // a signal that is gone: its number may be another one's by now
    else if (net === undefined ? !current.has(base) : !/^n\d+$/i.test(net) && !current.has(base)) out[name] = t;
  }
  return out;
}

/** Bring the traces in line with this circuit's node names. */
function followNets(nl: NetlistResult, circuit: Circuit) {
  const { traces } = useStore.getState();
  const pinNets = nl.nets.pinNets;
  const names = (m: Map<string, string[]>) => [...m].map(([id, nets]) => `${id}:${nets}`).join(";");
  const next = traced && names(traced.pinNets) !== names(pinNets) ? renameTraces(traces, traced.pinNets, pinNets, probedNets(circuit, pinNets).map(([id]) => id)) : traces;
  traced = { pinNets, probes: traced?.probes ?? new Set() };
  if (next !== traces) useStore.setState({ traces: next });
}

export function updateTraces(r: SimResult, nl: NetlistResult | null, circuit: Circuit) {
  if (nl) followNets(nl, circuit);
  else traced = null;
  const { traces } = useStore.getState();
  const next: Record<string, TraceStyle> = { ...traces };
  // a probe is plotted the first time it has a reading, also on a node that was there before it
  const have = new Set(r.vectors.map((v) => splitSwept(v.name).base));
  const read = nl ? probedNets(circuit, nl.nets.pinNets).filter(([, net]) => have.has(nodeVector(net))) : [];
  const fresh = new Set(read.filter(([id]) => !traced?.probes.has(id)).map(([, net]) => nodeVector(net)));
  if (traced) traced.probes = new Set(read.map(([id]) => id));
  const probeVecs = new Set((nl?.probes ?? []).map((p) => p.vector).filter(Boolean));
  // a loop probe asks one question, whether the loop is stable: start with its loop gain on its own
  const loops = new Set(r.vectors.map((v) => splitSwept(v.name).base).filter(isLoopGain));
  if (loops.size) {
    if ([...loops].every((v) => !Object.keys(traces).some((n) => splitSwept(n).base === v))) fresh.clear();
    // signals with no AC on them would only squash the plot, at a flat −200 dB
    for (const v of r.vectors) if (next[v.name]?.visible && !loops.has(splitSwept(v.name).base) && isAcZero(v)) next[v.name] = { ...next[v.name], visible: false };
    for (const v of probeVecs) if (!loops.has(v)) probeVecs.delete(v);
    for (const v of loops) if (!Object.keys(traces).some((n) => splitSwept(n).base === v)) fresh.add(v);
  }
  // with no probes, a motor's speed and current are the interesting signals
  if (!probeVecs.size && nl) {
    for (const p of circuit.parts)
      if (p.type === "motor") {
        const sn = nl.spiceNames.get(p.id);
        if (sn) probeVecs.add(`v(${motorNode(sn).toLowerCase()})`);
        const cur = nl.currents.get(p.id);
        if (cur) probeVecs.add(cur);
      }
  }
  const used = new Set(Object.values(next).map((t) => t.color));
  let ci = 0;
  const pick = () => {
    for (let i = 0; i < PALETTE.length; i++) {
      const c = PALETTE[(ci + i) % PALETTE.length];
      if (!used.has(c)) {
        ci += i + 1;
        used.add(c);
        return c;
      }
    }
    return PALETTE[ci++ % PALETTE.length];
  };
  /** nets with one pin on them: nothing to see on a pin that isn't used */
  const lone = new Set([...(nl?.nets.dangling ?? [])].map(nodeVector));
  const visibleNow = r.vectors.filter((v) => next[v.name]?.visible).length;
  // what the user had picked, per signal: a sweep (or a new sweep value) keeps that selection
  const picked = new Map<string, boolean>();
  for (const [name, t] of Object.entries(traces)) {
    const base = splitSwept(name).base;
    picked.set(base, (picked.get(base) ?? false) || t.visible);
  }
  // a sweep's runs of one signal share a hue: the colour the signal already has, or a new one
  const runs = new Map<string, string[]>();
  for (const v of r.vectors) {
    const { base, run } = splitSwept(v.name);
    if (run) runs.set(base, [...(runs.get(base) ?? []), v.name]);
  }
  const hue = new Map<string, string>();
  for (const base of runs.keys()) {
    const known = traces[base]?.color ?? Object.entries(traces).find(([n]) => splitSwept(n).base === base)?.[1].color;
    hue.set(base, known && PALETTE.includes(known) ? known : pick());
  }
  for (const v of r.vectors) {
    const wasKnown = !!next[v.name];
    const { base, run } = splitSwept(v.name);
    // an expression was typed to be seen, until it is unticked
    if (isExpr(base) && !next[v.name] && !picked.has(base)) fresh.add(base);
    // in a frequency response, a net with no AC on it (a supply rail) is a flat line at −200 dB: off by default
    const probeDefault = probeVecs.size ? probeVecs.has(base) : v.type === "voltage" && !isInternal(base) && !lone.has(base) && !(r.complex && isAcZero(v));
    if (run) {
      const all = runs.get(base)!;
      next[v.name] = { color: shade(hue.get(base)!, all.indexOf(v.name), all.length), visible: fresh.has(base) || (next[v.name]?.visible ?? picked.get(base) ?? probeDefault) };
      continue;
    }
    if (!wasKnown) next[v.name] = { color: pick(), visible: fresh.has(base) || (picked.get(base) ?? probeDefault) };
    // if probes were added or removed since, follow them
    else if (fresh.has(base) || (probeVecs.size && probeVecs.has(base) && !visibleNow)) next[v.name] = { ...next[v.name], visible: true };
  }
  // the output's noise to begin with; each part's share is in the table below the plot
  if (r.kind === "noise") for (const v of r.vectors) if (!traces[v.name] && !isExpr(v.name)) next[v.name] = { ...next[v.name], visible: splitSwept(v.name).base === "onoise_spectrum" };
  useStore.setState({ traces: next });
}

/**
 * Show or hide one vector (e.g. `v(n002)`) on the results plot and bring the plot into view.
 * If the current result doesn't hold it yet (a new wire, or live is off), the analysis is re-run;
 * the trace keeps its visibility when the new result arrives.
 */
export function togglePlotVector(vec: string) {
  const r = useStore.getState().result;
  const has = !!r && r.kind !== "op" && r.vectors.some((v) => v.name === vec);
  // `vec` is a name in the circuit as it is now, which the traces may not have caught up with
  if (!has && traced && !runningOn(useStore.getState())) followNets(generateNetlist(useStore.getState().circuit, options(useStore.getState().circuit)), useStore.getState().circuit);
  const st = useStore.getState();
  const cur = st.traces[vec];
  const running = runningOn(st);
  const visible = !((has || running) && cur?.visible);
  const used = new Set(Object.values(st.traces).map((t) => t.color));
  const color = cur?.color ?? PALETTE.find((c) => !used.has(c)) ?? PALETTE[Object.keys(st.traces).length % PALETTE.length];
  useStore.setState({ traces: { ...st.traces, [vec]: { color, visible } }, ...(visible ? { bottomOpen: true, bottomTab: "plot" as const } : {}) });
  // the scope of a running simulation has every signal already
  if (visible && !has && !running) void runMain();
}

/** Add an expression to the plot, or say why it can't be: it has to have a value in the present result. */
export function addExpr(text: string): string | null {
  const st = useStore.getState();
  if (!st.result) return "Run the simulation first.";
  const labels = vectorLabels(st.resultNetlist, st.circuit);
  const src = namedNets(text.trim(), labels);
  if (!src) return null;
  const exprs = [...st.exprs.filter((e) => e !== src), src];
  const { result, errors } = withExprs(st.result, exprs, st.resultNetlist, st.circuit, labels);
  if (errors[src]) return errors[src];
  // typed again: show it again
  const traces = Object.fromEntries(Object.entries(st.traces).filter(([n]) => splitSwept(n).base !== EXPR_PREFIX + src));
  useStore.setState({ exprs, exprErrors: errors, result, traces });
  updateTraces(result, st.resultNetlist, st.circuit);
  return null;
}

/** Take an expression off the plot. */
export function removeExpr(src: string) {
  const st = useStore.getState();
  const exprs = st.exprs.filter((e) => e !== src);
  const traces = Object.fromEntries(Object.entries(st.traces).filter(([n]) => splitSwept(n).base !== EXPR_PREFIX + src));
  const { [src]: _gone, ...exprErrors } = st.exprErrors;
  const result = st.result && { ...st.result, vectors: st.result.vectors.filter((v) => splitSwept(v.name).base !== EXPR_PREFIX + src) };
  useStore.setState({ exprs, exprErrors, traces, result });
}

/**
 * The user asked for a run and hasn't seen its results yet. A live run can overtake theirs; the run
 * that finishes in its place then opens the results panel.
 */
let asked = false;

/** Run the configured analysis (or the custom netlist). */
export async function runMain(opts: { fromLive?: boolean } = {}) {
  const st = useStore.getState();
  const my = ++seq;
  let text: string;
  let nl: NetlistResult | null = null;
  const tol = toleranceOf(st.circuit);
  const varied = st.netlistMode !== "custom" && tol.on ? toleranceParts(st.circuit, tol) : [];
  // tolerance runs take the place of a sweep: both at once would be hundreds of curves
  const sweep = st.netlistMode === "custom" || varied.length ? null : sweepTarget(st.circuit);
  if (st.netlistMode === "custom") {
    text = customText(st.circuit);
    // ngspice hangs on a name with no value: say which it is instead
    const undef = undefinedNames(text);
    if (undef.length) {
      asked = false;
      stopTolerance();
      useStore.setState({ status: "error", simError: undef.map((u) => undefinedMessage(u.name, u.at)).join("\n"), simHint: null, ...(opts.fromLive ? {} : { bottomOpen: true }) });
      return;
    }
  } else {
    nl = generateNetlist(st.circuit, options(st.circuit));
    if (nl.errors.length) {
      asked = false;
      // nothing can be simulated (e.g. an empty board): drop live values from the previous circuit
      stopTolerance();
      // the user pressed Run: show what's wrong, not only a red "Error"
      const show = !opts.fromLive && st.circuit.parts.length > 0;
      useStore.setState({ ...setupState(nl.errors), resultNetlist: nl, liveOp: null, ...(show ? { bottomOpen: true, bottomTab: "plot" as const } : {}) });
      return;
    }
    text = nl.text;
  }
  if (!opts.fromLive) asked = true;
  // an analysis asked for while the circuit runs: hold the circuit still and show its results
  // (not while it is only starting: the first run of a page comes by itself, when the engine is ready)
  if (!opts.fromLive && runningOn(st) && ["running", "paused"].includes(useRunning.getState().phase)) {
    setPaused(true);
    useRunning.setState({ scope: false });
  }
  useStore.setState({ status: st.engineReady ? "running" : "loading", simError: null, simHint: null });
  try {
    const t0 = performance.now();
    const r = sweep ? await runSweep(st.circuit, sweep) : nl ? await simulateMain(nl, st.circuit) : await simulateWithRetry(text);
    if (my !== seq) return;
    lastMainMs = performance.now() - t0;
    const byUser = asked;
    asked = false;
    if (replaced(st.circuit)) return;
    const { result, errors: exprErrors } = r.ok ? withExprs(r, useStore.getState().exprs, nl, st.circuit, vectorLabels(nl, st.circuit)) : { result: r, errors: useStore.getState().exprErrors };
    if (r.ok) updateTraces(result, nl, st.circuit);
    const hint = !r.ok && !byUser ? wiringHint(nl) : null;
    if (hint) return void useStore.setState({ ...hint, resultNetlist: nl, engineReady: true });
    useStore.setState({
      result: r.ok ? result : useStore.getState().result,
      exprErrors,
      ...(r.ok ? { resultSig: runSignature(st.circuit, st.netlistMode) } : {}),
      ...(r.ok ? { plotCursors: keepCursors(useStore.getState().plotCursors, useStore.getState().result, r) } : {}),
      resultNetlist: nl,
      status: r.ok ? "done" : "error",
      simError: r.ok ? null : r.errors.join("\n"),
      engineReady: true,
      // with live on, live runs supply liveOp (they also measure pin currents)
      ...(r.ok && r.kind === "op" && nl && !useStore.getState().live ? { liveOp: toLiveOp(r, nl, st.circuit) } : {}),
      ...(byUser && !useStore.getState().bottomOpen ? { bottomOpen: true } : {}),
    });
    if (r.ok && byUser && useStore.getState().bottomTab === "netlist" && st.netlistMode === "schematic") useStore.setState({ bottomTab: "plot" });
    if (!r.ok || !varied.length) useStore.setState({ tolResult: null });
    else await runTolerance(my, st.circuit, varied, tol);
  } catch (e) {
    if (my !== seq) return;
    // it never got its turn: an earlier run was stuck
    if (e instanceof EngineRestarted) return runMain({ fromLive: true });
    asked = false;
    stopTolerance();
    useStore.setState({ status: "error", simError: (e as Error).message });
  }
}

/**
 * After the run at the parts' own values: the runs with them off it, shown as they come in. A newer
 * run, or stopTolerance, ends them. A set of values the simulator finds no solution for is counted.
 */
let tolSeq = 0;
async function runTolerance(my: number, c: Circuit, parts: ReturnType<typeof toleranceParts>, tol: ToleranceSettings) {
  const mine = ++tolSeq;
  const { exprs, traces, result, plotCursors: cursors } = useStore.getState();
  const total = toleranceRuns(tol);
  const rnd = random(1);
  const labels = vectorLabels(useStore.getState().resultNetlist, c);
  // the signals on the plot; an operating point is one number each, so all of them
  const keep = new Set(result!.vectors.filter((v) => (result!.kind === "op" ? labels[v.name] : traces[v.name]?.visible)).map((v) => v.name));
  const runs: ToleranceRun[] = [];
  let failed = 0;
  let shown = 0;
  // the settings changed while the first run was going
  if (toleranceOf(useStore.getState().circuit) !== tol) return;
  for (let k = 0; k < total; k++) {
    const dev = draw(parts.length, tol.spread, rnd);
    const cv = offValue(c, parts, dev);
    const nl = generateNetlist(cv, options(cv));
    const r = await simulateMain(nl, cv);
    if (my !== seq || mine !== tolSeq || replaced(c)) return;
    if (!r.ok || r.stoppedAt !== undefined) failed++;
    else runs.push({ dev, ...keepOf(withExprs(r, exprs, nl, cv, labels).result, keep, total, (v, x) => numbersOf(r.kind, v, x, cursors)) });
    const done = k === total - 1;
    if (!done && performance.now() - shown < 400) continue;
    shown = performance.now();
    useStore.setState({ tolResult: { parts, runs: [...runs], total, failed, done, cursors } });
  }
}

/** Stop the tolerance runs, and keep the ones that finished. */
export function stopTolerance() {
  tolSeq++;
  const t = useStore.getState().tolResult;
  if (t && !t.done) useStore.setState({ tolResult: { ...t, total: t.runs.length + t.failed, done: true } });
}

/** What the answers of a search depend on: everything but the value that was looked for. */
export const seekSignature = (c: Circuit, part: string, param: string, cursors: CursorPair) => JSON.stringify([part, param, cursors, runSignature(withValue(c, part, param, "1"), "schematic")]);

/** What a signal is called on screen: its label, or the expression itself. */
export const signalName = (vector: string, labels: Record<string, string>) => labels[vector] ?? vector.replace(/^expr:/, "");

let seekSeq = 0;
/** Stop looking for a value. */
export function stopSeek() {
  seekSeq++;
  if (useStore.getState().seekResult?.end === null) useStore.setState({ seekResult: null });
}

/**
 * Look for the value of a part that brings a measurement to a target: the analysis runs again and
 * again with other values, and the circuit itself stays as it is. A change to it ends the search.
 */
export async function seekValue(ask: SeekAsk, want: number, unit: string) {
  const mine = ++seekSeq;
  const { circuit: c, exprs, plotCursors: cursors } = useStore.getState();
  const part = ask.part === TEMP_ID ? TEMP_PART : c.parts.find((p) => p.id === ask.part);
  const param = part && sweepableParams(part).find((q) => q.key === ask.param);
  if (!part || !param) return;
  const temp = part.id === TEMP_ID;
  const range = rangeFor(parseSpice(temp ? (c.analysis.temp ?? param.default) : (part.params[param.key] ?? param.default)), param);
  const sig = seekSignature(c, part.id, param.key, cursors);
  let runs = 0;
  const show = (end: Sought | null, offers: SeekResult["offers"] = [], error?: string) => useStore.setState({ seekResult: { ask, sig, runs, end, offers, unit, error } });
  if (!range) return show(null, [], `${part.name} needs a number to start from, not 0 or a formula.`);
  show(null);
  class Stopped extends Error {}
  const measure = async (v: number) => {
    const cv = withValue(c, part.id, param.key, spiceNum(v, 9));
    const nl = generateNetlist(cv, options(cv));
    let got = NaN;
    if (!nl.errors.length) {
      const r = await simulateMain(nl, cv);
      if (r.ok && r.stoppedAt === undefined) {
        // by the name it is shown by: an edit since the last run numbers the nets afresh
        const labels = vectorLabels(nl, cv);
        const s = withExprs(r, exprs, nl, cv, labels).result.vectors.find((q) => signalName(q.name, labels) === ask.signal);
        got = (s && numbersOf(r.kind, s, r.x?.re, cursors).find((n) => n.label === ask.measure)?.value) ?? NaN;
      }
    }
    if (mine !== seekSeq || seekSignature(useStore.getState().circuit, part.id, param.key, useStore.getState().plotCursors) !== sig) throw new Stopped();
    runs++;
    show(null);
    return got;
  };
  try {
    const end = await seek(measure, want, range);
    if (!end.found) return show(end);
    const written = (digits: number) => (param.kind === "range" || temp ? String(Number(end.value.toPrecision(digits))) : spiceNum(end.value, digits));
    let exact = written(4);
    const offers: SeekResult["offers"] = [];
    const standard = standardValues(end.value, param.unit ?? "");
    if (!standard.some((v) => Math.abs(v / end.value - 1) < 1e-3)) {
      let got = await measure(parseSpice(exact));
      // a steep curve asks for more digits
      if (Math.abs(got - want) > 0.002 * Math.abs(want)) got = await measure(parseSpice((exact = written(7))));
      offers.push({ value: exact, got, standard: false });
    }
    for (const v of standard) offers.push({ value: spiceNum(v), got: await measure(v), standard: true });
    show(end, offers);
  } catch (e) {
    if (mine !== seekSeq) return;
    if (e instanceof Stopped) return useStore.setState({ seekResult: null });
    show(null, [], (e as Error).message);
  }
}

/** Run the analysis once per swept value and merge the runs (the first failure stops it). */
async function runSweep(c: Circuit, s: NonNullable<ReturnType<typeof sweepTarget>>): Promise<SimResult> {
  const runs: { label: string; r: SimResult }[] = [];
  for (const combo of sweepCombos(s.dims)) {
    // one run per combination of the variables' values: "V1=198V, R2=10Ω"
    const cv = s.dims.reduce((cc, d, k) => withValue(cc, d.part.id, d.param.key, combo[k]), c);
    const nl = generateNetlist(cv, options(cv));
    const label = s.dims.map((d, k) => sweepLabel(d.part, d.param, combo[k])).join(", ");
    if (nl.errors.length) return { ok: false, kind: "other", plotName: "", vectors: [], complex: false, points: 0, errors: nl.errors.map((e) => `${label}: ${e}`), warnings: [], ms: 0 };
    const r = await simulateMain(nl, cv);
    if (!r.ok) return { ...r, errors: r.errors.map((e) => `${label}: ${e}`) };
    runs.push({ label, r });
  }
  return mergeRuns(runs);
}

/**
 * True when the circuit a run started on has been replaced (New, Open, an example) rather than
 * edited: none of its parts remain. Its results would show the old circuit's values and current
 * flow on the new board, so they are dropped. (Results for an edited circuit are still shown,
 * so live values keep up while dragging; the next run catches up.)
 */
function replaced(ran: Circuit): boolean {
  const now = useStore.getState().circuit;
  if (now === ran) return false;
  if (!now.parts.length) return true;
  const ids = new Set(now.parts.map((p) => p.id));
  return !ran.parts.some((p) => ids.has(p.id));
}

function toLiveOp(r: SimResult, nl: NetlistResult, circuit: Circuit) {
  const byName = new Map(r.vectors.map((v) => [v.name, v.re[0]]));
  const volts = r.vectors.filter((v) => v.type === "voltage").map((v) => v.name);
  return opFromValues(nl, circuit, volts, (n) => byName.get(n));
}

async function runLive() {
  const st = useStore.getState();
  if (!st.live || st.netlistMode === "custom" || runningOn(st)) return;
  const my = ++liveSeq;
  const kind = st.circuit.analysis.kind;
  // pin currents are always measured: the current-flow view draws them, and every part's power
  // (a transistor's or regulator's, not only a two-pin part's) is worked out from them
  const nl = generateNetlist(st.circuit, { analysis: "op", saveCurrents: true, pinCurrents: true });
  if (nl.errors.length) {
    useStore.setState({ liveOp: null, ...setupState(nl.errors), resultNetlist: nl });
    return;
  }
  try {
    const r = await simulate(nl.text);
    if (my !== liveSeq || replaced(st.circuit) || runningOn(useStore.getState())) return;
    useStore.setState({ liveOp: r.ok ? toLiveOp(r, nl, st.circuit) : null, engineReady: true });
    if (!r.ok) return void useStore.setState(wiringHint(nl) ?? { status: "error", simError: r.errors.join("\n") });
  } catch (e) {
    if (my !== liveSeq) return; // a newer run is on its way
    // it never got its turn (an earlier run was stuck): run the board as it is now
    if (e instanceof EngineRestarted) return scheduleLive(0);
    // the run failed or timed out: don't keep showing values (and current flow) from an older circuit,
    // and don't start the main analysis, which would get stuck on the same thing
    return void useStore.setState({ liveOp: null, status: "error", simError: (e as Error).message, simHint: null });
  }
  // keep plots live too, unless the analysis is slow
  if (lastMainMs < 1500 || (kind === "op" && lastMainMs < Infinity)) return runMain({ fromLive: true });
  // a slow analysis isn't re-run, but an error about a value the user has since fixed must still go
  const now = useStore.getState();
  if (now.status !== "error" || !now.resultNetlist?.errors.length) return;
  const main = generateNetlist(now.circuit, options(now.circuit));
  useStore.setState({ ...(main.errors.length ? setupState(main.errors) : { status: "idle" as const, simError: null, simHint: null }), resultNetlist: main });
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function scheduleLive(delay = 90) {
  clearTimeout(timer);
  timer = setTimeout(runLive, delay);
}

/** A result that live mustn't replace by itself after an edit: it was slow to make, or a program made it. */
export function keepResult() {
  // nor may a run that is still under way
  seq++;
  lastMainMs = Infinity;
}
export const lastRunWasSlow = () => lastMainMs >= 1500;

/** Wire live simulation to store changes. Call once at startup. */
export function initSimulation() {
  useStore.setState({ status: "loading" });
  warm()
    .then(() => {
      useStore.setState({ engineReady: true, status: "idle" });
      scheduleLive(0);
    })
    .catch((e) => useStore.setState({ status: "error", simError: `Engine failed to load: ${(e as Error).message}` }));
  useStore.subscribe((s, prev) => {
    // a fuse carrying more than its rating opens; the change re-runs the simulation
    if (s.live && !runningOn(s) && s.liveOp && s.liveOp !== prev.liveOp && !s.gestureBase) {
      const blow = fusesToBlow(s.circuit.parts, s.liveOp.partI);
      if (blow.length) {
        const next = new Map(blow.map((b) => [b.id, b.state]));
        s.operate((d) => {
          for (const p of d.parts) if (next.has(p.id)) p.params.state = next.get(p.id)!;
        });
        s.showToast(blow.map((b) => tripMessage(b, eng)).join(" · "));
      }
    }
    // playback shows the run's values on the circuit it ran on: an edit ends it
    const edited = !sameElectrics(s.circuit, prev.circuit);
    if (edited && s.playT !== null && !s.gestureBase) useStore.setState({ playT: null, playing: false });
    // turned off: the spread goes at once, also when live doesn't run a slow analysis again
    if (!toleranceOf(s.circuit).on && toleranceOf(prev.circuit).on) {
      tolSeq++;
      useStore.setState({ tolResult: null });
    }
    const running = runningOn(s);
    const mode = running !== runningOn(prev);
    if (mode || (running && (edited || s.cid !== prev.cid))) followStore({ mode, opened: s.cid !== prev.cid, circuit: edited });
    if (running) return;
    if (mode || edited || s.live !== prev.live || s.netlistMode !== prev.netlistMode || s.flow !== prev.flow) {
      if (s.live && s.engineReady) scheduleLive();
      if (!s.live && prev.live) useStore.setState({ liveOp: null });
    }
  });
}

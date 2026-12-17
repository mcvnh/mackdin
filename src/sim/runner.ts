import { useStore, PALETTE, type TraceStyle } from "../store/store";
import { generateNetlist, type NetlistResult } from "../model/netlist";
import { simulate, warm } from "./client";
import type { SimResult } from "./engine";
import { fusesToBlow } from "../model/fuse";
import { eng } from "../model/units";
import { getDef, motorNode } from "../parts/library";
import type { Circuit } from "../model/types";
import { mergeRuns, splitSwept, sweepLabel, sweepTarget, withValue } from "./sweep";

let seq = 0;
let liveSeq = 0;
let lastMainMs = 0;

/** Pretty names for result vectors: probe labels, I(R1), etc. */
export function vectorLabels(nl: NetlistResult | null, circuit = useStore.getState().circuit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!nl) return out;
  for (const net of nl.nets.netPoints.keys()) if (net !== "0") out[`v(${net.toLowerCase()})`] = `V(${net})`;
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
    }
  return out;
}

export const isInternal = (name: string) => /_|#|sweep/.test(name);

function updateTraces(r: SimResult, nl: NetlistResult | null) {
  const { traces } = useStore.getState();
  const next: Record<string, TraceStyle> = { ...traces };
  const probeVecs = new Set((nl?.probes ?? []).map((p) => p.vector).filter(Boolean));
  // with no probes, a motor's speed and current are the interesting signals
  if (!probeVecs.size && nl) {
    const circuit = useStore.getState().circuit;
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
  const visibleNow = r.vectors.filter((v) => next[v.name]?.visible).length;
  for (const v of r.vectors) {
    const wasKnown = !!next[v.name];
    const base = splitSwept(v.name).base;
    const probeDefault = probeVecs.size ? probeVecs.has(base) : v.type === "voltage" && !isInternal(base);
    if (!wasKnown) next[v.name] = { color: pick(), visible: probeDefault };
    // if probes were added or removed since, follow them
    else if (probeVecs.size && probeVecs.has(base) && !visibleNow) next[v.name] = { ...next[v.name], visible: true };
  }
  if (r.kind === "noise") for (const v of r.vectors) next[v.name] = { ...next[v.name], visible: v.name.startsWith("onoise") };
  useStore.setState({ traces: next });
}

/**
 * Show or hide one vector (e.g. `v(n002)`) on the results plot and bring the plot into view.
 * If the current result doesn't hold it yet (a new wire, or live is off), the analysis is re-run;
 * the trace keeps its visibility when the new result arrives.
 */
export function togglePlotVector(vec: string) {
  const st = useStore.getState();
  const r = st.result;
  const has = !!r && r.kind !== "op" && r.vectors.some((v) => v.name === vec);
  const cur = st.traces[vec];
  const visible = !(has && cur?.visible);
  const used = new Set(Object.values(st.traces).map((t) => t.color));
  const color = cur?.color ?? PALETTE.find((c) => !used.has(c)) ?? PALETTE[Object.keys(st.traces).length % PALETTE.length];
  useStore.setState({ traces: { ...st.traces, [vec]: { color, visible } }, ...(visible ? { bottomOpen: true, bottomTab: "plot" as const } : {}) });
  if (visible && !has) void runMain();
}

/**
 * Netlist errors that only mean "still drawing" (nothing placed yet, or no ground yet) are shown
 * as a hint, not as a red error; anything else is a real error.
 */
export const isSetupError = (e: string) => /^(The circuit is empty|No ground)/.test(e);
function setupState(errors: string[]) {
  return errors.every(isSetupError)
    ? { status: "idle" as const, simError: null, simHint: errors.join("\n") }
    : { status: "error" as const, simError: errors.join("\n"), simHint: null };
}

/** Run the configured analysis (or the custom netlist). */
export async function runMain(opts: { fromLive?: boolean } = {}) {
  const st = useStore.getState();
  const my = ++seq;
  let text: string;
  let nl: NetlistResult | null = null;
  const sweep = st.netlistMode === "custom" ? null : sweepTarget(st.circuit);
  if (st.netlistMode === "custom") {
    text = st.customNetlist;
  } else {
    nl = generateNetlist(st.circuit);
    if (nl.errors.length) {
      // nothing can be simulated (e.g. an empty board): drop live values from the previous circuit
      useStore.setState({ ...setupState(nl.errors), resultNetlist: nl, liveOp: null });
      return;
    }
    text = nl.text;
  }
  useStore.setState({ status: st.engineReady ? "running" : "loading", simError: null, simHint: null });
  try {
    const t0 = performance.now();
    const r = sweep ? await runSweep(st.circuit, sweep) : await simulate(text);
    lastMainMs = performance.now() - t0;
    if (my !== seq || replaced(st.circuit)) return;
    if (r.ok) updateTraces(r, nl);
    useStore.setState({
      result: r.ok ? r : useStore.getState().result,
      resultNetlist: nl,
      status: r.ok ? "done" : "error",
      simError: r.ok ? null : r.errors.join("\n"),
      engineReady: true,
      // with the flow view on, live runs supply liveOp (they also measure pin currents)
      ...(r.ok && r.kind === "op" && nl && !(useStore.getState().live && useStore.getState().flow !== "off") ? { liveOp: toLiveOp(r, nl, st.circuit) } : {}),
      ...(!opts.fromLive && !useStore.getState().bottomOpen ? { bottomOpen: true } : {}),
    });
    if (r.ok && !opts.fromLive && useStore.getState().bottomTab === "netlist" && st.netlistMode === "schematic") useStore.setState({ bottomTab: "plot" });
  } catch (e) {
    if (my !== seq) return;
    useStore.setState({ status: "error", simError: (e as Error).message });
  }
}

/** Run the analysis once per swept value and merge the runs (the first failure stops it). */
async function runSweep(c: Circuit, s: NonNullable<ReturnType<typeof sweepTarget>>): Promise<SimResult> {
  const runs: { label: string; r: SimResult }[] = [];
  for (const value of s.values) {
    const nl = generateNetlist(withValue(c, s.part.id, s.param.key, value));
    const label = sweepLabel(s.part, s.param, value);
    if (nl.errors.length) return { ok: false, kind: "other", plotName: "", vectors: [], complex: false, points: 0, errors: nl.errors.map((e) => `${label}: ${e}`), warnings: [], ms: 0 };
    const r = await simulate(nl.text);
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
  const nodeV: Record<string, number> = {};
  for (const v of r.vectors) {
    const m = /^v\((.+)\)$/.exec(v.name);
    if (m && v.type === "voltage") nodeV[m[1]] = v.re[0];
  }
  const partI: Record<string, number> = {};
  for (const [id, vec] of nl.currents) {
    const v = r.vectors.find((x) => x.name === vec);
    if (v) partI[id] = v.re[0];
  }
  let pinI: Record<string, number[]> | undefined;
  if (nl.pinVectors.size) {
    const byName = new Map(r.vectors.map((v) => [v.name, v.re[0]]));
    pinI = {};
    for (const [id, vecs] of nl.pinVectors) pinI[id] = vecs.map((v) => byName.get(v) ?? NaN);
  }
  const partCh: Record<string, number[]> = {};
  for (const [id, vecs] of nl.channelVectors) partCh[id] = vecs.map((v) => r.vectors.find((x) => x.name === v)?.re[0] ?? NaN);
  return { nodeV, partI, pinI, partCh, circuit, ok: true };
}

async function runLive() {
  const st = useStore.getState();
  if (!st.live || st.netlistMode === "custom") return;
  const my = ++liveSeq;
  const kind = st.circuit.analysis.kind;
  const flow = st.flow !== "off";
  if (kind === "op" && !flow) return runMain({ fromLive: true });
  const nl = generateNetlist(st.circuit, { analysis: "op", saveCurrents: true, pinCurrents: flow });
  if (nl.errors.length) {
    useStore.setState({ liveOp: null, ...setupState(nl.errors), resultNetlist: nl });
    return;
  }
  try {
    const r = await simulate(nl.text);
    if (my !== liveSeq || replaced(st.circuit)) return;
    useStore.setState({ liveOp: r.ok ? toLiveOp(r, nl, st.circuit) : null, engineReady: true });
    if (!r.ok) useStore.setState({ status: "error", simError: r.errors.join("\n") });
  } catch {
    // the run failed or timed out: don't keep showing values (and current flow) from an older circuit
    if (my === liveSeq) useStore.setState({ liveOp: null });
  }
  // keep plots live too, unless the analysis is slow
  if (kind === "op" || lastMainMs < 1500) await runMain({ fromLive: true });
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function scheduleLive(delay = 90) {
  clearTimeout(timer);
  timer = setTimeout(runLive, delay);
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
    if (s.live && s.liveOp && s.liveOp !== prev.liveOp && !s.gestureBase) {
      const blow = fusesToBlow(s.circuit.parts, s.liveOp.partI);
      if (blow.length) {
        const ids = new Set(blow.map((b) => b.id));
        s.commit((d) => {
          for (const p of d.parts) if (ids.has(p.id)) p.params.state = "blown";
        });
        s.showToast(blow.map((b) => `${b.name} blew: ${eng(b.current, "A")} > ${eng(b.rating, "A")} rating`).join(" · "));
      }
    }
    if (s.circuit !== prev.circuit || s.live !== prev.live || s.netlistMode !== prev.netlistMode || s.flow !== prev.flow) {
      if (s.live && s.engineReady) scheduleLive();
      if (!s.live && prev.live) useStore.setState({ liveOp: null });
    }
  });
}

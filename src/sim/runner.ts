import { useStore, PALETTE, type TraceStyle } from "../store/store";
import { generateNetlist, type NetlistResult } from "../model/netlist";
import { simulate, warm } from "./client";
import type { SimResult } from "./engine";
import { fusesToBlow } from "../model/fuse";
import { eng } from "../model/units";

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
  return out;
}

const isInternal = (name: string) => /_|#|sweep/.test(name);

function updateTraces(r: SimResult, nl: NetlistResult | null) {
  const { traces } = useStore.getState();
  const next: Record<string, TraceStyle> = { ...traces };
  const probeVecs = new Set((nl?.probes ?? []).map((p) => p.vector).filter(Boolean));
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
    const probeDefault = probeVecs.size ? probeVecs.has(v.name) : v.type === "voltage" && !isInternal(v.name);
    if (!wasKnown) next[v.name] = { color: pick(), visible: probeDefault };
    // if probes were added or removed since, follow them
    else if (probeVecs.size && probeVecs.has(v.name) && !visibleNow) next[v.name] = { ...next[v.name], visible: true };
  }
  if (r.kind === "noise") for (const v of r.vectors) next[v.name] = { ...next[v.name], visible: v.name.startsWith("onoise") };
  useStore.setState({ traces: next });
}

/** Run the configured analysis (or the custom netlist). */
export async function runMain(opts: { fromLive?: boolean } = {}) {
  const st = useStore.getState();
  const my = ++seq;
  let text: string;
  let nl: NetlistResult | null = null;
  if (st.netlistMode === "custom") {
    text = st.customNetlist;
  } else {
    nl = generateNetlist(st.circuit);
    if (nl.errors.length) {
      useStore.setState({ status: "error", simError: nl.errors.join("\n"), resultNetlist: nl });
      return;
    }
    text = nl.text;
  }
  useStore.setState({ status: st.engineReady ? "running" : "loading", simError: null });
  try {
    const t0 = performance.now();
    const r = await simulate(text);
    lastMainMs = performance.now() - t0;
    if (my !== seq) return;
    if (r.ok) updateTraces(r, nl);
    useStore.setState({
      result: r.ok ? r : useStore.getState().result,
      resultNetlist: nl,
      status: r.ok ? "done" : "error",
      simError: r.ok ? null : r.errors.join("\n"),
      engineReady: true,
      ...(r.ok && r.kind === "op" && nl ? { liveOp: toLiveOp(r, nl) } : {}),
      ...(!opts.fromLive && !useStore.getState().bottomOpen ? { bottomOpen: true } : {}),
    });
    if (r.ok && !opts.fromLive && useStore.getState().bottomTab === "netlist" && st.netlistMode === "schematic") useStore.setState({ bottomTab: "plot" });
  } catch (e) {
    if (my !== seq) return;
    useStore.setState({ status: "error", simError: (e as Error).message });
  }
}

function toLiveOp(r: SimResult, nl: NetlistResult) {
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
  return { nodeV, partI, ok: true };
}

async function runLive() {
  const st = useStore.getState();
  if (!st.live || st.netlistMode === "custom") return;
  const my = ++liveSeq;
  const kind = st.circuit.analysis.kind;
  if (kind === "op") return runMain({ fromLive: true });
  const nl = generateNetlist(st.circuit, { analysis: "op", saveCurrents: true });
  if (nl.errors.length) {
    useStore.setState({ liveOp: null, simError: nl.errors.join("\n"), status: "error", resultNetlist: nl });
    return;
  }
  try {
    const r = await simulate(nl.text);
    if (my !== liveSeq) return;
    useStore.setState({ liveOp: r.ok ? toLiveOp(r, nl) : null, engineReady: true });
    if (!r.ok) useStore.setState({ status: "error", simError: r.errors.join("\n") });
  } catch {
    /* surfaced by runMain */
  }
  // keep plots live too, unless the analysis is slow
  if (lastMainMs < 1500) await runMain({ fromLive: true });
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
    if (s.circuit !== prev.circuit || s.live !== prev.live || s.netlistMode !== prev.netlistMode) {
      if (s.live && s.engineReady) scheduleLive();
      if (!s.live && prev.live) useStore.setState({ liveOp: null });
    }
  });
}

/**
 * The netlist a running (time-domain live) simulation uses, and how it carries on from an earlier
 * moment. ngspice can't edit a circuit in the middle of a run, and it reserves memory for a whole run
 * up front, so a running simulation is a chain of transient runs. Each one starts from the voltages
 * and inductor currents the one before had reached, with its sources shifted in time to match.
 */
import { ENCODER, ENCODER_STEP } from "../parts/encoder";
import type { Circuit, PartInstance } from "../model/types";
import { generateNetlist, spiceName, type NetlistResult } from "../model/netlist";
import { parseSpice } from "../model/units";
import { acPeriod } from "../model/measure";
import { getDef } from "../parts/library";
import type { Push } from "./balance";

/** Everything a run knew at one moment. */
export interface Moment {
  t: number;
  /** value of every saved vector, by its name in the results: "v(n001)", "i(l1)" */
  values: Map<string, number>;
  nl: NetlistResult;
  circuit: Circuit;
}

/** State handed to the next run: node voltages by node name, inductor currents by element name. */
export interface Carry {
  t: number;
  nodes: Map<string, number>;
  inductors: Map<string, number>;
  /** the circuit was changed: its wires' voltages are about to change, and only its parts' state carries on */
  edited: boolean;
  /** after an edit, each capacitor's voltage by element name: the nets it is on may not agree with it any more */
  charges: Map<string, number>;
  /** SPICE names (lower case) of the parts that were there before: their own starting values no longer apply */
  known: Set<string>;
}

/**
 * Holds a node while the starting point is solved, and lets go as soon as time moves. Stiff enough to
 * supply the currents of capacitors, which don't flow yet, but no stiffer: rounding errors in a node's
 * voltage would count as currents the solver can't settle. The heat and the latch of a fuse or a breaker
 * are held harder, since an edit can put a brief surge through it at that moment.
 */
const hold = (k: number, node: string, v: string | number, grip = 1, firm = /_(th|tr|h)$/i.test(node) ? 1e6 : 1e4) =>
  `Bochold${k} ${node} 0 I=(time > 0) ? 0 : ${firm * grip}*(V(${node})-(${String(v).replace(/^[{']|[}']$/g, "")}))`;

/** The transient netlist for a circuit, whatever analysis it has selected, with every pin's current measured. */
export function runningNetlist(c: Circuit, push?: Push): NetlistResult {
  return generateNetlist({ ...c, analysis: { ...c.analysis, kind: "tran" } }, { analysis: "main", saveCurrents: true, pinCurrents: true, ...(push ? { push } : {}) });
}

/** What a run depends on: the netlist without its title and its length. Moving a part doesn't change it. */
export const deckSignature = (nl: NetlistResult) => nl.text.slice(nl.text.indexOf("\n") + 1).replace(/^\.tran .*$/m, "");

/** Analyses and output requests of the user's own directives: a running simulation has its own. */
const OTHER_ANALYSIS = /^\s*\.(tran|ac|dc|op|noise|disto|tf|sens|pz|four|fourier|meas|measure|print|plot|probe|step|sp|pss|save)\b/i;
const OUR_SAVE = /^\.save all\b/i;

/** Split on spaces and commas, but not inside braces or quotes: SIN's arguments can be expressions. */
function args(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  let depth = 0;
  let quoted = false;
  for (const ch of s) {
    if (ch === "'") quoted = !quoted;
    else if (ch === "{" || ch === "(") depth++;
    else if (ch === "}" || ch === ")") depth--;
    if (!quoted && depth === 0 && /[\s,]/.test(ch)) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** A time argument moved back by `by` seconds: a number, or an expression in braces or quotes. */
function earlier(v: string, by: number): string {
  const n = /^[{']/.test(v) ? NaN : parseSpice(v);
  return Number.isNaN(n) ? `{(${v.replace(/^[{']|[}']$/g, "")})-(${by})}` : String(n - by);
}

/**
 * How firmly a wire is held after an edit (S). Its old voltage is only a hint then, which keeps a flip-flop
 * built of transistors in the state it was in. Held firmly, a wire that a new fuse or a closed switch now
 * feeds would draw a short circuit's current for a moment, and blow the fuse.
 */
const HINT = 0.01;

/** Longer than any run: a pulse without a period of its own happens once. */
const NEVER = "1e9";

/** One source's waveform as it looks from time `t0` on. */
function shiftWave(kind: string, body: string, t0: number, step: number): string {
  const a = args(body);
  const k = kind.toUpperCase();
  if (k === "SIN") {
    while (a.length < 4) a.push("0");
    if (t0) a[3] = earlier(a[3], t0);
  } else if (k === "PULSE") {
    // ngspice takes a missing width or period from the length of the run, which here means nothing
    const defaults = ["0", "0", "0", String(step), String(step), NEVER, NEVER];
    while (a.length < 7) a.push(defaults[a.length]);
    if (t0) a[2] = earlier(a[2], t0);
  } else if (k === "EXP") {
    const defaults = ["0", "0", "0", String(step), NEVER, String(step)];
    while (a.length < 6) a.push(defaults[a.length]);
    if (t0) [a[2], a[4]] = [earlier(a[2], t0), earlier(a[4], t0)];
  } else if (k === "PWL" && t0) {
    const n = a.map(parseSpice);
    if (n.length < 2 || n.some(Number.isNaN)) return `${kind}(${body})`;
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i] - t0, n[i + 1]]);
    const after = pts.filter((p) => p[0] > 0);
    const before = pts.filter((p) => p[0] <= 0).at(-1);
    const now = !after.length ? before![1] : !before ? after[0][1] : before[1] + ((after[0][1] - before[1]) * -before[0]) / (after[0][0] - before[0]);
    return `PWL(${[[0, now], ...after].flat().join(" ")})`;
  }
  return `${k}(${a.join(" ")})`;
}

const WAVE = /\b(SIN|PULSE|EXP|PWL)\s*\(/i;

/** A V or I line with its waveform shifted, finding the bracket that closes it. */
function shiftSource(line: string, t0: number, step: number): string {
  const m = WAVE.exec(line);
  if (!m) return line;
  const open = m.index + m[0].length;
  let depth = 1;
  let k = open;
  for (; k < line.length && depth; k++) depth += line[k] === "(" ? 1 : line[k] === ")" ? -1 : 0;
  if (depth) return line;
  return line.slice(0, m.index) + shiftWave(m[1], line.slice(open, k - 1), t0, step) + line.slice(k);
}

/** Join "+" continuation lines, so each element is one line. */
const unfold = (text: string) => text.replace(/\r/g, "").replace(/\n[ \t]*\+/g, " ").split("\n");

const swapNode = (l: string, k: number, node: string) => l.trim().split(/\s+/).map((w, j) => (j === k ? node : w)).join(" ");

/** An inductor that starts with current `i`: a source in series sets it while the starting point is solved. */
function coil(l: string, i: number): string[] {
  const [el, , b] = l.trim().split(/\s+/);
  return [swapNode(l, 2, `oc_i_${el}`), `Voc_${el} oc_i_${el} oc_j_${el} 0`, `Boc_${el} oc_j_${el} ${b} V=(time > 0) ? 0 : 1g*(I(Voc_${el})-(${i}))`];
}

/**
 * Nodes tied together by voltage sources move as one, and those tied to ground are where the sources put
 * them. Holding such a node as well would fight the source (after its value was edited, say) with an
 * enormous current. Returns the group each node belongs to: "0" for ground's.
 */
function rigid(lines: string[]): (n: string) => string {
  const up = new Map<string, string>();
  const find = (n: string): string => {
    const p = up.get(n);
    if (p === undefined || p === n) return n;
    const r = find(p);
    up.set(n, r);
    return r;
  };
  let depth = 0;
  for (const l of lines) {
    if (/^\s*\.subckt\b/i.test(l)) depth++;
    else if (/^\s*\.ends\b/i.test(l)) depth--;
    if (depth || !(/^[VEH]/i.test(l) || /^B\S+\s+\S+\s+\S+\s+V\s*=/i.test(l))) continue;
    const [, x, y] = l.toLowerCase().split(/\s+/);
    const [a, b] = [find(x), find(y)];
    if (a !== b) up.set(a === "0" ? b : a, a === "0" ? a : b);
  }
  return (n) => find(n.toLowerCase());
}

/**
 * The netlist of one run in the chain: `length` seconds with steps of at most `step`. With `carry` it
 * starts from that state at time carry.t; without, from the operating point, like any transient run.
 *
 * The state is not given as .ic lines: ngspice goes back to those for its first guess every time a
 * paused run resumes, and a circuit that remembers (a 555, a flip-flop, a thyristor) can then settle
 * the wrong way. Sources that only act at time 0 hold the nodes instead.
 */
export function buildDeck(nl: NetlistResult, opts: { step: number; length: number; carry?: Carry | null; options?: string; grip?: number }): string {
  const { step, length, carry } = opts;
  const t0 = carry?.t ?? 0;
  const out: string[] = [];
  const holds: string[] = [];
  const subs = new Map<string, string[]>();
  // definitions can hold definitions of their own
  const open: string[] = [];
  let sub = "";
  const wasThere = (el: string) => {
    const n = el.toLowerCase();
    for (const k of carry!.known) if (n === k || n.startsWith(`${k}_`)) return true;
    return false;
  };
  for (const raw of unfold(nl.text).slice(1)) {
    let l = raw;
    if (OTHER_ANALYSIS.test(l) && !OUR_SAVE.test(l)) continue;
    if (/^\s*\.end\s*$/i.test(l)) continue;
    const m = /^\s*\.subckt\s+(\S+)/i.exec(l);
    const ends = /^\s*\.ends\b/i.test(l);
    if (m) subs.set(m[1].toLowerCase(), []);
    const el = /^\s*([A-Za-z]\S*)/.exec(l)?.[1] ?? "";
    if (/^[VI]/i.test(el)) l = shiftSource(l, t0, step);
    if (/^\s*\.ic\b/i.test(l)) {
      // what was running already goes on from where it was; a new part's own starting point still counts
      for (const q of l.matchAll(/v\(\s*([^)]+?)\s*\)\s*=\s*(\{[^}]*\}|'[^']*'|\S+)/gi)) if (!carry?.nodes.has(q[1].toLowerCase())) holds.push(hold(holds.length, q[1], q[2]));
      continue;
    }
    if (carry) {
      // holds a capacitor at its starting voltage at time 0: only for a part that starts now
      if (/^B\S*_ic$/i.test(el) && (sub || wasThere(el.slice(1)))) continue;
      if (/^[BRCLEG]/i.test(el)) l = l.replace(/\btime\b/gi, `(time+${t0})`);
      const [, a, b] = l.trim().split(/\s+/);
      const q = /^C/i.test(el) && !sub ? carry.charges.get(el.toLowerCase()) : undefined;
      if (q !== undefined) {
        // the charge it has, whatever the net it is on now was at: they meet in the first step
        out.push(swapNode(l, 2, `oc_q_${el}`), `Boc_${el} oc_q_${el} ${b} V=(time > 0) ? 0 : V(${a},${b})-(${q})`);
        continue;
      }
      const i = /^L/i.test(el) && !sub ? carry.inductors.get(el.toLowerCase()) : undefined;
      if (i !== undefined) {
        out.push(...coil(l, i));
        continue;
      }
    }
    for (const name of open) if (!(ends && name === sub)) subs.get(name)!.push(l);
    if (m) open.push(m[1].toLowerCase());
    else if (ends) open.pop();
    sub = open.at(-1) ?? "";
    out.push(l);
  }
  const clones: string[] = [];
  if (carry) {
    // each use of a component with coils gets a definition of its own, to put its coils' currents in
    const own = (path: string, name: string): string => {
      const body = subs.get(name.toLowerCase());
      if (!body || ![...carry.inductors.keys()].some((n) => n.startsWith(`l.${path}.`))) return name;
      const id = `${name}_oc${clones.length}`;
      const at = clones.push("") - 1;
      const head = out.find((l) => /^\s*\.subckt\b/i.test(l) && l.trim().split(/\s+/)[1].toLowerCase() === name.toLowerCase())!;
      const lines = body.flatMap((l) => {
        const el = l.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
        const i = el.startsWith("l") ? carry.inductors.get(`l.${path}.${el}`) : undefined;
        if (i !== undefined) return coil(l, i);
        return [el.startsWith("x") ? instance(l, `${path}.${el}`) : l];
      });
      clones[at] = [head.replace(/(\.subckt\s+)\S+/i, `$1${id}`), ...lines, ".ends"].join("\n");
      return id;
    };
    const instance = (l: string, path: string) => {
      const w = l.trim().split(/\s+/);
      let k = w.findIndex((x, j) => j > 0 && (/=/.test(x) || /^params:/i.test(x)));
      // "name = value" with spaces: the name before the sign is a parameter too
      if (k > 0 && w[k] === "=") k--;
      k = (k < 0 ? w.length : k) - 1;
      w[k] = own(path, w[k]);
      return w.join(" ");
    };
    let depth = 0;
    out.forEach((l, k) => {
      if (/^\s*\.subckt\b/i.test(l)) depth++;
      else if (/^\s*\.ends\b/i.test(l)) depth--;
      else if (!depth && /^X/i.test(l)) out[k] = instance(l, l.trim().split(/\s+/)[0].toLowerCase());
    });
    const fixed = rigid(out);
    const held = new Set<string>();
    const nets = new Set([...nl.nets.netPoints.keys()].map((n) => n.toLowerCase()));
    // a node that went with an edit (a board's pin with nothing on it any more) would have only the hold on it,
    // and ngspice can't solve that once the hold lets go
    const there = new Set(out.flatMap((l) => (/^\s*[*.]/.test(l) ? [] : l.toLowerCase().split(/[\s(),]+/))));
    for (const [n, v] of carry.nodes) {
      const g = fixed(n);
      if (!n.includes(".") && !there.has(n)) continue;
      if (g === "0" || held.has(g)) continue;
      held.add(g);
      holds.push(carry.edited && nets.has(n) ? hold(holds.length, n, v, 1, HINT) : hold(holds.length, n, v, opts.grip));
    }
  }
  return [...out, ...clones, ...(opts.options ? [opts.options] : []), ...holds, `.tran ${step} ${length} 0 ${step}`, ".end"].join("\n");
}

/** The top-level elements of a netlist with their first two nodes, in lower case. */
function elements(text: string): { el: string; a: string; b: string }[] {
  const out: { el: string; a: string; b: string }[] = [];
  let depth = 0;
  for (const l of unfold(text).slice(1)) {
    if (/^\s*\.subckt\b/i.test(l)) depth++;
    else if (/^\s*\.ends\b/i.test(l)) depth--;
    else if (!depth && /^[A-Za-z]/.test(l)) {
      const [el, a, b] = l.toLowerCase().split(/\s+/);
      if (b !== undefined) out.push({ el, a, b });
    }
  }
  return out;
}

/** The names a part's elements are built from: its own, and its name with the letter SPICE needs in front. */
const elementNames = (nl: NetlistResult, p: PartInstance) => [nl.spiceNames.get(p.id), spiceName(p, "")].map((n) => n?.toLowerCase() ?? "");

/** Nodes inside an ESP32 board's regulator (src/parts/esp32.ts): "bu1_reg_x". */
const BOARD_REG = /^b.+_reg_[a-z]$/;

/** The part's insides start afresh: it was replaced, reset or switched (a new fuse is a cold one). */
const renewed = (a: PartInstance, b: PartInstance) => a.type !== b.type || a.params.state !== b.params.state;

/**
 * State for a run of `circuit` that continues from `from`. The circuit may have been edited since:
 * nets are numbered afresh by every edit, so voltages follow the parts' pins, not the net names. A
 * capacitor keeps its charge when it is wired somewhere else, and a new part starts with none.
 */
export function carryOver(from: Moment, nl: NetlistResult, circuit: Circuit): Carry {
  const nodes = new Map<string, number>();
  const inductors = new Map<string, number>();
  const volt = (net: string) => (net === "0" ? 0 : from.values.get(`v(${net.toLowerCase()})`));

  // 1. nets
  const votes = new Map<string, Map<number, number>>();
  for (const p of circuit.parts) {
    const now = nl.nets.pinNets.get(p.id);
    const was = from.nl.nets.pinNets.get(p.id);
    const old = from.circuit.parts.find((q) => q.id === p.id);
    if (!now || !was || old?.type !== p.type) continue;
    now.forEach((net, k) => {
      const v = was[k] === undefined ? undefined : volt(was[k]);
      if (v === undefined) return;
      if (net !== "0") {
        const all = votes.get(net) ?? new Map<number, number>();
        all.set(v, (all.get(v) ?? 0) + 1);
        votes.set(net, all);
      }
    });
  }
  for (const [net, all] of votes) nodes.set(net.toLowerCase(), [...all].sort((a, b) => b[1] - a[1])[0][0]);

  // 2. nodes and inductors inside parts, by name; a renamed part's go by its new name
  const names = new Map<string, string | null>();
  const known = new Set<string>();
  for (const old of from.circuit.parts) {
    if (!nl.spiceNames.has(old.id) && !from.nl.spiceNames.has(old.id)) continue;
    const p = circuit.parts.find((q) => q.id === old.id);
    const now = p && elementNames(nl, p);
    elementNames(from.nl, old).forEach((a, k) => {
      const b = now?.[k];
      if (!a) return;
      names.set(a, p && b && !renewed(old, p) ? b : null);
      if (p && b && old.type === p.type) known.add(b);
    });
  }
  // longest first: "r1_a" belongs to a part R1_A rather than to R1
  const byLength = [...names].sort((a, b) => b[0].length - a[0].length);
  /** a name inside a part, in the new netlist; null when its part is gone or was renewed */
  const inside = (n: string): string | null | undefined => {
    for (const [a, b] of byLength) {
      const k = n.indexOf(a);
      // the part's name, after the letters of the element it is in ("l" + "rk1" + "_l", "l.x" + "coil1" + ".lp")
      if (k < 0 || !/^([a-z]\.)*[a-z]?$/.test(n.slice(0, k)) || !/^([_.#]|$)/.test(n.slice(k + a.length))) continue;
      return b === null ? null : n.slice(0, k) + b + n.slice(k + a.length);
    }
    return undefined;
  };
  const edited = deckSignature(from.nl) !== deckSignature(nl);
  const nets = new Set([...from.nl.nets.netPoints.keys()].map((n) => n.toLowerCase()));
  for (const [vec, v] of from.values) {
    const m = /^([vi])\((.+)\)$/.exec(vec);
    if (!m || !Number.isFinite(v)) continue;
    const [, kind, n] = m;
    if (kind === "v") {
      if (nets.has(n) || /^ocp\d+$/.test(n) || n.includes("#")) continue;
      // a board's regulator finds its own state: with another supply on its output the old one makes no sense
      if (edited && BOARD_REG.test(n)) continue;
      const to = inside(n);
      if (to) nodes.set(to, v);
    } else if (n.startsWith("l")) {
      const to = inside(n);
      if (to) inductors.set(to, v);
    }
  }

  // 3. a capacitor keeps its charge, wherever it is wired now; a new one is empty, and a new coil carries nothing
  const charges = new Map<string, number>();
  const before = new Map(elements(from.nl.text).map((e) => [e.el, e]));
  const old = new Map([...before.keys()].map((el) => [inside(el) ?? "", before.get(el)!]));
  const all = elements(nl.text);
  const preset = new Set(all.filter((e) => /^b.*_ic$/.test(e.el)).map((e) => e.el.slice(1, -3)));
  for (const e of edited ? all : []) {
    const was = old.get(e.el);
    if (e.el.startsWith("l") && !was && !inductors.has(e.el)) inductors.set(e.el, 0);
    if (!e.el.startsWith("c") || BOARD_REG.test(e.el.slice(1))) continue;
    if (!was) {
      if (!preset.has(e.el)) charges.set(e.el, 0);
      continue;
    }
    const [a, b] = [volt(was.a), volt(was.b)];
    if (a !== undefined && b !== undefined) charges.set(e.el, a - b);
  }
  return { t: from.t, nodes, inductors, edited, charges, known };
}

const PULSES = new Set(["vpulse", "ipulse"]);

/** Periods of the circuit's repeating sources. */
export function sourcePeriods(c: Circuit): number[] {
  const out: number[] = [];
  for (const p of c.parts) {
    if (PULSES.has(p.type)) out.push(parseSpice(p.params.period ?? "1m"));
    else if (p.type === "vsin" || p.type === "isin" || p.type === "mains") {
      const f = parseSpice(p.params.freq ?? getDef(p.type).params.find((q) => q.key === "freq")!.default);
      out.push(1 / f);
    }
  }
  const slow = acPeriod(c);
  return [...out, ...(slow ? [slow] : [])].filter((T) => T > 0 && Number.isFinite(T));
}

/**
 * Simulated seconds per real second to start with: one cycle of the slowest source a second. A
 * circuit with no such source plays its transient settings in 5 s, or runs in real time.
 */
export function autoRate(c: Circuit): number {
  const tran = c.analysis.kind === "tran";
  const stop = tran ? parseSpice(c.analysis.tran.stop) : NaN;
  // a pulse whose period is longer than the run is a single step, not something to wait for
  const T = sourcePeriods(c).filter((q) => !(stop > 0) || q <= stop);
  if (T.length) return Math.max(...T);
  return stop > 0 ? stop / 5 : 1;
}

/** Largest time step: fine enough for the picture, and for the fastest source. */
export function stepFor(c: Circuit, rate: number): number {
  const fastest = Math.min(...sourcePeriods(c), Infinity) / 40;
  const asked = c.analysis.kind === "tran" ? parseSpice(c.analysis.tran.step) : NaN;
  // the user's own step, unless it is so fine that it would only slow the picture down
  const own = asked > 0 ? Math.max(asked, rate / 5000) : Infinity;
  return Number(Math.min(rate / 200, fastest, own, c.parts.some((p) => p.type === ENCODER) ? ENCODER_STEP : Infinity).toPrecision(3));
}

import type { SimResult, Vector } from "../sim/engine";
import { parseSpice } from "../model/units";
import { unitOf, xInfo } from "./data";

/**
 * Expression traces: a signal computed from others, such as V(out)/V(in) for a gain, V(a)-V(b) for a
 * differential voltage or V(out)*I(R1) for power. Works sample by sample, in complex numbers for a
 * frequency response (so V(out)/V(in) gives the transfer function, magnitude and phase). d() and
 * integ() work along the x axis of a transient run or a DC sweep.
 *
 * Grammar: sum := term (('+'|'-') term)*; term := unary (('*'|'/') unary)*;
 * unary := '-' unary | atom; atom := number | signal | fn '(' sum ')' | ('d'|'integ') '(' sum ')' | '(' sum ')'.
 * A signal is a vector name (v(out), i(r1)), or a label shown in the signal list ("V(out)", "I(R1)").
 */
type C = [number, number];
type Eval = (k: number) => C;
/** Powers of volt, ampere and second: [1, 1, 0] is a watt. null: no meaningful unit; "any": a bare number, which takes the other side's unit. */
type Dim = [number, number, number] | null | "any";
interface Node {
  f: Eval;
  d: Dim;
}

const DIMS: Record<string, Dim> = {
  V: [1, 0, 0],
  A: [0, 1, 0],
  W: [1, 1, 0],
  Ω: [1, -1, 0],
  S: [-1, 1, 0],
  s: [0, 0, 1],
  C: [0, 1, 1],
  J: [1, 1, 1],
  "V·s": [1, 0, 1],
  "V/s": [1, 0, -1],
  "A/s": [0, 1, -1],
};
const UNITS: Record<string, string> = Object.fromEntries(Object.entries(DIMS).map(([unit, d]) => [String(d), unit]));
/** The vector type each unit is stored as: it picks the unit and the axis (currents go on the right). */
const TYPES: Record<string, string> = { V: "voltage", A: "current", W: "power", Ω: "resistance", S: "conductance" };

/** The unit of a sum: both sides', when they agree. */
const sumDim = (a: Dim, b: Dim): Dim => (a === "any" ? b : b === "any" ? a : a && b && String(a) === String(b) ? a : null);
const mulDim = (a: Dim, b: Dim, s: 1 | -1): Dim => {
  if (!a || !b) return null;
  if (a === "any" && b === "any") return "any";
  const [p, q] = [a === "any" ? [0, 0, 0] : a, b === "any" ? [0, 0, 0] : b];
  return [p[0] + s * q[0], p[1] + s * q[1], p[2] + s * q[2]];
};

const FNS: Record<string, (a: C) => C> = {
  abs: ([a, b]) => [Math.hypot(a, b), 0],
  sqrt: ([a, b]) => {
    const r = Math.sqrt(Math.hypot(a, b));
    const t = Math.atan2(b, a) / 2;
    return [r * Math.cos(t), r * Math.sin(t)];
  },
  db: ([a, b]) => [20 * Math.log10(Math.hypot(a, b) || 1e-300), 0],
};

/**
 * The slope of y over x at each point. Inside, the slopes on both sides, each weighted by the other
 * side's step: exact for a parabola, and never outside the two where the steps differ a lot, as they
 * do at a switching edge. At the ends, the one slope there is.
 */
function derivative(x: number[], y: number[]): number[] {
  const slope = (k: number) => (x[k + 1] === x[k] ? NaN : (y[k + 1] - y[k]) / (x[k + 1] - x[k]));
  return y.map((_, k) => {
    const left = k > 0 ? slope(k - 1) : NaN;
    const right = k < y.length - 1 ? slope(k) : NaN;
    if (k === 0) return right;
    if (k === y.length - 1) return left;
    const h = x[k] - x[k - 1];
    const j = x[k + 1] - x[k];
    return (left * j + right * h) / (h + j);
  });
}

/** The running area under y from the first point, by trapezoids. A stretch without values adds nothing. */
function integral(x: number[], y: number[]): number[] {
  let sum = 0;
  return y.map((v, k) => {
    const step = k ? ((v + y[k - 1]) / 2) * (x[k] - x[k - 1]) : 0;
    if (Number.isFinite(step)) sum += step;
    return Number.isFinite(v) ? sum : NaN;
  });
}

export class ExprError extends Error {}

/** Find a vector by its name or label, ignoring case; a swept run's suffix ("@ R1=2k") is kept as given. */
function resolver(r: SimResult, labels: Record<string, string>, run?: string, aliases?: ReadonlyMap<string, string>) {
  const byName = new Map<string, Vector>();
  for (const v of r.vectors) byName.set(v.name.toLowerCase(), v);
  for (const v of r.vectors) {
    const l = labels[v.name];
    if (!l) continue;
    // a swept run's label is "V(out) @ R1=2k": findable whole, and by its base for the first run
    for (const key of [l, l.split(" @ ")[0]]) if (!byName.has(key.toLowerCase())) byName.set(key.toLowerCase(), v);
  }
  // a probe is listed by its bare name, but V(out) is how people write the voltage it reads
  for (const v of r.vectors) {
    const l = labels[v.name];
    if (!l || /[()]/.test(l.split(" @ ")[0])) continue;
    const [base, at] = l.split(" @ ");
    const f = v.type === "voltage" ? "v" : v.type === "current" ? "i" : null;
    if (f) for (const key of [`${f}(${base})${at ? ` @ ${at}` : ""}`, `${f}(${base})`]) if (!byName.has(key.toLowerCase())) byName.set(key.toLowerCase(), v);
  }
  return (name: string): Vector | undefined => {
    const k = name.toLowerCase().replace(/\s+/g, "");
    const alias = aliases?.get(k);
    const known = (run ? byName.get(`${k} @ ${run}`.toLowerCase()) : undefined) ?? byName.get(k);
    if (!known && alias) return (run ? byName.get(`${alias} @ ${run}`.toLowerCase()) : undefined) ?? byName.get(alias);
    return known ?? [...byName.entries()].find(([n]) => n.replace(/\s+/g, "") === k)?.[1];
  };
}

/** Compile an expression; throws ExprError with a readable message. */
export function compileExpr(src: string, r: SimResult, labels: Record<string, string> = {}, run?: string, aliases?: ReadonlyMap<string, string>): { at: Eval; unit: string } {
  const find = resolver(r, labels, run, aliases);
  let pos = 0;
  const ws = () => {
    while (src[pos] === " ") pos++;
  };
  const peek = () => (ws(), src[pos]);
  const expect = (ch: string) => {
    if (peek() !== ch) throw new ExprError(`expected "${ch}" at position ${pos + 1}`);
    pos++;
  };
  const sum = (): Node => {
    let a = term();
    for (;;) {
      const op = peek();
      if (op !== "+" && op !== "-") return a;
      pos++;
      const b = term();
      const l = a;
      a = { f: op === "+" ? (k) => add(l.f(k), b.f(k)) : (k) => add(l.f(k), neg(b.f(k))), d: sumDim(l.d, b.d) };
    }
  };
  const term = (): Node => {
    let a = unary();
    for (;;) {
      const op = peek();
      if (op !== "*" && op !== "/") return a;
      pos++;
      const b = unary();
      const l = a;
      a = op === "*" ? { f: (k) => mul(l.f(k), b.f(k)), d: mulDim(l.d, b.d, 1) } : { f: (k) => div(l.f(k), b.f(k)), d: mulDim(l.d, b.d, -1) };
    }
  };
  const unary = (): Node => {
    if (peek() === "-") {
      pos++;
      const a = unary();
      return { f: (k) => neg(a.f(k)), d: a.d };
    }
    return atom();
  };
  const atom = (): Node => {
    const ch = peek();
    if (ch === "(") {
      pos++;
      const a = sum();
      expect(")");
      return a;
    }
    // a number, with an optional SPICE suffix (1k, 2.2u)
    const num = /^(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)([a-zA-Zµ]*)/i.exec(src.slice(pos));
    if (num) {
      pos += num[0].length;
      const v = parseSpice(num[0]);
      if (!Number.isFinite(v)) throw new ExprError(`"${num[0]}" isn't a number`);
      return { f: () => [v, 0], d: "any" };
    }
    const id = /^[a-zA-Z_][\w.]*/.exec(src.slice(pos));
    if (!id) throw new ExprError(ch === undefined ? "the expression ends too early" : `unexpected "${ch}" at position ${pos + 1}`);
    pos += id[0].length;
    const name = id[0];
    if (peek() !== "(") throw new ExprError(`"${name}" needs brackets: write V(${name}) for a voltage, I(${name}) for a current`);
    // a signal like v(out) or i(r1): take the text up to the matching bracket
    if (/^[vi]$/i.test(name) || /^@/.test(name)) {
      const start = pos;
      let depth = 0;
      for (; pos < src.length; pos++) {
        if (src[pos] === "(") depth++;
        else if (src[pos] === ")" && --depth === 0) break;
      }
      if (depth !== 0) throw new ExprError(`missing ")" after ${name}`);
      pos++;
      const ref = `${name}${src.slice(start, pos)}`;
      const v = find(ref);
      if (!v) throw new ExprError(`no signal called ${ref} in this run`);
      const re = v.re;
      const im = v.im;
      return { f: (k) => [re[k] ?? NaN, im?.[k] ?? 0], d: DIMS[unitOf(v)] ?? null };
    }
    const kind = name.toLowerCase();
    const fn = FNS[kind];
    const along = kind === "d" || kind === "integ";
    if (!fn && !along) throw new ExprError(`unknown function "${name}" (use abs, sqrt, db, d or integ)`);
    if (along && r.kind !== "tran" && r.kind !== "dc") throw new ExprError(`${kind}() works on a transient run or a DC sweep`);
    expect("(");
    const a = sum();
    expect(")");
    if (along) {
      const x = r.x?.re ?? [];
      const y = (kind === "d" ? derivative : integral)(x, x.map((_, k) => a.f(k)[0]));
      // the x axis is time, or the swept source's volts or amps
      const dx = DIMS[r.kind === "tran" ? "s" : xInfo(r).unit] ?? null;
      return { f: (k) => [y[k] ?? NaN, 0], d: mulDim(a.d, dx, kind === "d" ? -1 : 1) };
    }
    return { f: (k) => fn(a.f(k)), d: kind === "abs" ? a.d : kind === "sqrt" && Array.isArray(a.d) ? [a.d[0] / 2, a.d[1] / 2, a.d[2] / 2] : null };
  };
  const at = sum();
  if (peek() !== undefined) throw new ExprError(`unexpected "${src[pos]}" at position ${pos + 1}`);
  const unit = Array.isArray(at.d) ? (UNITS[at.d.join(",")] ?? "") : "";
  return { at: at.f, unit };
}

const add = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]];
const neg = (a: C): C => [-a[0], -a[1]];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a: C, b: C): C => {
  const d = b[0] * b[0] + b[1] * b[1];
  return d === 0 ? [NaN, NaN] : [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};

/** The prefix that marks a computed trace's vector name. */
export const EXPR_PREFIX = "= ";

/**
 * Evaluate an expression over a whole result. For a sweep, one vector per run (each run's own
 * signals); otherwise one vector. Throws ExprError. `aliases` are further names for signals, in lower
 * case, to the vector each stands for: any pin of a net, "v(q1.c)" to "v(n003)".
 */
export function evalExpr(src: string, r: SimResult, labels: Record<string, string> = {}, runs: string[] = [], aliases?: ReadonlyMap<string, string>): Vector[] {
  const n = r.x?.re.length ?? r.vectors[0]?.re.length ?? 0;
  const one = (run?: string): Vector => {
    const { at, unit } = compileExpr(src, r, labels, run, aliases);
    const re = new Array<number>(n);
    const im = r.complex ? new Array<number>(n) : undefined;
    for (let k = 0; k < n; k++) {
      const [a, b] = at(k);
      re[k] = a;
      if (im) im[k] = b;
    }
    // the type picks the axis: currents go on the right, everything else on the left
    return { name: `${EXPR_PREFIX}${src.trim()}${run ? ` @ ${run}` : ""}`, type: TYPES[unit] ?? (unit ? `unit:${unit}` : "expression"), re, im };
  };
  return runs.length ? runs.map(one) : [one()];
}

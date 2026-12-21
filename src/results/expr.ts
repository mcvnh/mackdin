import type { SimResult, Vector } from "../sim/engine";
import { parseSpice } from "../model/units";

/**
 * Expression traces: a signal computed from others, such as V(out)/V(in) for a gain, V(a)-V(b) for a
 * differential voltage or V(out)*I(R1) for power. Works sample by sample, in complex numbers for a
 * frequency response (so V(out)/V(in) gives the transfer function, magnitude and phase).
 *
 * Grammar: sum := term (('+'|'-') term)*; term := unary (('*'|'/') unary)*;
 * unary := '-' unary | atom; atom := number | signal | fn '(' sum ')' | '(' sum ')'.
 * A signal is a vector name (v(out), i(r1)), or a label shown in the signal list ("V(out)", "I(R1)").
 */
type C = [number, number];
type Node = (k: number) => C;

const FNS: Record<string, (a: C) => C> = {
  abs: ([a, b]) => [Math.hypot(a, b), 0],
  sqrt: ([a, b]) => {
    const r = Math.sqrt(Math.hypot(a, b));
    const t = Math.atan2(b, a) / 2;
    return [r * Math.cos(t), r * Math.sin(t)];
  },
  db: ([a, b]) => [20 * Math.log10(Math.hypot(a, b) || 1e-300), 0],
};

export class ExprError extends Error {}

/** Find a vector by its name or label, ignoring case; a swept run's suffix ("@ R1=2k") is kept as given. */
function resolver(r: SimResult, labels: Record<string, string>, run?: string) {
  const byName = new Map<string, Vector>();
  for (const v of r.vectors) byName.set(v.name.toLowerCase(), v);
  for (const v of r.vectors) {
    const l = labels[v.name];
    if (!l) continue;
    // a swept run's label is "V(out) @ R1=2k": findable whole, and by its base for the first run
    for (const key of [l, l.split(" @ ")[0]]) if (!byName.has(key.toLowerCase())) byName.set(key.toLowerCase(), v);
  }
  return (name: string): Vector | undefined => {
    const k = name.toLowerCase().replace(/\s+/g, "");
    return (run ? byName.get(`${k} @ ${run}`.toLowerCase()) : undefined) ?? byName.get(k) ?? [...byName.entries()].find(([n]) => n.replace(/\s+/g, "") === k)?.[1];
  };
}

/** Compile an expression; throws ExprError with a readable message. */
export function compileExpr(src: string, r: SimResult, labels: Record<string, string> = {}, run?: string): { at: Node; unit: string } {
  const find = resolver(r, labels, run);
  let pos = 0;
  const units = new Set<string>();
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
      a = op === "+" ? (k) => add(l(k), b(k)) : (k) => add(l(k), neg(b(k)));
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
      a = op === "*" ? (k) => mul(l(k), b(k)) : (k) => div(l(k), b(k));
    }
  };
  const unary = (): Node => {
    if (peek() === "-") {
      pos++;
      const a = unary();
      return (k) => neg(a(k));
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
      return () => [v, 0];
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
      units.add(v.type === "current" ? "A" : "V");
      const re = v.re;
      const im = v.im;
      return (k) => [re[k] ?? NaN, im?.[k] ?? 0];
    }
    const fn = FNS[name.toLowerCase()];
    if (!fn) throw new ExprError(`unknown function "${name}" (use abs, sqrt or db)`);
    expect("(");
    const a = sum();
    expect(")");
    return (k) => fn(a(k));
  };
  const at = sum();
  if (peek() !== undefined) throw new ExprError(`unexpected "${src[pos]}" at position ${pos + 1}`);
  // a plain unit only when it's obvious (one kind of signal, added/subtracted); otherwise none
  const unit = /[*/]/.test(src) ? (/^\s*[vV]\(.*\)\s*\*\s*[iI]\(|^\s*[iI]\(.*\)\s*\*\s*[vV]\(/.test(src) ? "W" : "") : units.size === 1 ? [...units][0] : "";
  return { at, unit };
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
 * signals); otherwise one vector. Throws ExprError.
 */
export function evalExpr(src: string, r: SimResult, labels: Record<string, string> = {}, runs: string[] = []): Vector[] {
  const n = r.x?.re.length ?? r.vectors[0]?.re.length ?? 0;
  const one = (run?: string): Vector => {
    const { at, unit } = compileExpr(src, r, labels, run);
    const re = new Array<number>(n);
    const im = r.complex ? new Array<number>(n) : undefined;
    for (let k = 0; k < n; k++) {
      const [a, b] = at(k);
      re[k] = a;
      if (im) im[k] = b;
    }
    // the type picks the axis: currents go on the right, everything else on the left
    return { name: `${EXPR_PREFIX}${src.trim()}${run ? ` @ ${run}` : ""}`, type: unit === "A" ? "current" : unit === "V" ? "voltage" : unit === "W" ? "power" : "expression", re, im };
  };
  return runs.length ? runs.map(one) : [one()];
}

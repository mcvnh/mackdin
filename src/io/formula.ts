import { parseSpice } from "../model/units";
import { ltNumber } from "./ltspice";

const FNS: Record<string, (...a: number[]) => number> = { sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log, log10: Math.log10, sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan, int: Math.trunc, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max, pow: Math.pow, pwr: (x, y) => Math.abs(x) ** y };
const fnOf = (name: string) => (Object.hasOwn(FNS, name) ? FNS[name] : undefined);

/** The names that .param lines define, in lower case, with what they stand for. */
export function paramsOf(lines: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of lines) {
    const m = /^\.params?\s+(.*)$/is.exec(l);
    for (const one of m?.[1].split(/(?<![\w.])(?=[a-z_]\w*\s*=(?!=))/i) ?? []) {
      const at = one.indexOf("=");
      if (at > 0) out.set(one.slice(0, at).trim().toLowerCase(), one.slice(at + 1).trim().replace(/,$/, ""));
    }
  }
  return out;
}

/**
 * What a number or a formula of .param names comes to: 10k, {D/f}, 1/{f}. NaN when it uses anything else.
 * For the few places that need a number now; everywhere else a formula stays one, and ngspice works it out.
 */
export function calculate(text: string, params: Map<string, string>, depth = 0): number {
  if (depth > 20 || text.length > 500) return NaN;
  const src = text.replace(/[µμ]/g, "u").replace(/[{}'"]/g, (c) => (c === "{" ? "(" : c === "}" ? ")" : " "));
  const tokens = src.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z]*|[a-z_]\w*|\*\*|[-+*/(),]|\S/gi) ?? [];
  let i = 0;
  let nested = 0;
  const atom = (): number => {
    const t = tokens[i++];
    if (t === undefined) return NaN;
    if (t === "(") {
      if (++nested > 50) return NaN;
      const v = sum();
      nested--;
      return tokens[i++] === ")" ? v : NaN;
    }
    if (/^[\d.]/.test(t)) return parseSpice(ltNumber(t) ?? "");
    if (!/^[a-z_]/i.test(t)) return NaN;
    const name = t.toLowerCase();
    if (tokens[i] === "(") {
      i++;
      const args = [sum()];
      while (tokens[i] === ",") i++, args.push(sum());
      return tokens[i++] === ")" ? (fnOf(name)?.(...args) ?? NaN) : NaN;
    }
    const known = params.get(name);
    if (known !== undefined) return calculate(known, params, depth + 1);
    return name === "pi" ? Math.PI : name === "e" ? Math.E : NaN;
  };
  const signed = (): number => {
    let sign = 1;
    while (tokens[i] === "-" || tokens[i] === "+") if (tokens[i++] === "-") sign = -sign;
    const v = atom();
    return sign * (tokens[i] === "**" ? (i++, v ** signed()) : v);
  };
  const product = (): number => {
    let v = signed();
    while (tokens[i] === "*" || tokens[i] === "/") v = tokens[i++] === "*" ? v * signed() : v / signed();
    return v;
  };
  function sum(): number {
    let v = product();
    while (tokens[i] === "+" || tokens[i] === "-") v = tokens[i++] === "+" ? v + product() : v - product();
    return v;
  }
  const v = sum();
  return i === tokens.length && Number.isFinite(v) ? v : NaN;
}

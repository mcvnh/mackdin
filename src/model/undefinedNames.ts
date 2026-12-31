/**
 * Finds names a netlist uses as values but never defines ("{R}" with no `.param R=…`). ngspice doesn't
 * refuse these: it stops answering, and the app would wait out the 30 s timeout. So they must be
 * caught before a run.
 *
 * Only plain names are reported. An unknown function ("foo(2)") hangs too, but the list of functions
 * depends on where they're used, and wrongly refusing a working model would be worse.
 */

export interface UndefinedName {
  name: string;
  /** the first word of the line that uses it: an element ("R1") or a statement (".tran") */
  at: string;
  /** the subcircuit that line is in, if any */
  inside?: string;
}

/** Names ngspice knows in any expression. ("pi" and "e" are not among them: "{pi*1k}" hangs.) */
const BUILT_IN = new Set(["time", "temper", "hertz", "and", "or", "not"]);
/** ...and in a formula that ngspice evaluates as it runs (a B source, or one that reads V(…) or I(…)). */
const FORMULA_BUILT_IN = new Set(["pi", "e"]);

const NUMBER = /(?<![\w.])(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-zµμ]*/gi;
/** "name =" or "name(args) =", but not a comparison "a == b" */
const DEFINITION = /([a-z_]\w*)\s*(?:\(([^)]*)\))?\s*=(?!=)/gi;
const READS_SIGNAL = /\b[vi]\s*\([^()]*\)/gi;

interface Scope {
  names: Set<string>;
  parent?: Scope;
  subckt?: string;
}
interface Line {
  text: string;
  scope: Scope;
  /** names that mean something on this line only (a function's arguments) */
  own: Set<string>;
}

/** Statements with their "+" continuation lines joined and comments dropped; the title line is skipped. */
export function statements(netlist: string): string[] {
  const out: string[] = [];
  for (const raw of netlist.split("\n").slice(1)) {
    const l = raw.replace(/;.*$/, "").trim();
    if (!l || l.startsWith("*")) continue;
    if (l.startsWith("+") && out.length) out[out.length - 1] += ` ${l.slice(1).trim()}`;
    else out.push(l);
  }
  return out;
}

const split = (args: string | undefined) => (args ?? "").toLowerCase().split(",").map((a) => a.trim()).filter(Boolean);

/** Names used in an expression, without numbers, functions and the nodes in V(…) or I(…). */
function namesIn(expr: string): { name: string; formula: boolean }[] {
  const formula = expr.search(READS_SIGNAL) >= 0;
  const bare = expr.replace(READS_SIGNAL, " 0 ").replace(NUMBER, " ");
  return [...bare.matchAll(/[a-z_]\w*(?!\w)(?!\s*[(=])/gi)].map((m) => ({ name: m[0], formula }));
}

export function undefinedNames(netlist: string): UndefinedName[] {
  // what an included file or a control script defines can't be seen from here
  if (/^\s*\.(control|lib|inc|include)\b/im.test(netlist.replace(/^\s*\.include modelcard\..*$/gim, ""))) return [];

  // definitions count wherever they are in their scope, so collect them all first
  const root: Scope = { names: new Set() };
  let scope = root;
  const lines: Line[] = [];
  for (const text of statements(netlist)) {
    const word = text.split(/\s+/)[0].toLowerCase();
    const own = new Set<string>();
    if (word === ".subckt") {
      scope = { names: new Set(), parent: scope, subckt: text.split(/\s+/)[1] };
      for (const m of text.matchAll(DEFINITION)) scope.names.add(m[1].toLowerCase());
    } else if (word === ".param") {
      for (const m of text.slice(6).matchAll(DEFINITION)) {
        scope.names.add(m[1].toLowerCase());
        for (const a of split(m[2])) own.add(a);
      }
    } else if (word === ".func") for (const a of split(/\(([^)]*)\)/.exec(text)?.[1])) own.add(a);
    lines.push({ text, scope, own });
    if (word === ".ends" && scope.parent) scope = scope.parent;
  }

  const defined = (n: string, l: Line) => {
    if (BUILT_IN.has(n) || l.own.has(n)) return true;
    for (let s: Scope | undefined = l.scope; s; s = s.parent) if (s.names.has(n)) return true;
    return false;
  };

  const found = new Map<string, UndefinedName>();
  for (const l of lines) {
    const at = l.text.split(/\s+/)[0];
    const source = /^b/i.test(at);
    let exprs = [...l.text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
    if (/^\.param$/i.test(at)) exprs = [l.text.slice(6).replace(DEFINITION, " ")];
    else if (source) {
      const f = /\b[vi]\s*=\s*(.+)$/i.exec(l.text);
      if (f) exprs = [f[1]];
    }
    for (const e of exprs)
      for (const { name, formula } of namesIn(e)) {
        const n = name.toLowerCase();
        if (defined(n, l) || ((source || formula) && FORMULA_BUILT_IN.has(n)) || found.has(n)) continue;
        found.set(n, { name, at, ...(l.scope.subckt ? { inside: l.scope.subckt } : {}) });
      }
  }
  return [...found.values()];
}

export const undefinedMessage = (name: string, where: string) =>
  `${where} uses "${name}", which isn't defined. Type a number such as 4.7k, or give it a value under Extra SPICE directives, like .param ${name}=1k`;

/** The .param, .func and .model statements in extra directives: values and parts need them in every run, not only the main one. */
export const definitions = (extra: string): string[] => statements(`\n${extra}`).filter((l) => /^\.(param|func|model)\s/i.test(l));

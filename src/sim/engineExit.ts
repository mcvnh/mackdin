/**
 * ngspice ends its own program on some mistakes, such as a missing bracket in a formula. In here that
 * stopped it without a word: the engine's promise never settles, and the user waited out the time limit for
 * advice that had nothing to do with it. It does print why, so a run watches for that.
 */
const LAST_WORDS = /fatal error in ngspice, exit|Program terminated with exit|tvprintf failed/i;

export class EngineExit extends Error {}

/** On a mistake in a {formula} it asks this, and again without end, for nobody is there to answer. */
const ASKS = /run spice anyway/i;
/** Thrown through ngspice, to get it out of that loop. */
class Stop extends Error {}

interface Asyncify {
  handleSleep(start: (wake: (v?: unknown) => void) => void): unknown;
  handleAsync(f: () => Promise<unknown>): unknown;
}

interface Stream {
  stream_ops: { write(...a: unknown[]): unknown };
}

/** Lets an engine be stopped while it asks. Call it once, when the engine has started. */
export function stoppable(sim: object) {
  const own = sim as { info?: string; spiceModule?: { Asyncify?: Asyncify; FS?: { streams?: Stream[] } } };
  const a = own.spiceModule?.Asyncify;
  const out = own.spiceModule?.FS?.streams?.[1];
  if (!a?.handleSleep || !out) return;
  const ops = out.stream_ops;
  out.stream_ops = {
    ...ops,
    write(...args) {
      const n = ops.write(...args);
      if (!ASKS.test((own.info ?? "").slice(-200))) return n;
      watching.get(sim)?.();
      throw new Stop();
    },
  };
  // the Stop comes out here, and would go on as an error of the page's own
  a.handleAsync = (f) =>
    a.handleSleep((wake) => {
      f().then(wake).catch((e) => {
        if (e instanceof Stop) return;
        // a crash: ngspice read past the end of a formula, or ran out of room for a very long one
        const end = watching.get(sim);
        if (!end) throw e;
        end();
      });
    });
}

interface Watched {
  getError(): string[];
}
const watching = new WeakMap<object, (() => void) | null>();

/** What `run` gives for a netlist, or an EngineExit when ngspice ends itself during it. That engine is then of no more use. */
export function orExit<T>(sim: Watched, deck: string, run: () => Promise<T>): Promise<T> {
  const open = unclosed(deck);
  if (open) return Promise.reject(open);
  if (!watching.has(sim)) {
    // everything ngspice prints is added to this field as it comes
    let info = "";
    Object.defineProperty(sim, "info", {
      configurable: true,
      get: () => info,
      set: (text: string) => {
        info = text;
        if (LAST_WORDS.test(text.slice(-200))) watching.get(sim)?.();
      },
    });
  }
  return new Promise<T>((resolve, reject) => {
    watching.set(sim, () => {
      watching.set(sim, null);
      reject(new EngineExit(exitMessage(sim.getError(), deck)));
    });
    run()
      .finally(() => watching.set(sim, null))
      .then(resolve, reject);
  });
}

/** Not even given to ngspice, so the engine is as good as before. */
export class Unclosed extends Error {}

/** ngspice doesn't see that a V( isn't closed: it reads on into whatever is in memory after it. */
export function unclosed(deck: string): Unclosed | null {
  const lines = deck.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*b/i.test(lines[i]) || !i) continue;
    let line = lines[i].trim();
    while (/^\s*\+/.test(lines[i + 1] ?? "")) line += ` ${lines[++i].trim().slice(1).trim()}`;
    line = line.replace(/;.*$/, "");
    if (line.split("(").length > line.split(")").length) return new Unclosed(`A bracket isn't closed in “${quote(line)}”.`);
  }
  return null;
}

/** A line of the netlist as the user can find it: without the numbers' endless digits. */
const quote = (l: string) => (l.length > 90 ? `${l.slice(0, 90)}…` : l);

/** Why it stopped, in words that say where to look. */
export function exitMessage(said: string[], deck: string): string {
  const all = said.join("\n");
  const lines = deck.split("\n");
  const at = Number(/(?:at line|netlist line no\.|line no\.?|line number)\s*:?\s*(\d+)/i.exec(all)?.[1] ?? 0);
  const line = lines[at - 1]?.trim();
  const where = line ? ` in “${quote(line)}”` : "";
  const fn = /no such function '([^']+)'/i.exec(all)?.[1];
  if (fn) return `The simulator has no function called ${fn} that takes these values${where}.`;
  const word = /undefined parameter \[([^\]]+)\]/i.exec(all)?.[1];
  if (word && line && new RegExp(`(?<![\\w.])${word.replace(/\W/g, "\\$&")}\\s*\\(`, "i").test(line)) return `The simulator has no function called ${word}${where}.`;
  if (word) return `“${word}” isn't defined${where}. Give it a value with .param ${word}=… under Extra SPICE directives, or check its spelling.`;
  if (/circular parameter/i.test(all)) return `The .param values depend on each other in a circle${where}.`;
  if (/parameter mismatch for function/i.test(all)) return `A .func is used with a different number of values than it was defined with: ${quote(/in string\s+(.*)/is.exec(all)?.[1].trim() ?? "")}`;
  if (/strtod/i.test(all)) return "The simulator can't read a number, or doesn't know a setting, in one of the .model lines.";
  if (/syntax error|expression err|closing "\)"|formula\(\) error|cannot compute/i.test(all)) return `The simulator can't read the formula${where}. Look for a missing bracket, value or operator.`;
  const why = said
    .flatMap((m) => m.split("\n"))
    .map((l) => l.trim().replace(/^error:\s*/i, "").replace(/\s*\b(in|of|from) file\s+test\.cir/gi, ""))
    .filter((l) => l && !LAST_WORDS.test(l) && !/^(note|warning|from file|please check|simulation interrupted|this will cause|see manual|line no|\.*$)/i.test(l));
  return `The simulator can't read this circuit${why.length ? `. It says: ${[...new Set(why)].slice(0, 4).join(" ").replace(/\s+/g, " ").slice(0, 300)}` : ". Check its formulas and models for a missing bracket or a misspelled name."}`;
}

/** ngspice's errors about a line it couldn't read, as one that shows the line; the others as they are. */
export function readable(repeated: string[], deck: string, also: string[] = []): string[] {
  const errors = [...new Set(repeated)];
  if (errors.some((e) => /bad node type/i.test(e))) return ["A function in a formula has too many or too few values. Look at max, min and pow: each takes two."];
  const at = errors.map((e) => Number(/^error on line (\d+) or its substitute/i.exec(e)?.[1] ?? 0));
  const k = at.findIndex(Boolean);
  const line = k < 0 ? undefined : deck.split("\n")[at[k] - 1]?.trim();
  if (!line) return errors;
  const all = errors.join("\n");
  const word = /unknown parameter \(([^)]*)\)/i.exec(all)?.[1];
  const more = `${all}\n${also.join("\n")}`;
  // it gives a number back in its own way, which isn't what the user typed
  const why = word
    ? /^[-+\d.]/.test(word) || !line.toLowerCase().includes(word.toLowerCase())
      ? "it has a value too many, or one that can't be worked out"
      : `“${word}” is neither a number nor a setting that this part has`
    : /already exists|duplicate/i.test(more)
      ? "there is another part with that name"
    : /unimplemented (dot |control )?(command|card)|unimplemented/i.test(more)
      ? "the simulator has no such command"
    : /valid modelname|unable to find definition of model|no such model|incorrect model type|model.*(not found|wrong type)/i.test(more)
      ? "its model isn't defined, or is of another kind"
      : /unknown device type/i.test(all)
        ? "there is no such kind of part"
        : "a value is missing, or isn't what it should be";
  const rest = errors.filter((e, i) => !at[i] && !/^(unknown parameter|could not find a valid modelname|unknown device type|simulation interrupted|error: circuit not parsed)/i.test(e));
  return [`The simulator can't read “${quote(line)}”: ${why}.`, ...rest];
}

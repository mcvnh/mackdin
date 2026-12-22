/**
 * Importing SPICE models (a vendor's .subckt, e.g. an op-amp from a .lib file) as components.
 * The text is checked against a short list of allowed statements: no .control blocks, no file
 * includes, nothing that would run outside the subcircuit.
 */

export interface SubcktInfo {
  name: string;
  nodes: string[];
  params: { key: string; default: string }[];
}

export interface ParsedSpice {
  subckts: SubcktInfo[];
  /** problems that stop the text from being used */
  errors: string[];
}

/** Largest model accepted, in characters. Big vendor models are around 20 KB. */
export const MAX_SPICE = 200_000;

/** Statements allowed in an imported model. */
const ALLOWED = new Set([".subckt", ".ends", ".model", ".param", ".func"]);

/** Logical lines: comments dropped, "+" continuations joined. */
export function spiceLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    // inline comments: "; …" and " $ …"
    const line = raw.replace(/;.*$/, "").replace(/\s\$.*$/, "").trimEnd();
    const t = line.trim();
    if (!t || t.startsWith("*")) continue;
    if (t.startsWith("+")) {
      if (out.length) out[out.length - 1] += ` ${t.slice(1).trim()}`;
      continue;
    }
    out.push(t);
  }
  return out;
}

/** The parameters in a .subckt header after the nodes: "params: a=1 b=2" or bare "a=1". */
function headerParts(tokens: string[]): { nodes: string[]; params: { key: string; default: string }[] } {
  // join "a = 1" into "a=1" first
  const joined = tokens.join(" ").replace(/\s*=\s*/g, "=").split(/\s+/).filter(Boolean);
  const nodes: string[] = [];
  const params: { key: string; default: string }[] = [];
  let inParams = false;
  for (const tok of joined) {
    if (/^params:?$/i.test(tok)) {
      inParams = true;
      continue;
    }
    const m = /^(?:params:)?([A-Za-z_][A-Za-z0-9_]*)=(.+)$/i.exec(tok);
    if (m) {
      inParams = true;
      params.push({ key: m[1], default: m[2].replace(/^\{(.*)\}$/, "$1") });
    } else if (!inParams) nodes.push(tok);
  }
  return { nodes, params };
}

/** Terminals of the device types a bare .model can describe, in the element's order, with its letter. */
const DEVICES: Record<string, { el: string; nodes: string[]; tail?: string }> = {
  vdmos: { el: "M", nodes: ["D", "G", "S"] },
  nmos: { el: "M", nodes: ["D", "G", "S"], tail: "S" },
  pmos: { el: "M", nodes: ["D", "G", "S"], tail: "S" },
  npn: { el: "Q", nodes: ["C", "B", "E"] },
  pnp: { el: "Q", nodes: ["C", "B", "E"] },
  njf: { el: "J", nodes: ["D", "G", "S"] },
  pjf: { el: "J", nodes: ["D", "G", "S"] },
  d: { el: "D", nodes: ["A", "K"] },
};

const modelLine = (l: string) => /^\.model\s+(\S+)\s+([a-z]+)\s*(.*)$/i.exec(l);

/**
 * Makers often give a transistor or diode as one bare .model line. Put each in a subcircuit of its
 * own, so it imports like any other model. Text that has a .subckt already is left as it is.
 */
export function wrapModels(text: string): string {
  const lines = spiceLines(text);
  if (text.length > MAX_SPICE || lines.some((l) => /^\.subckt\b/i.test(l))) return text;
  if (!lines.length || !lines.every((l) => /^\.end$/i.test(l) || DEVICES[modelLine(l)?.[2].toLowerCase() ?? ""])) return text;
  return lines
    .flatMap((l) => {
      const m = modelLine(l);
      if (!m) return [];
      const d = DEVICES[m[2].toLowerCase()];
      return [`.subckt ${m[1]} ${d.nodes.join(" ")}`, `${d.el}1 ${d.nodes.join(" ")}${d.tail ? ` ${d.tail}` : ""} ${m[1]}`, l, `.ends ${m[1]}`];
    })
    .join("\n");
}

/** The transistor symbol for a subcircuit that is just one MOSFET, or undefined. */
export function mosfetShape(text: string, sub: string): "nmos" | "pmos" | undefined {
  let inside = false;
  let found: "nmos" | "pmos" | undefined;
  for (const l of spiceLines(text)) {
    const w = l.split(/\s+/);
    if (/^\.subckt$/i.test(w[0])) inside = w[1]?.toLowerCase() === sub.toLowerCase();
    else if (/^\.ends$/i.test(w[0])) inside = false;
    else if (inside && /^\.model$/i.test(w[0])) {
      const m = modelLine(l);
      const kind = m?.[2].toLowerCase();
      if (kind === "vdmos") found = /\bpchan\b/i.test(m![3]) ? "pmos" : "nmos";
      else if (kind === "nmos" || kind === "pmos") found = kind;
    }
  }
  return found;
}

export function parseSpice(text: string): ParsedSpice {
  const errors: string[] = [];
  if (text.length > MAX_SPICE) return { subckts: [], errors: [`The model is too large (over ${MAX_SPICE / 1000} KB).`] };
  const subckts: SubcktInfo[] = [];
  let depth = 0;
  for (const l of spiceLines(text)) {
    if (!l.startsWith(".")) {
      if (depth === 0) errors.push(`“${l.slice(0, 40)}” is outside any .subckt. Only .subckt blocks and .model lines can be imported.`);
      continue;
    }
    const word = l.split(/\s+/)[0].toLowerCase();
    if (word === ".end") continue;
    if (!ALLOWED.has(word)) {
      errors.push(`${word} isn't allowed in an imported model.`);
      continue;
    }
    if (word === ".subckt") {
      const [, name, ...rest] = l.split(/\s+/);
      if (!name) errors.push("A .subckt line has no name.");
      else if (depth === 0) subckts.push({ name, ...headerParts(rest) });
      depth++;
    } else if (word === ".ends") {
      depth--;
      if (depth < 0) {
        errors.push(".ends without a .subckt.");
        depth = 0;
      }
    }
  }
  if (depth > 0) errors.push("A .subckt has no matching .ends.");
  if (!subckts.length && !errors.length) errors.push("No model found. Paste a subcircuit (from .subckt to .ends), or the .model line of a MOSFET, transistor or diode.");
  for (const s of subckts) if (!s.nodes.length) errors.push(`Subcircuit ${s.name} has no pins.`);
  return { subckts, errors: [...new Set(errors)] };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The model ready for a netlist: `main` renamed to `name`, the other subcircuits and the top-level
 * .model names prefixed (so two imported models can't clash), main block first.
 */
export function renameSpice(text: string, main: string, name: string): { block: string; extra: string[] } {
  const lines = spiceLines(text).filter((l) => l.split(/\s+/)[0].toLowerCase() !== ".end");
  // names defined at the top level
  const renames = new Map<string, string>();
  let depth = 0;
  for (const l of lines) {
    const [w, n] = l.split(/\s+/);
    const word = w.toLowerCase();
    if (word === ".subckt") {
      if (depth === 0 && n) renames.set(n.toLowerCase(), n.toLowerCase() === main.toLowerCase() ? name : `${name}_${n}`.toLowerCase());
      depth++;
    } else if (word === ".ends") depth--;
    else if (word === ".model" && depth === 0 && n) renames.set(n.toLowerCase(), `${name}_${n}`.toLowerCase());
  }
  const re = renames.size ? new RegExp(`(?<![\\w.])(${[...renames.keys()].map(esc).join("|")})(?![\\w.])`, "gi") : null;
  const swap = (l: string) => (re ? l.replace(re, (m) => renames.get(m.toLowerCase()) ?? m) : l);
  // split into top-level blocks
  const blocks: { main: boolean; text: string[] }[] = [];
  depth = 0;
  for (const l of lines) {
    const [w, n] = l.split(/\s+/);
    const word = w.toLowerCase();
    if (depth === 0) blocks.push({ main: word === ".subckt" && n?.toLowerCase() === main.toLowerCase(), text: [] });
    blocks[blocks.length - 1].text.push(swap(l));
    if (word === ".subckt") depth++;
    else if (word === ".ends") depth--;
  }
  const mainBlock = blocks.find((b) => b.main);
  return { block: mainBlock ? mainBlock.text.join("\n") : "", extra: blocks.filter((b) => !b.main).map((b) => b.text.join("\n")) };
}

/** A usable pin name for a subcircuit node ("1" → "p1", "IN+" stays). */
export function pinName(node: string, used: Set<string>): string {
  let n = node.replace(/[^A-Za-z0-9_+-]/g, "_").slice(0, 31);
  if (!/^[A-Za-z_]/.test(n)) n = `p${n}`.slice(0, 31);
  let out = n;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${n}_${i}`;
  used.add(out.toLowerCase());
  return out;
}

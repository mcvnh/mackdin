import { getDef } from "../parts/library";
import { extractNets, type NetResult } from "./nets";
import type { AnalysisConfig, Circuit, PartInstance } from "./types";
import { spiceValue as sv } from "./units";

export interface NetlistResult {
  text: string;
  nets: NetResult;
  errors: string[];
  warnings: string[];
  /** vectors to show by default when probes exist */
  probes: { label: string; vector: string }[];
  /** part id -> current vector name in results */
  currents: Map<string, string>;
  /** part id -> SPICE element name */
  spiceNames: Map<string, string>;
}

export interface NetlistOptions {
  /** which analysis line(s) to emit */
  analysis: "main" | "op" | "none";
  saveCurrents?: boolean;
}

const clean = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");

export function spiceName(inst: PartInstance, prefix: string): string {
  const n = clean(inst.name || inst.id);
  if (!prefix) return n;
  return n.toUpperCase().startsWith(prefix.toUpperCase()) ? n : `${prefix}${n}`;
}

export function analysisLine(a: AnalysisConfig, dcSource: string | null): string {
  switch (a.kind) {
    case "op":
      return ".op";
    case "tran":
      return `.tran ${sv(a.tran.step, "s")} ${sv(a.tran.stop, "s")}${a.tran.start && a.tran.start !== "0" ? ` ${sv(a.tran.start, "s")}` : ""}`;
    case "ac":
      return `.ac ${a.ac.sweep} ${sv(a.ac.points)} ${sv(a.ac.fstart, "Hz")} ${sv(a.ac.fstop, "Hz")}`;
    case "dc":
      return dcSource ? `.dc ${dcSource} ${sv(a.dc.start)} ${sv(a.dc.stop)} ${sv(a.dc.step)}` : "* .dc needs a source to sweep";
  }
}

export const SWEEPABLE = new Set(["vdc", "idc", "vsin", "vpulse", "isin"]);

export function generateNetlist(c: Circuit, opts: NetlistOptions = { analysis: "main", saveCurrents: true }): NetlistResult {
  const nets = extractNets(c);
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines: string[] = [];
  const models: string[] = [];
  const includes = new Set<string>();
  const saves: string[] = [];
  const currents = new Map<string, string>();
  const spiceNames = new Map<string, string>();
  const probes: NetlistResult["probes"] = [];
  const used = new Map<string, string>();

  const elements = c.parts.filter((p) => getDef(p.type).spice);
  if (!elements.length) errors.push("The circuit is empty: add some components.");
  if (!c.parts.some((p) => p.type === "ground")) errors.push("No ground: add a ground symbol (G) so voltages have a reference.");

  for (const inst of c.parts) {
    const def = getDef(inst.type);
    const pinNets = nets.pinNets.get(inst.id)!;
    if (inst.type === "vprobe") {
      const net = pinNets[0];
      probes.push({ label: inst.name, vector: net === "0" ? "" : `v(${net.toLowerCase()})` });
      continue;
    }
    if (!def.spice) continue;
    const primary = spiceName(inst, def.prefix);
    spiceNames.set(inst.id, primary);
    const ctx = {
      model: (t: string) => {
        if (!models.includes(t)) models.push(t);
      },
      include: (f: string) => includes.add(f),
      name: (prefix?: string) => spiceName(inst, prefix ?? def.prefix),
    };
    const out = def.spice(inst, pinNets, ctx);
    for (const l of out) {
      const el = l.split(/\s+/)[0].toUpperCase();
      if (used.has(el)) errors.push(`Duplicate name ${el} (${used.get(el)} and ${inst.name}). Rename one of them.`);
      used.set(el, inst.name);
    }
    lines.push(...out);
    if (def.current) {
      const cur = def.current(primary);
      currents.set(inst.id, cur.vector);
      // ngspice can't write some device currents in every analysis (and then aborts), so only save safe ones
      const kind = opts.analysis === "op" ? "op" : c.analysis.kind;
      if (cur.save && (kind === "op" || kind === "tran" || (kind === "dc" && inst.type !== "capacitor"))) saves.push(cur.save);
      if (inst.type === "ammeter") probes.push({ label: inst.name, vector: cur.vector });
    }
  }

  for (const nm of nets.dangling) warnings.push(`Net ${nm} connects to only one pin.`);

  let dcSource: string | null = null;
  if (c.analysis.kind === "dc") {
    const want = c.analysis.dc.source;
    const src = c.parts.find((p) => SWEEPABLE.has(p.type) && (p.name === want || p.id === want)) ?? c.parts.find((p) => SWEEPABLE.has(p.type));
    if (src) dcSource = spiceNames.get(src.id) ?? null;
    else if (opts.analysis === "main") errors.push("DC sweep needs a voltage or current source to sweep.");
  }

  const text = [
    `* ${c.title || "OpenCircuit"}`,
    ...[...includes].map((f) => `.include ${f}`),
    ...lines,
    ...models,
    // a tiny conductance from every node to ground keeps unconnected pins from making the matrix singular
    ...(nets.dangling.size ? [".options rshunt=1e12"] : []),
    ...(opts.saveCurrents && saves.length ? [`.save all ${saves.join(" ")}`] : []),
    ...(opts.analysis === "main" ? [analysisLine(c.analysis, dcSource)] : opts.analysis === "op" ? [".op"] : []),
    ...(opts.analysis === "main" && c.analysis.extra.trim() ? [c.analysis.extra.trim()] : []),
    ".end",
  ].join("\n");

  return { text, nets, errors, warnings, probes, currents, spiceNames };
}

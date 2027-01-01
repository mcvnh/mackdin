import { commandLine, refusal } from "../sim/safeDeck";
import { isTransformer } from "../parts/centreTap";
import { getDef, powerNode, withNoiseModels } from "../parts/library";
import { ownModelsFor } from "../parts/ownModels";
import { extractNets, type NetResult } from "./nets";
import type { AnalysisConfig, Circuit, PartInstance } from "./types";
import type { Push } from "../sim/balance";
import { drivenBy, noiseLine, noiseSetup, type NoiseSetup, type NoiseWanted } from "./noise";
import { flybackWarnings } from "./flyback";
import { varistorWarnings } from "./surge";
import { boardWarnings, ESP32 } from "../parts/esp32";
import { maySpare } from "../parts/types";
import { servoWarnings } from "../parts/servo";
import { sonarWarnings } from "../parts/sonar";
import { definitions, undefinedMessage, undefinedNames } from "./undefinedNames";
import { parseSpice, spiceValue as sv } from "./units";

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
  /** with pinCurrents: part id -> per-pin vector of the current flowing INTO the part at that pin */
  pinVectors: Map<string, string[]>;
  /** the netlist lines each part made, by their names in lower case */
  partElements: Map<string, string[]>;
  /** loop probes in an AC run (src/sim/loopGain.ts): what to read, and the vector the loop gain goes in */
  loops: { name: string; element: string; node: string; current: string; vector: string }[];
  /** part id -> extra live currents (PartDef.channels) */
  channelVectors: Map<string, string[]>;
  /** a noise run: the net it looks at, by the name it is shown by, and the source it is referred to */
  noise?: NoiseSetup;
}

export interface NetlistOptions {
  /** which analysis line(s) to emit */
  analysis: "main" | "op" | "none";
  saveCurrents?: boolean;
  /**
   * put a 0 V sense source in series with every pin, to measure each pin's current (for the
   * current-flow view); a function picks the parts to measure (a transient run measures only the
   * multi-pin parts whose power it needs)
   */
  pinCurrents?: boolean | ((p: PartInstance) => boolean);
  /** measure two-pin parts' currents in an AC run, which can't read them from the device as others can */
  acCurrents?: boolean;
  /** work out the noise over the AC analysis's frequencies, in place of the response */
  noise?: NoiseWanted;
  /** a short push at some pins, to upset a circuit that starts exactly balanced (src/sim/balance.ts) */
  push?: Push;
}

const clean = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");

export function spiceName(inst: Pick<PartInstance, "name" | "id">, prefix: string): string {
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

/**
 * Integration method for transient runs. ngspice's default (trapezoidal) rings on high-impedance
 * nodes after a fast edge: an "off" transistor driving an LED showed ~0.3 mA of current that isn't
 * there. Gear is stable on switching circuits; an explicit method= in the extra directives wins.
 */
export const TRAN_METHOD = ".options method=gear";
const USER_METHOD = /^\s*\.options?\b.*\bmethod\s*=/im;

/** The simulator's own temperature, °C, used when none is set. */
export const DEFAULT_TEMP = "27";
const TEMP_LINE = /^\s*\.temp\b.*$/gim;

/** A typed number that can't be read ("4,7k", "10k 5"). ngspice can hang on one, so it must never get that far. */
const unreadable = (v: string | undefined) => !!v && /^\s*[+-]?\.?\d/.test(v) && Number.isNaN(parseSpice(v));
const unreadableMessage = (where: string, v: string) => `${where}: can't read "${v}" as a number. Write it like 4.7k or 4k7, with a point for decimals.`;

/** The number fields the chosen analysis uses, by the name the Simulation panel gives them. */
function analysisNumbers(a: AnalysisConfig): [string, string][] {
  if (a.kind === "tran") return [["Stop time", a.tran.stop], ["Max step", a.tran.step], ["Start saving at", a.tran.start]];
  if (a.kind === "ac") return [["Points", a.ac.points], ["Start", a.ac.fstart], ["Stop", a.ac.fstop]];
  if (a.kind === "dc") return [["Start", a.dc.start], ["Stop", a.dc.stop], ["Step", a.dc.step]];
  return [];
}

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
  const partElements = new Map<string, string[]>();
  const probes: NetlistResult["probes"] = [];
  const used = new Map<string, string>();
  const pinVectors = new Map<string, string[]>();
  const channelVectors = new Map<string, string[]>();
  const loops: NetlistResult["loops"] = [];
  // sense nodes ocp1, ocp2…, passing over a net or a source that is called that
  const named = new Set([...nets.netPoints.keys(), ...c.parts.map((p) => clean(p.name).replace(/^v(?=ocp)/i, ""))].map((n) => n.toLowerCase()));
  let senseCount = 0;
  let pushes = 0;
  const nextSense = () => {
    do senseCount++;
    while (named.has(`ocp${senseCount}`));
    return senseCount;
  };
  const noisy = opts.analysis === "main" && c.analysis.kind === "ac" && !!opts.noise;

  const elements = c.parts.filter((p) => getDef(p.type).spice);
  if (!elements.length) errors.push("The circuit is empty: add some components.");
  if (!c.parts.some((p) => p.type === "ground")) errors.push("No ground: add a ground symbol (G) so voltages have a reference.");
  // a ground symbol that touches nothing is no reference either, and ngspice hangs on a circuit without node 0
  else if (elements.length && !elements.some((p) => nets.pinNets.get(p.id)?.includes("0"))) errors.push("No ground connected: wire the ground symbol to the circuit so voltages have a reference.");

  const temp = c.analysis.temp?.trim() ?? "";
  const degrees = temp ? parseSpice(temp) : 27;
  if (Number.isNaN(degrees)) errors.push(unreadableMessage("Temperature", temp));
  else if (degrees <= -273.15) errors.push(`Temperature: ${temp} °C is below absolute zero.`);
  if (temp && c.analysis.extra.match(TEMP_LINE)) warnings.push(`The extra SPICE directives set a temperature too (.temp). The Temperature setting, ${temp} °C, is used.`);
  const extra = temp ? c.analysis.extra.replace(TEMP_LINE, "").trim() : c.analysis.extra.trim();

  if (opts.analysis === "main") for (const [label, v] of analysisNumbers(c.analysis)) if (unreadable(v)) errors.push(unreadableMessage(label, v));

  for (const inst of c.parts) {
    const def = getDef(inst.type);
    const pinNets = nets.pinNets.get(inst.id)!;
    if (inst.type === "vprobe") {
      const net = pinNets[0];
      probes.push({ label: inst.name, vector: net === "0" ? "" : `v(${net.toLowerCase()})` });
      continue;
    }
    // a voltmeter to ground also marks its node for plotting, like a voltage probe
    if (inst.type === "voltmeter" && pinNets[1] === "0" && pinNets[0] !== "0") probes.push({ label: inst.name, vector: `v(${pinNets[0].toLowerCase()})` });
    if (!def.spice) continue;
    for (const q of def.params) if (q.unit !== undefined && !q.kind && unreadable(inst.params[q.key])) errors.push(unreadableMessage(`${inst.name} ${q.label.toLowerCase()}`, inst.params[q.key]));
    // blank counts as 0 (spiceValue), and ngspice runs a 0 Ω resistor as a very small one
    if (inst.type === "resistor" && (!inst.params.R?.trim() || parseSpice(inst.params.R) === 0))
      warnings.push(`${inst.name} has ${inst.params.R?.trim() ? "a resistance of 0" : "no resistance set"}, so it acts as a plain wire. Type a value, such as 1k.`);
    if (inst.type === "loop_probe") {
      const wrong = pinNets[0] === pinNets[1] ? "both its pins are on the same net" : pinNets.includes("0") ? "it is on ground" : null;
      if (wrong) {
        warnings.push(`${inst.name} measures nothing: ${wrong}. Put it in the feedback loop's wire, with one pin on each side.`);
        if (pinNets[0] === pinNets[1]) continue;
      }
    }
    const primary = spiceName(inst, def.prefix);
    spiceNames.set(inst.id, primary);
    const ctx = {
      model: (t: string) => {
        if (!models.includes(t)) models.push(t);
      },
      include: (f: string) => includes.add(f),
      error: (msg: string) => errors.push(msg),
      warn: (msg: string) => warnings.push(msg),
      own: (name: string) => ownModelsFor(inst.type, c.analysis.extra).find((m) => m.name.toLowerCase() === name.toLowerCase()),
      name: (prefix?: string) => spiceName(inst, prefix ?? def.prefix),
      loose: (net: string) => nets.dangling.has(net),
      analysis: opts.analysis === "op" ? ("op" as const) : c.analysis.kind,
      inside: opts.analysis === "none",
    };
    let emitNets = pinNets;
    if (opts.pinCurrents === true || (typeof opts.pinCurrents === "function" && opts.pinCurrents(inst))) {
      // net --[V 0]--> private pin node --> part; i(V) is the current into the part at that pin
      const vecs: string[] = [];
      emitNets = pinNets.map((net) => {
        if (def.skipLoose && nets.dangling.has(net)) {
          vecs.push("");
          return net;
        }
        const k = nextSense();
        lines.push(`Vocp${k} ${net} ocp${k} 0`);
        vecs.push(`i(vocp${k})`);
        return `ocp${k}`;
      });
      pinVectors.set(inst.id, vecs);
    }
    // ngspice has no @r1[i] in an AC run: a 0 V source at the first pin has the current as its own
    let acVector: string | null = null;
    if (opts.acCurrents && opts.analysis === "main" && c.analysis.kind === "ac" && !noisy && emitNets === pinNets && def.pins.length === 2 && def.current?.(primary).save) {
      const k = nextSense();
      lines.push(`Vocp${k} ${pinNets[0]} ocp${k} 0`);
      emitNets = [`ocp${k}`, pinNets[1]];
      acVector = `i(vocp${k})`;
    }
    const push = opts.push?.pins.get(inst.id);
    if (push) {
      // not one of the sense sources: their numbers have to stay as they are in the run without a push
      const k = `oc_push_${++pushes}`;
      const width = push.steps * opts.push!.step;
      const edge = width / 50;
      lines.push(`V${k} ${emitNets[push.pin]} ${k} DC 0 PULSE(0 ${-push.volts} ${opts.push!.at} ${edge} ${edge} ${width} 1e9)`);
      emitNets = emitNets.map((n, i) => (i === push.pin ? k : n));
    }
    const out = def.spice(inst, emitNets, ctx);
    for (const l of out) {
      const el = l.split(/\s+/)[0].toUpperCase();
      if (used.has(el)) errors.push(`Duplicate name ${el} (${used.get(el)} and ${inst.name}). Rename one of them.`);
      used.set(el, inst.name);
    }
    lines.push(...out);
    partElements.set(inst.id, out.map((l) => l.split(/\s+/)[0].toLowerCase()));
    if (def.current) {
      const cur = def.current(primary);
      currents.set(inst.id, acVector ?? cur.vector);
      // ngspice can't write some device currents in every analysis (and then aborts), so only save safe ones
      const kind = opts.analysis === "op" ? "op" : c.analysis.kind;
      if (cur.save && (kind === "op" || kind === "tran" || (kind === "dc" && inst.type !== "capacitor"))) saves.push(cur.save);
      if (inst.type === "loop_probe" && opts.analysis === "main" && c.analysis.kind === "ac" && !noisy && !pinNets.includes("0")) {
        const vector = `loop(${inst.name.toLowerCase()})`;
        loops.push({ name: inst.name, element: primary, node: `v(${emitNets[0].toLowerCase()})`, current: cur.vector, vector });
        probes.push({ label: `Loop gain (${inst.name})`, vector });
      }
      if (inst.type === "ammeter") probes.push({ label: inst.name, vector: cur.vector });
      if (inst.type === "wattmeter") probes.push({ label: `P(${inst.name})`, vector: `v(${powerNode(primary)})` });
    }
    if (def.channels) {
      const chs = def.channels(primary);
      channelVectors.set(inst.id, chs.map((ch) => ch.vector));
      const kind = opts.analysis === "op" ? "op" : c.analysis.kind;
      if (kind === "op" || kind === "tran" || kind === "dc") for (const ch of chs) if (ch.save) saves.push(ch.save);
    }
  }

  // name the loose pin, so it can be found on the schematic
  for (const nm of nets.dangling) {
    const owner = c.parts.find((p) => nets.pinNets.get(p.id)?.includes(nm));
    if (!owner) continue;
    const def = getDef(owner.type);
    const pin = def.pins[nets.pinNets.get(owner.id)!.indexOf(nm)];
    if (maySpare(def, pin?.name)) continue;
    if (owner.type === "label") warnings.push(`Net label “${owner.params.net ?? owner.name}” isn't connected to anything (net ${nm}).`);
    else if (owner.type === "port") warnings.push(`Component pin “${owner.params.net ?? owner.name}” isn't connected to anything.`);
    else if (def.pins.length === 1) warnings.push(`${owner.name} isn't connected to anything (net ${nm}).`);
    else warnings.push(`${owner.name} pin ${pin?.name ?? "?"} isn't connected to anything (net ${nm}).`);
  }

  // a probe on nothing (or on a wire no part is on) has no voltage to show, and would just be missing from the results
  const bare = new Set(["vprobe", "label", "ground", "note"]);
  const measured = new Set(c.parts.filter((p) => !bare.has(p.type)).flatMap((p) => nets.pinNets.get(p.id)!));
  for (const p of c.parts)
    if (p.type === "vprobe" && nets.pinNets.get(p.id)![0] !== "0" && !measured.has(nets.pinNets.get(p.id)![0])) warnings.push(`Probe “${p.name}” isn't on a part's wire or pin, so it has no reading. Move its tip onto one.`);

  // a regulator that needs an output capacitor to be stable in the real world: the model is stable
  // without one, so say it, or the board oscillates where the simulation didn't
  for (const p of c.parts) {
    if (p.type !== "ldo" && p.type !== "lm317") continue;
    const out = nets.pinNets.get(p.id)?.[1];
    if (!out || nets.dangling.has(out)) continue;
    const hasCap = c.parts.some((q) => (q.type === "capacitor" || q.type === "electrolytic") && nets.pinNets.get(q.id)?.includes(out));
    if (!hasCap)
      warnings.push(
        `${p.name} has no capacitor on OUT: the real ${p.type === "ldo" ? "AMS1117 needs 10 µF or more" : "LM317 needs about 1 µF"} there to stay stable (the simulation can't show the oscillation).`,
      );
  }

  warnings.push(...flybackWarnings(c, nets), ...boardWarnings(c, nets), ...servoWarnings(c, nets), ...sonarWarnings(c, nets));
  if (c.parts.filter((p) => p.type === ESP32).length > 1) errors.push("Only one programmable board can be in a circuit: remove the others.");

  // mains: a fuse or breaker belongs in the live lead of anything that plugs in
  const mains = c.parts.filter((p) => p.type === "mains");
  if (mains.length && !c.parts.some((p) => p.type === "fuse" || p.type === "breaker" || p.type === "rcd"))
    warnings.push(`${mains[0].name} is mains with no fuse: put a fuse (or a breaker) in the live lead, sized a little above the normal current, so a fault blows it instead of the wiring burning.`);
  warnings.push(...varistorWarnings(c, nets));
  // the operating point runs AC sources at their RMS value as DC, and a transformer passes no DC
  const opRun = opts.analysis === "op" || (opts.analysis === "main" && c.analysis.kind === "op");
  if (opRun && c.parts.some((p) => isTransformer(p.type)) && c.parts.some((p) => p.type === "mains" || p.type === "vsin"))
    warnings.push("The operating point treats AC sources as DC, and a transformer passes no DC: values after the transformer read about 0. Run a Transient analysis and press Play on schematic to see the real supply.");

  let dcSource: string | null = null;
  if (c.analysis.kind === "dc") {
    const want = c.analysis.dc.source;
    const src = c.parts.find((p) => SWEEPABLE.has(p.type) && (p.name === want || p.id === want)) ?? c.parts.find((p) => SWEEPABLE.has(p.type));
    if (src) dcSource = spiceNames.get(src.id) ?? null;
    else if (opts.analysis === "main") errors.push("DC sweep needs a voltage or current source to sweep.");
  }

  let noise: NoiseSetup | undefined;
  if (noisy && elements.length) {
    const found = noiseSetup(c, nets, opts.noise!);
    if (typeof found === "string") errors.push(found);
    else {
      noise = found;
      const name = spiceNames.get(found.sourceId)!;
      const k = lines.findIndex((l) => l.split(" ")[0] === name);
      if (k >= 0) lines[k] = drivenBy(lines[k]);
    }
  }

  // extra directives may come from someone else's file or link: nothing that runs outside the circuit
  const blocked = commandLine(c.analysis.extra);
  if (blocked) errors.push(`Extra SPICE directives can't use ${blocked.split(/\s+/)[0]} (no .control blocks or file includes).`);

  const deck = [
    `* ${c.title.replace(/\s+/g, " ").trim() || "MackDin"}`,
    ...[...includes].map((f) => `.include ${f}`),
    ...lines,
    ...models,
    // a tiny conductance from every node to ground keeps unconnected pins from making the matrix singular
    // (component pins are open ends too when a component's inside is simulated on its own)
    ...(nets.dangling.size || c.parts.some((p) => p.type === "port") ? [".options rshunt=1e12"] : []),
    // ngspice reads no suffix here: "-500m" would quietly run at 27 °C
    ...(temp ? [`.temp ${Number.isFinite(parseSpice(temp)) ? Number(parseSpice(temp).toPrecision(12)) : sv(temp)}`] : []),
    ...(opts.saveCurrents && saves.length ? [`.save all ${saves.join(" ")}`] : []),
    ...(opts.analysis === "main" && c.analysis.kind === "tran" && !USER_METHOD.test(c.analysis.extra) ? [TRAN_METHOD] : []),
    ...(opts.analysis === "main" ? [noise ? noiseLine(c.analysis, noise, spiceNames.get(noise.sourceId)!) : analysisLine(c.analysis, dcSource)] : opts.analysis === "op" ? [".op"] : []),
    ...(opts.analysis === "main" && extra ? [extra] : []),
    // definitions are needed by every run (live, sweeps), not only the main analysis
    ...(opts.analysis !== "main" ? definitions(c.analysis.extra) : []),
    ".end",
  ].join("\n");
  const text = noise ? withNoiseModels(deck) : deck;
  // the same from a part's value or a model
  const hidden = !blocked && commandLine(text);
  if (hidden) errors.push(refusal(hidden));

  // ngspice hangs on a name with no value. (A component's inside, "none", is checked where it's used:
  // its names are its settings.)
  if (opts.analysis !== "none")
    for (const u of undefinedNames(text)) errors.push(undefinedMessage(u.name, u.inside ? `${u.at} (inside ${u.inside})` : (used.get(u.at.toUpperCase()) ?? u.at)));

  // without one, every signal is zero at every frequency: a flat line that looks like a result
  if (opts.analysis === "main" && c.analysis.kind === "ac" && !noisy && elements.length && !loops.length && !/^[VI]\S*\s.*\sAC\s+(?!0*\.?0*(\s|$))/im.test(text)) {
    const sources = elements.filter((p) => getDef(p.type).params.some((q) => q.key === "ac")).map((p) => p.name);
    errors.push(
      sources.length
        ? `No source has an AC magnitude, so there is nothing to measure a frequency response of. Select the source that drives the input (${sources.slice(0, 4).join(", ")}${sources.length > 4 ? "…" : ""}) and set its AC magnitude, usually to 1.`
        : "A frequency response needs a source with an AC magnitude: add a voltage or current source at the input and set its AC magnitude, usually to 1.",
    );
  }

  return { text, nets, errors, warnings, probes, currents, spiceNames, pinVectors, partElements, channelVectors, loops, ...(noise ? { noise } : {}) };
}

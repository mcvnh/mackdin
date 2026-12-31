import { MODEL_SETTINGS } from "./modelSettings";

/**
 * ngspice stops answering when a `.model` line has a setting it doesn't know, and makers' models are full of
 * them: `mfg=`, `Vceo=`, LTspice's own. LTspice only skips those, and so do we: they are taken out of the
 * line before a run, and named.
 */
const KINDS: Record<string, string | Record<number, string>> = {
  d: "diode",
  npn: { 1: "bjt", 2: "bjt", 4: "vbic", 9: "vbic" },
  njf: { 1: "jfet", 2: "jfet2" },
  nmf: { 1: "mes" },
  nmos: { 1: "mos1", 2: "mos2", 3: "mos3", 6: "mos6", 9: "mos9" },
  vdmos: "vdmos",
  sw: "switch",
  csw: "cswitch",
  r: "resistor",
  res: "resistor",
  c: "capacitor",
  l: "inductor",
  ltra: "ltra",
  urc: "urc",
};
const SAME: Record<string, string> = { pnp: "npn", pjf: "njf", pmf: "nmf", pmos: "nmos", vdmosn: "vdmos", vdmosp: "vdmos" };
const known = new Map<string, Set<string>>();

/** The settings of a kind of model at a level, or null when it isn't one we can tell about (BSIM…). */
function settingsOf(kind: string, level: number): Set<string> | null {
  const k = Object.hasOwn(SAME, kind) ? SAME[kind] : kind;
  const of = Object.hasOwn(KINDS, k) ? KINDS[k] : undefined;
  const device = typeof of === "string" ? of : of?.[level];
  if (!device) return null;
  if (!known.has(device)) known.set(device, new Set([...MODEL_SETTINGS[device].split(" "), "level", "version"]));
  return known.get(device)!;
}

export interface Dropped {
  model: string;
  settings: string[];
}

const HEAD = /^\s*\.model\s+(\S+?)\s*[\s(]\s*(?:ako\s*:\s*\S+\s+)?([a-z]\w*)\b(.*)$/is;
/** name = value, where the value may be a formula; or a word by itself, such as pchan */
const SETTING = /([a-z_][\w.]*)(?:\s*=\s*(\{[^}]*\}|'[^']*'|"[^"]*"|[^\s,()]+(?:\([^()]*\))?))?/gi;

/** The netlist without the model settings that ngspice doesn't know, and which those were. */
export function knownModels(netlist: string): { text: string; dropped: Dropped[] } {
  if (!/^\s*\.model\b/im.test(netlist)) return { text: netlist, dropped: [] };
  const dropped: Dropped[] = [];
  const lines = netlist.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\.model\b/i.test(lines[i])) {
      out.push(lines[i]);
      continue;
    }
    const from = i;
    while (i + 1 < lines.length && /^\s*(\+|\*|$)/.test(lines[i + 1]) && lines.slice(i + 1).find((l) => l.trim() && !/^\s*\*/.test(l))?.trim().startsWith("+")) i++;
    const own = lines.slice(from, i + 1);
    const whole = own.filter((l) => l.trim() && !/^\s*\*/.test(l)).map((l) => l.replace(/;.*$/, "").replace(/^\s*\+/, " ")).join(" ");
    const m = HEAD.exec(whole);
    const level = Number(/\blevel\s*=\s*(\d+)/i.exec(m?.[3] ?? "")?.[1] ?? 1);
    const fine = m && settingsOf(m[2].toLowerCase(), level);
    const gone: string[] = [];
    const rest = fine ? m[3].replace(SETTING, (all, name: string) => (fine.has(name.toLowerCase()) || /^[np]chan$/i.test(name) ? all : (gone.push(name), " "))) : "";
    if (!gone.length) {
      out.push(...own);
      continue;
    }
    dropped.push({ model: m![1], settings: gone });
    out.push(whole.slice(0, whole.length - m![3].length).trim() + rest.replace(/[\s,]+/g, " "));
  }
  return { text: dropped.length ? out.join("\n") : netlist, dropped };
}

export const droppedMessage = ({ model, settings }: Dropped) => `The model ${model} has settings that the simulator doesn't know, so they are left out: ${settings.slice(0, 12).join(", ")}${settings.length > 12 ? "…" : ""}.`;

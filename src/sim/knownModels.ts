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
/** The settings of a model line's end, "(Is=1n N=2)": each with its text, and words by themselves, such as pchan. */
function settingsIn(text: string): { name: string; text: string }[] {
  const starts: number[] = [];
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === "'" || ch === '"') quote = ch;
    else if ("({".includes(ch)) depth++;
    else if (")}".includes(ch)) depth--;
    else if (depth <= 0 && /[a-z_]/i.test(ch) && !/[\w.]/.test(text[i - 1] ?? "")) {
      const word = /^[\w.]+/.exec(text.slice(i, i + 200))![0];
      const next = text[i + word.length] === " " ? i + word.length + 1 : i + word.length;
      // a name, or a word that isn't a part of a value such as "2 * vt"
      if (text[next] === "=" || (!/[=+*/^,-]\s*$/.test(text.slice(Math.max(0, i - 3), i)) && !/[+*/^(-]/.test(text[next] ?? ""))) starts.push(i);
      i += word.length - 1;
    }
  }
  return starts.map((at, k) => {
    const piece = text.slice(at, starts[k + 1]);
    return { name: /^[\w.]+/.exec(piece)![0], text: piece.replace(/[\s,]+$/, "") };
  });
}

/** ngspice's comments at the end of a line. */
const uncomment = (l: string) => l.replace(/;.*$|(?:^|(?<=[\s,]))\$.*$|\/\/.*$/, "");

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
    for (let k = i + 1; k < lines.length && /^\s*(\+|\*|$)/.test(lines[k]); k++) if (/^\s*\+/.test(lines[k])) i = k;
    const own = lines.slice(from, i + 1);
    const whole = own.filter((l) => l.trim() && !/^\s*\*/.test(l)).map((l) => uncomment(l).replace(/^\s*\+/, " ")).join(" ").replace(/\s+/g, " ").trim();
    const m = HEAD.exec(whole);
    // a level that a formula gives is for ngspice to work out: then nothing is certain
    const given = /\blevel\s*=\s*(\{[^}]*\}|'[^']*'|"[^"]*"|[^\s,()]+)/i.exec(m?.[3] ?? "")?.[1].replace(/^[{'"]\s*|\s*[}'"]$/g, "") ?? "1";
    const fine = m && /^\d+(\.0*)?$/.test(given) ? settingsOf(m[2].toLowerCase(), Number(given)) : null;
    const gone: string[] = [];
    let kept = "";
    if (fine) {
      const open = /^\s*\(/.test(m![3]);
      const inside = open ? m![3].replace(/^\s*\(/, "").replace(/\)\s*$/, "") : m![3];
      const all = settingsIn(inside);
      kept = all.filter(({ name }) => fine.has(name.toLowerCase()) || /^[np]chan$/i.test(name) || !gone.push(name)).map((q) => q.text).join(" ");
      kept = open ? `(${kept})` : ` ${kept}`;
    }
    if (!gone.length) {
      out.push(...own);
      continue;
    }
    dropped.push({ model: m![1], settings: gone });
    out.push(whole.slice(0, whole.length - m![3].length).trim() + kept);
  }
  return { text: dropped.length ? out.join("\n") : netlist, dropped };
}

export const droppedMessage = ({ model, settings }: Dropped) => `The model ${model} has settings that the simulator doesn't know, so they are left out: ${settings.slice(0, 12).join(", ")}${settings.length > 12 ? "…" : ""}.`;

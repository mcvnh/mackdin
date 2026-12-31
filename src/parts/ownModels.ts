/**
 * Device models the user defines with a `.model` line under Extra SPICE directives, for the diodes and
 * transistors that let you choose a model.
 */
import { statements } from "../model/undefinedNames";

export interface OwnModel {
  name: string;
  /** lower case: d, npn, pnp, nmos, pmos, njf, pjf, vdmos… */
  kind: string;
  pchan: boolean;
}

const LINE = /^\.model\s+([\w.+\-/]+)\s+(?:ako:\s*\S+\s+)?([a-z]+)\b(.*)$/i;

/** The models defined in extra directives, the last one winning when a name is used twice. */
export function ownModels(extra: string): OwnModel[] {
  if (!/\.model\b/i.test(extra)) return [];
  const out = new Map<string, OwnModel>();
  for (const l of statements(`\n${extra}`)) {
    const m = LINE.exec(l);
    if (m) out.set(m[1].toLowerCase(), { name: m[1], kind: m[2].toLowerCase(), pchan: /\bpchan\b/i.test(m[3]) });
  }
  return [...out.values()];
}

/** Which kinds of model each part can use. */
const FITS: Record<string, (m: OwnModel) => boolean> = {
  diode: (m) => m.kind === "d",
  schottky: (m) => m.kind === "d",
  bridge: (m) => m.kind === "d",
  npn: (m) => m.kind === "npn",
  pnp: (m) => m.kind === "pnp",
  nmos: (m) => m.kind === "nmos" || (m.kind === "vdmos" && !m.pchan),
  pmos: (m) => m.kind === "pmos" || (m.kind === "vdmos" && m.pchan),
  njfet: (m) => m.kind === "njf",
  pjfet: (m) => m.kind === "pjf",
};

/** The user's models that fit a part of this type. */
export const ownModelsFor = (type: string, extra: string): OwnModel[] => (FITS[type] ? ownModels(extra).filter(FITS[type]) : []);

/**
 * The choices for a part's setting: its usual ones, then the user's models, then the present value when
 * nothing defines it any more, so that the box doesn't show another model's name.
 */
export function modelOptions(type: string, key: string, options: { value: string; label: string }[], extra: string, value?: string) {
  if (key !== "model" || !FITS[type]) return options;
  const known = new Set(options.map((o) => o.value));
  const own = ownModelsFor(type, extra).filter((m) => !known.has(m.name));
  const all = [...options, ...own.map((m) => ({ value: m.name, label: `${m.name} (your .model)` }))];
  return value && !all.some((o) => o.value === value) ? [...all, { value, label: `${value} (not defined)` }] : all;
}

// the default import: Node, which builds the blog with this file (scripts/blog-site.ts), finds no named ones
import lz from "lz-string";
import { DEFAULT_TOLERANCE, NETLIST_MAX, NOTES_MAX, defaultAnalysis, emptyCircuit, type AnalysisConfig, type Circuit, type ComponentDef, type PortSide, type SymbolStyle } from "../model/types";
import { MAX_SPICE, parseSpice } from "../parts/spiceImport";
import { defaultParams, getDef, knownType } from "../parts/library";
import { cleanGroups, GROUP_NAME_MAX } from "../model/groups";
import { collectComponents, componentType, registerComponents, withComponents } from "../parts/user";
import { TEMP_ID } from "../sim/sweep";
import { CIRCUIT_ID } from "./circuitId";
import { packBoard, parseBoard, unpackBoard, type PackedBoard } from "../perfboard/layout";

const AUTOSAVE_KEY = "mackdin:autosave";
export const FORMAT = "mackdin/1";
/** Files, saves and links from when the app was called OpenCircuits: they open as before. */
export const LEGACY_FORMAT = "opencircuit/1";
export const isCircuitFormat = (f: unknown) => f === FORMAT || f === LEGACY_FORMAT;

interface FileV1 {
  format: typeof FORMAT | typeof LEGACY_FORMAT;
  circuit: Circuit;
}

const KINDS = ["op", "dc", "ac", "tran"] as const;
const AC_SWEEPS = ["dec", "oct", "lin"] as const;
const SIDES: PortSide[] = ["left", "right", "top", "bottom"];
const str = (v: unknown, max: number, fallback = "") => (typeof v === "string" ? v.slice(0, max) : fallback);

/**
 * Validate component definitions from a file or link (untrusted): anything malformed is dropped.
 * Nesting is limited, since each definition carries the components it uses.
 */
function parseSymbol(raw: SymbolStyle): SymbolStyle {
  const steps = (v: unknown) => Math.max(0, Math.min(20, Math.round(Number(v) || 0)));
  const out: SymbolStyle = {};
  if (raw.shape === "triangle" || raw.shape === "nmos" || raw.shape === "pmos") out.shape = raw.shape;
  if (raw.w) out.w = steps(raw.w);
  if (raw.h) out.h = steps(raw.h);
  if (raw.pinNames === false) out.pinNames = false;
  if (typeof raw.label === "string") out.label = raw.label.slice(0, 40);
  return out;
}

export function parseComponents(raw: unknown, depth = 0): Record<string, ComponentDef> {
  const out: Record<string, ComponentDef> = {};
  if (!raw || typeof raw !== "object" || depth > 6) return out;
  for (const v of Object.values(raw as Record<string, unknown>).slice(0, 200)) {
    const d = v as Partial<ComponentDef> | null;
    if (!d || typeof d !== "object") continue;
    const id = str(d.id, 64);
    const rev = Number(d.rev);
    if (!/^[\w-]{1,64}$/.test(id) || !Number.isInteger(rev) || rev < 1) continue;
    const spice = typeof d.spice === "string" && d.spice.length <= MAX_SPICE ? d.spice : undefined;
    // an imported model must pass the same checks as in the Import dialog (no .control, no includes…)
    if (d.spice !== undefined && (spice === undefined || parseSpice(spice).errors.length)) continue;
    let circuit: Circuit;
    try {
      circuit = spice !== undefined ? emptyCircuit() : parseCircuit(d.circuit, depth + 1);
    } catch {
      continue;
    }
    const ports = (Array.isArray(d.ports) ? d.ports : [])
      .slice(0, 64)
      .map((p) => ({ name: str(p?.name, 31), side: SIDES.includes(p?.side as PortSide) ? (p.side as PortSide) : "left", ...(typeof p?.node === "string" ? { node: p.node.slice(0, 64) } : {}) }))
      .filter((p) => /^[A-Za-z_][A-Za-z0-9_+-]{0,30}$/.test(p.name));
    const params = (Array.isArray(d.params) ? d.params : [])
      .slice(0, 32)
      .map((p) => ({ key: str(p?.key, 31), default: str(p?.default, 100, "0") }))
      .filter((p) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(p.key));
    const def: ComponentDef = {
      id,
      rev,
      name: str(d.name, 80, "Component") || "Component",
      prefix: /^[A-Za-z]{1,4}$/.test(str(d.prefix, 4)) ? (d.prefix as string) : "U",
      description: str(d.description, 500),
      ports,
      params,
      circuit,
      ...(spice !== undefined ? { spice } : {}),
      ...(d.symbol && typeof d.symbol === "object" ? { symbol: parseSymbol(d.symbol) } : {}),
      updated: Number(d.updated) || 0,
    };
    out[componentType(def)] = def;
  }
  return out;
}

/**
 * Validate analysis settings from a file or link (untrusted). Every field gets the type the app relies
 * on: one wrong type would stop the editor from drawing, and the board is autosaved and opened again.
 */
function parseAnalysis(data: unknown): AnalysisConfig {
  const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const field = (v: unknown, fallback = "", max = 10_000) => (typeof v === "number" && Number.isFinite(v) ? String(v) : str(v, max, fallback));
  const raw = obj(data);
  const [tran, ac, dc] = [obj(raw.tran), obj(raw.ac), obj(raw.dc)];
  const d = defaultAnalysis();
  const temp = str(raw.temp, 40);
  const dim = (v: unknown) => {
    const s = obj(v);
    return { part: field(s.part), param: field(s.param), values: field(s.values) };
  };
  const [noise, tol] = [obj(raw.noise), obj(raw.tol)];
  const t = DEFAULT_TOLERANCE;
  const ref = field(noise.ref, "", 100);
  return {
    kind: KINDS.find((k) => k === raw.kind) ?? d.kind,
    tran: { step: field(tran.step, d.tran.step), stop: field(tran.stop, d.tran.stop), start: field(tran.start, d.tran.start) },
    ac: { sweep: AC_SWEEPS.find((k) => k === ac.sweep) ?? d.ac.sweep, points: field(ac.points, d.ac.points), fstart: field(ac.fstart, d.ac.fstart), fstop: field(ac.fstop, d.ac.fstop) },
    dc: { source: field(dc.source, d.dc.source), start: field(dc.start, d.dc.start), stop: field(dc.stop, d.dc.stop), step: field(dc.step, d.dc.step) },
    extra: field(raw.extra, d.extra, MAX_SPICE),
    ...(temp ? { temp } : {}),
    ...(raw.sweep && typeof raw.sweep === "object"
      ? { sweep: { on: obj(raw.sweep).on === true, ...dim(raw.sweep), ...(Array.isArray(obj(raw.sweep).more) ? { more: (obj(raw.sweep).more as unknown[]).slice(0, 20).map(dim) } : {}) } }
      : {}),
    ...(raw.noise && typeof raw.noise === "object" ? { noise: { on: noise.on === true, out: field(noise.out, "", 100), source: field(noise.source, "", 100), ...(ref ? { ref } : {}) } } : {}),
    ...(raw.tol && typeof raw.tol === "object"
      ? { tol: { on: tol.on === true, R: field(tol.R, t.R, 40), C: field(tol.C, t.C, 40), L: field(tol.L, t.L, 40), V: field(tol.V, t.V, 40), runs: field(tol.runs, t.runs, 40), spread: tol.spread === "normal" ? ("normal" as const) : t.spread } }
      : {}),
  };
}

/**
 * A part's settings as text, with the default for each one that is missing: links written by hand or
 * by other tools leave some out, and a part can't be drawn or simulated without them.
 */
function parseParams(type: string, raw: unknown): Record<string, string> {
  const given = Object.fromEntries(Object.entries(raw ?? {}).map(([k, v]) => [k, String(v)]));
  // added after the given ones, so a circuit that has them all reads back exactly as it was
  return { ...given, ...Object.fromEntries(Object.entries(defaultParams(getDef(type))).filter(([k]) => !Object.hasOwn(given, k))) };
}

/** Validate and normalize anything that claims to be a circuit. */
export function parseCircuit(data: unknown, depth = 0): Circuit {
  const raw = isCircuitFormat((data as FileV1)?.format) ? (data as FileV1).circuit : (data as Circuit);
  if (!raw || !Array.isArray(raw.parts) || !Array.isArray(raw.wires)) throw new Error("Not a MackDin file.");
  // make the circuit's own components known before its parts are checked
  registerComponents(parseComponents(raw.components, depth));
  const parts = raw.parts.filter((p) => p && typeof p.type === "string" && knownType(p.type));
  const c: Circuit = {
    title: String(raw.title ?? "Untitled circuit"),
    ...(typeof raw.notes === "string" && raw.notes.trim() ? { notes: raw.notes.slice(0, NOTES_MAX) } : {}),
    parts: parts.map((p) => ({
      id: String(p.id),
      type: p.type,
      name: String(p.name ?? ""),
      x: Number(p.x) || 0,
      y: Number(p.y) || 0,
      rot: ([0, 1, 2, 3].includes(p.rot) ? p.rot : 0) as Circuit["parts"][number]["rot"],
      mirror: !!p.mirror,
      params: parseParams(p.type, p.params),
    })),
    wires: raw.wires
      .filter((w) => Array.isArray(w?.points))
      .map((w) => ({ id: String(w.id), points: w.points.map((q) => ({ x: Number(q.x) || 0, y: Number(q.y) || 0 })) })),
    analysis: parseAnalysis(raw.analysis),
  };
  if (Array.isArray(raw.groups)) {
    const ids = (a: unknown) => (Array.isArray(a) ? a.map(String) : []);
    c.groups = raw.groups.map((g) => ({
      id: String(g?.id),
      ...(typeof g?.name === "string" && g.name.trim() ? { name: g.name.trim().slice(0, GROUP_NAME_MAX) } : {}),
      parts: ids(g?.parts),
      wires: ids(g?.wires),
    }));
    // drop members that aren't in the circuit (an unknown part type), and groups too small to keep
    const groups = cleanGroups(c);
    if (groups) c.groups = groups;
    else delete c.groups;
  }
  const components = collectComponents(c);
  if (components) c.components = components;
  // the inside of a component is laid out as part of the board it is used on
  const board = depth ? undefined : parseBoard(raw.perfboard, c.parts);
  if (board) c.perfboard = board;
  const bread = depth ? undefined : parseBoard(raw.breadboard, c.parts, "bread");
  if (bread) c.breadboard = bread;
  // one too long to keep whole is left out: half a netlist would run as another circuit
  if (!depth && typeof raw.netlist === "string" && raw.netlist.trim() && raw.netlist.length <= NETLIST_MAX) c.netlist = raw.netlist;
  if (typeof raw.makes === "string" && /^[\w-]{1,64}$/.test(raw.makes)) c.makes = raw.makes;
  return c;
}

export const serialize = (c: Circuit) => JSON.stringify({ format: FORMAT, circuit: withComponents(c) } satisfies FileV1, null, 1);

/** Which saved entry a working copy belongs to: its id, and where it lives (this browser, the account or Google Drive). */
export interface DocRef {
  id: string;
  where: "local" | "cloud" | "drive";
  /** for an account entry: the version the board is based on, and whether it was changed since */
  updated?: number;
  dirty?: boolean;
}

export interface Autosaved {
  circuit: Circuit;
  doc: DocRef | null;
  /** the board's address, /c/<cid> (records from before addresses have none) */
  cid: string | null;
}

/**
 * The working copy, kept across reloads. `doc` is the My circuits entry it belongs to; storing
 * both in one record means a reload can never pair one circuit with another circuit's entry.
 */
export function autosave(c: Circuit, doc: DocRef | null = null, cid: string | null = null) {
  try {
    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({ format: FORMAT, circuit: withComponents(c), docId: doc?.id ?? null, where: doc?.where ?? null, updated: doc?.updated ?? null, dirty: !!doc?.dirty, cid }),
    );
  } catch {
    /* storage full or disabled */
  }
}

export function loadAutosave(): Autosaved | null {
  try {
    const s = localStorage.getItem(AUTOSAVE_KEY);
    if (!s) return null;
    const d = JSON.parse(s);
    // records written before accounts existed have no `where`: they were always this browser's entries
    const doc: DocRef | null =
      typeof d?.docId === "string"
        ? { id: d.docId, where: d.where === "cloud" || d.where === "drive" ? d.where : "local", ...(typeof d.updated === "number" ? { updated: d.updated, dirty: !!d.dirty } : {}) }
        : null;
    const cid = typeof d?.cid === "string" && CIRCUIT_ID.test(d.cid) ? d.cid : doc?.where === "cloud" ? doc.id : null;
    return { circuit: parseCircuit(d), doc, cid };
  } catch {
    return null;
  }
}

/**
 * Analysis settings for a share link. Part ids aren't kept in the link: opening it names the parts
 * p0, p1… in order, so each swept part is written as the id it will have then. Temperature belongs
 * to no part and keeps its own id; a part that is gone becomes "", so it can't match another one.
 */
function shareAnalysis(c: Circuit): AnalysisConfig {
  const s = c.analysis.sweep;
  if (!s) return c.analysis;
  const linkId = <T extends { part: string }>(d: T): T => {
    if (d.part === TEMP_ID) return d;
    const i = c.parts.findIndex((p) => p.id === d.part);
    return { ...d, part: i < 0 ? "" : `p${i}` };
  };
  return { ...c.analysis, sweep: { ...linkId(s), ...(s.more ? { more: s.more.map(linkId) } : {}) } };
}

/** Compact share link: the whole circuit compressed into the URL fragment (never sent to a server). */
export function shareUrl(c: Circuit, base = window.location.href): string {
  const compact = {
    t: c.title,
    ...(c.notes ? { n: c.notes } : {}),
    p: c.parts.map((p) => [p.type, p.name, p.x, p.y, p.rot, p.mirror ? 1 : 0, p.params]),
    w: c.wires.map((w) => w.points.flatMap((q) => [q.x, q.y])),
    a: shareAnalysis(c),
    // groups as indices into p and w (ids aren't kept in the link)
    ...(c.groups?.length
      ? {
          g: c.groups.map((g) => [
            g.parts.map((id) => c.parts.findIndex((p) => p.id === id)),
            g.wires.map((id) => c.wires.findIndex((w) => w.id === id)),
            ...(g.name ? [g.name] : []),
          ]),
        }
      : {}),
    ...(collectComponents(c) ? { k: collectComponents(c) } : {}),
    ...(c.makes ? { m: c.makes } : {}),
    ...(c.netlist ? { s: c.netlist } : {}),
    ...(c.perfboard ? { b: packBoard(c) } : {}),
    ...(c.breadboard ? { bb: packBoard(c, c.breadboard) } : {}),
  };
  const url = new URL(base);
  url.hash = `c=${lz.compressToEncodedURIComponent(JSON.stringify(compact))}`;
  return url.toString();
}

export function fromShareHash(hash: string): Circuit | null {
  const m = /[#&]c=([^&]+)/.exec(hash);
  if (!m) return null;
  try {
    const json = lz.decompressFromEncodedURIComponent(m[1]);
    if (!json) return null;
    const d = JSON.parse(json) as {
      t: string;
      n?: string;
      p: [string, string, number, number, number, number, Record<string, string>][];
      w: number[][];
      a: Circuit["analysis"];
      g?: [number[], number[], string?][];
      k?: Circuit["components"];
      m?: string;
      s?: string;
      b?: PackedBoard;
      bb?: PackedBoard;
    };
    return parseCircuit({
      components: d.k,
      makes: d.m,
      netlist: d.s,
      perfboard: unpackBoard(d.b),
      breadboard: unpackBoard(d.bb),
      title: d.t,
      notes: d.n,
      parts: d.p.map(([type, name, x, y, rot, mirror, params], i) => ({ id: `p${i}`, type, name, x, y, rot, mirror: !!mirror, params })),
      wires: d.w.map((flat, i) => ({ id: `w${i}`, points: Array.from({ length: flat.length / 2 }, (_, k) => ({ x: flat[2 * k], y: flat[2 * k + 1] })) })),
      analysis: d.a,
      ...(Array.isArray(d.g) ? { groups: d.g.map(([ps, ws, name], i) => ({ id: `g${i}`, name, parts: (ps ?? []).map((k) => `p${k}`), wires: (ws ?? []).map((k) => `w${k}`) })) } : {}),
    });
  } catch {
    return null;
  }
}

export function openFile(): Promise<Circuit> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.ocir,application/json";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return reject(new Error("No file"));
      try {
        resolve(parseCircuit(JSON.parse(await f.text())));
      } catch (e) {
        reject(e);
      }
    };
    input.click();
  });
}

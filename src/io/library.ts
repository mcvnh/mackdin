/**
 * "My circuits" in this browser: a library of saved circuits kept in localStorage.
 * No circuit is sent anywhere (only how many there are, src/io/boardCount.ts); exporting downloads a file, importing reads one.
 * (Circuits saved to an account live in src/io/cloud.ts; src/io/circuitStore.ts puts both behind one interface.)
 */
import { uid, type Circuit } from "../model/types";
import { isCircuitFormat, parseCircuit } from "./persist";
import { withComponents } from "../parts/user";

// Keep these ids as they are (see persist.ts): they identify stored data and exported files.
export const LIBRARY_KEY = "mackdin:library";
export const LIBRARY_FORMAT = "mackdin-library/1";
/** Library exports from when the app was called OpenCircuits. */
const LEGACY_LIBRARY_FORMAT = "opencircuit-library/1";

export interface SavedCircuit {
  id: string;
  title: string;
  created: number;
  updated: number;
  circuit: Circuit;
}

/** Summary row for the list (no circuit body). */
export interface SavedInfo {
  id: string;
  title: string;
  created: number;
  updated: number;
  parts: number;
  wires: number;
}

interface LibraryFile {
  format: typeof LIBRARY_FORMAT;
  exported?: string;
  circuits: SavedCircuit[];
}

type Store = Pick<Storage, "getItem" | "setItem">;
const defaultStore = (): Store => globalThis.localStorage;

export class StorageFullError extends Error {
  constructor() {
    super("Browser storage is full. Export your circuits to a file, then delete some to make room.");
  }
}

function read(store: Store): SavedCircuit[] {
  let raw: string | null = null;
  try {
    raw = store.getItem(LIBRARY_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const d = JSON.parse(raw) as LibraryFile;
    return Array.isArray(d.circuits) ? d.circuits.flatMap((e) => normalize(e)) : [];
  } catch {
    return [];
  }
}

function write(store: Store, list: SavedCircuit[]) {
  try {
    store.setItem(LIBRARY_KEY, JSON.stringify({ format: LIBRARY_FORMAT, circuits: list } satisfies LibraryFile));
  } catch (e) {
    if (e instanceof DOMException || (e as Error)?.name === "QuotaExceededError") throw new StorageFullError();
    throw e;
  }
}

/** Validate one stored or imported entry; drops anything that isn't a circuit. */
function normalize(e: unknown): SavedCircuit[] {
  const x = e as Partial<SavedCircuit>;
  try {
    const circuit = parseCircuit(x?.circuit);
    const now = Date.now();
    return [
      {
        id: typeof x.id === "string" && x.id ? x.id : uid("c"),
        title: String(x.title ?? circuit.title),
        created: Number(x.created) || now,
        updated: Number(x.updated) || now,
        circuit,
      },
    ];
  } catch {
    return [];
  }
}

const info = (e: SavedCircuit): SavedInfo => ({
  id: e.id,
  title: e.title,
  created: e.created,
  updated: e.updated,
  parts: e.circuit.parts.length,
  wires: e.circuit.wires.length,
});

/** Saved circuits, most recently changed first. */
export function listSaved(store: Store = defaultStore()): SavedInfo[] {
  return read(store)
    .sort((a, b) => b.updated - a.updated)
    .map(info);
}

export function getSaved(id: string, store: Store = defaultStore()): SavedCircuit | null {
  return read(store).find((e) => e.id === id) ?? null;
}

/** Save a circuit: overwrite entry `id` if it exists, else add a new one. The title follows the circuit's title. */
export function saveCircuit(circuit: Circuit, id: string | null, store: Store = defaultStore()): SavedCircuit {
  // keep the definitions of the components it uses with it
  const c = withComponents(circuit);
  const list = read(store);
  const now = Date.now();
  const at = id ? list.findIndex((e) => e.id === id) : -1;
  const entry: SavedCircuit =
    at >= 0
      ? { ...list[at], title: c.title, updated: Math.max(now, list[at].updated + 1), circuit: c }
      : { id: uid("c"), title: c.title, created: now, updated: now, circuit: c };
  if (at >= 0) list[at] = entry;
  else list.push(entry);
  write(store, list);
  return entry;
}

export function renameSaved(id: string, title: string, store: Store = defaultStore()) {
  const list = read(store);
  const e = list.find((x) => x.id === id);
  if (!e) return;
  e.title = title.trim() || e.title;
  e.circuit = { ...e.circuit, title: e.title };
  write(store, list);
}

export function duplicateSaved(id: string, store: Store = defaultStore()): SavedCircuit | null {
  const list = read(store);
  const e = list.find((x) => x.id === id);
  if (!e) return null;
  const now = Date.now();
  const title = `${e.title} (copy)`;
  const copy: SavedCircuit = { id: uid("c"), title, created: now, updated: now, circuit: { ...e.circuit, title } };
  list.push(copy);
  write(store, list);
  return copy;
}

export function deleteSaved(id: string, store: Store = defaultStore()) {
  write(
    store,
    read(store).filter((e) => e.id !== id),
  );
}

/** Every saved circuit as one JSON file (re-importable). */
export function exportAll(store: Store = defaultStore()): string {
  const circuits = read(store).sort((a, b) => b.updated - a.updated);
  return JSON.stringify({ format: LIBRARY_FORMAT, exported: new Date().toISOString(), circuits } satisfies LibraryFile, null, 1);
}

/**
 * Import a library export or a single circuit file. Imported circuits are added as new entries
 * (existing ones are never overwritten). Returns the entries added.
 */
export function importText(text: string, store: Store = defaultStore()): SavedCircuit[] {
  const incoming = parseImport(text);
  const list = read(store);
  const ids = new Set(list.map((e) => e.id));
  for (const e of incoming) {
    if (ids.has(e.id)) e.id = uid("c");
    ids.add(e.id);
    list.push(e);
  }
  write(store, list);
  return incoming;
}

/** The circuits in a library export or a single circuit file, validated. Throws a readable error. */
export function parseImport(text: string): SavedCircuit[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Not a JSON file.");
  }
  const d = data as { format?: string; circuits?: unknown[] };
  let incoming: SavedCircuit[];
  if ((d?.format === LIBRARY_FORMAT || d?.format === LEGACY_LIBRARY_FORMAT) && Array.isArray(d.circuits)) incoming = d.circuits.flatMap((e) => normalize(e));
  else if (isCircuitFormat(d?.format) || Array.isArray((d as { parts?: unknown }).parts)) incoming = normalize({ circuit: data });
  else throw new Error("Not a MackDin file.");
  if (!incoming.length) throw new Error("No circuits found in the file.");
  return incoming;
}

/** Canonical form of a circuit for "unsaved changes" checks (independent of key order). */
export const fingerprint = (c: Circuit) => JSON.stringify(parseCircuit(c));

/** Rough size of the library in browser storage, in bytes (UTF-16). */
export function librarySize(store: Store = defaultStore()): number {
  try {
    return (store.getItem(LIBRARY_KEY)?.length ?? 0) * 2;
  } catch {
    return 0;
  }
}

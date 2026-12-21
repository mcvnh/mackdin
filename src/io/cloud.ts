/**
 * "My circuits" in the signed-in user's account, through the Worker's /api/circuits (worker/circuits.ts).
 * The session is an HttpOnly cookie, so requests just go to the same origin.
 */
import { parseCircuit } from "./persist";
import { withComponents } from "../parts/user";
import { LIBRARY_FORMAT, parseImport, type SavedCircuit, type SavedInfo } from "./library";
import { ConflictError, LimitError, type CircuitStore } from "./circuitStore";
import { newCircuitId } from "./circuitId";
import type { Circuit } from "../model/types";

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/circuits${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (res.status === 409 && data.current) throw new ConflictError(data.current as SavedInfo);
  if (res.status === 409 && data.taken) throw new TakenError();
  if (res.status === 403 && data.limit) throw new LimitError(data.error, data.limit);
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
  return data as T;
}

/** The id belongs to someone else's circuit (ids are picked in the browser, so this is very rare). */
class TakenError extends Error {}

/** Circuits from the server are normalized like any opened file. */
const entry = (e: SavedCircuit): SavedCircuit => ({ ...e, circuit: parseCircuit(e.circuit) });

/**
 * Save into the account entry `id`, adding it under that id if there's none. `base` as in
 * CircuitStore.save; `create` refuses to replace an entry that exists (ConflictError). If the id is
 * someone else's, a new one is picked: the result's id says where it went.
 */
async function put(circuit: Circuit, id: string, opts: { base?: number; create?: boolean } = {}): Promise<SavedCircuit> {
  // keep the definitions of the components it uses with it
  const c = withComponents(circuit);
  for (let i = 0; ; i++) {
    try {
      return entry(await api<SavedCircuit>(`/${encodeURIComponent(id)}`, { method: "PUT", body: { circuit: c, base: opts.base, ...(opts.create ? { create: true } : {}) } }));
    } catch (e) {
      if (!(e instanceof TakenError) || i >= 3) throw e;
      id = newCircuitId();
    }
  }
}

export const cloudStore: CircuitStore & { put: typeof put } = {
  put,
  where: "cloud",
  list: async () => (await api<{ circuits: SavedInfo[] }>("")).circuits,
  async get(id) {
    try {
      return entry(await api<SavedCircuit>(`/${encodeURIComponent(id)}`));
    } catch (e) {
      if ((e as Error).message === "Not found.") return null;
      throw e;
    }
  },
  save: (circuit, id, base) => (id ? put(circuit, id, { base }) : put(circuit, newCircuitId(), { create: true })),
  rename: async (id, title) => void (await api(`/${encodeURIComponent(id)}`, { method: "PATCH", body: { title } })),
  duplicate: async (id) => entry(await api<SavedCircuit>(`/${encodeURIComponent(id)}/duplicate`, { method: "POST" })),
  remove: async (id) => void (await api(`/${encodeURIComponent(id)}`, { method: "DELETE" })),
  async exportAll() {
    const { circuits } = await api<{ circuits: SavedCircuit[] }>("?full=1");
    return JSON.stringify({ format: LIBRARY_FORMAT, exported: new Date().toISOString(), circuits: circuits.map(entry) }, null, 1);
  },
  importText: (text) => uploadAll(parseImport(text)),
};

/** Add circuits to the account as new entries, keeping their titles and created dates. */
export async function uploadAll(list: SavedCircuit[]): Promise<SavedCircuit[]> {
  const out: SavedCircuit[] = [];
  for (const e of list) out.push(entry(await api<SavedCircuit>("", { method: "POST", body: { circuit: e.circuit, title: e.title, created: e.created } })));
  return out;
}

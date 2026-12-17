/**
 * "My components": the components you made, kept in this browser (localStorage), newest version
 * of each, and synced with your account when you're signed in (/api/components). Circuits carry
 * their own copies, so deleting one here never breaks a circuit.
 */
import { create } from "zustand";
import type { ComponentDef } from "../model/types";
import { componentType, registerComponent } from "../parts/user";
import { parseComponents } from "./persist";
import { StorageFullError } from "./library";
import { signedIn } from "./auth";
import { LimitError } from "./circuitStore";
import { hasToken, setLocalComponents, syncDriveComponents, useDrive } from "./drive";

// Same "opencircuit" spelling as the other storage keys (see persist.ts).
export const COMPONENTS_KEY = "opencircuit:components";

interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}
const defaultStore = (): Store => localStorage;

interface Saved {
  components?: unknown;
  /** ids deleted here while signed out: deleted from the account at the next sync */
  deleted?: string[];
  /** ids deleted here since the last Google Drive sync */
  driveDeleted?: string[];
}

const raw = (store: Store): Saved => {
  try {
    return (JSON.parse(store.getItem(COMPONENTS_KEY) ?? "null") as Saved | null) ?? {};
  } catch {
    return {};
  }
};

const ids = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
const deletedIds = (store: Store) => ids(raw(store).deleted);
const driveDeletedIds = (store: Store) => ids(raw(store).driveDeleted);

function read(store: Store): ComponentDef[] {
  try {
    const d = raw(store);
    // keyed by type for the validator; keep only the newest version of each
    const byType = Object.fromEntries(((d?.components as ComponentDef[]) ?? []).map((c, i) => [`${i}`, c]));
    const latest = new Map<string, ComponentDef>();
    for (const c of Object.values(parseComponents(byType))) if ((latest.get(c.id)?.rev ?? 0) < c.rev) latest.set(c.id, c);
    return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function write(store: Store, list: ComponentDef[], deleted = deletedIds(store), driveDeleted = driveDeletedIds(store)) {
  try {
    store.setItem(
      COMPONENTS_KEY,
      JSON.stringify({ format: "opencircuit-components/1", components: list, ...(deleted.length ? { deleted } : {}), ...(driveDeleted.length ? { driveDeleted } : {}) }),
    );
  } catch (e) {
    if ((e as Error)?.name === "QuotaExceededError") throw new StorageFullError();
    throw e;
  }
}

export const useComponents = create<{ list: ComponentDef[] }>(() => ({ list: [] }));

/** Load the library and make its components placeable. */
export function initComponents(store: Store = defaultStore()) {
  const list = read(store);
  list.forEach(registerComponent);
  useComponents.setState({ list });
}

export const getComponent = (id: string) => useComponents.getState().list.find((c) => c.id === id) ?? null;

/** Add a component, or a new version of one with the same id. Returns its part type. */
export function saveComponent(def: ComponentDef, store: Store = defaultStore()): string {
  const list = read(store).filter((c) => c.id !== def.id);
  list.push(def);
  write(store, list, deletedIds(store).filter((x) => x !== def.id), driveDeletedIds(store).filter((x) => x !== def.id));
  const type = registerComponent(def);
  useComponents.setState({ list: read(store) });
  if (signedIn()) void push(def).catch(syncFailed);
  toDrive();
  return type;
}

export function deleteComponent(id: string, store: Store = defaultStore()) {
  const online = signedIn();
  const onDrive = useDrive.getState().connected;
  write(
    store,
    read(store).filter((c) => c.id !== id),
    online ? deletedIds(store) : [...new Set([...deletedIds(store), id])],
    onDrive ? [...new Set([...driveDeletedIds(store), id])] : driveDeletedIds(store),
  );
  useComponents.setState({ list: read(store) });
  if (online) void api(`/${encodeURIComponent(id)}`, "DELETE").catch(syncFailed);
  toDrive();
}

// ---------- Google Drive sync ----------

/** Keep the Drive copy in step, when Drive is connected and no window would need to open. */
function toDrive() {
  if (useDrive.getState().connected && hasToken()) void syncDriveComponents().catch((e) => onSyncError(`Couldn't sync My components with Google Drive: ${(e as Error).message}`));
}

setLocalComponents({
  list: () => read(defaultStore()),
  deleted: () => driveDeletedIds(defaultStore()),
  replace(list) {
    const store = defaultStore();
    write(store, list, deletedIds(store), []);
    const now = read(store);
    now.forEach(registerComponent);
    useComponents.setState({ list: now });
  },
});

// ---------- account sync ----------

let onSyncError: (msg: string) => void = () => {};
/** Where sync problems are reported (the app shows a toast). */
export const setSyncErrorHandler = (f: (msg: string) => void) => (onSyncError = f);
const syncFailed = (e: unknown) =>
  onSyncError(
    e instanceof LimitError
      ? `${e.message} Your other components are kept in this browser${useDrive.getState().available ? "; connect Google Drive in My circuits to keep them all" : ""}.`
      : `Couldn't sync My components with your account: ${(e as Error).message}`,
  );

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api/components${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (res.status === 403 && data.limit) throw new LimitError(data.error, data.limit);
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
  return data as T;
}

const push = (def: ComponentDef) => api<{ component: unknown }>(`/${encodeURIComponent(def.id)}`, "PUT", { component: def });

/**
 * After signing in: merge this browser's components with the account's (the newest version of each
 * wins on both sides) and carry out deletions made here while signed out.
 */
export async function syncComponents(store: Store = defaultStore()): Promise<void> {
  try {
    const gone = deletedIds(store);
    for (const id of gone) await api(`/${encodeURIComponent(id)}`, "DELETE");
    const { components } = await api<{ components: unknown[] }>("");
    const remote = Object.values(parseComponents(Object.fromEntries(components.map((c, i) => [`${i}`, c])))).filter((c) => !gone.includes(c.id));
    const local = read(store);
    const merged = new Map(local.map((c) => [c.id, c]));
    for (const r of remote) if ((merged.get(r.id)?.rev ?? 0) < r.rev) merged.set(r.id, r);
    const remoteRev = new Map(remote.map((r) => [r.id, r.rev]));
    // over the account's limit, the rest stay in this browser (and Drive); report it once
    let limited: LimitError | null = null;
    for (const c of merged.values())
      if ((remoteRev.get(c.id) ?? 0) < c.rev)
        await push(c).catch((e) => {
          if (!(e instanceof LimitError)) throw e;
          limited ??= e;
        });
    write(store, [...merged.values()], []);
    if (limited) syncFailed(limited);
    const list = read(store);
    list.forEach(registerComponent);
    useComponents.setState({ list });
  } catch (e) {
    syncFailed(e);
  }
}

/** The library's newest version of the component a part type belongs to, when newer than it. */
export function newerVersion(type: string): ComponentDef | null {
  const [, id, rev] = type.split(":");
  const latest = getComponent(id);
  return latest && latest.rev > Number(rev) ? latest : null;
}

export { componentType };

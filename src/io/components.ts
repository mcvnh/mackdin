/**
 * "My components": the components you made, kept in this browser (localStorage), newest version
 * of each. Circuits carry their own copies, so deleting one here never breaks a circuit.
 */
import { create } from "zustand";
import type { ComponentDef } from "../model/types";
import { componentType, registerComponent } from "../parts/user";
import { parseComponents } from "./persist";
import { StorageFullError } from "./library";

// Same "opencircuit" spelling as the other storage keys (see persist.ts).
export const COMPONENTS_KEY = "opencircuit:components";

interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}
const defaultStore = (): Store => localStorage;

function read(store: Store): ComponentDef[] {
  try {
    const d = JSON.parse(store.getItem(COMPONENTS_KEY) ?? "null") as { components?: unknown } | null;
    // keyed by type for the validator; keep only the newest version of each
    const byType = Object.fromEntries(((d?.components as ComponentDef[]) ?? []).map((c, i) => [`${i}`, c]));
    const latest = new Map<string, ComponentDef>();
    for (const c of Object.values(parseComponents(byType))) if ((latest.get(c.id)?.rev ?? 0) < c.rev) latest.set(c.id, c);
    return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function write(store: Store, list: ComponentDef[]) {
  try {
    store.setItem(COMPONENTS_KEY, JSON.stringify({ format: "opencircuit-components/1", components: list }));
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
  write(store, list);
  const type = registerComponent(def);
  useComponents.setState({ list: read(store) });
  return type;
}

export function deleteComponent(id: string, store: Store = defaultStore()) {
  write(store, read(store).filter((c) => c.id !== id));
  useComponents.setState({ list: read(store) });
}

/** The library's newest version of the component a part type belongs to, when newer than it. */
export function newerVersion(type: string): ComponentDef | null {
  const [, id, rev] = type.split(":");
  const latest = getComponent(id);
  return latest && latest.rev > Number(rev) ? latest : null;
}

export { componentType };

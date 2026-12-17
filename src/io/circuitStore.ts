/**
 * One interface for the places "My circuits" can live: this browser (localStorage, src/io/library.ts)
 * the signed-in user's account (src/io/cloud.ts) or their Google Drive (src/io/drive.ts). The UI
 * talks only to this interface.
 */
import type { Circuit } from "../model/types";
import type { LimitCode } from "./limits";
import {
  deleteSaved,
  duplicateSaved,
  exportAll,
  getSaved,
  importText,
  librarySize,
  listSaved,
  renameSaved,
  saveCircuit,
  type SavedCircuit,
  type SavedInfo,
} from "./library";

export type Where = "local" | "cloud" | "drive";

export interface CircuitStore {
  where: Where;
  list(): Promise<SavedInfo[]>;
  get(id: string): Promise<SavedCircuit | null>;
  /**
   * Save `c` into entry `id`, or as a new entry when `id` is null. `base` is the entry's `updated`
   * time when it was opened: a store that can be changed from elsewhere (another device or tab)
   * throws ConflictError if the entry has changed since. Leave `base` out to overwrite regardless.
   */
  save(c: Circuit, id: string | null, base?: number): Promise<SavedCircuit>;
  rename(id: string, title: string): Promise<void>;
  duplicate(id: string): Promise<SavedCircuit | null>;
  remove(id: string): Promise<void>;
  /** every circuit as one re-importable file */
  exportAll(): Promise<string>;
  /** add the circuits in a library export or circuit file as new entries; returns them */
  importText(text: string): Promise<SavedCircuit[]>;
  /** bytes used, where that is limited (browser storage) */
  size?(): number;
}

/** A save the account refused because of its limits (src/io/limits.ts): the app offers Google Drive. */
export class LimitError extends Error {
  constructor(
    message: string,
    public code: LimitCode,
  ) {
    super(message);
  }
}

export class ConflictError extends Error {
  constructor(public current: SavedInfo) {
    super("This circuit was changed somewhere else since you opened it.");
  }
}

export const localStore: CircuitStore = {
  where: "local",
  list: async () => listSaved(),
  get: async (id) => getSaved(id),
  save: async (c, id) => saveCircuit(c, id),
  rename: async (id, title) => renameSaved(id, title),
  duplicate: async (id) => duplicateSaved(id),
  remove: async (id) => deleteSaved(id),
  exportAll: async () => exportAll(),
  importText: async (text) => importText(text),
  size: () => librarySize(),
};

/**
 * The app was called OpenCircuits until December 2026, and kept this browser's data under
 * "opencircuit:" keys. Move it to the "mackdin:" keys, once. This module is the first import in
 * main.tsx, so it runs before any other module reads storage.
 */
export const OLD_PREFIX = "opencircuit:";
export const PREFIX = "mackdin:";

/** Copy each old key to its new name (unless that is already set) and remove the old one. */
export function migrateStorage(store: Storage) {
  const old: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(OLD_PREFIX)) old.push(k);
  }
  for (const k of old) {
    const next = PREFIX + k.slice(OLD_PREFIX.length);
    const v = store.getItem(k);
    // a value already under the new name is newer: keep it
    if (v !== null && store.getItem(next) === null) store.setItem(next, v);
    store.removeItem(k);
  }
}

for (const get of [() => localStorage, () => sessionStorage])
  try {
    migrateStorage(get());
  } catch {
    /* storage blocked or full: the old keys stay, and the app starts as for a new visitor */
  }

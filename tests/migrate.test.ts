import { describe, expect, it } from "vitest";
import { migrateStorage } from "../src/io/migrate";

/** Enough of Storage for the migration. */
function storage(init: Record<string, string>) {
  const m = new Map(Object.entries(init));
  return {
    m,
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  } as Storage & { m: Map<string, string> };
}

describe("moving data saved under the OpenCircuits name", () => {
  it("moves every old key to its new name and leaves other keys alone", () => {
    const s = storage({ "opencircuit:autosave": "{a}", "opencircuit:theme": "dark", "opencircuit:ai-key:anthropic": "k", other: "x" });
    migrateStorage(s);
    expect(Object.fromEntries(s.m)).toEqual({ "mackdin:autosave": "{a}", "mackdin:theme": "dark", "mackdin:ai-key:anthropic": "k", other: "x" });
  });

  it("keeps a value already saved under the new name, and does nothing the second time", () => {
    const s = storage({ "opencircuit:theme": "dark", "mackdin:theme": "light" });
    migrateStorage(s);
    migrateStorage(s);
    expect(Object.fromEntries(s.m)).toEqual({ "mackdin:theme": "light" });
  });
});

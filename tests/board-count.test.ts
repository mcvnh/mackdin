/** Which boards the browser reports as made outside an account (src/io/boardCount.ts), and that it says no more. */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { CircuitBuilder } from "../src/io/examples";

// the store wants a browser's storage
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
let useStore: (typeof import("../src/store/store"))["useStore"];
let useAuth: (typeof import("../src/io/auth"))["useAuth"];
let initBoardCount: (typeof import("../src/io/boardCount"))["initBoardCount"];
beforeAll(async () => {
  ({ useStore } = await import("../src/store/store"));
  ({ useAuth } = await import("../src/io/auth"));
  ({ initBoardCount } = await import("../src/io/boardCount"));
});

let sent: unknown[];
let online: boolean;
let stop = () => {};
const st = () => useStore.getState();
const board = () => {
  const b = new CircuitBuilder("Secret title");
  b.add("resistor", 0, 0);
  return b.c;
};
const edit = async () => {
  st().addPart("resistor", { x: 300 + 100 * st().circuit.parts.length, y: 300 });
  await vi.advanceTimersByTimeAsync(5000);
};
const as = (status: "signedIn" | "signedOut" | "unavailable") => useAuth.setState({ status });

beforeEach(() => {
  vi.useFakeTimers();
  mem.clear();
  sent = [];
  online = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!online) throw new Error("offline");
    sent.push(JSON.parse(String(init.body)));
    expect(url).toBe("/api/board-counts");
    return new Response(null, { status: 204 });
  });
  as("signedOut");
  st().loadCircuit(board());
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("counts a guest's board once: when it's edited, not when opened, edited again, saved or reloaded", async () => {
  stop = initBoardCount();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).toEqual([]);
  await edit();
  expect(sent).toEqual([{ place: "guest", n: 1 }]);
  await edit();
  await st().saveToLibrary();
  await edit();
  const { circuit, doc } = st();
  stop();
  // opened again from My circuits, at a new address
  st().loadCircuit(circuit, { doc: { id: doc!.id, where: "local", updated: doc!.updated } });
  stop = initBoardCount();
  await edit();
  expect(sent).toHaveLength(1);
  // a second board, and a copy of it
  st().loadCircuit(board());
  await edit();
  await st().saveToLibrary();
  await st().saveToLibrary({ asNew: true });
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).toHaveLength(3);
});

it("counts boards already saved in the browser, once", async () => {
  await st().saveToLibrary();
  await st().saveToLibrary({ asNew: true });
  stop = initBoardCount();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).toEqual([{ place: "guest", n: 2, earlier: true }]);
  stop();
  stop = initBoardCount();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).toHaveLength(1);
});

it("leaves account boards to the account, and boards only being viewed alone", async () => {
  as("signedIn");
  stop = initBoardCount();
  await vi.advanceTimersByTimeAsync(5000);
  st().loadCircuit(board(), { doc: { id: "account-board", where: "cloud", updated: 1 } });
  // signed out of: still the account's
  as("signedOut");
  useStore.setState({ doc: null });
  await edit();
  st().loadCircuit(board(), { viewing: "link" });
  await vi.advanceTimersByTimeAsync(5000);
  st().loadCircuit(board(), { doc: { id: "drive-board", where: "drive", updated: 1 } });
  await edit();
  expect(sent).toEqual([]);
});

it("tries again after being offline, and sends nothing where there is no server", async () => {
  online = false;
  stop = initBoardCount();
  await edit();
  online = true;
  await edit();
  expect(sent).toHaveLength(1);
  as("unavailable");
  st().loadCircuit(board());
  await edit();
  expect(sent).toHaveLength(1);
});

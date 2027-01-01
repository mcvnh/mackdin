import { create } from "zustand";
import type { HeldRun } from "../results/held";
import type { MeasuredFile } from "../ui/MeasuredModal";
import type { Sought } from "../sim/seek";
import type { ToleranceResult } from "../sim/tolerance";
import { produce, type Draft } from "immer";
import { defaultParams, designator, getDef } from "../parts/library";
import { emptyCircuit, snap, uid, type Circuit, type Group, type PartInstance, type Pt, type Rot, type Wire } from "../model/types";
import { arrange, type Arrangement } from "./arrange";
import { joinMessage, leftLoose, LOST_CONNECTION, pinPositions, reattachWires } from "./reattach";
import { followName, withType } from "./changeType";
import { besideOffset, pasteOffset } from "./paste";
import { cleanGroups, expandToGroups, GROUP_NAME_MAX, groupWith, ungroupFrom } from "../model/groups";
import { extractNets, sanitizeNet } from "../model/nets";
import type { SimResult } from "../sim/engine";
import { boardOf, ESP32 } from "../parts/esp32";
import type { LiveMode } from "../sim/liveMode";
import type { NetlistResult } from "../model/netlist";
import { fingerprint } from "../io/library";
import { ConflictError, LimitError, localStore, type CircuitStore, type Where } from "../io/circuitStore";
import { cloudStore } from "../io/cloud";
import { connectDrive, driveStore, useDrive } from "../io/drive";
import { signedIn } from "../io/auth";
import { newCircuitId } from "../io/circuitId";
import { askChoice, askConfirm } from "../ui/ConfirmDialog";
import { applyTheme, loadPref, resolveTheme, type Theme, type ThemePref } from "../ui/theme";

/** Whether the bottom panel is open, kept for this tab only (sessionStorage): a reload restores it. */
export const BOTTOM_OPEN_KEY = "mackdin:bottomOpen";
const readSession = (k: string) => {
  try {
    return sessionStorage.getItem(k);
  } catch {
    return null; // storage blocked, or no browser (tests)
  }
};

/** Which side panels the user hid on wide screens (localStorage): "parts", "side" or both, comma-separated. */
export const HIDDEN_PANELS_KEY = "mackdin:hiddenPanels";
const readHidden = (panel: "parts" | "side") => {
  try {
    return (localStorage.getItem(HIDDEN_PANELS_KEY) ?? "").split(",").includes(panel);
  } catch {
    return false; // storage blocked, or no browser (tests)
  }
};

/** An edit was tried on a read-only share link: say how to change it (once, not on every keystroke). */
const READ_ONLY_MSG = "This circuit is read-only. Duplicate it to make changes.";
function readOnly() {
  const { toast, showToast } = useStore.getState();
  if (toast !== READ_ONLY_MSG) showToast(READ_ONLY_MSG);
}

/** The My circuits store for each place. */
export const storeFor = (w: Where): CircuitStore => (w === "cloud" ? cloudStore : w === "drive" ? driveStore : localStore);

/** What copy holds: parts, wires and the groups among them. */
export type Clip = { parts: PartInstance[]; wires: Wire[]; groups?: Group[] };

export interface Doc {
  id: string;
  where: Where;
  saved: string;
  updated: number;
}

export type Tool = { kind: "select" } | { kind: "wire" } | { kind: "place"; type: string; rot: Rot; mirror: boolean; /** set when a search named a model, e.g. { model: "TL072" } */ params?: Record<string, string> };

export interface View {
  x: number;
  y: number;
  k: number;
}

export interface TraceStyle {
  color: string;
  visible: boolean;
}

export interface LiveOp {
  nodeV: Record<string, number>;
  partI: Record<string, number>;
  /** current into each part at each pin (only when the current-flow view is on) */
  pinI?: Record<string, number[]>;
  /** extra per-part currents (PartDef.channels), e.g. an RGB LED's three colours */
  partCh?: Record<string, number[]>;
  /** the circuit these values were computed for (wire geometry for the flow view) */
  circuit?: Circuit;
  ok: boolean;
}

/** Current-flow animation on wires: conventional current (+ to −, the default) or electrons (− to +). */
export type FlowMode = "off" | "electron" | "conventional";
export const DEFAULT_FLOW: FlowMode = "conventional";
const FLOW_KEY = "mackdin:flow";
/** The saved choice; someone who never chose gets the default (an earlier choice of electrons is kept). */
const loadFlow = (): FlowMode => {
  const v = typeof localStorage === "undefined" ? null : localStorage.getItem(FLOW_KEY);
  return v === "off" || v === "electron" || v === "conventional" ? v : DEFAULT_FLOW;
};

export type SimStatus = "idle" | "loading" | "running" | "done" | "error";

interface State {
  circuit: Circuit;
  past: Circuit[];
  future: Circuit[];
  selParts: string[];
  selWires: string[];
  tool: Tool;
  view: View;
  clipboard: Clip | null;
  gestureBase: Circuit | null;
  /** push buttons and keys held down: what each part was set to before, and the circuit without and with them held */
  pressing: { parts: Record<string, Record<string, string>>; base: Circuit; held: Circuit } | null;

  engineReady: boolean;
  status: SimStatus;
  result: SimResult | null;
  resultNetlist: NetlistResult | null;
  /** what the result was simulated from (runSignature): differs from the circuit's once that is edited */
  resultSig: string | null;
  simError: string | null;
  /** Not an error yet: the circuit is still being drawn (empty, or no ground). */
  simHint: string | null;
  live: boolean;
  /** what live shows: the DC operating point (steady), or the circuit running on in time */
  liveMode: LiveMode;
  flow: FlowMode;
  liveOp: LiveOp | null;
  /** transient playback: the time shown on the schematic (null: not playing back) */
  playT: number | null;
  playing: boolean;
  /** plot cursors A and B (x values): their span is the window measurements and part stats use */
  plotCursors: { a?: number; b?: number };
  /** tolerance runs: how far parts may be off, and how many runs */
  tolResult: ToleranceResult | null;
  /** what is measured on them: a signal, one of its numbers, and the limits it has to stay in */
  tolPick: { signal: string; measure: string; min: string; max: string };
  /** "Find a value": what is asked, and how it went (src/ui/SeekSection.tsx) */
  seek: SeekAsk;
  seekResult: SeekResult | null;
  /** a run kept to compare later ones with (src/results/held.ts) */
  held: HeldRun | null;
  /** expressions added to the plot, worked out again for every run (src/results/exprTraces.ts) */
  exprs: string[];
  /** why an expression has no value in the present result */
  exprErrors: Record<string, string>;
  netlistMode: "schematic" | "custom";
  traces: Record<string, TraceStyle>;
  /** spectrum: amplitude against frequency (transient runs only) */
  plotMode: "overlay" | "stack" | "xy" | "spectrum" | "power";
  /** code: only in the embed view, which has no right panel */
  bottomTab: "plot" | "netlist" | "log" | "notes" | "code";
  bottomOpen: boolean;
  bottomH: number;
  /** What the right panel shows for a circuit with a programmable board, and how wide it is with the code. */
  sideTab: "props" | "code";
  codeW: number;
  /** Wide screens: the parts list (left) or the properties and simulation panel (right) is hidden. */
  hideParts: boolean;
  hideSide: boolean;
  /** On narrow screens the parts list and the inspector are drawers over the canvas. */
  drawer: null | "parts" | "side" | "chat";
  modal: null | { kind: "shortcuts" } | { kind: "part"; type: string } | { kind: "examples"; tab?: "lessons" } | { kind: "search" } | { kind: "find" } | { kind: "library" } | { kind: "account" } | { kind: "component" } | { kind: "share" } | { kind: "requests"; id?: string } | { kind: "spice"; id?: string } | { kind: "symbol"; type: string } | { kind: "kicad" } | { kind: "ltspice" } | { kind: "design" } | ({ kind: "measured" } & MeasuredFile);
  /** In the embed view (/e/<id>, inside another site's iframe): the share's id. Nothing is saved there. */
  embed: string | null;
  /**
   * A short share link open read-only (/s/<id>): the share's id. Nothing on the circuit can change
   * and nothing is autosaved; Duplicate (duplicateShared) makes an editable copy.
   */
  viewing: string | null;
  /**
   * The saved entry being edited: where it lives (this browser or the account), its canonical saved
   * form (for the unsaved-changes dot), and its `updated` time when opened or last saved, which
   * account saves send so a change made elsewhere in the meantime isn't silently overwritten.
   */
  doc: Doc | null;
  /**
   * The board's own address, /c/<cid>: picked when a circuit is made or opened, and the circuit's id
   * in the account once it syncs (src/io/sync.ts). An account entry's id is its cid; a share being
   * viewed keeps the address it was opened at.
   */
  cid: string;
  /** The guided lesson being worked through (src/lessons), on the board it opened. */
  lesson: { id: string; step: number; cid: string } | null;
  toast: string | null;
  themePref: ThemePref;
  theme: Theme;
}

interface Actions {
  set(p: Partial<State>): void;
  commit(fn: (d: Draft<Circuit>) => void): void;
  /** change the circuit without recording history (use inside a gesture) */
  mutate(fn: (d: Draft<Circuit>) => void): void;
  beginGesture(): void;
  endGesture(): void;
  cancelGesture(): void;
  /** Hold a push button or a key down. As on the board, that is no edit: no undo step, and it works read-only. */
  press(partId: string, params: Record<string, string>): void;
  /** Let go of a part, or of all. Whatever else changed meanwhile stays. */
  release(partId?: string): void;
  undo(): void;
  redo(): void;
  /** Opening any circuit leaves the read-only view, unless `viewing` names the share being opened. */
  loadCircuit(c: Circuit, opts?: { keepHistory?: boolean; doc?: Omit<Doc, "saved">; viewing?: string; cid?: string }): void;
  /** Leave the read-only view of a share link with an editable, unsaved copy of its circuit. */
  duplicateShared(): void;
  /**
   * Save the circuit to "My circuits", overwriting the open entry. A circuit not yet saved goes to the
   * account when signed in, else to this browser; `where` picks explicitly.
   */
  saveToLibrary(opts?: { asNew?: boolean; where?: Where }): Promise<boolean>;

  /** Select parts and wires; a group is selected whole unless `single` (one part inside a group). */
  select(parts: string[], wires: string[], additive?: boolean, opts?: { single?: boolean }): void;
  clearSelection(): void;
  addPart(type: string, at: Pt, rot?: Rot, mirror?: boolean, params?: Record<string, string>): string;
  addWire(points: Pt[]): void;
  deleteSelection(): void;
  /** Make the selection one group (merging groups it touches). */
  groupSelection(): void;
  /** Break up the groups the selection is in. */
  ungroupSelection(): void;
  /** Name a group ("" removes the name). */
  renameGroup(groupId: string, name: string): void;
  rotateSelection(): void;
  /** Line the selected parts up in a row or a column, or space them evenly. */
  arrangeSelection(how: Arrangement): void;
  mirrorSelection(): void;
  /** Turn a part with two pins around between its wires, which stay: rotating it takes the wires along. */
  swapPins(id: string): void;
  /** Turn parts into another type where they stand, with their wires (src/store/changeType.ts). */
  changeType(ids: string[], type: string): void;
  copy(): void;
  cut(): void;
  paste(): void;
  /** Add a finished circuit to the right of what is on the board, and select it. An empty board takes its analysis and title too. */
  insertCircuit(c: Circuit): void;
  duplicate(): void;
  setParam(partId: string, key: string, value: string, coalesce?: boolean): void;
  rename(partId: string, name: string): void;
  /**
   * Name the net a wire belongs to: renames the net labels already on it, or places a new label
   * on the wire. Returns an error message instead when the name can't be used.
   */
  nameNet(wireId: string, name: string): string | null;
  /**
   * The text of the circuit's own netlist, or undefined to go back to the drawing's. Typing in a row
   * is one undo step. In the read-only view it can be tried out, and isn't saved.
   */
  setNetlist(text: string | undefined): void;
  /** Changes a part's state by using the circuit (a switch flipped, a fuse blown), not by editing it: also works read-only. */
  operate(fn: (d: Draft<Circuit>) => void): void;
  toggleSwitch(partId: string): void;
  showToast(msg: string): void;
  setTheme(pref: ThemePref): void;
  setFlow(mode: FlowMode): void;
}

export { joinMessage, LOST_CONNECTION, pinPositions, reattachWires };

export type Store = State & Actions;

const ONE_BOARD = "A circuit can have one programmable board.";
const HISTORY_LIMIT = 200;

/** Plot colours: twelve hues far enough apart to tell apart on a crowded overlay (currents are also dashed). */
export const PALETTE = ["#2563eb", "#ea580c", "#16a34a", "#dc2626", "#9333ea", "#0891b2", "#a16207", "#db2777", "#475569", "#65a30d", "#7c3aed", "#0d9488"];

/** Next free reference designator, e.g. R3. */
/** Two pins that are not alike, opposite each other. */
export function canSwap(type: string): boolean {
  const { pins } = getDef(type);
  const [a, b] = pins;
  return pins.length === 2 && !/^\d*$/.test(a.name) && a.name !== b.name && a.x === -b.x && a.y === -b.y;
}

export function nextName(c: Circuit, type: string): string {
  const d = designator(type);
  const used = new Set(c.parts.map((p) => p.name.toUpperCase()));
  for (let i = 1; ; i++) if (!used.has(`${d}${i}`.toUpperCase())) return `${d}${i}`;
}

/** Keep a circuit's groups in step with its parts and wires after an edit (see cleanGroups). */
function tidyGroups(d: Draft<Circuit>) {
  if (!d.groups) return;
  const g = cleanGroups(d as Circuit);
  if (g === d.groups) return;
  if (g) d.groups = g;
  else delete d.groups;
}

/** Edits keep the parts of a circuit that they don't touch, so comparing the fields is enough. */
const onlyNetlistDiffers = (a: Circuit, b: Circuit) =>
  ([...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof Circuit)[]).every((k) => k === "netlist" || a[k] === b[k]);

function centerOf(parts: PartInstance[]): Pt {
  const xs = parts.map((p) => p.x);
  const ys = parts.map((p) => p.y);
  return { x: snap((Math.min(...xs) + Math.max(...xs)) / 2), y: snap((Math.min(...ys) + Math.max(...ys)) / 2) };
}

/** Which value to look for: the part and its setting, and what should measure how much. Empty is the first choice. */
export interface SeekAsk {
  part: string;
  param: string;
  signal: string;
  measure: string;
  want: string;
}
export interface SeekResult {
  ask: SeekAsk;
  /** the circuit it was found in, whatever value the part has (seekSignature) */
  sig: string;
  runs: number;
  /** null while it searches */
  end: Sought | null;
  /** the values to choose from, each simulated: the exact one and the standard ones beside it */
  offers: { value: string; got: number; standard: boolean }[];
  unit: string;
  error?: string;
}
const NO_SEEK: SeekAsk = { part: "", param: "", signal: "", measure: "", want: "" };
const NO_PICK = { signal: "", measure: "", min: "", max: "" };

const withParams = (c: Circuit, id: string, params: Record<string, string>) => produce(c, (d) => void Object.assign(d.parts.find((p) => p.id === id)?.params ?? {}, params));

/** The circuit with nothing held down: what goes into the history and is saved. */
export const atRest = ({ circuit, pressing: p }: Pick<State, "circuit" | "pressing">): Circuit =>
  !p ? circuit : circuit === p.held ? p.base : Object.entries(p.parts).reduce((c, [id, was]) => withParams(c, id, was), circuit);

export const useStore = create<Store>()((set, get) => ({
  circuit: emptyCircuit(),
  past: [],
  future: [],
  selParts: [],
  selWires: [],
  tool: { kind: "select" },
  view: { x: 300, y: 150, k: 1.4 },
  clipboard: null,
  gestureBase: null,
  pressing: null,

  engineReady: false,
  status: "idle",
  result: null,
  resultNetlist: null,
  resultSig: null,
  simError: null,
  simHint: null,
  live: true,
  liveMode: "steady",
  flow: loadFlow(),
  liveOp: null,
  playT: null,
  playing: false,
  plotCursors: {},
  tolResult: null,
  tolPick: NO_PICK,
  held: null,
  seek: NO_SEEK,
  seekResult: null,
  exprs: [],
  exprErrors: {},
  netlistMode: "schematic",
  traces: {},
  plotMode: "overlay",
  bottomTab: "plot",
  // Results, Netlist and Log stay out of the way until a run (runMain opens them) or the user opens
  // them; a reload keeps how this tab had it (App.tsx saves it)
  bottomOpen: readSession(BOTTOM_OPEN_KEY) === "1",
  bottomH: Number(localStorage.getItem("mackdin:bottomH")) || 320,
  sideTab: "props",
  codeW: Number(localStorage.getItem("mackdin:codeW")) || 440,
  hideParts: readHidden("parts"),
  hideSide: readHidden("side"),
  drawer: null,
  modal: null,
  embed: null,
  viewing: null,
  doc: null,
  cid: newCircuitId(),
  lesson: null,
  toast: null,
  themePref: loadPref(),
  theme: resolveTheme(loadPref()),

  set: (p) => set(p),

  commit(fn) {
    if (get().viewing) return readOnly();
    const { circuit, past } = get();
    const next = produce(circuit, (d) => {
      fn(d);
      tidyGroups(d);
    });
    if (next === circuit) return;
    set({ circuit: next, past: [...past, atRest(get())].slice(-HISTORY_LIMIT), future: [] });
  },
  mutate(fn) {
    if (get().viewing) return;
    set({
      circuit: produce(get().circuit, (d) => {
        fn(d);
        tidyGroups(d);
      }),
    });
  },
  beginGesture() {
    if (get().viewing) return;
    set({ gestureBase: atRest(get()) });
  },
  endGesture() {
    const { gestureBase, past } = get();
    if (gestureBase && gestureBase !== atRest(get())) set({ past: [...past, gestureBase].slice(-HISTORY_LIMIT), future: [] });
    set({ gestureBase: null });
  },
  cancelGesture() {
    const { gestureBase } = get();
    if (gestureBase) set({ circuit: gestureBase, gestureBase: null, pressing: null });
  },
  press(id, params) {
    // a part has one button or key down at a time
    get().release(id);
    const base = atRest(get());
    const { circuit, pressing } = get();
    const part = circuit.parts.find((p) => p.id === id);
    if (!part) return;
    const def = getDef(part.type);
    const was = Object.fromEntries(Object.keys(params).map((k) => [k, part.params[k] ?? def.params.find((q) => q.key === k)?.default ?? ""]));
    const held = withParams(circuit, id, params);
    set({ circuit: held, pressing: { parts: { ...pressing?.parts, [id]: was }, base, held } });
  },
  release(id) {
    const { circuit, pressing } = get();
    if (!pressing || (id !== undefined && !pressing.parts[id])) return;
    const { [id ?? ""]: was, ...parts } = pressing.parts;
    if (id === undefined || !Object.keys(parts).length) return set({ circuit: atRest(get()), pressing: null });
    const base = atRest(get());
    const held = withParams(circuit, id, was);
    set({ circuit: held, pressing: { parts, base, held } });
  },
  undo() {
    const { past, future, viewing } = get();
    if (!past.length || viewing) return;
    // a message about the edit taken back no longer holds, and one that says "Undo" would cost the edit before
    set({ circuit: past[past.length - 1], past: past.slice(0, -1), future: [atRest(get()), ...future], pressing: null, selParts: [], selWires: [], toast: null });
  },
  redo() {
    const { past, future, viewing } = get();
    if (!future.length || viewing) return;
    set({ circuit: future[0], future: future.slice(1), past: [...past, atRest(get())], pressing: null, selParts: [], selWires: [] });
  },
  loadCircuit(c, opts) {
    const { past } = get();
    set({
      circuit: c,
      pressing: null,
      past: opts?.keepHistory ? [...past, atRest(get())] : [],
      future: [],
      selParts: [],
      selWires: [],
      result: null,
      resultNetlist: null,
      resultSig: null,
      liveOp: null,
      playT: null,
      playing: false,
      plotCursors: {},
      tolResult: null,
      tolPick: NO_PICK,
      held: null,
      seek: NO_SEEK,
      seekResult: null,
      exprs: [],
      exprErrors: {},
      netlistMode: "schematic",
      tool: { kind: "select" },
      doc: opts?.doc ? { ...opts.doc, saved: fingerprint(c) } : null,
      viewing: opts?.viewing ?? null,
      cid: opts?.cid ?? (opts?.doc?.where === "cloud" ? opts.doc.id : newCircuitId()),
    });
  },
  duplicateShared() {
    const { circuit, viewing, showToast } = get();
    if (!viewing) return;
    // a new, unsaved circuit: undo still goes back to what was on the board before the link
    set({ viewing: null, doc: null, cid: newCircuitId(), circuit: viewing === "example" ? circuit : { ...circuit, title: `${circuit.title} (copy)` } });
    showToast("This copy is yours to change. Save it to keep it.");
  },
  async saveToLibrary(opts) {
    if (get().viewing) {
      readOnly();
      return false;
    }
    const { doc, showToast } = get();
    const circuit = atRest(get());
    let where: Where = opts?.where ?? doc?.where ?? (signedIn() ? "cloud" : "local");
    let note = "";
    if (where === "cloud" && !signedIn()) {
      where = "local";
      note = " You're signed out, so it was saved as a new entry here.";
    }
    const id = !opts?.asNew && doc?.where === where ? doc.id : null;
    // a board's first save to the account goes under its own address (a copy gets a new one)
    const fresh = where === "cloud" && !id && !opts?.asNew ? get().cid : null;
    const saved = fingerprint(circuit); // what is being saved, even if the user keeps editing meanwhile
    /** the open circuit is now entry `e`: an account entry's id is the board's address */
    const linked = (e: { id: string; updated: number }) => set({ doc: { id: e.id, where, updated: e.updated, saved }, ...(where === "cloud" ? { cid: e.id } : {}) });
    try {
      let e;
      try {
        if (where === "drive" && !useDrive.getState().connected) await connectDrive();
        e = fresh ? await cloudStore.put(circuit, fresh, { create: true }) : await storeFor(where).save(circuit, id, id ? doc?.updated : undefined);
      } catch (err) {
        if (err instanceof LimitError) {
          // over the account's limits: keep it in Google Drive (no limits) or in this browser instead
          const drive = useDrive.getState().available;
          const title = err.code === "circuits" ? "Your account is full" : "Too big for your account";
          const pick = drive
            ? await askChoice({
                title,
                message: `${err.message} Save this one to your Google Drive instead, where there's no limit? MackDin only sees the files it makes there.`,
                ok: "Save to Google Drive",
                alt: "Save in this browser",
              })
            : (await askConfirm({ title, message: `${err.message} Save this one in this browser instead?`, ok: "Save in this browser" }))
              ? "alt"
              : null;
          if (!pick) return false;
          where = pick === "ok" ? "drive" : "local";
          if (where === "drive" && !useDrive.getState().connected) await connectDrive();
          e = await storeFor(where).save(circuit, null);
          linked(e);
          showToast(where === "drive" ? `Saved “${e.title}” to your Google Drive (MackDin folder).` : `Saved “${e.title}” to My circuits (this browser).`);
          return true;
        }
        if (!(err instanceof ConflictError)) throw err;
        const when = new Date(err.current.updated).toLocaleString();
        const pick = await askChoice({
          title: "Changed somewhere else",
          message: `“${err.current.title}” was saved from another tab or device (${when}) after you opened it. Overwrite that version with yours, or keep both by saving yours as a copy?`,
          ok: "Save as copy",
          alt: "Overwrite",
        });
        if (!pick) return false;
        e = pick === "alt" ? await storeFor(where).save(circuit, id ?? fresh) : await storeFor(where).save(circuit, null);
      }
      linked(e);
      showToast(
        where === "cloud" ? `Saved “${e.title}” to your account.` : where === "drive" ? `Saved “${e.title}” to your Google Drive.` : `Saved “${e.title}” to My circuits (this browser).${note}`,
      );
      return true;
    } catch (err) {
      showToast((err as Error).message);
      return false;
    }
  },

  select(parts, wires, additive, opts) {
    if (!opts?.single) ({ parts, wires } = expandToGroups(get().circuit, parts, wires));
    if (!additive) return set({ selParts: parts, selWires: wires });
    const { selParts, selWires } = get();
    const toggle = (cur: string[], ids: string[]) => {
      const s = new Set(cur);
      ids.forEach((id) => (s.has(id) ? s.delete(id) : s.add(id)));
      return [...s];
    };
    set({ selParts: toggle(selParts, parts), selWires: toggle(selWires, wires) });
  },
  clearSelection: () => set({ selParts: [], selWires: [] }),

  addPart(type, at, rot = 0, mirror = false, params) {
    const def = getDef(type);
    if (type === ESP32 && boardOf(get().circuit)) {
      set({ tool: { kind: "select" } });
      get().showToast(ONE_BOARD);
      return "";
    }
    const id = uid("p");
    // pins of one name would be joined
    if (type === "port" && !params?.net) {
      const taken = new Set(get().circuit.parts.filter((p) => p.type === "port").map((p) => p.params.net));
      let k = 3;
      params = { ...params, net: ["in", "out"].find((n) => !taken.has(n)) ?? "" };
      while (!params.net || taken.has(params.net)) params.net = `p${k++}`;
    }
    get().commit((d) => {
      d.parts.push({ id, type, name: nextName(d as Circuit, type), x: snap(at.x), y: snap(at.y), rot, mirror, params: { ...defaultParams(def), ...params } });
    });
    set({ selParts: [id], selWires: [] });
    return id;
  },
  nameNet(wireId, name) {
    const c = get().circuit;
    const wire = c.wires.find((w) => w.id === wireId);
    if (!wire || wire.points.length < 2) return "Select a wire first.";
    const clean = sanitizeNet(name);
    if (!name.trim()) return "Enter a name.";
    if (/^(0|gnd)$/i.test(clean)) return "That name is reserved for ground: use a ground symbol (G).";
    const nets = extractNets(c);
    const net = nets.wireNets.get(wireId)!;
    if (net === "0") return "This wire is ground.";
    const here = c.parts.filter((p) => p.type === "label" && nets.pinNets.get(p.id)?.[0] === net);
    // a label of that name elsewhere would join the two nets
    const taken = c.parts.some((p) => p.type === "label" && sanitizeNet(p.params.net ?? "") === clean && nets.pinNets.get(p.id)?.[0] !== net);
    if (taken) return `Another net is already called “${clean}”. Labels with the same name are connected, so pick a different name.`;
    if (here.length) {
      const ids = new Set(here.map((p) => p.id));
      get().commit((d) => {
        for (const p of d.parts) if (ids.has(p.id)) p.params.net = clean;
      });
      return null;
    }
    // a new label at the middle of the wire's longest segment (on a grid point of the segment)
    let best = { len: -1, at: wire.points[0], vertical: false };
    for (let i = 1; i < wire.points.length; i++) {
      const a = wire.points[i - 1];
      const b = wire.points[i];
      const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (len > best.len) best = { len, at: { x: snap((a.x + b.x) / 2), y: snap((a.y + b.y) / 2) }, vertical: a.x === b.x };
    }
    const id = uid("p");
    get().commit((d) => {
      // on a horizontal wire the label points up, so its text doesn't sit on the wire
      d.parts.push({ id, type: "label", name: nextName(d as Circuit, "label"), x: best.at.x, y: best.at.y, rot: best.vertical ? 0 : 3, mirror: false, params: { net: clean } });
    });
    return null;
  },
  addWire(points) {
    if (points.length < 2) return;
    get().commit((d) => {
      d.wires.push({ id: uid("w"), points });
    });
  },
  deleteSelection() {
    const { selParts, selWires, circuit } = get();
    if (!selParts.length && !selWires.length) return;
    const ps = new Set(selParts);
    const ws = new Set([...selWires, ...leftLoose(circuit, ps, new Set(selWires))]);
    get().commit((d) => {
      d.parts = d.parts.filter((p) => !ps.has(p.id));
      d.wires = d.wires.filter((w) => !ws.has(w.id));
    });
    set({ selParts: [], selWires: [] });
  },
  groupSelection() {
    const { selParts, selWires, circuit, showToast } = get();
    const r = groupWith(circuit, selParts, selWires);
    if (!r) return showToast("Select two or more parts or wires to group.");
    get().commit((d) => {
      d.groups = r.groups;
    });
    set({ selParts: r.group.parts, selWires: r.group.wires });
  },
  ungroupSelection() {
    const { selParts, selWires, circuit } = get();
    const left = ungroupFrom(circuit, selParts, selWires);
    if ((left?.length ?? 0) === (circuit.groups?.length ?? 0)) return;
    get().commit((d) => {
      if (left) d.groups = left;
      else delete d.groups;
    });
  },
  renameGroup(groupId, name) {
    const clean = name.replace(/\s+/g, " ").trim().slice(0, GROUP_NAME_MAX);
    get().commit((d) => {
      const g = d.groups?.find((x) => x.id === groupId);
      if (!g || (g.name ?? "") === clean) return;
      if (clean) g.name = clean;
      else delete g.name;
    });
  },
  rotateSelection() {
    const { selParts, circuit, tool } = get();
    if (tool.kind === "place") return set({ tool: { ...tool, rot: ((tool.rot + 1) % 4) as Rot } });
    const parts = circuit.parts.filter((p) => selParts.includes(p.id));
    if (!parts.length) return;
    const c = centerOf(parts);
    const before = new Map(parts.map((p) => [p.id, pinPositions(p)]));
    let kept = true;
    get().commit((d) => {
      for (const p of d.parts) {
        if (!selParts.includes(p.id)) continue;
        const dx = p.x - c.x;
        const dy = p.y - c.y;
        p.x = c.x - dy;
        p.y = c.y + dx;
        p.rot = ((p.rot + 1) % 4) as Rot;
      }
      kept = reattachWires(d as Circuit, before, new Set(), null);
    });
    const note = kept ? joinMessage(circuit, get().circuit, selParts) : LOST_CONNECTION;
    if (note) get().showToast(note);
  },
  arrangeSelection(how) {
    const { circuit, selParts, viewing } = get();
    if (viewing) return readOnly();
    const next = arrange(circuit, selParts, how);
    if (!next) return get().showToast("These parts can't be lined up without changing a connection. Move them apart first.");
    if (next === circuit) return;
    get().commit((d) => {
      d.parts = next.parts;
      d.wires = next.wires;
    });
  },
  swapPins(id) {
    get().commit((d) => {
      const p = d.parts.find((q) => q.id === id);
      if (p && canSwap(p.type)) p.rot = ((p.rot + 2) % 4) as Rot;
    });
  },
  changeType(ids, type) {
    const next = withType(get().circuit, ids, type, nextName);
    if (next !== get().circuit) get().commit((d) => void Object.assign(d, { parts: next.parts, analysis: next.analysis }));
    else get().showToast("Its extra pins would touch a wire or another part there. Move that away first.");
  },
  mirrorSelection() {
    const { selParts, circuit, tool } = get();
    if (tool.kind === "place") return set({ tool: { ...tool, mirror: !tool.mirror } });
    const parts = circuit.parts.filter((p) => selParts.includes(p.id));
    if (!parts.length) return;
    const c = centerOf(parts);
    const before = new Map(parts.map((p) => [p.id, pinPositions(p)]));
    let kept = true;
    get().commit((d) => {
      for (const p of d.parts) {
        if (!selParts.includes(p.id)) continue;
        p.x = 2 * c.x - p.x;
        // mirroring in world-x means: flip local x and keep orientation consistent
        if (p.rot % 2 === 1) p.rot = ((p.rot + 2) % 4) as Rot;
        p.mirror = !p.mirror;
      }
      kept = reattachWires(d as Circuit, before, new Set(), null);
    });
    const note = kept ? joinMessage(circuit, get().circuit, selParts) : LOST_CONNECTION;
    if (note) get().showToast(note);
  },
  copy() {
    const { selParts, selWires, circuit } = get();
    if (!selParts.length && !selWires.length) return;
    const parts = circuit.parts.filter((p) => selParts.includes(p.id));
    const pinKeys = new Set(parts.flatMap((p) => pinPositions(p)).map((p) => `${p.x},${p.y}`));
    // include wires between copied parts even if not explicitly selected
    const wires = circuit.wires.filter(
      (w) =>
        selWires.includes(w.id) ||
        (w.points.length > 1 && pinKeys.has(`${w.points[0].x},${w.points[0].y}`) && pinKeys.has(`${w.points.at(-1)!.x},${w.points.at(-1)!.y}`)),
    );
    // groups wholly inside what is copied come along (a selection always holds groups whole)
    const pIds = new Set(parts.map((p) => p.id));
    const wIds = new Set(wires.map((w) => w.id));
    const groups = (circuit.groups ?? []).filter((g) => g.parts.every((id) => pIds.has(id)) && g.wires.every((id) => wIds.has(id)));
    set({ clipboard: { parts: structuredClone(parts), wires: structuredClone(wires), ...(groups.length ? { groups: structuredClone(groups) } : {}) } });
  },
  cut() {
    get().copy();
    get().deleteSelection();
  },
  paste() {
    const { circuit } = get();
    let { clipboard } = get();
    if (!clipboard) return;
    const second = !!boardOf(circuit) && clipboard.parts.some((p) => p.type === ESP32);
    // the rest of what was copied can still come
    if (second) clipboard = { ...clipboard, parts: clipboard.parts.filter((p) => p.type !== ESP32) };
    if (second && !get().viewing) get().showToast(ONE_BOARD);
    if (!clipboard.parts.length && !clipboard.wires.length) return;
    const off = pasteOffset(circuit, clipboard);
    const by = (q: Pt): Pt => ({ x: q.x + off.x, y: q.y + off.y });
    const partIds: string[] = [];
    const wireIds: string[] = [];
    const newId = new Map<string, string>();
    get().commit((d) => {
      for (const p of clipboard.parts) {
        const id = uid("p");
        partIds.push(id);
        newId.set(p.id, id);
        d.parts.push({ ...structuredClone(p), id, ...by(p), name: nextName(d as Circuit, p.type) });
      }
      for (const w of clipboard.wires) {
        const id = uid("w");
        wireIds.push(id);
        newId.set(w.id, id);
        d.wires.push({ id, points: w.points.map(by) });
      }
      // the copies keep their groups (with the new ids); tidyGroups drops any member that wasn't pasted
      const pasted = (clipboard.groups ?? []).map((g) => ({
        id: uid("g"),
        ...(g.name ? { name: g.name } : {}),
        parts: g.parts.flatMap((id) => (newId.has(id) ? [newId.get(id)!] : [])),
        wires: g.wires.flatMap((id) => (newId.has(id) ? [newId.get(id)!] : [])),
      }));
      if (pasted.length) d.groups = [...(d.groups ?? []), ...pasted];
    });
    // shift the clipboard so repeated pastes cascade
    set({
      selParts: partIds,
      selWires: wireIds,
      clipboard: {
        ...clipboard,
        parts: clipboard.parts.map((p) => ({ ...p, ...by(p) })),
        wires: clipboard.wires.map((w) => ({ ...w, points: w.points.map(by) })),
      },
    });
    if (off.beside && !get().viewing) get().showToast("There was no free room nearby, so the copy is to the right of the circuit.");
  },
  insertCircuit(c) {
    const { circuit } = get();
    const empty = !circuit.parts.length && !circuit.wires.length;
    const off = empty ? { x: 0, y: 0 } : besideOffset(circuit, c);
    const ids = new Map([...c.parts, ...c.wires].map((x) => [x.id, uid(x.id[0])]));
    get().commit((d) => {
      for (const p of c.parts) {
        const free = p.name && !d.parts.some((o) => o.name.toLowerCase() === p.name.toLowerCase());
        d.parts.push({ ...structuredClone(p), id: ids.get(p.id)!, x: p.x + off.x, y: p.y + off.y, name: free ? p.name : nextName(d as Circuit, p.type) });
      }
      for (const w of c.wires) d.wires.push({ id: ids.get(w.id)!, points: w.points.map((q) => ({ x: q.x + off.x, y: q.y + off.y })) });
      // an empty board takes the circuit's own analysis and title, and keeps what was set up on it already:
      // a name, the temperature, and the models that were imported (they are in `extra`)
      if (empty) {
        const { extra, temp } = d.analysis;
        d.analysis = { ...structuredClone(c.analysis), extra: extra || c.analysis.extra, ...(temp ? { temp } : {}) };
        if (d.title === emptyCircuit().title) d.title = c.title;
      }
    });
    set({ selParts: c.parts.map((p) => ids.get(p.id)!), selWires: c.wires.map((w) => ids.get(w.id)!) });
  },
  duplicate() {
    const saved = get().clipboard;
    get().copy();
    get().paste();
    set({ clipboard: saved });
  },
  setParam(partId, key, value, coalesce) {
    const fn = (d: Draft<Circuit>) => {
      const p = d.parts.find((x) => x.id === partId);
      if (p) p.params[key] = value;
    };
    if (coalesce) get().mutate(fn);
    else get().commit(fn);
  },
  rename(partId, name) {
    get().commit((d) => {
      const p = d.parts.find((x) => x.id === partId);
      if (!p) return;
      const [old, now] = [p.name, name.replace(/\s+/g, "")];
      p.name = now;
      followName(d.analysis, old, now);
    });
  },
  setNetlist(text) {
    const { circuit, past, viewing } = get();
    if (circuit.netlist === text) return;
    const next = { ...circuit };
    if (text === undefined) delete next.netlist;
    else next.netlist = text;
    const last = past.at(-1);
    // a reset is a step of its own, or undo would lose what was typed
    const typing = text !== undefined && !!last && last !== circuit && onlyNetlistDiffers(last, circuit);
    set({ circuit: next, ...(viewing ? {} : { future: [], ...(typing ? {} : { past: [...past, atRest(get())].slice(-HISTORY_LIMIT) }) }) });
  },
  operate(fn) {
    // a read-only share link can still be operated (switches, breakers, fuses): no history, nothing saved
    if (get().viewing) set({ circuit: produce(get().circuit, fn) });
    else get().commit(fn);
  },
  toggleSwitch(partId) {
    get().operate((d) => {
      const p = d.parts.find((x) => x.id === partId);
      const patch = p && getDef(p.type).toggle?.(p.params);
      if (p && patch) Object.assign(p.params, patch);
    });
  },
  setFlow(mode) {
    localStorage.setItem(FLOW_KEY, mode);
    set({ flow: mode });
  },
  setTheme(pref) {
    set({ themePref: pref, theme: applyTheme(pref, true) });
  },
  showToast(msg) {
    set({ toast: msg });
    setTimeout(() => {
      if (get().toast === msg) set({ toast: null });
    }, Math.max(2600, msg.length * 60)); // long enough to read
  },
}));

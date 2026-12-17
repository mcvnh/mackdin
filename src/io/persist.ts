import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from "lz-string";
import { defaultAnalysis, type Circuit } from "../model/types";
import { PART_MAP } from "../parts/library";

// Storage keys and file-format ids keep the original "opencircuit" spelling on purpose: renaming them
// would hide users' saved circuits and stop older exported files from importing.
const AUTOSAVE_KEY = "opencircuit:autosave";
export const FORMAT = "opencircuit/1";

interface FileV1 {
  format: typeof FORMAT;
  circuit: Circuit;
}

/** Validate and normalize anything that claims to be a circuit. */
export function parseCircuit(data: unknown): Circuit {
  const raw = (data as FileV1)?.format === FORMAT ? (data as FileV1).circuit : (data as Circuit);
  if (!raw || !Array.isArray(raw.parts) || !Array.isArray(raw.wires)) throw new Error("Not an OpenCircuits file.");
  const parts = raw.parts.filter((p) => p && typeof p.type === "string" && PART_MAP[p.type]);
  return {
    title: String(raw.title ?? "Untitled circuit"),
    parts: parts.map((p) => ({
      id: String(p.id),
      type: p.type,
      name: String(p.name ?? ""),
      x: Number(p.x) || 0,
      y: Number(p.y) || 0,
      rot: ([0, 1, 2, 3].includes(p.rot) ? p.rot : 0) as Circuit["parts"][number]["rot"],
      mirror: !!p.mirror,
      params: Object.fromEntries(Object.entries(p.params ?? {}).map(([k, v]) => [k, String(v)])),
    })),
    wires: raw.wires
      .filter((w) => Array.isArray(w?.points))
      .map((w) => ({ id: String(w.id), points: w.points.map((q) => ({ x: Number(q.x) || 0, y: Number(q.y) || 0 })) })),
    analysis: { ...defaultAnalysis(), ...(raw.analysis ?? {}) },
  };
}

export const serialize = (c: Circuit) => JSON.stringify({ format: FORMAT, circuit: c } satisfies FileV1, null, 1);

/** Which saved entry a working copy belongs to: its id, and whether it lives in this browser or the account. */
export interface DocRef {
  id: string;
  where: "local" | "cloud";
}

/**
 * The working copy, kept across reloads. `doc` is the My circuits entry it belongs to; storing
 * both in one record means a reload can never pair one circuit with another circuit's entry.
 */
export function autosave(c: Circuit, doc: DocRef | null = null) {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ format: FORMAT, circuit: c, docId: doc?.id ?? null, where: doc?.where ?? null }));
  } catch {
    /* storage full or disabled */
  }
}

export function loadAutosave(): { circuit: Circuit; doc: DocRef | null } | null {
  try {
    const s = localStorage.getItem(AUTOSAVE_KEY);
    if (!s) return null;
    const d = JSON.parse(s);
    // records written before accounts existed have no `where`: they were always this browser's entries
    const doc: DocRef | null = typeof d?.docId === "string" ? { id: d.docId, where: d.where === "cloud" ? "cloud" : "local" } : null;
    return { circuit: parseCircuit(d), doc };
  } catch {
    return null;
  }
}

/** Compact share link: the whole circuit compressed into the URL fragment (never sent to a server). */
export function shareUrl(c: Circuit): string {
  const compact = {
    t: c.title,
    p: c.parts.map((p) => [p.type, p.name, p.x, p.y, p.rot, p.mirror ? 1 : 0, p.params]),
    w: c.wires.map((w) => w.points.flatMap((q) => [q.x, q.y])),
    a: c.analysis,
  };
  const url = new URL(window.location.href);
  url.hash = `c=${compressToEncodedURIComponent(JSON.stringify(compact))}`;
  return url.toString();
}

export function fromShareHash(hash: string): Circuit | null {
  const m = /[#&]c=([^&]+)/.exec(hash);
  if (!m) return null;
  try {
    const json = decompressFromEncodedURIComponent(m[1]);
    if (!json) return null;
    const d = JSON.parse(json) as {
      t: string;
      p: [string, string, number, number, number, number, Record<string, string>][];
      w: number[][];
      a: Circuit["analysis"];
    };
    return parseCircuit({
      title: d.t,
      parts: d.p.map(([type, name, x, y, rot, mirror, params], i) => ({ id: `p${i}`, type, name, x, y, rot, mirror: !!mirror, params })),
      wires: d.w.map((flat, i) => ({ id: `w${i}`, points: Array.from({ length: flat.length / 2 }, (_, k) => ({ x: flat[2 * k], y: flat[2 * k + 1] })) })),
      analysis: d.a,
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

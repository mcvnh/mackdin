/**
 * Sharing. A board in the account is shared at its own address, /c/<id>, once its owner turns
 * sharing on (worker/circuitShares.ts): others see its latest saved version, read-only. A board that
 * can't be in the account (it's full) gets a short share link instead, /s/<id> (worker/shares.ts):
 * a snapshot, which later edits don't change. Either can be embedded at /e/<id>. Only signed-in users
 * share; anyone with the link can open it.
 */
import type { Circuit } from "../model/types";
import { withComponents } from "../parts/user";
import { fromShareHash, parseCircuit } from "./persist";
import { getDef } from "../parts/library";
import { CIRCUIT_ID, circuitPath } from "./circuitId";

export interface ShareInfo {
  id: string;
  title: string;
  created: number;
}

async function api<T>(path: string, method = "GET", body?: unknown, base = "/api/shares"): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
  return data as T;
}

/** Parts that don't say what a circuit is (grounds, probes, labels…). */
const QUIET = new Set(["ground", "vprobe", "label", "port", "ammeter", "voltmeter", "ohmmeter", "logicprobe", "loop_probe"]);

/** The circuit notes' first paragraph, cut at a word to fit a link preview. */
function notesSummary(notes: string, max = 300): string {
  const first = notes.trim().split(/\n\s*\n/)[0].replace(/\s+/g, " ");
  if (first.length <= max) return first;
  const cut = first.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2))}…`;
}

/** A description for link previews when the sharer doesn't write one: the circuit's notes, or what's in it. */
export function autoDescription(c: Circuit): string {
  if (c.notes?.trim()) return notesSummary(c.notes);
  const parts = c.parts.filter((p) => !QUIET.has(p.type));
  const kinds = [...new Set(parts.map((p) => getDef(p.type).title.toLowerCase()))];
  const list = kinds.length > 4 ? `${kinds.slice(0, 4).join(", ")} and more` : kinds.join(", ");
  const n = parts.length;
  return `${c.title}: a circuit with ${n} part${n === 1 ? "" : "s"}${list ? ` (${list})` : ""}. Open it, change it and run the simulation in your browser with MackDin.`;
}

export const createShare = (c: Circuit, opts: { description?: string; listed?: boolean } = {}) =>
  api<ShareInfo>("", "POST", { circuit: withComponents(c), description: opts.description?.trim() || autoDescription(c), listed: !!opts.listed });

/** Attach a link-preview picture to a link just made. Returns false if the site has no previews set up. */
export async function uploadShareImage(id: string, image: Blob): Promise<boolean> {
  const res = await fetch(`/api/shares/${encodeURIComponent(id)}/image`, { method: "PUT", credentials: "same-origin", headers: { "content-type": image.type }, body: image });
  if (res.status === 501) return false;
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The server answered ${res.status}.`);
  return true;
}
export const listShares = async () => (await api<{ shares: ShareInfo[] }>("")).shares;
export const deleteShare = (id: string) => api<void>(`/${encodeURIComponent(id)}`, "DELETE");

export async function openShare(id: string): Promise<Circuit> {
  const d = await api<{ circuit: unknown }>(`/${encodeURIComponent(id)}`);
  return parseCircuit(d.circuit);
}

/** Share link ids are 8 letters and digits; anything else at /e/ is a circuit's address. */
export const isShareId = (id: string) => /^[a-zA-Z0-9]{8}$/.test(id);

/** /e/link#c=<data>: an embed with the whole circuit in its address, as in blog posts. Too short to be a circuit's id. */
export const LINK_EMBED = "link";

export const shortUrl =(id: string, origin = location.origin) => `${origin}/s/${id}`;
export const circuitUrl = (id: string, origin = location.origin) => `${origin}${circuitPath(id)}`;
/** Where an embed's "Open in MackDin" goes. */
export const openUrl = (id: string, origin = location.origin) => (id === LINK_EMBED ? `${origin}/app${location.hash}` : isShareId(id) ? shortUrl(id, origin) : circuitUrl(id, origin));
/** What an embed shows first: the schematic, or a layout saved with the circuit. */
export type EmbedStart = "schematic" | "perfboard" | "breadboard";
export const embedUrl = (id: string, origin = location.origin, start: EmbedStart = "schematic") => `${origin}/e/${id}${start === "schematic" ? "" : `?view=${start}`}`;

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** HTML to paste into a page: the circuit in an iframe. */
export const embedCode = (id: string, title: string, origin = location.origin, start: EmbedStart = "schematic") =>
  `<iframe src="${embedUrl(id, origin, start)}" title="${escAttr(title)}" width="720" height="480" style="border:1px solid #ddd;border-radius:8px" loading="lazy" allow="clipboard-write"></iframe>`;

/** The share route in the page address: /s/<id> opens in the editor, /e/<id> is the embed view (of a share link or a shared circuit). */
export function shareRoute(pathname = location.pathname): { mode: "open" | "embed"; id: string } | null {
  const m = /^\/([se])\/([\w-]+)\/?$/.exec(pathname);
  if (m?.[1] === "e" && m[2] === LINK_EMBED) return { mode: "embed", id: LINK_EMBED };
  if (!m || !(isShareId(m[2]) || (m[1] === "e" && CIRCUIT_ID.test(m[2])))) return null;
  return { mode: m[1] === "e" ? "embed" : "open", id: m[2] };
}

export interface CircuitShare {
  shared: boolean;
  description: string;
  listed: boolean;
  image: boolean;
}

async function circuitApi<T>(id: string, path: string, method = "GET", body?: unknown): Promise<T> {
  return api<T>(path, method, body, `/api/circuits/${encodeURIComponent(id)}`);
}

/** Whether the account circuit `id` is shared (its owner only). */
export const getCircuitShare = (id: string) => circuitApi<CircuitShare>(id, "/share");
/** Turn sharing of the account circuit `id` on or off. */
export const setCircuitShare = (id: string, s: { shared: boolean; description?: string; listed?: boolean }) => circuitApi<CircuitShare>(id, "/share", "POST", s);

/** Attach a link-preview picture to a shared circuit. Returns false if the site has no previews set up. */
export async function uploadCircuitImage(id: string, image: Blob): Promise<boolean> {
  const res = await fetch(`/api/circuits/${encodeURIComponent(id)}/image`, { method: "PUT", credentials: "same-origin", headers: { "content-type": image.type }, body: image });
  if (res.status === 501) return false;
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The server answered ${res.status}.`);
  return true;
}

/** Someone's shared circuit, as its owner last saved it (anyone can open it). */
export async function openSharedCircuit(id: string): Promise<Circuit> {
  const d = await circuitApi<{ circuit: unknown }>(id, "/public");
  return parseCircuit(d.circuit);
}

/** What an embed shows: a share link's snapshot, a shared circuit as it is now, or the circuit in its own address. */
export async function openEmbedded(id: string): Promise<Circuit> {
  if (id !== LINK_EMBED) return isShareId(id) ? openShare(id) : openSharedCircuit(id);
  const c = fromShareHash(location.hash);
  if (!c) throw new Error("This circuit's link is incomplete.");
  return c;
}

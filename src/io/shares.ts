/**
 * Short share links (/s/<id>) and embeds (/e/<id>), through the Worker's /api/shares
 * (worker/shares.ts). Only signed-in users make them; anyone with the link can open one.
 * A link is a snapshot: later edits to the circuit need a new link.
 */
import type { Circuit } from "../model/types";
import { withComponents } from "../parts/user";
import { parseCircuit } from "./persist";
import { getDef } from "../parts/library";

export interface ShareInfo {
  id: string;
  title: string;
  created: number;
}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/shares${path}`, {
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
const QUIET = new Set(["ground", "vprobe", "label", "port", "ammeter", "voltmeter", "ohmmeter", "logicprobe"]);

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
  return `${c.title}: a circuit with ${n} part${n === 1 ? "" : "s"}${list ? ` (${list})` : ""}. Open it, change it and run the simulation in your browser with OpenCircuits.`;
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

export const shortUrl = (id: string, origin = location.origin) => `${origin}/s/${id}`;
export const embedUrl = (id: string, origin = location.origin) => `${origin}/e/${id}`;

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** HTML to paste into a page: the circuit in an iframe. */
export const embedCode = (id: string, title: string, origin = location.origin) =>
  `<iframe src="${embedUrl(id, origin)}" title="${escAttr(title)}" width="720" height="480" style="border:1px solid #ddd;border-radius:8px" loading="lazy" allow="clipboard-write"></iframe>`;

/** The share route in the page address: /s/<id> opens in the editor, /e/<id> is the embed view. */
export function shareRoute(pathname = location.pathname): { mode: "open" | "embed"; id: string } | null {
  const m = /^\/([se])\/([a-zA-Z0-9]{8})\/?$/.exec(pathname);
  return m ? { mode: m[1] === "e" ? "embed" : "open", id: m[2] } : null;
}

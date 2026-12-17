/**
 * Short share links (/s/<id>) and embeds (/e/<id>), through the Worker's /api/shares
 * (worker/shares.ts). Only signed-in users make them; anyone with the link can open one.
 * A link is a snapshot: later edits to the circuit need a new link.
 */
import type { Circuit } from "../model/types";
import { withComponents } from "../parts/user";
import { parseCircuit } from "./persist";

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

export const createShare = (c: Circuit) => api<ShareInfo>("", "POST", { circuit: withComponents(c) });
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

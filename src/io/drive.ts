/**
 * "My circuits" and "My components" in the user's own Google Drive: for more than the account keeps
 * (src/io/limits.ts), at no cost to the site. Everything runs in the browser:
 *
 * - Google Identity Services gives a short-lived access token with the `drive.file` permission, so
 *   the app sees only the files it made, never the rest of the user's Drive. The token is kept in
 *   memory only; it never reaches our server.
 * - Boards are JSON files in an "MackDin" folder (`<title>.json`), marked with appProperties so
 *   the list finds them. My components are one file there, "My components.json".
 * - Deleting moves a file to Drive's trash, where it can be restored for 30 days.
 */
import { create } from "zustand";
import type { Circuit, ComponentDef } from "../model/types";
import { withComponents } from "../parts/user";
import { parseCircuit, parseComponents, serialize } from "./persist";
import { LIBRARY_FORMAT, parseImport, type SavedCircuit, type SavedInfo } from "./library";
import { ConflictError, type CircuitStore } from "./circuitStore";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "MackDin";
const LEGACY_FOLDER = "OpenCircuits";
const COMPONENTS_FILE = "My components.json";
/** remembers that this browser connected Drive, so the Drive tab is shown after a reload */
export const DRIVE_KEY = "mackdin:drive";

interface DriveState {
  /** a Google client ID is configured, so Drive can be offered */
  available: boolean;
  /** connected in this browser (a token may still need renewing, which needs a click) */
  connected: boolean;
}

export const useDrive = create<DriveState>(() => ({ available: false, connected: false }));

let clientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? "";
let token: { value: string; expires: number } | null = null;
let folderId: string | null = null;

/** Called with the site's Google client ID (from /api/config), when it has one. */
export function initDrive(id?: string | null) {
  if (id) clientId = id;
  let connected = false;
  try {
    connected = localStorage.getItem(DRIVE_KEY) === "1";
  } catch {
    /* storage blocked */
  }
  useDrive.setState({ available: !!clientId, connected: !!clientId && connected });
  // load Google's script early, so a click can open its window straight away (popup blockers)
  if (clientId && connected) void loadGis().catch(() => {});
}

// ---------- token ----------

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  requestAccessToken(o?: { prompt?: string }): void;
}
interface Gis {
  accounts: {
    oauth2: {
      initTokenClient(o: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type?: string; message?: string }) => void }): TokenClient;
      revoke(token: string, done?: () => void): void;
    };
  };
}
declare global {
  interface Window {
    google?: Gis;
  }
}

let gis: Promise<Gis> | null = null;
function loadGis(): Promise<Gis> {
  gis ??= new Promise<Gis>((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve(window.google);
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => (window.google?.accounts?.oauth2 ? resolve(window.google) : reject(new Error("Google sign-in didn't load.")));
    s.onerror = () => {
      gis = null;
      reject(new Error("Couldn't reach Google. Check your connection, or allow accounts.google.com."));
    };
    document.head.appendChild(s);
  });
  return gis;
}

/** A valid access token, asking Google for one (a small window) when there's none. Call it from a click. */
async function getToken(): Promise<string> {
  if (token && token.expires > Date.now() + 60_000) return token.value;
  if (!clientId) throw new Error("Google Drive isn't set up on this site.");
  const g = await loadGis();
  const r = await new Promise<TokenResponse>((resolve, reject) => {
    const tc = g.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: resolve,
      error_callback: (e) => reject(new Error(e.type === "popup_closed" ? "Google Drive wasn't connected: the window was closed." : e.type === "popup_failed_to_open" ? "Your browser blocked Google's window. Allow pop-ups for this site and try again." : (e.message ?? "Couldn't connect Google Drive."))),
    });
    tc.requestAccessToken({ prompt: useDrive.getState().connected ? "" : "consent" });
  });
  if (!r.access_token) throw new Error(r.error_description ?? "Google Drive wasn't connected.");
  token = { value: r.access_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000 };
  return token.value;
}

/** True when Drive can be used without asking Google again (no window), e.g. for background syncs. */
export const hasToken = () => !!token && token.expires > Date.now() + 60_000;

export async function connectDrive(): Promise<void> {
  await getToken();
  try {
    localStorage.setItem(DRIVE_KEY, "1");
  } catch {
    /* storage blocked: connected for this visit */
  }
  useDrive.setState({ connected: true });
  await syncDriveComponents();
}

export async function disconnectDrive(): Promise<void> {
  const t = token?.value;
  token = null;
  folderId = null;
  try {
    localStorage.removeItem(DRIVE_KEY);
  } catch {
    /* ignore */
  }
  useDrive.setState({ connected: false });
  if (t && window.google) window.google.accounts.oauth2.revoke(t);
}

// ---------- Drive REST ----------

export class DriveError extends Error {}

/** The fetch used for Drive; tests replace it. */
let http: typeof fetch = (...a) => fetch(...a);
export const setDriveFetch = (f: typeof fetch, t = "test-token") => {
  http = f;
  token = { value: t, expires: Date.now() + 3_600_000 };
  folderId = null;
};

async function drive<T>(url: string, init: RequestInit = {}, as: "json" | "text" = "json"): Promise<T> {
  const t = await getToken();
  let res: Response;
  try {
    res = await http(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${t}` } });
  } catch {
    throw new DriveError("Couldn't reach Google Drive. Check your connection and try again.");
  }
  if (res.status === 401) {
    token = null;
    throw new DriveError("Google Drive needs you to connect again. Try once more.");
  }
  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    const d = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (res.status === 404) throw new DriveError("Not found in Google Drive.");
    if (res.status === 403 && /quota|storage/i.test(d?.error?.message ?? "")) throw new DriveError("Your Google Drive is full.");
    throw new DriveError(`Google Drive: ${d?.error?.message ?? `error ${res.status}`}`);
  }
  return (as === "text" ? await res.text() : await res.json()) as T;
}

interface DriveFile {
  id: string;
  name: string;
  createdTime: string;
  modifiedTime: string;
  appProperties?: Record<string, string>;
}
const FIELDS = "id,name,createdTime,modifiedTime,appProperties";
const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

const findFolder = async (name: string) =>
  (
    await drive<{ files: DriveFile[] }>(
      `${API}/files?q=${encodeURIComponent(`name='${q(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id)&spaces=drive`,
    )
  ).files[0]?.id ?? null;

async function folder(): Promise<string> {
  if (folderId) return folderId;
  let id = await findFolder(FOLDER);
  // the folder made when the app was called OpenCircuits: renamed, so its boards stay where they are
  const old = id ? null : await findFolder(LEGACY_FOLDER);
  if (old)
    id = (
      await drive<DriveFile>(`${API}/files/${encodeURIComponent(old)}?fields=id`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: FOLDER }),
      })
    ).id;
  folderId =
    id ??
    (
      await drive<DriveFile>(`${API}/files?fields=id`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: FOLDER, mimeType: "application/vnd.google-apps.folder" }),
      })
    ).id;
  return folderId;
}

/** Create (no id) or replace a JSON file, with its name and marks, in one request. */
async function upload(id: string | null, name: string, props: Record<string, string>, content: string): Promise<DriveFile> {
  const boundary = `oc${Math.random().toString(36).slice(2)}`;
  const meta = id ? { name, appProperties: props } : { name, mimeType: "application/json", parents: [await folder()], appProperties: props };
  const body = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\ncontent-type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
  return drive<DriveFile>(`${UPLOAD}/files${id ? `/${encodeURIComponent(id)}` : ""}?uploadType=multipart&fields=${FIELDS}`, {
    method: id ? "PATCH" : "POST",
    headers: { "content-type": `multipart/related; boundary=${boundary}` },
    body,
  });
}

const meta = (id: string) => drive<DriveFile>(`${API}/files/${encodeURIComponent(id)}?fields=${FIELDS}`);
const content = (id: string) => drive<string>(`${API}/files/${encodeURIComponent(id)}?alt=media`, {}, "text");

// ---------- boards ----------

const fileName = (title: string) => `${title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Untitled circuit"}.json`;
const info = (f: DriveFile): SavedInfo => ({
  id: f.id,
  title: f.appProperties?.title || f.name.replace(/\.json$/i, ""),
  created: Date.parse(f.createdTime),
  updated: Date.parse(f.modifiedTime),
  parts: Number(f.appProperties?.parts) || 0,
  wires: Number(f.appProperties?.wires) || 0,
});
const props = (c: Circuit) => ({ app: "mackdin", kind: "circuit", title: c.title.slice(0, 100), parts: String(c.parts.length), wires: String(c.wires.length) });

async function put(circuit: Circuit, id: string | null): Promise<SavedCircuit> {
  const c = withComponents(circuit);
  const f = await upload(id, fileName(c.title), props(c), serialize(c));
  return { ...info(f), circuit: parseCircuit(c) };
}

export const driveStore: CircuitStore = {
  where: "drive",
  async list() {
    const query = `'${q(await folder())}' in parents and trashed=false and appProperties has { key='kind' and value='circuit' }`;
    const out: SavedInfo[] = [];
    let page = "";
    do {
      const r = await drive<{ files: DriveFile[]; nextPageToken?: string }>(
        `${API}/files?q=${encodeURIComponent(query)}&orderBy=modifiedTime desc&pageSize=200&fields=nextPageToken,files(${FIELDS})${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`,
      );
      out.push(...r.files.map(info));
      page = r.nextPageToken ?? "";
    } while (page);
    return out;
  },
  async get(id) {
    try {
      const [f, text] = await Promise.all([meta(id), content(id)]);
      return { ...info(f), circuit: parseCircuit(JSON.parse(text)) };
    } catch (e) {
      if ((e as Error).message === "Not found in Google Drive.") return null;
      if (e instanceof SyntaxError) throw new Error("That Drive file isn't a circuit any more (it was changed outside MackDin).");
      throw e;
    }
  },
  async save(circuit, id, base) {
    if (id && base !== undefined) {
      const f = await meta(id);
      if (Date.parse(f.modifiedTime) !== base) throw new ConflictError(info(f));
    }
    return put(circuit, id);
  },
  async rename(id, title) {
    const e = await driveStore.get(id);
    if (e) await put({ ...e.circuit, title: title.trim() || e.title }, id);
  },
  async duplicate(id) {
    const e = await driveStore.get(id);
    return e ? put({ ...e.circuit, title: `${e.title} (copy)` }, null) : null;
  },
  remove: async (id) =>
    void (await drive(`${API}/files/${encodeURIComponent(id)}?fields=id`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ trashed: true }) })),
  async exportAll() {
    const all: SavedCircuit[] = [];
    for (const i of await driveStore.list()) {
      const e = await driveStore.get(i.id);
      if (e) all.push(e);
    }
    return JSON.stringify({ format: LIBRARY_FORMAT, exported: new Date().toISOString(), circuits: all }, null, 1);
  },
  async importText(text) {
    const out: SavedCircuit[] = [];
    for (const e of parseImport(text)) out.push(await put({ ...e.circuit, title: e.title }, null));
    return out;
  },
};

// ---------- My components ----------

interface ComponentsFile {
  format: string;
  components: unknown[];
  /** ids deleted on some device: removed everywhere at the next sync */
  deleted?: string[];
}

/** The local side of the components sync, provided by src/io/components.ts (avoids an import cycle). */
export interface LocalComponents {
  list(): ComponentDef[];
  /** ids deleted here since the last Drive sync */
  deleted(): string[];
  replace(list: ComponentDef[]): void;
}
let local: LocalComponents | null = null;
export const setLocalComponents = (l: LocalComponents) => (local = l);

/**
 * Merge My components with the copy in Drive: the newest version of each wins on both sides, and
 * deletions made on any device are carried out everywhere. Runs only with a token (no window opens).
 */
export async function syncDriveComponents(): Promise<void> {
  if (!local || !hasToken()) return;
  const where = `'${q(await folder())}' in parents and trashed=false and appProperties has { key='kind' and value='components' }`;
  const found = await drive<{ files: DriveFile[] }>(`${API}/files?q=${encodeURIComponent(where)}&fields=files(${FIELDS})`);
  const file = found.files[0] ?? null;
  let remote: ComponentsFile = { format: "mackdin-components/1", components: [] };
  if (file) {
    try {
      remote = { ...remote, ...(JSON.parse(await content(file.id)) as ComponentsFile) };
    } catch {
      /* unreadable: rewrite it from this browser's copy */
    }
  }
  const goneHere = local.deleted();
  const gone = new Set([...(Array.isArray(remote.deleted) ? remote.deleted.filter((x) => typeof x === "string") : []), ...goneHere]);
  const theirs = Object.values(parseComponents(Object.fromEntries((Array.isArray(remote.components) ? remote.components : []).map((c, i) => [`${i}`, c]))));
  const merged = new Map(local.list().filter((c) => !gone.has(c.id)).map((c) => [c.id, c]));
  for (const r of theirs) if (!gone.has(r.id) && (merged.get(r.id)?.rev ?? 0) < r.rev) merged.set(r.id, r);
  const list = [...merged.values()];
  local.replace(list);
  const next: ComponentsFile = { format: "mackdin-components/1", components: list, deleted: [...gone].slice(-1000) };
  const text = JSON.stringify(next);
  const sameAsRemote =
    file && JSON.stringify(theirs.map((c) => [c.id, c.rev]).sort()) === JSON.stringify(list.map((c) => [c.id, c.rev]).sort()) && (remote.deleted ?? []).length === next.deleted!.length;
  if (!sameAsRemote) await upload(file?.id ?? null, COMPONENTS_FILE, { app: "mackdin", kind: "components" }, text);
}

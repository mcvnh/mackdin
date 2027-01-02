/** The owner's dashboard's side of /api/admin (worker/admin.ts). */
import type { Place } from "../io/boardPlaces";

export interface Totals {
  users: number;
  active: number;
  circuits: number;
  shared: number;
  /** boards made outside accounts, as counted by people's browsers (worker/boardCounts.ts) */
  outside: Record<Place, number>;
  shares: number;
  components: number;
  requests: number;
  openRequests: number;
  posts: number;
  hiddenPosts: number;
  bytes: number;
}
export interface Overview {
  totals: Totals;
  /** midnight UTC of the first day in perDay */
  since: number;
  perDay: { users: number[]; circuits: number[]; shares: number[]; outside: number[] };
  site: { providers?: string[]; captcha?: boolean; pictures?: boolean; rateLimit?: boolean; devLogin?: boolean };
}
export interface UserRow {
  id: string;
  name: string;
  email: string;
  created: number;
  seen: number | null;
  providers: string[];
  sessions: number;
  circuits: number;
  shares: number;
  components: number;
  requests: number;
  bytes: number;
  unlimited: boolean;
  me: boolean;
}
interface Owned {
  id: string;
  title: string;
  userId: string;
  email: string;
}
export interface BoardRow extends Owned {
  description: string;
  listed: boolean;
  image: boolean;
  shared: boolean;
  created: number;
  updated: number;
  bytes: number;
  parts: number | null;
}
export interface ComponentRow extends Owned {
  rev: number;
  updated: number;
  bytes: number;
}
export interface RequestRow extends Owned {
  body: string;
  status: "open" | "planned" | "done" | "declined";
  created: number;
  up: number;
  down: number;
}
export interface PostRow {
  /** its address: /blog/<id> */
  id: string;
  title: string;
  description: string;
  level: "beginner" | "intermediate" | "advanced";
  date: string;
  minutes: number;
  hidden: boolean;
}
export interface Page<T> {
  items: T[];
  total: number;
}

/** Rows per page, as the Worker sends them. */
export const PAGE = 50;

/** The dashboard isn't there for this visitor: signed out, or an account with limits. */
export class NoAccess extends Error {}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/admin/${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  // no Worker behind the site: every address answers with the app's page
  const isJson = res.headers.get("content-type")?.includes("application/json");
  if (method === "GET" && (res.status === 404 || !isJson)) throw new NoAccess();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
  return data as T;
}

export const getOverview = () => api<Overview>("overview");

export function getPage<T>(area: string, params: Record<string, string | number>): Promise<Page<T>> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, String(v));
  return api<Page<T>>(`${area}${q.size ? `?${q}` : ""}`);
}

/** One row's address, each part escaped. */
const at = (...path: string[]) => path.map(encodeURIComponent).join("/");
export const remove = (...path: string[]) => api<void>(at(...path), "DELETE");
export const change = (area: string, id: string, body: unknown) => api<void>(at(area, id), "PATCH", body);
export const signOutUser = (id: string) => api<void>(at("users", id, "signout"), "POST");

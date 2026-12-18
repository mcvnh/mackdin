/** Feature requests and votes, through the Worker's /api/requests (worker/requests.ts). Signed-in users only. */

export interface FeatureRequest {
  id: string;
  title: string;
  body: string;
  status: "open" | "planned" | "done" | "declined";
  created: number;
  up: number;
  down: number;
  score: number;
  /** your vote: 1, -1, or 0 for none */
  myVote: number;
  mine: boolean;
}

export type Vote = 1 | -1 | 0;
export type Sort = "top" | "new";

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/requests${path}`, {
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

export const listRequests = async (sort: Sort) => (await api<{ requests: FeatureRequest[] }>(`?sort=${sort}`)).requests;
export const getRequest = (id: string) => api<FeatureRequest>(`/${encodeURIComponent(id)}`);
export const createRequest = (title: string, body: string, captcha?: string) => api<FeatureRequest>("", "POST", { title, body, captcha });
export const voteRequest = (id: string, value: Vote) =>
  api<{ id: string; up: number; down: number; score: number; myVote: number }>(`/${encodeURIComponent(id)}/vote`, "POST", { value });
export const deleteRequest = (id: string) => api<void>(`/${encodeURIComponent(id)}`, "DELETE");

/** What a vote does to a request, before the server answers (so the arrows react at once). */
export function applyVote(r: FeatureRequest, value: Vote): FeatureRequest {
  const up = r.up - (r.myVote === 1 ? 1 : 0) + (value === 1 ? 1 : 0);
  const down = r.down - (r.myVote === -1 ? 1 : 0) + (value === -1 ? 1 : 0);
  return { ...r, up, down, score: up - down, myVote: value };
}

/** The address of a request's details page: opens the app with that request showing. */
export const requestUrl = (id: string, origin = location.origin) => `${origin}/#/requests/${encodeURIComponent(id)}`;
/** The request id in a page address (#/requests/<id>), "" for the list (#/requests), null for neither. */
export function requestRoute(hash = location.hash): string | null {
  const m = /^#\/requests(?:\/([\w-]+))?\/?$/.exec(hash);
  return m ? (m[1] ?? "") : null;
}

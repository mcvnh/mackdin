import { useEffect, useState } from "react";
import { useStore } from "../store/store";
import { useAuth } from "../io/auth";
import { LIMITS } from "../io/limits";
import { captchaToken } from "../io/recaptcha";
import { applyVote, createRequest, deleteRequest, listRequests, voteRequest, type FeatureRequest, type Sort, type Vote } from "../io/requests";
import { askConfirm } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { Modal } from "./Modals";

const STATUS_LABEL: Record<FeatureRequest["status"], string> = { open: "", planned: "Planned", done: "Done", declined: "Declined" };

const ago = (t: number) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  const [n, unit] = s < 3600 ? [s / 60, "minute"] : s < 86400 ? [s / 3600, "hour"] : s < 86400 * 30 ? [s / 86400, "day"] : [0, ""];
  if (!unit) return new Date(t).toLocaleDateString();
  const k = Math.floor(n);
  return `${k} ${unit}${k === 1 ? "" : "s"} ago`;
};

/** Feature requests: everyone's suggestions, with up and down votes. Signed-in users only. */
export function RequestsModal() {
  const auth = useAuth();
  const { set, showToast } = useStore();
  const [sort, setSort] = useState<Sort>("top");
  const [list, setList] = useState<FeatureRequest[] | null>(null);
  const [error, setError] = useState("");
  const [writing, setWriting] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const signedIn = auth.status === "signedIn";

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    setError("");
    listRequests(sort).then(
      (r) => live && setList(r),
      (e: Error) => live && (setError(e.message), setList([])),
    );
    return () => {
      live = false;
    };
  }, [signedIn, sort]);

  if (!signedIn) {
    return (
      <Modal title="Feature requests" className="requests-modal">
        <p>Sign in to suggest features for OpenCircuits, see what others asked for, and vote on what you'd like next.</p>
        <div className="row-end">
          <button className="btn primary" disabled={auth.status === "loading"} onClick={() => set({ modal: { kind: "account" } })}>
            Sign in
          </button>
        </div>
      </Modal>
    );
  }

  const vote = async (r: FeatureRequest, dir: 1 | -1) => {
    const value: Vote = r.myVote === dir ? 0 : dir;
    const swap = (f: (x: FeatureRequest) => FeatureRequest) => setList((l) => l?.map((x) => (x.id === r.id ? f(x) : x)) ?? l);
    swap((x) => applyVote(x, value));
    try {
      const v = await voteRequest(r.id, value);
      swap((x) => ({ ...x, ...v }));
    } catch (e) {
      swap(() => r);
      showToast((e as Error).message);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const token = auth.recaptchaSiteKey ? await captchaToken(auth.recaptchaSiteKey) : undefined;
      const made = await createRequest(title, body, token);
      setList((l) => [made, ...(l ?? [])]);
      setTitle("");
      setBody("");
      setWriting(false);
      showToast("Thanks! Your request is listed.");
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (r: FeatureRequest) => {
    if (!(await askConfirm({ title: "Delete this request?", message: `“${r.title}” and its votes will be deleted.`, ok: "Delete", danger: true }))) return;
    try {
      await deleteRequest(r.id);
      setList((l) => l?.filter((x) => x.id !== r.id) ?? l);
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  return (
    <Modal title="Feature requests" wide className="requests-modal">
      {writing ? (
        <form className="req-form" onSubmit={submit}>
          <label className="share-row">
            <span>What would you like OpenCircuits to do?</span>
            <input className="input" autoFocus required minLength={4} maxLength={LIMITS.requestTitle} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Export the netlist as KiCad" />
          </label>
          <label className="share-row">
            <span>Why would it help? (optional: what you're building, what's missing today)</span>
            <textarea className="input" rows={4} maxLength={LIMITS.requestBody} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          {auth.recaptchaSiteKey && (
            <p className="muted small">
              This form is protected by reCAPTCHA and the Google{" "}
              <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">
                Privacy Policy
              </a>{" "}
              and{" "}
              <a href="https://policies.google.com/terms" target="_blank" rel="noopener noreferrer">
                Terms of Service
              </a>{" "}
              apply.
            </p>
          )}
          <div className="row-end">
            <button type="button" className="btn" onClick={() => setWriting(false)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={busy || title.trim().length < 4}>
              {busy ? "Sending…" : "Submit request"}
            </button>
          </div>
        </form>
      ) : (
        <div className="req-bar">
          <div className="seg" role="tablist" aria-label="Sort requests">
            {(["top", "new"] as const).map((s) => (
              <button key={s} role="tab" aria-selected={sort === s} className={sort === s ? "on" : ""} onClick={() => setSort(s)}>
                {s === "top" ? "Top" : "New"}
              </button>
            ))}
          </div>
          <button className="btn primary" onClick={() => setWriting(true)}>
            <Icon name="idea" size={14} />
            New request
          </button>
        </div>
      )}

      {error && <p className="error-text">{error}</p>}
      {list === null ? (
        <p className="muted">Loading…</p>
      ) : list.length === 0 && !error ? (
        <p className="muted req-empty">No requests yet. Be the first to suggest one.</p>
      ) : (
        <ul className="req-list" aria-label="Feature requests">
          {list.map((r) => (
            <li key={r.id} className="req-item">
              <div className="req-votes" aria-label={`Score ${r.score}`}>
                <button className={`icon-btn${r.myVote === 1 ? " on" : ""}`} aria-label="Vote up" aria-pressed={r.myVote === 1} title={`${r.up} up`} onClick={() => vote(r, 1)}>
                  <Icon name="up" />
                </button>
                <span className="req-score">{r.score}</span>
                <button className={`icon-btn${r.myVote === -1 ? " on down" : ""}`} aria-label="Vote down" aria-pressed={r.myVote === -1} title={`${r.down} down`} onClick={() => vote(r, -1)}>
                  <Icon name="down" />
                </button>
              </div>
              <div className="req-main">
                <h3>
                  {r.title}
                  {STATUS_LABEL[r.status] && <span className={`chip req-status ${r.status}`}>{STATUS_LABEL[r.status]}</span>}
                </h3>
                {r.body && <p className="req-body">{r.body}</p>}
                <div className="req-meta muted small">
                  {r.mine ? "Your request · " : ""}
                  {ago(r.created)}
                  {r.mine && (
                    <>
                      {" · "}
                      <button className="link-btn" onClick={() => remove(r)}>
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

import { useEffect, useState } from "react";
import { useStore } from "../store/store";
import { useAuth } from "../io/auth";
import { LIMITS } from "../io/limits";
import { captchaToken } from "../io/recaptcha";
import { applyVote, createRequest, deleteRequest, getRequest, listRequests, requestUrl, voteRequest, type FeatureRequest, type Sort, type Vote } from "../io/requests";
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

function Votes({ r, onVote, big }: { r: FeatureRequest; onVote: (r: FeatureRequest, dir: 1 | -1) => void; big?: boolean }) {
  return (
    <div className={`req-votes${big ? " big" : ""}`} aria-label={`Score ${r.score}`}>
      <button className={`icon-btn${r.myVote === 1 ? " on" : ""}`} aria-label="Vote up" aria-pressed={r.myVote === 1} title={`${r.up} up`} onClick={() => onVote(r, 1)}>
        <Icon name="up" size={big ? 20 : 16} />
      </button>
      <span className="req-score">{r.score}</span>
      <button className={`icon-btn${r.myVote === -1 ? " on down" : ""}`} aria-label="Vote down" aria-pressed={r.myVote === -1} title={`${r.down} down`} onClick={() => onVote(r, -1)}>
        <Icon name="down" size={big ? 20 : 16} />
      </button>
    </div>
  );
}

const Status = ({ r }: { r: FeatureRequest }) => (STATUS_LABEL[r.status] ? <span className={`chip req-status ${r.status}`}>{STATUS_LABEL[r.status]}</span> : null);

/** Feature requests: everyone's suggestions with up and down votes, and a details page for each. Signed-in users only. */
export function RequestsModal({ id }: { id?: string }) {
  const auth = useAuth();
  const { set, showToast } = useStore();
  const [sort, setSort] = useState<Sort>("top");
  const [list, setList] = useState<FeatureRequest[] | null>(null);
  const [error, setError] = useState("");
  const [writing, setWriting] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  /** the request on the details page; null while it loads */
  const [detail, setDetail] = useState<FeatureRequest | null>(null);
  const [detailError, setDetailError] = useState("");
  /** bumped to load the list again */
  const [reload, setReload] = useState(0);
  const signedIn = auth.status === "signedIn";
  /** your request waiting for an answer: while there is one, you can't make another (anti-spam) */
  const myOpen = list?.find((r) => r.mine && r.status === "open") ?? null;
  const open = (rid?: string) => set({ modal: { kind: "requests", id: rid } });

  // the page address names what's showing, so a request's page can be linked to
  useEffect(() => {
    const prev = location.hash;
    return () => history.replaceState(null, "", prev.startsWith("#/requests") ? " " : prev || " ");
  }, []);
  useEffect(() => {
    history.replaceState(null, "", id ? `#/requests/${encodeURIComponent(id)}` : "#/requests");
  }, [id]);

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
  }, [signedIn, sort, reload]);

  useEffect(() => {
    if (!signedIn || !id) return;
    let live = true;
    setDetailError("");
    // show what the list already has at once, then the latest from the server
    setDetail(list?.find((x) => x.id === id) ?? null);
    getRequest(id).then(
      (r) => live && setDetail(r),
      (e: Error) => live && setDetailError(e.message),
    );
    return () => {
      live = false;
    };
  }, [signedIn, id]);

  if (!signedIn) {
    return (
      <Modal title="Feature requests" className="requests-modal">
        <p>Sign in to suggest features for MackDin, see what others asked for, and vote on what you'd like next.</p>
        <div className="row-end">
          <button className="btn primary" disabled={auth.status === "loading"} onClick={() => set({ modal: { kind: "account" } })}>
            Sign in
          </button>
        </div>
      </Modal>
    );
  }

  const swap = (rid: string, f: (x: FeatureRequest) => FeatureRequest) => {
    setList((l) => l?.map((x) => (x.id === rid ? f(x) : x)) ?? l);
    setDetail((d) => (d?.id === rid ? f(d) : d));
  };

  const vote = async (r: FeatureRequest, dir: 1 | -1) => {
    const value: Vote = r.myVote === dir ? 0 : dir;
    swap(r.id, (x) => applyVote(x, value));
    try {
      const v = await voteRequest(r.id, value);
      swap(r.id, (x) => ({ ...x, ...v }));
    } catch (e) {
      swap(r.id, () => r);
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
      // e.g. an open request made on another device: show it, and why the form closed
      if (/already have an open request/.test((err as Error).message)) {
        setWriting(false);
        setReload((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async (r: FeatureRequest) => {
    if (!(await askConfirm({ title: "Delete this request?", message: `“${r.title}” and its votes will be deleted.`, ok: "Delete", danger: true }))) return;
    try {
      await deleteRequest(r.id);
      setList((l) => l?.filter((x) => x.id !== r.id) ?? l);
      if (id === r.id) open();
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  const copyLink = async (r: FeatureRequest) => {
    try {
      await navigator.clipboard.writeText(requestUrl(r.id));
      showToast("Link copied.");
    } catch {
      showToast("Couldn't copy the link.");
    }
  };

  if (id) {
    return (
      <Modal title="Feature request" wide className="requests-modal">
        <button className="link-btn req-back" onClick={() => open()}>
          ← All requests
        </button>
        {detailError && !detail ? (
          <p className="error-text">{detailError}</p>
        ) : !detail ? (
          <p className="muted">Loading…</p>
        ) : (
          <article className="req-detail">
            <Votes r={detail} onVote={vote} big />
            <div className="req-main">
              <h3 className="req-detail-title">
                {detail.title}
                <Status r={detail} />
              </h3>
              <div className="req-meta muted small">
                {detail.mine ? "Your request · " : ""}
                {new Date(detail.created).toLocaleString()} · {detail.up} up · {detail.down} down
              </div>
              {detail.body ? <p className="req-body full">{detail.body}</p> : <p className="muted">No details given.</p>}
              <div className="row-end">
                {detail.mine && (
                  <button className="btn danger" onClick={() => remove(detail)}>
                    Delete
                  </button>
                )}
                <button className="btn" onClick={() => copyLink(detail)}>
                  <Icon name="share" size={14} />
                  Copy link
                </button>
              </div>
            </div>
          </article>
        )}
      </Modal>
    );
  }

  return (
    <Modal title="Feature requests" wide keepTyped className="requests-modal">
      {writing ? (
        <form className="req-form" onSubmit={submit}>
          <label className="share-row">
            <span>What would you like MackDin to do?</span>
            <input className="input" autoFocus required minLength={4} maxLength={LIMITS.requestTitle} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Export the netlist as KiCad" />
          </label>
          <label className="share-row">
            <span>Why would it help? (optional: what you're building, what's missing today)</span>
            <textarea className="input" rows={6} maxLength={LIMITS.requestBody} value={body} onChange={(e) => setBody(e.target.value)} />
            <span className="req-count">
              {body.length} / {LIMITS.requestBody}
            </span>
          </label>
          <p className="muted small">You can have one open request at a time, so put everything about this idea in it.</p>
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
          <button
            className="btn primary"
            onClick={() => setWriting(true)}
            disabled={!!myOpen}
            title={myOpen ? "You can have one open request at a time" : undefined}
          >
            <Icon name="idea" size={14} />
            New request
          </button>
        </div>
      )}

      {myOpen && !writing && (
        <div className="req-notice" role="status">
          <Icon name="idea" size={16} />
          <p>
            You have an open request,{" "}
            <button className="link-btn" onClick={() => open(myOpen.id)}>
              {myOpen.title}
            </button>
            . To keep the list free of spam, each person can have one open request at a time. You can make another once it's planned, done or declined, or if you delete it.
          </p>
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
              <Votes r={r} onVote={vote} />
              <div className="req-main">
                <h3>
                  <button className="req-title" onClick={() => open(r.id)}>
                    {r.title}
                  </button>
                  <Status r={r} />
                </h3>
                {r.body && <p className="req-body clamp">{r.body}</p>}
                <div className="req-meta muted small">
                  {r.mine ? "Your request · " : ""}
                  {ago(r.created)}
                  {" · "}
                  <button className="link-btn" onClick={() => open(r.id)}>
                    Details
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

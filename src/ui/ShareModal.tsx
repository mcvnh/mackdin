import { useEffect, useState } from "react";
import { useStore } from "../store/store";
import { useAuth } from "../io/auth";
import { shareUrl } from "../io/persist";
import {
  autoDescription,
  circuitUrl,
  createShare,
  deleteShare,
  embedCode,
  getCircuitShare,
  listShares,
  setCircuitShare,
  shortUrl,
  uploadCircuitImage,
  uploadShareImage,
  type CircuitShare,
  type EmbedStart,
  type ShareInfo,
} from "../io/shares";
import { cloudStore } from "../io/cloud";
import { ConflictError, LimitError } from "../io/circuitStore";
import { fingerprint } from "../io/library";
import type { Circuit } from "../model/types";
import { syncNow } from "../io/sync";
import { previewImage } from "../io/image";
import { LIMITS } from "../io/limits";
import { askConfirm } from "./ConfirmDialog";
import { Modal } from "./Modals";

async function copy(text: string, what: string) {
  const { showToast } = useStore.getState();
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${what} copied.`);
  } catch {
    showToast(`Couldn't copy: select the ${what.toLowerCase()} and copy it yourself.`);
  }
}

function CopyRow({ label, value, what, multiline }: { label: string; value: string; what: string; multiline?: boolean }) {
  return (
    <label className="share-row">
      <span>{label}</span>
      <div className="share-copy">
        {multiline ? (
          <textarea className="input mono" readOnly rows={3} value={value} onFocus={(e) => e.currentTarget.select()} />
        ) : (
          <input className="input mono" readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        )}
        <button type="button" className="btn" onClick={() => copy(value, what)}>
          Copy
        </button>
      </div>
    </label>
  );
}

/** Embed code; for a circuit with a perfboard or breadboard layout, with a choice of what it shows first. */
function EmbedRow({ id, title, circuit }: { id: string; title: string; circuit: Circuit }) {
  const [start, setStart] = useState<EmbedStart>("schematic");
  const layouts = (["perfboard", "breadboard"] as const).filter((k) => circuit[k]);
  return (
    <>
      <CopyRow label="Embed in a web page" value={embedCode(id, title, undefined, layouts.some((k) => k === start) ? start : "schematic")} what="Embed code" multiline />
      {layouts.length > 0 && (
        <label className="share-row">
          <span>The embed starts with</span>
          <select className="input" value={start} onChange={(e) => setStart(e.target.value as EmbedStart)}>
            <option value="schematic">the schematic</option>
            {layouts.map((k) => (
              <option key={k} value={k}>
                the {k}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

/**
 * Put the open board in the account, up to date, so its address can be shared. Returns its id, or
 * the reason it can't be there (then a snapshot link is offered instead).
 */
async function boardInAccount(): Promise<{ id: string } | { why: string }> {
  const { doc, circuit, cid } = useStore.getState();
  if (doc && doc.where !== "cloud") return { why: `“${circuit.title}” is saved ${doc.where === "drive" ? "in your Google Drive" : "in this browser"}, not in your account, so` };
  if (!doc) {
    try {
      const e = await cloudStore.put(circuit, cid, { create: true });
      const s = useStore.getState();
      if (s.cid === cid) useStore.setState({ doc: { id: e.id, where: "cloud", updated: e.updated, saved: fingerprint(circuit) }, cid: e.id });
      return { id: e.id };
    } catch (e) {
      if (e instanceof LimitError) return { why: `${e.message} So` };
      if (e instanceof ConflictError) throw new Error(`“${circuit.title}” was changed on another device. Save it first to choose which version to keep.`);
      throw e;
    }
  }
  if (fingerprint(circuit) !== doc.saved) await syncNow();
  const now = useStore.getState().doc;
  if (now?.where === "cloud" && fingerprint(useStore.getState().circuit) !== now.saved)
    throw new Error("Your latest changes couldn't be saved to your account. Press Save, then share again.");
  return { id: doc.id };
}

/** Share: the board's own address (or a snapshot link) and embed code for signed-in users; guests are asked to sign in. */
export function ShareModal() {
  const auth = useAuth();
  const { circuit, set, showToast } = useStore();
  const doc = useStore((s) => s.doc);
  /** the account circuit's sharing, once known; null while unknown or when it isn't in the account */
  const [share, setShare] = useState<{ id: string } & CircuitShare | null>(null);
  /** why this board can't be shared at its address: then a snapshot link is offered */
  const [snapshotWhy, setSnapshotWhy] = useState<string | null>(null);
  const [made, setMade] = useState<ShareInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<ShareInfo[] | null>(null);
  const [description, setDescription] = useState("");
  const [listed, setListed] = useState(false);
  /** the preview picture sent with the link (shown after it's made) */
  const [preview, setPreview] = useState<string | null>(null);
  const signedIn = auth.status === "signedIn";
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  useEffect(() => {
    if (signedIn) listShares().then(setMine, () => setMine([]));
  }, [signedIn, made]);

  const cloudId = doc?.where === "cloud" ? doc.id : null;
  useEffect(() => {
    if (!signedIn || !cloudId) return;
    let live = true;
    getCircuitShare(cloudId).then(
      (s) => live && setShare({ id: cloudId, ...s }),
      // couldn't tell: sharing again is harmless
      () => live && setShare({ id: cloudId, shared: false, description: "", listed: false, image: false }),
    );
    return () => void (live = false);
  }, [signedIn, cloudId]);

  // no accounts on this site (static hosting, local dev): the circuit goes in the link itself
  if (auth.status === "unavailable") {
    const url = shareUrl(circuit);
    return (
      <Modal title="Share" className="share-modal">
        <p>The whole circuit is packed into this link, so it can be long.</p>
        <CopyRow label="Link" value={url} what="Link" />
      </Modal>
    );
  }

  if (!signedIn) {
    return (
      <Modal title="Share" className="share-modal">
        <p>Sign in to make a short link to this circuit, or code to embed it in a web page, blog or course. Links belong to your account, so you can delete them later.</p>
        <div className="row-end">
          <button className="btn primary" disabled={auth.status === "loading"} onClick={() => set({ modal: { kind: "account" } })}>
            Sign in to share
          </button>
        </div>
      </Modal>
    );
  }

  /** a picture of the board, for link previews; a link works without one */
  const sendPicture = async (upload: (b: Blob) => Promise<boolean>) => {
    const image = await previewImage(LIMITS.imageBytes);
    if (image)
      await upload(image).then(
        (ok) => ok && setPreview(URL.createObjectURL(image)),
        () => showToast("The link works, but its preview picture couldn't be saved."),
      );
  };

  const shareBoard = async () => {
    setBusy(true);
    try {
      const where = await boardInAccount();
      if ("why" in where) return setSnapshotWhy(where.why);
      const s = await setCircuitShare(where.id, { shared: true, description, listed });
      setShare({ id: where.id, ...s });
      await sendPicture((b) => uploadCircuitImage(where.id, b));
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const stopSharing = async () => {
    if (!share) return;
    const yes = await askConfirm({
      title: `Stop sharing “${circuit.title}”?`,
      message: "Anyone who has its link, and pages that embed it, will no longer see the circuit. You can share it again later.",
      ok: "Stop sharing",
      danger: true,
    });
    if (!yes) return;
    try {
      setShare({ id: share.id, ...(await setCircuitShare(share.id, { shared: false })) });
      setPreview(null);
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  const make = async () => {
    setBusy(true);
    try {
      // the picture is drawn from the board now, before anything changes
      const image = await previewImage(LIMITS.imageBytes);
      const s = await createShare(circuit, { description, listed });
      setMade(s);
      // a link works without its picture: a failed upload only loses the preview
      if (image)
        await uploadShareImage(s.id, image).then(
          (ok) => ok && setPreview(URL.createObjectURL(image)),
          () => showToast("The link works, but its preview picture couldn't be saved."),
        );
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (s: ShareInfo) => {
    const yes = await askConfirm({ title: `Delete the link to “${s.title}”?`, message: "Anyone who has it, and pages that embed it, will no longer see the circuit. This can't be undone.", ok: "Delete link", danger: true });
    if (!yes) return;
    try {
      await deleteShare(s.id);
      if (made?.id === s.id) setMade(null);
      setMine((m) => m?.filter((x) => x.id !== s.id) ?? null);
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  const yourLinks = !!mine?.length && (
    <details className="share-list">
      <summary>Your snapshot links ({mine.length})</summary>
      <ul>
        {mine.map((s) => (
          <li key={s.id}>
            <a href={shortUrl(s.id)} target="_blank" rel="noreferrer">
              {s.title}
            </a>
            <span className="muted small">{new Date(s.created).toLocaleDateString()}</span>
            <button className="icon-btn" aria-label={`Copy the link to ${s.title}`} title="Copy link" onClick={() => copy(shortUrl(s.id), "Link")}>
              ⧉
            </button>
            <button className="icon-btn" aria-label={`Delete the link to ${s.title}`} title="Delete link" onClick={() => remove(s)}>
              ×
            </button>
          </li>
        ))}
      </ul>
    </details>
  );

  const previewFigure = (title: string) =>
    preview && (
      <figure className="share-preview">
        <img src={preview} alt={`Preview picture of ${title}`} />
        <figcaption className="muted small">Shown with the link in chats and on social sites.</figcaption>
      </figure>
    );

  const previewFields = (
    <>
      <label className="share-row">
        <span>
          Description <span className="muted small">(optional, shown in link previews)</span>
        </span>
        <textarea className="input" rows={2} maxLength={LIMITS.description} value={description} placeholder={autoDescription(circuit)} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="check-row">
        <input type="checkbox" checked={listed} onChange={(e) => setListed(e.target.checked)} />
        <span>
          Let search engines list this link <span className="muted small">(off: only people you give the link to find it)</span>
        </span>
      </label>
    </>
  );

  // the board's own address
  if (!snapshotWhy && share?.shared && share.id === cloudId)
    return (
      <Modal title="Share" className="share-modal">
        <CopyRow label="Link" value={circuitUrl(share.id)} what="Link" />
        <EmbedRow id={share.id} title={circuit.title} circuit={circuit} />
        {previewFigure(circuit.title)}
        <p className="muted small">Anyone with the link sees this circuit as you last saved it, read-only. Your changes show up there within a minute, so there's no need for a new link.</p>
        <div className="row-end">
          <button className="btn" disabled={busy} onClick={() => void sendPicture((b) => uploadCircuitImage(share.id, b)).then(() => showToast("Preview picture updated."))}>
            Update preview picture
          </button>
          <button className="btn danger" disabled={busy} onClick={stopSharing}>
            Stop sharing
          </button>
        </div>
        {yourLinks}
      </Modal>
    );

  if (!snapshotWhy)
    return (
      <Modal title="Share" className="share-modal">
        <p>Share “{circuit.title}” at its own link. Anyone with the link sees it read-only, as you last saved it, and can duplicate it to make their own copy. Your later changes show up there too.</p>
        {previewFields}
        <div className="row-end">
          <button className="btn primary" disabled={busy || !circuit.parts.length || (!!cloudId && share === null)} onClick={shareBoard}>
            {busy ? "Sharing…" : "Share"}
          </button>
        </div>
        {yourLinks}
      </Modal>
    );

  return (
    <Modal title="Share" className="share-modal">
      {made ? (
        <>
          <CopyRow label="Link" value={shortUrl(made.id)} what="Link" />
          <EmbedRow id={made.id} title={made.title} circuit={circuit} />
          {previewFigure(made.title)}
          <p className="muted small">The link shows the circuit as it is now. After more changes, make a new link.</p>
        </>
      ) : (
        <>
          <p>{snapshotWhy} it can't be shared at its own link. Make a snapshot link instead: anyone can open it, and it shows the circuit as it is now.</p>
          {previewFields}
          <div className="row-end">
            <button className="btn primary" disabled={busy || !circuit.parts.length} onClick={make}>
              {busy ? "Making link…" : "Make link"}
            </button>
          </div>
        </>
      )}
      {yourLinks}
    </Modal>
  );
}

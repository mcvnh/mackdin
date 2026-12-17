import { useEffect, useState } from "react";
import { useStore } from "../store/store";
import { useAuth } from "../io/auth";
import { shareUrl } from "../io/persist";
import { autoDescription, createShare, deleteShare, embedCode, listShares, shortUrl, uploadShareImage, type ShareInfo } from "../io/shares";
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

/** Share: a short link and embed code for signed-in users; guests are asked to sign in. */
export function ShareModal() {
  const auth = useAuth();
  const { circuit, set, showToast } = useStore();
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

  return (
    <Modal title="Share" className="share-modal">
      {made ? (
        <>
          <CopyRow label="Link" value={shortUrl(made.id)} what="Link" />
          <CopyRow label="Embed in a web page" value={embedCode(made.id, made.title)} what="Embed code" multiline />
          {preview && (
            <figure className="share-preview">
              <img src={preview} alt={`Preview picture of ${made.title}`} />
              <figcaption className="muted small">Shown with the link in chats and on social sites.</figcaption>
            </figure>
          )}
          <p className="muted small">The link shows the circuit as it is now. After more changes, make a new link.</p>
        </>
      ) : (
        <>
          <p>Make a short link to “{circuit.title}” that anyone can open, with code to embed it in a web page. It shows the circuit as it is now.</p>
          <label className="share-row">
            <span>
              Description <span className="muted small">(optional, shown in link previews)</span>
            </span>
            <textarea
              className="input"
              rows={2}
              maxLength={LIMITS.description}
              value={description}
              placeholder={autoDescription(circuit)}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label className="check-row">
            <input type="checkbox" checked={listed} onChange={(e) => setListed(e.target.checked)} />
            <span>
              Let search engines list this link <span className="muted small">(off: only people you give the link to find it)</span>
            </span>
          </label>
          <div className="row-end">
            <button className="btn primary" disabled={busy || !circuit.parts.length} onClick={make}>
              {busy ? "Making link…" : "Make link"}
            </button>
          </div>
        </>
      )}
      {!!mine?.length && (
        <details className="share-list">
          <summary>Your links ({mine.length})</summary>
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
      )}
    </Modal>
  );
}

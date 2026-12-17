import { useState } from "react";
import { useStore } from "../store/store";
import { askConfirm } from "./ConfirmDialog";
import { deleteAccount, devSignIn, signInWith, signOut, useAuth } from "../io/auth";
import { Modal } from "./Modals";

export const PRIVACY_URL = "/privacy";
export const TERMS_URL = "/terms";

const PROVIDER_LABEL: Record<string, string> = { google: "Google", github: "GitHub" };

/** Sign in (when signed out) or the account page: sign out, delete the account. */
export function AccountModal() {
  const auth = useAuth();
  const { showToast, set } = useStore();
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (auth.status !== "signedIn" || !auth.user) {
    return (
      <Modal title="Sign in" className="account-modal">
        <p>Sign in to save circuits to your account and open them on any device. Circuits saved in this browser stay here, and you can copy them to your account.</p>
        <div className="account-providers">
          {auth.providers.map((p) => (
            <button key={p} className="btn" disabled={busy} onClick={() => run(() => signInWith(p))}>
              Continue with {PROVIDER_LABEL[p] ?? p}
            </button>
          ))}
        </div>
        {auth.devLogin && (
          <form
            className="account-dev"
            onSubmit={(ev) => {
              ev.preventDefault();
              const f = new FormData(ev.currentTarget);
              void run(async () => {
                await devSignIn(String(f.get("email")), String(f.get("password")));
                set({ modal: null });
              });
            }}
          >
            <p className="muted small">Local testing only (DEV_LOGIN): email and password, the account is created on first use.</p>
            <input className="input" name="email" type="email" placeholder="Email" aria-label="Email" required autoComplete="username" />
            <input className="input" name="password" type="password" placeholder="Password (8+ characters)" aria-label="Password" minLength={8} required autoComplete="current-password" />
            <button className="btn primary" disabled={busy}>
              Sign in
            </button>
          </form>
        )}
        <p className="muted small">
          Signing in stores your name, email address and the circuits you save to your account. You can delete your account and everything in it at any time. By signing in you agree to the{" "}
          <a href={TERMS_URL} target="_blank" rel="noopener">
            Terms of Service
          </a>{" "}
          and{" "}
          <a href={PRIVACY_URL} target="_blank" rel="noopener">
            Privacy Policy
          </a>
          .
        </p>
      </Modal>
    );
  }

  const user = auth.user;
  return (
    <Modal title="Account" className="account-modal">
      <div className="account-who">
        <Avatar size={40} />
        <div>
          <b>{user.name}</b>
          <div className="muted small">{user.email}</div>
        </div>
      </div>
      <div className="btn-row">
        <button className="btn" onClick={() => set({ modal: { kind: "library" } })}>
          My circuits
        </button>
        <button
          className="btn"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await signOut();
              set({ modal: null });
              showToast("Signed out.");
            })
          }
        >
          Sign out
        </button>
      </div>
      <section className="account-danger">
        <h3>Delete account</h3>
        <p className="muted small">Deletes your account and every circuit saved in it. Circuits saved in this browser are not affected. This can't be undone.</p>
        {auth.devLogin && (
          <input className="input account-dev-pw" type="password" placeholder="Password (local test account)" aria-label="Password for this account" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
        )}
        <button
          className="btn danger"
          disabled={busy}
          onClick={async () => {
            if (!(await askConfirm({ title: "Delete your account?", message: `This deletes the account ${user.email} and every circuit saved in it. Use Export all in My circuits first to keep a copy. This can't be undone.`, ok: "Delete account", danger: true })))
              return;
            await run(async () => {
              try {
                await deleteAccount(pw || undefined);
              } catch (e) {
                // Better Auth only deletes from a recent sign-in
                if (/fresh|session/i.test((e as Error).message)) throw new Error("For your safety, sign out and sign in again, then delete your account.");
                throw e;
              }
              set({ modal: null });
              showToast("Your account and its circuits were deleted.");
            });
          }}
        >
          Delete account…
        </button>
      </section>
    </Modal>
  );
}

/** The signed-in user's picture, or their initial. */
export function Avatar({ size = 20 }: { size?: number }) {
  const user = useAuth((s) => s.user);
  const [broken, setBroken] = useState(false);
  if (!user) return null;
  if (user.image && !broken)
    return <img className="avatar" src={user.image} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} />;
  return (
    <span className="avatar initial" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden>
      {(user.name || user.email).trim().charAt(0).toUpperCase()}
    </span>
  );
}

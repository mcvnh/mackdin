/**
 * What happens around signing in and out: linking a reloaded working copy back to its account entry,
 * offering once to copy this browser's circuits into the account, and unlinking account circuits on
 * sign-out.
 */
import { useStore } from "../store/store";
import { askConfirm } from "../ui/ConfirmDialog";
import { useAuth } from "./auth";
import { cloudStore, uploadAll } from "./cloud";
import { fingerprint, getSaved, listSaved, type SavedCircuit } from "./library";
import { setSyncErrorHandler, syncComponents } from "./components";
import { LimitError } from "./circuitStore";
import { useDrive } from "./drive";

setSyncErrorHandler((msg) => useStore.getState().showToast(msg));

const offeredKey = (userId: string) => `opencircuit:offered-upload:${userId}`;

/** After a reload, re-link the working copy to the account entry it came from (if it still exists). */
export async function restoreCloudDoc(id: string) {
  try {
    const e = await cloudStore.get(id);
    // only if nothing else was opened in the meantime
    if (e && !useStore.getState().doc) useStore.setState({ doc: { id: e.id, where: "cloud", updated: e.updated, saved: fingerprint(e.circuit) } });
  } catch {
    /* offline or signed out: the circuit stays on the board, just not linked */
  }
}

/** Once per account and browser: offer to copy circuits saved in this browser into the account. */
export async function onSignedIn() {
  const user = useAuth.getState().user;
  if (!user) return;
  void syncComponents();
  const key = offeredKey(user.id);
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    return;
  }
  const local = listSaved();
  if (!local.length) return;
  const n = local.length;
  const yes = await askConfirm({
    title: "Copy your circuits to your account?",
    message: `${n} circuit${n === 1 ? " is" : "s are"} saved in this browser. Copy ${n === 1 ? "it" : "them"} to your account to open ${n === 1 ? "it" : "them"} on other devices? ${n === 1 ? "It stays" : "They stay"} in this browser too.`,
    ok: n === 1 ? "Copy to account" : `Copy ${n} circuits`,
  });
  try {
    localStorage.setItem(key, "1");
  } catch {
    /* ignore */
  }
  if (!yes) return;
  const { showToast } = useStore.getState();
  try {
    const entries = local.map((i) => getSaved(i.id)).filter((e): e is SavedCircuit => !!e);
    // copy what fits the account's limits; the rest simply stays in this browser
    let copied = 0;
    let limit: LimitError | null = null;
    for (const e of entries) {
      try {
        await uploadAll([e]);
        copied++;
      } catch (err) {
        if (!(err instanceof LimitError)) throw err;
        limit ??= err;
      }
    }
    const left = entries.length - copied;
    const more = useDrive.getState().available ? " Use Google Drive in My circuits for more." : "";
    showToast(
      left
        ? `Copied ${copied} of ${entries.length} circuits to your account. ${limit?.message ?? ""} The other ${left === 1 ? "one stays" : `${left} stay`} in this browser.${more}`
        : `Copied ${copied} circuit${copied === 1 ? "" : "s"} to your account. Open them from My circuits.`,
    );
  } catch (e) {
    showToast((e as Error).message);
  }
}

/** Account circuits can't be saved once signed out: the board keeps the circuit, unlinked. */
export function onSignedOut() {
  const { doc } = useStore.getState();
  if (doc?.where === "cloud") useStore.setState({ doc: null });
}

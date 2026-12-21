/**
 * Who is signed in. Talks to Better Auth on the Worker (/api/auth/*, see worker/auth.ts).
 * When the site runs without the Worker (plain static hosting, `pnpm dev` alone), /api/config isn't
 * there, status becomes "unavailable" and the app hides everything about accounts.
 */
import { create } from "zustand";
import { initDrive } from "./drive";

export interface User {
  id: string;
  name: string;
  email: string;
  image?: string | null;
}

interface AuthState {
  status: "loading" | "unavailable" | "signedOut" | "signedIn";
  user: User | null;
  /** sign-in providers this deployment offers, e.g. ["google", "github"] */
  providers: string[];
  /** email + password sign-in, for local testing only */
  devLogin: boolean;
  /** Google reCAPTCHA site key for new feature requests, when the site has one */
  recaptchaSiteKey: string | null;
}

export const useAuth = create<AuthState>(() => ({ status: "loading", user: null, providers: [], devLogin: false, recaptchaSiteKey: null }));

export const signedIn = () => useAuth.getState().status === "signedIn";

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/auth${path}`, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message ?? data?.error ?? `Sign-in service answered ${res.status}.`);
  return data as T;
}

export async function initAuth() {
  try {
    const res = await fetch("/api/config", { credentials: "same-origin" });
    if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) throw new Error("no API");
    const cfg = (await res.json()) as { providers: string[]; devLogin: boolean; googleClientId?: string | null; recaptchaSiteKey?: string | null };
    useAuth.setState({ providers: cfg.providers, devLogin: cfg.devLogin, recaptchaSiteKey: cfg.recaptchaSiteKey ?? null });
    initDrive(cfg.googleClientId);
    if (!cfg.providers.length && !cfg.devLogin) return useAuth.setState({ status: "unavailable" });
  } catch {
    // no Worker: Drive still works if the build has VITE_GOOGLE_CLIENT_ID
    initDrive();
    return useAuth.setState({ status: "unavailable" });
  }
  await refreshSession();
}

export async function refreshSession() {
  try {
    const s = await call<{ user: User } | null>("/get-session");
    useAuth.setState(s?.user ? { status: "signedIn", user: pick(s.user) } : { status: "signedOut", user: null });
  } catch {
    useAuth.setState({ status: "signedOut", user: null });
  }
}

const pick = (u: User): User => ({ id: u.id, name: u.name, email: u.email, image: u.image ?? null });

/** Leaves the page for the provider's sign-in; it comes back to the app, which restores the open circuit. */
export async function signInWith(provider: string) {
  const r = await call<{ url?: string }>("/sign-in/social", { provider, callbackURL: `${location.origin}/app` });
  if (r.url) location.assign(r.url);
}

/** Local testing only (DEV_LOGIN=1 on the Worker): sign in, creating the account if it doesn't exist. */
export async function devSignIn(email: string, password: string) {
  try {
    await call("/sign-in/email", { email, password });
  } catch {
    await call("/sign-up/email", { email, password, name: email.split("@")[0] });
  }
  await refreshSession();
}

export async function signOut() {
  await call("/sign-out", {});
  useAuth.setState({ status: "signedOut", user: null });
}

/** Deletes the account and every circuit saved in it. `password` only for dev email accounts. */
export async function deleteAccount(password?: string) {
  await call("/delete-user", password ? { password } : {});
  useAuth.setState({ status: "signedOut", user: null });
}

/**
 * Google reCAPTCHA v2, invisible: loaded only when someone is about to make a feature request, and
 * only if the site has a key (/api/config). The Worker checks the token (worker/requests.ts).
 * The floating badge is hidden in CSS; the dialog shows Google's notice instead, as Google allows.
 */
interface Grecaptcha {
  ready(cb: () => void): void;
  render(el: HTMLElement, opts: { sitekey: string; size: "invisible"; badge?: string; callback: (token: string) => void; "error-callback"?: () => void; "expired-callback"?: () => void }): number;
  execute(id?: number): void;
  reset(id?: number): void;
}
declare global {
  interface Window {
    grecaptcha?: Grecaptcha;
    __ocRecaptchaLoaded?: () => void;
  }
}

let loading: Promise<Grecaptcha> | null = null;

function load(): Promise<Grecaptcha> {
  if (loading) return loading;
  loading = new Promise<Grecaptcha>((resolve, reject) => {
    window.__ocRecaptchaLoaded = () => (window.grecaptcha ? resolve(window.grecaptcha) : reject(new Error("reCAPTCHA didn't load.")));
    const s = document.createElement("script");
    s.src = "https://www.google.com/recaptcha/api.js?onload=__ocRecaptchaLoaded&render=explicit";
    s.async = true;
    s.defer = true;
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error("Couldn't load reCAPTCHA. Check your connection, or turn off a blocker for google.com."));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** One invisible widget per site key, rendered into a hidden element kept for the page's lifetime. */
let widget: { key: string; id: number; pending: ((r: string | Error) => void) | null } | null = null;

/** Runs the invisible check and returns its token. Google may show a picture challenge first. */
export async function captchaToken(siteKey: string): Promise<string> {
  const g = await load();
  if (!widget || widget.key !== siteKey) {
    const el = document.createElement("div");
    el.className = "recaptcha-host";
    document.body.appendChild(el);
    const w: NonNullable<typeof widget> = { key: siteKey, id: 0, pending: null };
    const finish = (r: string | Error) => {
      const p = w.pending;
      w.pending = null;
      p?.(r);
    };
    w.id = g.render(el, {
      sitekey: siteKey,
      size: "invisible",
      badge: "bottomleft",
      callback: (token) => finish(token),
      "error-callback": () => finish(new Error("The reCAPTCHA check couldn't run. Try again.")),
      "expired-callback": () => finish(new Error("The reCAPTCHA check expired. Try again.")),
    });
    widget = w;
  }
  const w = widget;
  w.pending?.(new Error("Cancelled."));
  return new Promise<string>((resolve, reject) => {
    w.pending = (r) => (r instanceof Error ? reject(r) : resolve(r));
    g.reset(w.id);
    g.execute(w.id);
  });
}

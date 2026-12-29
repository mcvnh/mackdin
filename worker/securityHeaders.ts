/**
 * Protective headers for what the Worker answers itself. public/_headers sends the same ones with the
 * static files, which never reach this code; tests/security-headers.test.ts keeps the two the same.
 *
 * The policy names where scripts may come from: this site, Google for Drive and reCAPTCHA, and
 * Cloudflare Web Analytics, which Cloudflare adds to the pages.
 * 'wasm-unsafe-eval' lets the simulation engine (WebAssembly) start. 'unsafe-inline' is there because
 * Cloudflare's bot detection adds an inline script to every page, different each time.
 * Frames are limited to what those show and to this site, so the frame that a circuit's program runs in
 * (public/python-frame.html) can't be sent anywhere else with something it knows.
 * Connections aren't limited: people choose their own AI address.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://accounts.google.com/gsi/ https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://static.cloudflareinsights.com/; object-src 'none'; frame-src 'self' https://accounts.google.com/gsi/ https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/; base-uri 'self'; form-action 'self'",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

export function withSecurityHeaders(res: Response): Response {
  // a copy: headers of a cached answer can't be changed
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}

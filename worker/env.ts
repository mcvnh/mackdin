/** Bindings and settings the Worker receives (see wrangler.jsonc and .dev.vars.example). */
export interface Env {
  DB: D1Database;
  /** the built app (dist/), to send share pages with their own preview tags */
  ASSETS?: Fetcher;
  /** optional: preview images of share links. Without it, links are shared without a picture. */
  SHARE_IMAGES?: R2Bucket;
  /** optional: limits API requests per user */
  API_LIMITER?: RateLimit;
  /** the site's public origin, e.g. https://mackdin.example (http://localhost:5179 in development) */
  BETTER_AUTH_URL: string;
  /** random secret used to sign session cookies: `openssl rand -base64 32` */
  BETTER_AUTH_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  /** optional: Google reCAPTCHA (v2 invisible) for new feature requests. Without both, requests aren't checked. */
  RECAPTCHA_SITE_KEY?: string;
  RECAPTCHA_SECRET?: string;
  /** optional, set as a secret: emails of accounts without the account limits (worker/unlimited.ts) */
  UNLIMITED_EMAILS?: string;
  /** "1" turns on email + password sign-in. For local testing only: never set it in production. */
  DEV_LOGIN?: string;
}

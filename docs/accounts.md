# Accounts: sign-in and circuits saved to an account

MackDin works without accounts. Once you set up accounts on a deployment, people can sign in with Google or GitHub and save circuits to their account, so the circuits open on any device. Circuits saved in the browser keep working as before.

Until you finish this setup, the site behaves exactly as it does today, with no Sign in button. The app only shows accounts when `/api/config` reports at least one sign-in method.

## How it fits together

- Cloudflare serves the built app (`dist/`) as static files. Only `/api/*`, share pages (`/s/*`), circuit pages (`/c/*`), the blog, `/videos/*.mp4` (sent in parts, which Safari needs) and `/assets/*` (for a proper "not found") run the Worker in `worker/` (`run_worker_first` in `wrangler.jsonc`). A share page is the app's `index.html` with that link's title, description and preview picture in its tags (`worker/sharePage.ts`), because link previews don't run JavaScript.
- Share links' preview pictures are kept in a Cloudflare R2 bucket (`SHARE_IMAGES`). The browser makes each picture when the link is made and uploads it. The full-size feature video is there too, under `videos/`, only for safekeeping: the site doesn't serve it.
- [Better Auth](https://www.better-auth.com) handles sign-in, sessions and account deletion at `/api/auth/*` (`worker/auth.ts`). Sessions are an HttpOnly cookie.
- Circuits are stored in a Cloudflare D1 database (SQLite), table `circuits` (`migrations/`). The API is in `worker/circuits.ts`, and every query is limited to the signed-in user. Each API file in `worker/` lists its routes at the top.
- Every board has its own address, `/c/<id>`, with an id the browser picks when the board is made (`src/io/circuitId.ts`). Signed in, a board syncs to the account under that id once it's edited, with no Save needed (`src/io/sync.ts`), until the account's board limit is reached; past it, boards stay in the browser. Share turns on sharing of that address (`worker/circuitShares.ts`): others see the board's latest saved version, read-only. A board that can't be in the account gets a snapshot share link (`/s/<id>`) instead.
- In the app, `src/io/circuitStore.ts` puts "this browser" and "your account" behind one interface. `src/io/cloud.ts` talks to the API, and `src/io/auth.ts` keeps track of who is signed in.

## One-time setup on Cloudflare

Replace `https://YOUR-SITE` below with the site's public address, for example `https://open-circuits.example.workers.dev` or your own domain.

1. **Set the site address.** In `wrangler.jsonc`, set `vars.BETTER_AUTH_URL` to `https://YOUR-SITE`.

2. **Create the database** and copy the `database_id` it prints into the `d1_databases` entry in `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create opencircuits
   ```

3. **Create the tables:**
   ```bash
   npx wrangler d1 migrations apply DB --remote
   ```
   Run this again whenever a new file appears in `migrations/` (for example `0004_share_previews.sql`, which adds link previews to share links, or `0007_circuit_sharing.sql`, which lets circuits be shared at their own `/c/<id>` address, or `0009_blog.sql`, which holds the blog), and **before** deploying the code that comes with it: saving fails while a table is missing. If you deploy from Git, you can make the deploy command `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy`.

4. **Create the R2 bucket for link-preview pictures,** before the next deploy: `wrangler.jsonc` names it, and the deploy fails if it doesn't exist. Turn on R2 in the Cloudflare dashboard first (*R2 Object Storage*); Cloudflare may ask for a payment method even for the free tier. Then:
   ```bash
   npx wrangler r2 bucket create opencircuits-share-images
   ```
   To run without previews instead, remove the `r2_buckets` entry from `wrangler.jsonc`: links then have a title and description but no picture.

5. **Set the session secret.** Paste a long random string when asked (`openssl rand -base64 32` makes one):
   ```bash
   npx wrangler secret put BETTER_AUTH_SECRET
   ```

6. **Add at least one sign-in provider.**
   - **Google:** in Google Cloud Console, go to *APIs & Services → Credentials → Create credentials → OAuth client ID*, application type *Web application*.
     - Authorized JavaScript origin: `https://YOUR-SITE`
     - Authorized redirect URI: `https://YOUR-SITE/api/auth/callback/google`
     - Set up the OAuth consent screen with the scopes `openid`, `email` and `profile` only.
   - **GitHub:** go to *Settings → Developer settings → OAuth Apps → New OAuth App*.
     - Homepage URL: `https://YOUR-SITE`
     - Authorization callback URL: `https://YOUR-SITE/api/auth/callback/github`

   Then store the IDs and secrets:
   ```bash
   npx wrangler secret put GOOGLE_CLIENT_ID
   ```
   ```bash
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```
   ```bash
   npx wrangler secret put GITHUB_CLIENT_ID
   ```
   ```bash
   npx wrangler secret put GITHUB_CLIENT_SECRET
   ```

7. **Deploy** as usual (`pnpm build && npx wrangler deploy`). The Sign in button appears once a provider is configured.

8. **Optional: Google Drive.** People can save more than the account limits in their own Google Drive. It uses the Google OAuth client from step 6 (`GOOGLE_CLIENT_ID`, which `/api/config` passes to the browser: a client ID isn't secret). In the same Google Cloud project:
   - Enable the **Google Drive API** (*APIs & Services → Library*).
   - On the OAuth consent screen, add the scope `https://www.googleapis.com/auth/drive.file`. It only covers files the app creates, and Google lists it as non-sensitive, so it shouldn't need Google's app verification. Check the consent screen's scope list to confirm.
   - Keep `https://YOUR-SITE` as an authorized JavaScript origin.

   The Google Drive tab appears in *My circuits* once `GOOGLE_CLIENT_ID` is set. A deployment that offers only GitHub sign-in can still offer Drive: set `GOOGLE_CLIENT_ID` alone (without the secret, Google sign-in stays off). On static hosting without the Worker, build with `VITE_GOOGLE_CLIENT_ID` instead.

9. **Publish a privacy policy and terms.** `public/privacy.html` and `public/terms.html` are served at `/privacy` and `/terms`, and the Sign in window links to them. Change who runs the site, its address and the contact in both, and check what your local law requires. Google's OAuth consent screen asks for these two addresses (`https://YOUR-SITE/privacy` and `https://YOUR-SITE/terms`).

10. **Optional: reCAPTCHA for feature requests.** Signed-in users can suggest features and vote on them in the app (*Request feature*, stored in D1 by `migrations/0005_feature_requests.sql` and `0006_request_posts.sql`). To check new requests with Google reCAPTCHA, create a **reCAPTCHA v2, "Invisible reCAPTCHA badge"** key at <https://www.google.com/recaptcha/admin> with your site's domain, then:
    ```bash
    npx wrangler secret put RECAPTCHA_SITE_KEY
    ```
    ```bash
    npx wrangler secret put RECAPTCHA_SECRET
    ```
    Without both, requests aren't checked, but the other anti-spam limits still apply: only signed-in users can post, each can have one open request at a time (until it is planned, done or declined, or they delete it), and at most 5 a day. The site key isn't secret (`/api/config` passes it to the browser); it is a secret here only so it lives beside the other one. Mark requests planned, done or declined in the [dashboard](#dashboard).

Never set `DEV_LOGIN` in production: it turns on email and password sign-in without email verification, which is meant for local testing.

## Dashboard

`https://YOUR-SITE/admin` lists every account, board, snapshot link, component, feature request and blog post, and lets you sign accounts out, delete things, stop sharing, answer requests, and hide posts. Only accounts without limits can use it: those whose verified email is in this secret (separate several with commas).
```bash
npx wrangler secret put UNLIMITED_EMAILS
```
Everyone in the list gets both: no account limits, and the dashboard. Nothing in the app links to it. For anyone else, `/admin` opens the editor and `/api/admin/*` answers 404, as if it didn't exist. Sign in to the app first, then open the address.

A hidden blog post can be shown again; a deleted one is gone, with its files and pictures. Either can take 5 minutes to reach every reader, and Cloudflare may keep a deleted post's pictures at their own addresses for longer. Posts are written and published with [`pnpm blog`](development/contributing.md#write-a-blog-post), not here.

The number of boards includes those made outside accounts: by guests, kept in the browser, or saved to Google Drive. People's browsers report them as a number only (`worker/boardCounts.ts`), so they can't be listed, and the number is an indication. A board that is later copied to an account counts twice. Google Drive boards saved before the count began aren't included.

It shows titles and sizes, never what a private board or component contains. It can't delete an account without limits; take its email out of the secret first.

With `DEV_LOGIN` accounts, emails aren't verified. To try the dashboard locally, put `UNLIMITED_EMAILS=you@example.com` in `.dev.vars`, sign up with that email, then run:
```bash
npx wrangler d1 execute DB --local --command "update user set emailVerified = 1 where email = 'you@example.com'"
```

## Limits and cost

The site is meant to run on Cloudflare's free plan. What each account can keep is set in `src/io/limits.ts` (3 boards of up to 20 parts, 20 components, 10 share links, 32 KB each), and the Worker enforces it. When a save is refused, the API answers 403 with a `limit` code, and the app offers Google Drive or browser storage instead. Raise the numbers there if you're on a paid plan.

- **Storage:** an account holds at most about 1 MB, so the free plan's D1 storage covers thousands of heavy users.
- **Requests:** opening a share link (its circuit, its page details and its picture) is cached for 5 minutes at each Cloudflare location, and a shared circuit for 1 minute (its owner's saves clear the copy at their own location), so a popular embed costs one database read per location rather than one per view. Everything else (the app and the simulator) is static files, which aren't billed.
- On the free plan, going over Cloudflare's daily allowance makes `/api` requests fail until the next day; it doesn't bill you.

## Local development

```bash
cp .dev.vars.example .dev.vars
```
Edit `.dev.vars` and put a random string in `BETTER_AUTH_SECRET`. Then run the Worker and the app in two terminals:

```bash
pnpm dev:api
```
```bash
pnpm dev:accounts
```

Open http://localhost:5179. `pnpm dev:api` applies the migrations to a local database in `.wrangler/` and runs the Worker on port 8787. `pnpm dev:accounts` runs Vite on port 5179 and forwards `/api` to it. With `DEV_LOGIN=1` in `.dev.vars`, the Sign in window has an email and password form, so you can test without setting up Google or GitHub. To test real providers locally, create OAuth clients with `http://localhost:5179` as the origin and `http://localhost:5179/api/auth/callback/<provider>` as the redirect, and put their IDs and secrets in `.dev.vars`.

Plain `pnpm dev` still runs the app without accounts.

## API limits

What an account can keep is under [Limits and cost](#limits-and-cost). The Worker also limits requests:

- 120 API requests a minute per signed-in user, and the same per address for opening shared circuits, for the dashboard's API, for counting boards, and for signing in (the `API_LIMITER` binding in `wrangler.jsonc`).
- 128 KB for a whole request (`MAX_BODY` in `worker/circuits.ts`). Larger ones are refused before they are read as a circuit.

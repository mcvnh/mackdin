# Configuration

Every setting in one place. For how to set up a site, follow [Accounts setup](../accounts.md) and [Deploying](../../README.md#deploying).

## Build

Set these when running `pnpm build` or `pnpm dev`. All are optional.

| Variable | Default | Does |
| --- | --- | --- |
| `SITE_URL` | `https://mackdin.com` | The site's address, used in link previews, `robots.txt`, `sitemap.xml` and `llms.txt`. **Set it for your own site** |
| `VITE_GOOGLE_CLIENT_ID` | None | Google Drive on a site without the Worker |
| `OC_API` | None | Dev server only: where to send `/api`. `pnpm dev:accounts` sets it |

## Worker

Plain values go under `vars` in `wrangler.jsonc`. Secrets are set with `npx wrangler secret put <NAME>`. Locally, both come from `.dev.vars`; start from `.dev.vars.example`.

| Name | Needed | Does |
| --- | --- | --- |
| `BETTER_AUTH_URL` | Yes | The site's public address. Writes from any other origin are refused |
| `BETTER_AUTH_SECRET` | Yes, secret | Signs session cookies |
| `GOOGLE_CLIENT_ID` | For Google | Google sign-in, and Google Drive on its own |
| `GOOGLE_CLIENT_SECRET` | For Google, secret | Google sign-in |
| `GITHUB_CLIENT_ID` | For GitHub | GitHub sign-in |
| `GITHUB_CLIENT_SECRET` | For GitHub, secret | GitHub sign-in |
| `RECAPTCHA_SITE_KEY` | No | Checks feature requests. Set both or neither |
| `RECAPTCHA_SECRET` | No, secret | As above |
| `UNLIMITED_EMAILS` | No | Emails of accounts without limits, which can also use the [dashboard](../accounts.md#dashboard) |
| `DEV_LOGIN` | Never in production | `1` turns on email and password sign-in without verification |

Accounts appear once at least one sign-in provider has both its id and its secret.

### Bindings

| Binding | Kind | Without it |
| --- | --- | --- |
| `DB` | D1 database | Accounts and the blog don't work |
| `ASSETS` | The built app | `/s/` and `/c/` pages can't be served |
| `SHARE_IMAGES` | R2 bucket | Links have no preview picture, and blog posts no pictures |
| `API_LIMITER` | Rate limiter: 120 requests in 60 s | Requests aren't limited |

The Worker, database and bucket still carry the app's old name (`open-circuits`, `opencircuits`, `opencircuits-share-images`). That is deliberate: renaming them would mean moving live data.

## Account limits

In [`src/io/limits.ts`](../../src/io/limits.ts), used by both the Worker and the app.

| Limit | Value |
| --- | --- |
| Boards | 3, of up to 20 parts |
| Components | 20 |
| Snapshot links | 10 |
| One board, component or snapshot | 32 KB of JSON |
| Preview picture | 300 KB |
| Link description | 300 characters |
| Feature request | 120-character title, 2,000-character text |
| Feature requests | 1 open at a time, 5 a day |

The privacy policy and the in-app text may mention limits too, so check them if you change one.

## Simulation limits

| Limit | Value | In |
| --- | --- | --- |
| Time for one run | 30 s | `src/sim/client.ts` |
| Loading the engine | 120 s | `src/sim/client.ts` |
| Live re-runs the analysis if it took under | 1.5 s | `src/sim/runner.ts` |
| Values in one sweep | 12 | `src/sim/sweep.ts` |
| Variables, and runs, in a combined sweep | 5, and 100 | `src/sim/sweep.ts` |
| Undo steps | 200 | `src/store/store.ts` |
| Imported SPICE model | 200,000 characters | `src/parts/spiceImport.ts` |

## Browser storage

Keys start with `mackdin:`. Older `opencircuit:` keys are renamed when the app starts (`src/io/migrate.ts`).

| Key | Holds |
| --- | --- |
| `autosave` | The open circuit, and which saved entry it belongs to |
| `library` | Circuits saved in this browser |
| `components` | My components, which account each belongs to, and deletions still to sync |
| `drive` | Google Drive was connected here |
| `offered-upload:<user id>` | The offer to copy circuits to the account was made |
| `ai-settings` | AI provider, address, model and effort |
| `ai-key:<provider>` | An API key. In session storage unless the user chose to remember it |
| `chat-open` | The AI sidebar is open |
| `theme`, `flow`, `pcbMount` | Theme, current animation, default footprints |
| `magMode`, `phaseMode`, `measure` | Plot settings |
| `bottomH`, `hiddenPanels`, `actionsFolded` | Panel layout |
| `bottomOpen` | Results panel open (session storage) |

`library`, `components` and `autosave` hold people's work. Don't rename them, and keep reading older contents.

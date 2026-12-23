# HTTP API

The Cloudflare Worker in [`worker/`](../../worker) serves these endpoints to the MackDin app. They aren't a public API: they can change with any release, and signing in works only through a browser session.

A site without the Worker has no `/api`, and the app then hides everything about accounts.

## Basics

- Bodies are JSON unless noted. Times are milliseconds since 1970.
- **Signed in** means a Better Auth session cookie. Without one, the answer is 401.
- A write from another site's `Origin` gets 403.
- Requests are limited to 120 a minute per user. Public endpoints are limited per IP address, counting only those the cache doesn't answer. Over the limit is 429.
- Users can reach only their own data. Someone else's id answers 404, the same as a missing one.

Errors look like this:

```json
{ "error": "Your account can keep 3 boards.", "limit": "circuits" }
```

`limit` is there only when an account limit refused a save (403). It is `circuits`, `parts`, `components`, `shares` or `bytes`. The app uses it to offer Google Drive instead. The numbers are in [Configuration](../development/configuration.md#account-limits).

| Status | Means |
| --- | --- |
| 400 | The body isn't valid |
| 401 | Not signed in |
| 403 | Over an account limit, or a write from another site |
| 404 | No such thing, or not yours |
| 405 | Wrong method |
| 409 | Conflict: see the endpoint |
| 413 | Body over 128 KB, or picture over 300 KB |
| 429 | Too many requests |
| 500 | Server error |
| 501 | This site has no picture storage |

## Site configuration

### `GET /api/config`

Public. The app reads it at start-up.

| Field | Contents |
| --- | --- |
| `providers` | Sign-in methods: any of `google` and `github` |
| `devLogin` | Email and password sign-in is on (local testing) |
| `googleClientId` | For Google Drive, or null |
| `recaptchaSiteKey` | For feature requests, or null |

## Sign-in

`/api/auth/*` is handled by [Better Auth](https://www.better-auth.com). The app uses:

| Endpoint | For |
| --- | --- |
| `GET /api/auth/get-session` | Who is signed in |
| `POST /api/auth/sign-in/social` | Start signing in with `{ provider, callbackURL }`; answers with a `url` to go to |
| `POST /api/auth/sign-out` | Sign out |
| `POST /api/auth/delete-user` | Delete the account and what's in it |
| `POST /api/auth/sign-in/email`, `/sign-up/email` | Only with `DEV_LOGIN=1` |

## Circuits

Signed in. A circuit is the `circuit` object from the [file format](file-format.md).

| Endpoint | Does | Answers |
| --- | --- | --- |
| `GET /api/circuits` | List, last changed first. `?full=1` includes the circuits | `{ circuits: [summary] }` |
| `POST /api/circuits` | Add `{ circuit, title?, created? }` | 201, full entry |
| `GET /api/circuits/:id` | Read one | Full entry |
| `PUT /api/circuits/:id` | Save `{ circuit, base?, create? }` | Full entry (201 if new) |
| `PATCH /api/circuits/:id` | Rename: `{ title }` | Summary |
| `POST /api/circuits/:id/duplicate` | Copy | 201, full entry |
| `DELETE /api/circuits/:id` | Delete | 204 |

A summary has `id`, `title`, `created`, `updated`, `parts` and `wires` (counts). A full entry has `id`, `title`, `created`, `updated` and `circuit`.

### Saving without overwriting

`updated` doubles as the version. What `PUT` does depends on what you send:

| Send | Entry exists | Entry doesn't exist |
| --- | --- | --- |
| `base`: the `updated` you last saw | Saves if it still matches, else 409 | 404: it was deleted elsewhere |
| `create: true` | 409 | Adds it under this id |
| Neither | Overwrites | Adds it under this id |

A 409 for a changed circuit carries `current`, the summary of the stored version. A 409 with `taken: true` means the id belongs to another account, or did when its circuit was shared: a shared address is never given to someone else, even after the circuit is deleted.

The browser picks ids, so a board has its address before it is first saved. They must match `[A-Za-z0-9_-]{6,64}`.

### Sharing a circuit

| Endpoint | Who | Does |
| --- | --- | --- |
| `GET /api/circuits/:id/share` | Owner | `{ shared, description, listed, image }` |
| `POST /api/circuits/:id/share` | Owner | Set `{ shared, description?, listed? }`. Leaving out `shared` turns sharing **off** |
| `PUT /api/circuits/:id/image` | Owner | Upload the preview picture |
| `GET /api/circuits/:id/public` | Anyone, while shared | `{ id, title, updated, circuit }` |
| `GET /api/circuits/:id/image` | Anyone, while shared | The preview picture |

Public answers are cached for 1 minute at each Cloudflare location. A save clears the copy at the owner's own location.

Pictures are sent as the raw body: JPEG, PNG or WebP, up to 300 KB. The type is checked from the file's first bytes.

## Snapshot links

A copy of a circuit that never changes, under an 8-character id.

| Endpoint | Who | Does |
| --- | --- | --- |
| `POST /api/shares` | Signed in | Make one: `{ circuit, description?, listed? }`. Answers 201, `{ id, title, created }` |
| `GET /api/shares` | Signed in | Your links: `{ shares: [{ id, title, created }] }` |
| `GET /api/shares/:id` | Anyone | `{ id, title, created, circuit }` |
| `PUT /api/shares/:id/image` | Owner | Upload the preview picture |
| `GET /api/shares/:id/image` | Anyone | The preview picture |
| `DELETE /api/shares/:id` | Owner | Delete it. Answers 204 either way |

Public answers are cached for 5 minutes at each Cloudflare location, so a deleted link can linger that long.

## Components

Signed in. Stores the newest version of each of *My components*.

| Endpoint | Does |
| --- | --- |
| `GET /api/components` | `{ components: [definition] }` |
| `PUT /api/components/:id` | Store `{ component }`. Answers with the version now stored |
| `DELETE /api/components/:id` | Delete. Answers 204 |

If the account already has a newer `rev`, `PUT` keeps it and returns that one, so check the answer.

## Feature requests

Signed in. Authors are never named; `mine` says whether a request is yours.

| Endpoint | Does |
| --- | --- |
| `GET /api/requests` | All requests (500 at most), best score first, or newest with `?sort=new` |
| `GET /api/requests/:id` | One request |
| `POST /api/requests` | Make one: `{ title, body?, captcha? }` |
| `POST /api/requests/:id/vote` | `{ value }`: 1, −1, or 0 to take the vote back |
| `DELETE /api/requests/:id` | Delete your own |

A request has `id`, `title`, `body`, `status` (`open`, `planned`, `done` or `declined`), `created`, `up`, `down`, `score`, `myVote` and `mine`.

You can have one open request at a time (409, with its id in `open`) and make 5 a day (429).

## Pages the Worker serves

| Path | Serves |
| --- | --- |
| `/s/:id` | The app, with that snapshot link's title and picture in its tags. 404 status if it's gone |
| `/c/:id` | The app, with the circuit's tags if it is shared. Always 200, since the board may be one that hasn't been saved yet |

`/e/:id`, the embed view, is a static page. The app loads the circuit itself.

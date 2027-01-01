# Contributing

## Set up

You need pnpm and Node 22.13 or later. The tests use its built-in SQLite.

```bash
pnpm install
```
```bash
pnpm dev
```

The editor is at <http://localhost:5173/app>. This runs everything except accounts. To work on those, follow [Local development](../accounts.md#local-development).

## Commands

| Command | Does |
| --- | --- |
| `pnpm dev` | Dev server, without accounts |
| `pnpm dev:api` | The Worker on port 8787, with a local database |
| `pnpm dev:accounts` | Dev server on port 5179, passing `/api` to the Worker |
| `pnpm test` | Unit and engine tests |
| `pnpm test tests/units.test.ts` | One test file |
| `pnpm test:e2e` | Browser tests against a production build |
| `pnpm typecheck` | Types, for the app and the Worker |
| `pnpm build` | Type-check and build into `dist/` |
| `pnpm preview` | Serve `dist/` |
| `pnpm blog` | List the blog posts being written and what each still lacks. [More](#write-a-blog-post) |

Before the first `pnpm test:e2e`:

```bash
npx playwright install chromium firefox webkit
```

Before you send a change, run `pnpm typecheck`, `pnpm test` and `pnpm test:e2e`. GitHub runs the first two on every pull request and on `main`; the browser tests run only on your machine ([`checks.yml`](../../.github/workflows/checks.yml)). They don't hold back a deploy: Cloudflare builds each push to `main` on its own. To keep a failing change out, make the checks required for `main` in the repository's branch rules.

## Tests

`tests/` runs in Node with the real ngspice engine, so a simulation test checks real numbers. Prefer comparing with a hand calculation over comparing with a stored result. The API tests run the Worker's handlers on SQLite with the real migrations.

`e2e/` drives the app in Chromium, Firefox and WebKit (Safari's engine). Add `--project=chromium` to run one. The tests use whatever is already served on port 5181, so in a second checkout choose another port: `E2E_PORT=5182 pnpm test:e2e`. Use it for what needs a browser: dragging, dialogs, storage and links.

## Add a part

1. Define a `PartDef` in [`src/parts/library.ts`](../../src/parts/library.ts), next to similar parts, and add it to `PARTS`. The fields are described in [`src/parts/types.ts`](../../src/parts/types.ts).
2. If its reference letter differs from its SPICE letter, add it to `DESIGNATORS`.
3. Run the tests. They check that every part simulates.
4. Update the [parts reference](#documentation).

The resistor shows the shape:

```ts
const resistor: PartDef = {
  type: "resistor", // saved in files: never rename it
  title: "Resistor",
  category: "Passive",
  prefix: "R", // the SPICE element letter
  keywords: ["ohm", "res"],
  description: "Ideal linear resistor. …",
  pins: H2,
  box: { x: -30, y: -8, w: 60, h: 16 },
  symbol: { paths: [ZIGZAG] },
  params: [p("R", "Resistance", "1k", "Ω"), p("prated", "Power rating", "250m", "W")],
  summary: (v) => withUnit(v.R, "Ω"),
  spice: (i, n, c) => [`${c.name("R")} ${n[0]} ${n[1]} ${sv(i.params.R, "Ω")}`],
  current: (s) => ({ save: `@${s.toLowerCase()}[i]`, vector: `i(@${s.toLowerCase()}[i])` }),
};
```

Keep in mind:

- Pins sit on the 10-unit grid.
- Pass user values through `spiceValue` (`sv`). It handles units, `4k7` and mega.
- Avoid hard corners in behavioural formulas. Use `softRamp` and `softMin`, or the solver may not converge.
- Names inside the emitted SPICE must be unique for each instance, so build them from `ctx.name()`.

These places have per-part rules and may need an entry too:

| For | File |
| --- | --- |
| Power, current and voltage ratings | `src/model/power.ts` |
| KiCad footprint | `src/model/kicad.ts` |
| Something that moves or lights up | `src/editor/Canvas.tsx` |

The parts list, search, inspector, netlist and AI assistant pick the part up by themselves.

## Add a lesson

Add it to `LESSONS` in [`src/lessons/lessons.ts`](../../src/lessons/lessons.ts), and add how to do each task to `SOLVE` in `tests/lessons.test.ts`. The test checks that no task counts as done before it is solved, and that each does afterwards.

## Add an example

1. Add an entry to `EXAMPLES` in [`src/io/examples.ts`](../../src/io/examples.ts), using `CircuitBuilder`.
2. Add its explanation to `EXAMPLE_INFO` in [`src/io/exampleInfo.ts`](../../src/io/exampleInfo.ts), under the same id.
3. Run the tests, which check that it is fully wired and simulates.
4. Update the [examples reference](#documentation).

## Change the database

Add a numbered file to `migrations/`; never edit one that has shipped. `pnpm dev:api` applies it locally. Apply it to production before deploying code that needs it; see [Accounts setup](../accounts.md).

## Documentation

The guides are written by hand. The [parts](../reference/parts.md), [examples](../reference/examples.md) and [shortcuts](../reference/shortcuts.md) pages are generated from the code. After changing any of those, update the pages:

```bash
pnpm test tests/docs.test.ts -u
```

The site's help center (`/help`) is built from `docs/guide/` and the reference pages it links to, by `scripts/help-site.ts`. `docs/guide/README.md` is its home page and its menu: link a new article there to publish it. With `pnpm dev` running, reload `/help/` to see your changes. The text after a link in its tables is that article's description on the home page.

The markdown decides how a page looks: a table whose first heading is empty and whose first column has numbers explains a numbered picture, a bold question on its own line becomes a heading with a link, and shortcuts written as `` `Ctrl Enter` `` are drawn as keys. In Troubleshooting and the Glossary, search finds each table row by its first cell, so keep the app's exact message there. The styles and behavior are in `public/help.css` and `public/help.js`.

`pnpm test` fails if a generated page is out of date, a link between pages is broken, or a sample netlist or circuit file in the docs doesn't run.

Update by hand when you change:

| Change | Page |
| --- | --- |
| An endpoint | [HTTP API](../reference/api.md) |
| A setting, limit or storage key | [Configuration](configuration.md) |
| What is saved in a circuit | [Circuit file format](../reference/file-format.md) |
| What is stored about people | `public/privacy.html` |

## Write a blog post

In Claude Code, ask for it: "write a beginner blog post about pull-up resistors". The `new-blog-post` skill has the `blog-writer` agent write a draft and the `blog-reviewer` agent check it, repeats that until it is approved, shows it to you, and publishes it when you say so. The agents are in `.claude/agents/`.

A scheduled cloud task can also publish one new post per run without asking, once the reviewer has approved it. Its prompt must say "unattended run". The conditions are under *Unattended runs* in [`SKILL.md`](../../.claude/skills/new-blog-post/SKILL.md); remove that section to turn this off.

**Posts aren't in git.** While you write one, it is a folder on your computer, `blog/<slug>/`, which git ignores: its text is in `post.md` and its circuits in `circuits.ts`. `scripts/blog-site.ts` explains each file, and the dev server shows the folders at `/blog`. Publishing stores the post in D1 and its pictures in R2, and the Worker makes the pages from there (`worker/blog.ts`). Every post has a level, and the level sets the least it must contain:

| Level | Featured image | Pictures | Steps | Circuits to run |
| --- | --- | --- | --- | --- |
| Beginner | Yes | 1 | 3 | 1 |
| Intermediate | Yes | 2 | 4 | 1 |
| Advanced | Yes | 3 | 5 | 2 |

Formulas are LaTeX: `$V_f$` in a sentence, `$$ … $$` in a paragraph of its own. [KaTeX](https://katex.org) turns them into HTML when the post is published, so readers download only its styles and fonts, not a script. Write `\$` for a dollar sign that could be taken for one of these.

| Command | Does |
| --- | --- |
| `pnpm blog circuits <slug>` | Makes the circuit files from `circuits.ts`, simulates them and prints the results |
| `pnpm blog simulate <slug>` | Prints the results of the saved circuits |
| `pnpm blog images <slug>` | Takes the pictures of circuits and plots, and makes the featured image. Needs Playwright's Chromium |
| `pnpm blog check <slug>` | Lists what is missing, and the post's version |
| `pnpm blog live` | Lists the published posts |
| `pnpm blog publish <slug>` | Publishes an approved post, or replaces its published version |
| `pnpm blog pull <slug>` | Brings a published post back into `blog/`, to change it |
| `pnpm blog unpublish <slug>` | Hides a post. Publishing it again shows it, and so does the [dashboard](../accounts.md#dashboard) |

The last four use the local database that `pnpm dev:api` serves. Add `--remote` for the live site; that needs your Cloudflare sign-in (`npx wrangler login`), and the tables from `migrations/` [applied](../accounts.md).

**A post can't be published if it breaks a rule, or if its text, pictures or circuits changed after it was approved** in `review.md`. Cloudflare keeps pages for 5 minutes, so a change can take that long to show. The circuit under a post runs in the embed view, at `/e/link#c=…`, with the whole circuit in the address.

Readers can search the list and filter it by level: `/blog/?q=ripple&level=beginner`. A search finds the posts with every word in their title, description or text (`post.md`), hidden posts excepted. The local preview does the same.

A folder in `blog/` is the only copy of a draft. Back it up if it matters to you.

## Commits

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), such as `fix(editor): keep labels clear of wires`.

## Scripts

These remake pictures and videos. They need the dev server running and Playwright's Chromium.

| Script | Makes |
| --- | --- |
| `scripts/screenshot.mjs` | `docs/screenshot.png` |
| `scripts/docs-screenshots.mjs` | The pictures in `docs/guide/images/` |
| `scripts/og-image.mjs` | The picture shown when the site is linked |
| `scripts/demo-house.mjs`, `scripts/demo-wipers.mjs` | The landing page's videos |
| `scripts/demo-features.mjs` | The narrated 60-second feature video, `docs/mackdin-60s.mp4`. It is kept in R2, not in git, and the landing page shows a smaller copy (`.claude/skills/feature-video/SKILL.md` has the commands). With `--check` it lists what the app has gained since the video was made |

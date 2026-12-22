# Help center: open questions

What came up while writing the [help center](../guide/README.md) on 2026-12-22. Remove an item, and update the article it names, once it is settled.

## Needs a decision

| Question | Why it matters | Article |
| --- | --- | --- |
| Which browsers are supported? | Tests run in Chromium only, so the FAQ promises nothing for Safari and Firefox | [FAQ](../guide/faq.md#compatibility) |
| Is offline use supported? | The engine is cached, but nothing says whether the page opens offline. The guide asks for a connection | [Overview](../guide/overview.md#what-you-need) |
| Which KiCad versions work? | The export doesn't name one | [PCB export](../guide/pcb-export.md) |

## App text or behavior that doesn't match

| What | Where | Effect |
| --- | --- | --- |
| The hint `V(out)/V(in)` fails when `out` and `in` are probes, as in most examples: *no signal called V(out) in this run* | `ExprBox` in `src/results/Results.tsx` | People copy the hint and get an error. The guide explains how to name the nets |
| Guests can't click **Share**, though its window has a "Sign in to share" screen | `src/ui/Header.tsx`; finding 7 of the [UI review](../ui-ux-review-2026-12-22.md) | The guide says **Share** is grayed out |
| The shortcut list says `Ctrl S` saves to "this browser", but signed in it saves to the account | `src/ui/shortcuts.ts` | The shortcuts reference repeats it |
| The home page says "About 70 parts"; there are 99 | `FEATURES` in `src/ui/Landing.tsx` | The guide says 99 |
| Links go to `github.com/mcvnh/open-circuits`, which redirects to `mackdin` | `Header.tsx`, `Landing.tsx` | Works today, and breaks if the old name is reused |
| The PCB window and some examples say "Inspector", a name the app never shows | `src/ui/KicadModal.tsx`, `src/io/exampleInfo.ts` | The guide says "properties panel" |

## Written from the code, not tried in the app

These need real accounts or outside services, or a phone:

- Google and GitHub sign-in, copying circuits to an account, and deleting an account
- Google Drive
- Circuit links, snapshot links, embeds and the read-only view
- Feature requests and voting
- Replies from the AI assistant
- Opening the exported file in KiCad

Everything else was run in the app at commit `830e8f8`, in Chromium on macOS.

## Keeping the pictures current

With `pnpm dev` running, `node scripts/docs-screenshots.mjs` retakes every picture in `docs/guide/images/`. It follows the steps of the tutorial and several workflows, so it also fails if those steps stop working.

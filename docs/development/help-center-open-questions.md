# Help center: open questions

What came up while writing the [help center](../guide/README.md) on 2026-12-22. Remove an item, and update the article it names, once it is settled.

## Needs a decision

| Question | Why it matters | Article |
| --- | --- | --- |
| Is offline use supported? | The engine is cached, but nothing says whether the page opens offline. The guide asks for a connection | [Overview](../guide/overview.md#what-you-need) |
| Which KiCad versions work? | The export doesn't name one | [PCB export](../guide/pcb-export.md) |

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

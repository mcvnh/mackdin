# MackDin: UI and UX review, 2026-12-22

Tested at commit `b8ba1af` with a fresh browser profile (Chromium), at 1440×900, 1024×700, 768×1024 and 375×812, in light and dark. Account features were tested on the built app with a local Worker and a throwaway database. Findings 1 to 12 and 14 have since been fixed, and the ⓘ buttons of 13.

| Severity | Count | Findings |
| --- | --- | --- |
| Critical | 1 (fixed) | [1](#1-an-undefined-name-in-a-value-freezes-simulation-for-30-seconds) |
| High | 1 (fixed) | [2](#2-shortcuts-still-edit-the-board-behind-an-open-dialog) |
| Medium | 5 (fixed) | [3](#3-dialogs-dont-keep-or-return-keyboard-focus) to [7](#7-guests-cant-reach-the-sign-in-to-share-screen) |
| Low | 7 (6 fixed) | [Smaller things](#smaller-things) |

The baseline is healthy: 408 of 408 unit tests and 23 of 23 browser tests pass, and all 21 examples run to "Done". The findings below are cases those tests don't cover.

## Critical

### 1. An undefined name in a value freezes simulation for 30 seconds

**Fixed:** the app now names the undefined value at once, and live values return as soon as it's corrected. An unknown function, such as `{foo(2)}`, still takes 30 s to report, but the app then recovers by itself.

**Steps:** open the RC low-pass example, select R1, set Resistance to `abc` or `{R}`, press Enter, then correct it to `2k`.

**What happens:** the status stays on "Done" and the old voltages stay on the wires, so nothing looks wrong. The corrected value isn't simulated until the 30 s timeout restarts the engine. After that the plot updates, but the live voltages stay missing until the next edit.

| Time | Status | Voltage labels |
| --- | --- | --- |
| 0 s, `abc` entered | Done | 2 (old values) |
| 1.6 s, corrected to `2k` | Done | 2 (old values) |
| 30.2 s, engine restarts | Simulating… | 0 |
| 31.3 s | Done | 0 |

**Why it matters:** `{R}` is what the app tells people to type when making a component. Anyone who does that before adding `.param R=1k` hits this.

**Cause:** ngspice never answers when a netlist uses an undefined parameter. Run directly on the engine, a bad stop time and floating nodes both fail cleanly and the next run works; only the undefined parameter hangs. The check in `src/model/netlist.ts` (`unreadable`, line 116) lets names through because they could be parameters.

**Fix:** before running, compare the names used in values with those defined by `.param`, and report "R1 resistance uses R, which isn't defined. Add `.param R=1k`" as a netlist error. Also, in `runLive` (`src/sim/runner.ts`), set the status to an error when a run times out, and schedule another live run after the engine restarts.

## High

### 2. Shortcuts still edit the board behind an open dialog

**Fixed:** while a dialog is open, only `Escape` and `Ctrl S` work. Cut and paste are blocked too.

**Steps:** press `Ctrl A`, open Keyboard shortcuts with `?`, press `Delete`.

**What happens:** all 7 parts are deleted while the dialog stays open. `Shift R` likewise starts placing a resistor behind it. Undo brings the parts back, but people may not notice what happened.

![The shortcuts dialog open while a resistor is being placed behind it](ui-ux-review/keys-behind-dialog.png)

**Fix:** in `useShortcuts` (`src/ui/shortcuts.ts`), when `st.modal` is set, handle only `Escape` and return for everything else.

## Medium

### 3. Dialogs don't keep or return keyboard focus

In My circuits, Examples, PCB, Share and Keyboard shortcuts, `Tab` moves out of the dialog into the page behind it, even though each is marked `aria-modal`. Closing a dialog doesn't put focus back on the button that opened it. The confirm dialog already does both.

**Fix:** give `Modal` (`src/ui/Modals.tsx`) the same focus handling as `ConfirmDialog`.

### 4. Escape doesn't close a dialog while a text field has focus

In Import a SPICE model, pressing `Escape` in the text box does nothing. The shortcut handler ignores keys typed in fields.

**Fix:** handle `Escape` in `Modal` itself. For dialogs with typed content, ask before discarding it.

### 5. White text on teal is hard to read in dark mode

| Element | Contrast | Needed (WCAG AA) |
| --- | --- | --- |
| Main buttons: Run simulation, Start building, Open the editor | 2.49 : 1 | 4.5 : 1 |
| "Done" and "Simulator ready" pills | 3.81 : 1 | 4.5 : 1 |

Light mode had no failures.

![Dark home page with white text on bright teal buttons](ui-ux-review/dark-buttons.png)

**Fix:** in dark mode, use dark text on `.btn.primary` and the active tabs, or a darker teal such as the light theme's `#0f766e`. For the pills, use `--accent-2` as the text colour.

### 6. Two dialogs don't fit on a phone

At 375 px wide, Keyboard shortcuts is 670 px wide inside a 353 px dialog, so half of it is off to the right. In the PCB export table, the Footprint column is cut off and the Rating column is hidden. Both scroll sideways, but nothing shows that they do.

![PCB export and shortcuts dialogs on a phone, cut off on the right](ui-ux-review/phone-dialogs.png)

**Fix:** make `.shortcut-grid` one column below about 700 px. In the PCB table, let long footprint names wrap.

### 7. Guests can't reach the "Sign in to share" screen

On a site with accounts, Share is disabled for guests, so clicking it does nothing. Only a hover tooltip explains why, and touch screens have no hover. `ShareModal` already has a screen that explains sharing and offers a sign-in button, but it can't be opened.

**Fix:** remove `disabled={!canShare}` in `src/ui/Header.tsx`.

## Smaller things

| # | What | Fix |
| --- | --- | --- |
| 8 (fixed) | Links to a missing part (`/app#/parts/nope`) or with a damaged circuit (`#c=garbage`) open the app with no message | Show a message, as `/s/` and `/c/` links do |
| 9 (fixed) | An unknown address such as `/nope` opens the editor | Show a "page not found" message |
| 10 (fixed) | The 555 LED blinker, a bundled example, always ends with "check convergence", which makes the example look broken | Adjust the example or the 555 model so that it starts cleanly |
| 11 (fixed) | An empty or `0` resistance runs as almost a short circuit (10⁻¹² Ω) with no message in the app | Mark it as invalid, or warn |
| 12 (fixed) | Wording: "Not an MackDin file", "MackDin' servers" (left from the rename) | "a MackDin file", "MackDin's servers". Found in `persist.ts`, `library.ts`, `ChatPanel.tsx` and `privacy.html` |
| 13 (ⓘ fixed) | The ⓘ buttons in the parts list are 18×18 px, below the 24 px minimum in WCAG 2.2. "Play the run" and "Add notes" are 13 px high | Enlarge the clickable area |
| 14 (fixed) | Keyboard shortcuts logs React duplicate-key errors, because `<kbd key={x}>` repeats for shortcuts such as `Ctrl G / Ctrl Shift G` | Use the index in the key |

## Spacing and layout

- **Run simulation button:** the label sits at the left of a full-width button, so it looks unfinished. Centre it.
- **Unsaved dot:** since the circuit name was hidden from the top bar, the dot floats alone beside the GitHub icon with nothing to explain it. Move it onto the Save icon.
- **Results panel:** opening it covers the lower part of small circuits, including the ground symbols, until you press Fit. Refit if the view hasn't been moved.
- **Phone and tablet toolbar:** 694 px of buttons scroll inside 289 px on a phone, with the scrollbar hidden. A faded edge would show that there's more.

## What was tested

| Area | Result |
| --- | --- |
| Home page: links, live demos, light and dark, phone | Works. Finding 5 |
| Values: `4k7`, `4,7k`, negative, empty, huge, HTML | `4,7k` and HTML are refused and recover. Findings 1 and 11 |
| Analyses: DC op, DC sweep, AC, transient, sweep a value, custom netlist | Works. A stop time of 0 or −1 gives an error |
| All 21 examples | All run. Finding 10 |
| My circuits: save, blank rename, delete prompt, importing 4 damaged files | Works |
| Accounts: sign in, save, 3-board and 20-part limits, share, open as a stranger, dead links | Works. A shared board can't be edited by others. Finding 7 |
| SPICE import: junk, `.control`, missing `.ends`, valid model | Works. Finding 4 |
| Making a component: pins and the dialog | Opens correctly. Not saved or placed |
| Phone: drawers, dialogs, double-tapping a switch | Works. Finding 6 |

**Not tested:** Google and GitHub sign-in, Google Drive, posting a feature request, AI chat replies (they need a real key), opening the KiCad file in KiCad, Safari and Firefox, and a screen reader.

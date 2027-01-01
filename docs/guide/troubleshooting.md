# Troubleshooting MackDin: errors, odd results and fixes

Start with the **Log** tab at the bottom of the editor. It lists errors and warnings in full.

- [The circuit doesn't run](#the-circuit-doesnt-run)
- [The results look wrong](#the-results-look-wrong)
- [Drawing](#drawing)
- [Saving and opening](#saving-and-opening)
- [Sharing](#sharing)
- [AI assistant](#ai-assistant)
- [Known limitations](#known-limitations)

## The circuit doesn't run

A part's name in a message is underlined. Click it to select the part and bring it into view.

| Message | What to do |
| --- | --- |
| The circuit is empty | Add some parts |
| No ground | Press `G` and place a ground symbol |
| No ground connected | Wire the ground symbol to the circuit |
| Finish wiring: … unconnected pins | Connect the pins it names. They have small circles |
| Can't read "4,7k" as a number | Use a point: `4.7k` or `4k7` |
| R1 uses "R", which isn't defined | Type a number, or add `.param R=1k` under [**Extra SPICE directives**](simulation.md#extra-spice-directives) |
| Duplicate name | Rename one of the two parts |
| DC sweep needs a voltage or current source | Add a source |
| No source has an AC magnitude | Select the input source and set **AC magnitude** to 1 |
| Extra SPICE directives can't use … | Remove that line. Scripts and file includes aren't allowed |
| The simulator can't read the formula in “…” | Look in that line for a missing bracket, value or operator |
| The simulator has no function called … | Check its spelling, or define it with `.func` under **Extra SPICE directives** |
| The simulator can't read “…” | The line has a value or a model that it doesn't know. The message says which |
| The model … has settings that the simulator doesn't know | Nothing to do: makers' models have extra settings, which are skipped |
| Simulation timed out (30 s) | Use a shorter **Stop time** or a larger **Max step**. The simulator restarts by itself |

**The status stays on "Loading engine…".** The simulator is about 20 MB, so a slow connection takes a while the first time. If it doesn't finish, reload the page. Your board is kept.

## The results look wrong

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| Everything after a transformer reads 0 | Steady live values are DC, which a transformer doesn't pass | Choose **Running** under **Live values**, or run **Transient** |
| A sine source shows a steady voltage | Steady live values use its RMS value | Choose **Running** under **Live values**, or run **Transient** |
| The plot doesn't match the drawing | The status is **Out of date**, or a custom netlist is active | Run again. In the **Netlist** tab, choose **From schematic** |
| A value is a billion times off | `m` means milli and `M` mega | Write `Meg` for a million |
| An oscillator's plot is a flat line | It doesn't oscillate: the gain is too low, the feedback goes to the wrong input, or the stop time is too short. (MackDin gives a balanced oscillator [a push](simulation.md#transient) by itself) | Check the feedback, then run for more cycles |
| The curve is jagged | Too few points | Use a smaller **Max step** |
| **Stopped early** | The simulator got stuck, often at a very fast switch | Use a smaller **Max step**, or add a little series resistance |
| **Done · check convergence** | The simulator needed a last resort, so values may be wrong | Look for parts that connect to nothing else, and very sudden switching |
| A fuse didn't blow in a transient run | It wasn't overloaded for long enough | Run for longer, or check its rating and type. A fuse carries a small overload for seconds |
| *no signal called V(…) in this run* | No net or voltage probe has that name | Check the spelling against the list of signals, or [name the net](results.md#plot-a-calculation) and run again |

A run that stops early is tried once more with looser settings. If that helped, a note says so.

## Drawing

**Part of the circuit has disappeared.** The results panel may cover it. Press `F` to fit the circuit in the space left.

**Every click places another part.** You are still placing. Press `Esc`.

**Shortcuts do nothing.** Click an empty part of the board first. Keys typed in a text box go to that box, and most shortcuts are off while a dialog is open.

**The parts list or the right panel is missing.** Press `[` or `]`. On a phone, use the icons at the left of the toolbar.

**I can't change anything.** If you see **Read-only** at the top, this is someone else's circuit. Choose **Duplicate to edit**.

## Saving and opening

**My circuits are gone.** Circuits saved without an account belong to one browser on one device, and are deleted with the site's data.

1. Check that you're in the same browser and not in a private window.
2. If you use an account, sign in.
3. Look at every tab in **My circuits**.
4. Look for a file from **Export all**, and use **Import…**.

**Browser storage is full.** Use **Export all**, then delete circuits you don't need.

**Your account is full.** It holds 3 boards. Delete one, or save to Google Drive or this browser.

**"Changed somewhere else".** The circuit was also saved in another tab or device. Choose **Save as copy** to keep both.

**Google Drive won't connect.** Allow pop-ups for the site and try again.

**There is no Sign in button.** This site has no accounts. If you run it yourself, see [Accounts setup](../accounts.md).

## Sharing


**"That circuit isn't shared…"** The owner stopped sharing it, or never started. If it's yours, sign in.

**My changes don't show in the link.** A circuit link updates within about a minute of saving. A [snapshot link](sharing.md#the-two-kinds-of-link) never changes, so make a new one.

## AI assistant

**It rejects my key.** Check that the key belongs to the provider you chose, and that your account there has credit.

**It talks but doesn't draw.** The model may not support tool calling. Choose another.

**It can't reach Ollama.** Start Ollama [with the site's address](ai-assistant.md#ollama).

## Known limitations

- A run is limited to 30 seconds.
- Models are simplified. Regulators, for example, don't show oscillation from a missing output capacitor.
- An account holds 3 boards of up to 20 parts.

## Still stuck?

[Report a problem](feedback.md#report-a-problem), and attach the circuit file (`Ctrl Shift S`).

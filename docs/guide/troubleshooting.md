# Troubleshooting

Errors and warnings are in the **Log** tab of the bottom panel.

## The circuit doesn't run

| Message | What to do |
| --- | --- |
| The circuit is empty | Add some parts |
| No ground | Place a ground symbol (`G`) |
| No ground connected | Wire the ground symbol to the circuit |
| Finish wiring: … unconnected pins | Connect the pins it names |
| can't read "4,7k" as a number | Use a point for decimals: `4.7k` or `4k7` |
| R1 uses "R", which isn't defined | Type a number, or add `.param R=1k` under **Extra SPICE directives** |
| Duplicate name | Rename one of the two parts |
| DC sweep needs a voltage or current source | Add a source to sweep |
| No source has an AC magnitude | Set **AC magnitude** to 1 on the input source |
| Extra SPICE directives can't use … | Remove the line. Scripts and file includes aren't allowed |
| Simulation timed out (30 s) | Use a shorter stop time or a larger max step. The engine restarts by itself |

## The results look wrong

**Everything after a transformer reads 0.** Live values treat AC as DC, and a transformer passes no DC. Run a transient analysis.

**A sine source shows a steady voltage.** Live values use its RMS value. Run a transient analysis to see the wave.

**`1M` or `1m`?** MackDin reads a capital `M` as mega and a small `m` as milli. In a custom netlist, SPICE reads both as milli, so write `Meg` there.

**Stopped early.** ngspice found no solution past that point, often at a fast switch. Use a smaller max step, add a little series resistance, or slow the edge down.

**Done · check convergence.** The DC solution needed a last-resort method. Look for floating nodes and very hard switching.

**The curve is jagged.** Reduce the max step.

**A regulator is stable here but not on the bench.** The models don't show oscillation caused by a missing output capacitor. The log warns when one is missing.

**A fuse didn't blow in a transient run.** Fuses act on live values only. Breakers and RCDs trip in both.

**The plot and the drawing don't match.** Check whether the status says **Out of date**, or the **Netlist** tab is set to **Custom netlist**.

## Saving and sharing

**My circuits are gone.** Circuits saved without an account belong to one browser on one device. They are deleted with the site's data. Look for an *Export all* file, and check the other tabs in *My circuits*.

**Browser storage is full.** Use **Export all**, then delete some circuits.

**Google Drive won't connect.** Allow pop-ups for the site and access to `accounts.google.com`.

**A link says the circuit isn't shared.** The owner stopped sharing it, or never started. If it's yours, sign in.

**There is no Sign in button.** The site has no accounts set up. If you run it, see [Accounts setup](../accounts.md).

## AI assistant

**It rejects my key.** Check that the key belongs to the provider you chose and has credit.

**It can't reach Ollama.** Start Ollama with `OLLAMA_ORIGINS` set to the site's address; see [AI assistant](ai-assistant.md#set-it-up).

## Still stuck?

Use **Request feature** in the toolbar, or open an issue on [GitHub](https://github.com/mcvnh/mackdin/issues). Attach the circuit file (`Ctrl Shift S`).

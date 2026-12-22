# Simulating and reading results

MackDin turns the schematic into a SPICE netlist and runs it with ngspice on your own computer. The engine is about 20 MB. It downloads the first time and is then cached; you can draw while it loads.

## Live simulation

With **Live** on (the default, `Shift L` to toggle), the circuit is solved again after every edit.

- Voltages appear on the wires, and dots show the current. Choose conventional current, electron flow or off under **Current flow**.
- LEDs and lamps glow, motors turn, and fuses, breakers and RCDs open when they should.
- Parts driven past a rating get a red outline and a warning. Select the part for its voltage, current and power.

Live simulation shows a **DC operating point**: the steady state, with capacitors charged and inductors conducting. Two things follow from that:

- Sine and mains sources run at their RMS value, as DC.
- A transformer passes no DC, so everything after one reads about 0. Run a transient analysis instead.

If the selected analysis takes longer than 1.5 s, Live updates only the values on the schematic. Press **Run simulation** to refresh the plots.

## Choosing an analysis

Pick one in the **Simulation** panel and press `Ctrl Enter`.

| Analysis | Answers | Settings |
| --- | --- | --- |
| **DC op** | What is every voltage and current at rest? | None |
| **DC sweep** | How does the circuit respond as a source changes? | Source, start, stop, step |
| **AC** | What are the gain and phase at each frequency? | Decade, octave or linear; points; start and stop |
| **Transient** | What happens over time? | Stop time, max step, start saving at |

For **AC**, at least one source needs an **AC magnitude**, usually 1. Sine sources have it by default. With an input of 1, the output reads directly as gain. AC analysis is small-signal: it won't show clipping or slew-rate limits.

For **Transient**, set the stop time to a few cycles of the slowest signal and the max step to 1/100 of the fastest cycle or less.

### Extra SPICE directives

**Extra SPICE directives** adds lines to the generated netlist, such as `.options reltol=1e-4`, `.ic v(out)=0` or `.param R=1k`. They are saved with the circuit. Lines that run scripts or read files (`.control`, `.include`, `.lib` and similar) are refused, because circuits can come from other people.

## Sweeping values

**Sweep a value** repeats a DC sweep, AC or transient analysis for several values of one parameter, and overlays the curves. A list can have up to 12 values. You can also write ranges, tolerances and random spreads; see [sweep values](../reference/values.md#sweep-values).

**Add a variable** runs every combination of up to 5 variables, with 100 runs at most. A table under the plot shows the worst case of each signal and the run it came from.

## Reading the plot

Tick signals on the left to plot them. A **voltage probe** (`P`) picks its net for you, and its name becomes the label.

| To | Do this |
| --- | --- |
| Zoom, reset | Drag across the plot, double-click |
| Place cursors | Click for A, `Shift`-click for B. A table shows both values and the difference |
| Separate the curves | **Stack** |
| See harmonics | **Spectrum** (transient only) |
| Plot a gain or a power | Type an [expression](../reference/values.md#plot-expressions), such as `V(out)/V(in)` |
| Take the numbers elsewhere | **Export CSV** |

### Measurements

**Measure** shows figures for the first four plotted signals:

- **AC:** gain, −3 dB corner, bandwidth and Q, peaking and roll-off.
- **Transient:** minimum and maximum, peak-to-peak, average, RMS, frequency, duty cycle, rise time and overshoot.

With both cursors placed, only the part between them is measured. After a transient run, **Measure once settled** places the cursors past the start-up for you.

### Meters

Voltmeters, ammeters and wattmeters show a reading on the schematic. After a transient run with an AC source, they measure over the last whole cycles, like a true-RMS meter. Hover for peak, frequency, distortion and, on a wattmeter, power factor. An **ohmmeter** and a **logic probe** are there too.

## Playing a run back

After a transient run, press **Play on schematic**. Voltages, current dots, lamps and motors follow the run, and a line on the plot marks the moment. Drag the slider to stop at any point, or slow it down to 1/1000 of real time. Editing the circuit ends playback.

## Status and warnings

| Status | Meaning |
| --- | --- |
| Done | The run finished |
| Done · check convergence | The solver needed a fallback. The values can be wrong |
| Stopped early | ngspice gave up part-way. The plot shows what it reached |
| Out of date | The circuit changed since this run. Click to run again |
| Error | Nothing was simulated. The **Log** tab says why |

A run that stops early is tried once more with looser tolerances. If that helped, a note says so.

[Troubleshooting](troubleshooting.md) covers the common messages.

## Writing your own netlist

The **Netlist** tab shows the SPICE that MackDin generates. Switch to **Custom netlist** to edit it, with highlighting and `Ctrl Space` for suggestions. It can use analyses that the panel doesn't offer. This one measures the noise of an RC filter:

```spice
* RC filter noise
V1 in 0 DC 0 AC 1
R1 in out 1k
C1 out 0 1u
.noise v(out) V1 dec 10 1 1Meg
.end
```

- The first line is always a title, never a part.
- While a custom netlist is active, it is what runs, and Live is off. Switch back to **From schematic** to use the drawing again.
- A custom netlist is **not saved with the circuit**, and opening another circuit leaves custom mode. Copy the text somewhere if you want to keep it.

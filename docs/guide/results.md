# How to read simulation results: plots, cursors and measurements

After you [run an analysis](simulation.md#run-an-analysis), the **Results** tab at the bottom shows a plot, or a table for **DC op**.

![The results panel of a rectifier with its controls numbered from 1 to 9](images/results-panel.png)

| | Control | What it does |
| --- | --- | --- |
| 1 | **Filter signals** | Finds a signal by name |
| 2 | **Add expression** | Plots a [calculation](#plot-a-calculation) |
| 3 | Signal list | Tick a signal to plot it. Click its color to change it. ✎ names its net |
| 4 | **Overlay**, **Stack**, **Spectrum** | One plot, one plot per signal, or the frequencies in the signal |
| 5 | **Measure** | Shows or hides the measurements |
| 6 | **Export CSV** | Downloads the data for a spreadsheet |
| 7 | **Play on schematic** and slider | [Replays the run](#play-a-run-on-the-schematic) |
| 8 | Measurements | Figures for the plotted signals |
| 9 | Status | See [status messages](simulation.md#status-messages) |

## Choose what to plot

Place a **voltage probe** (`P`) on a wire. When you run, the plot picks its signal, under the probe's name. This is the easiest way.

You can also click a wire and choose **Plot this net**, or tick signals in the list.

| Name in the list | Means |
| --- | --- |
| `out` | The voltage at the probe called `out` |
| `V(Vout)` | The voltage of the net named `Vout` |
| `V(R1.1)` | The voltage at pin 1 of R1, when the net has no name |
| `I(R1)` | The current through R1 |

## Zoom and use cursors

| To | Do this |
| --- | --- |
| Zoom in | Drag across the plot |
| Zoom out | Double-click it |
| Place cursor A | Click |
| Place cursor B | `Shift`-click |
| Remove both | **Clear cursors** |

A table shows each signal at A and at B, and the difference. For a transient run it also shows 1/Δ: put the cursors one cycle apart to read the frequency.

## Read the measurements

The first four plotted signals are measured.

| Analysis | You get |
| --- | --- |
| **Transient** | Minimum, maximum, peak-to-peak, average, RMS, frequency, duty cycle, rise time, overshoot |
| **AC** | Gain, −3 dB corner, bandwidth and Q, peaking, roll-off |

A figure appears only when it applies to the signal.

With both cursors placed, only the part between them is measured. A new run removes a cursor that lies outside it, and changing the analysis removes both.

> **Measure ripple correctly.** The start of a run usually includes the circuit powering up. Choose **Measure once settled** to leave that out. In the *Half-wave rectifier* example, the output's peak-to-peak value drops from 9.3 V to the true ripple, 1.5 V.

The power and ratings of parts are always judged once settled: over whole periods in the second half of the run, or over the last whole period when only one or two fit. Run at least three periods, so that start-up is left out.

## AC plots

An AC run shows two plots: magnitude and phase.

- **dB** or **Linear** sets the magnitude scale.
- **Unwrapped** or **±180°** sets how phase is drawn.

## Play a run on the schematic

After a transient run, choose **▶ Play on schematic**. Voltages, current, lamps and motors on the board follow the run, and a line on the plot marks the moment.

![A motor's start-up, played back: the schematic shows 1.23 A and 4,802 rpm at 90 ms](images/playback.png)

- Drag the slider to stop at any moment.
- Choose a speed, from real time down to 1/1000. **Whole run in 10 s** fits any run.
- Choose **■ Stop** to go back to live values. Editing the circuit also stops playback.

## Read meters

Place a voltmeter, ammeter or wattmeter from *Probes & wiring* to show a reading on the board.

- In live mode, a meter shows the steady value. While the circuit is [running](simulation.md#watch-it-run), it reads the last stretch of time.
- After a transient run with an AC source, it reads like a true-RMS meter. Point at it for the peak, frequency and distortion, and for a wattmeter the power factor.

Connect an ammeter in line with the circuit, and a voltmeter across two points.

## Plot a calculation

Type in **Add expression** and press `Enter`.

| Type | To see |
| --- | --- |
| `V(vout)/V(vin)` | Gain |
| `V(a)-V(b)` | The voltage between two nets |
| `V(vout)*I(R1)` | Power |

`V( )` takes the name of a net or of a voltage probe. The gray hint in the box is an expression that works for the present run. The full rules are in [Plot expressions](../reference/values.md#plot-expressions).

An expression belongs to the current results. Add it again after a new run.

## Related

- [Sweeping values](sweeps.md)
- [Glossary](glossary.md) for RMS, duty cycle, −3 dB and other terms

# How to read simulation results: plots, cursors and measurements

After you [run an analysis](simulation.md#run-an-analysis), the **Results** tab at the bottom shows a plot, or a table for **DC op**.

![The results panel of a rectifier with its controls numbered from 1 to 9](images/results-panel.png)

| | Control | What it does |
| --- | --- | --- |
| 1 | **Filter signals** | Finds a signal by name |
| 2 | **Add expression** | Plots a [calculation](#plot-a-calculation) |
| 3 | Signal list | Tick a signal to plot it. Click its color to change it. ✎ names its net |
| 4 | **Overlay**, **Stack**, **X-Y**, **Spectrum**, **Power** | One plot, one plot per signal, [one signal against another](#plot-one-signal-against-another), the frequencies in the signal, or [where the power goes](#see-where-the-power-goes) |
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
| **Transient** | Minimum, maximum, peak-to-peak, average, RMS, frequency, duty cycle, rise and fall time, overshoot, [settling time](#read-a-step-response). **Spectrum** adds [THD and harmonics](#read-harmonics-and-distortion-thd) |
| **AC** | Gain, −3 dB corner, bandwidth and Q, peaking, roll-off |

A figure appears only when it applies to the signal.

The −3 dB corner is measured from the passband. For a filter that peaks before it rolls off, that is the flat part, not the top of the peak, and a tall peak has its own **Resonance width**. For an amplifier or a band-pass, it is the top.

With both cursors placed, only the part between them is measured. A new run removes a cursor that lies outside it, and changing the analysis removes both.

> **Measure ripple correctly.** The start of a run usually includes the circuit powering up. Choose **Measure once settled** to leave that out. In the *Half-wave rectifier* example, the output's peak-to-peak value drops from 9.3 V to the true ripple, 1.5 V.

The power and ratings of parts are always judged once settled: over whole periods in the second half of the run, or over the last whole period when only one or two fit. Run at least three periods, so that start-up is left out.

One rating is judged over the whole run, start-up included: an inductor's **Saturation current**. Even a short surge past it takes the core's inductance away. Enter it from the datasheet, and a warning names the peak. The simulation itself keeps the inductance constant, so past that point the real current is higher than the plot shows.

## Read a step response

Step the input once, with a **Pulse** source whose width is longer than the run, and read the output:

| Figure | Is |
| --- | --- |
| **Rise 10–90 %**, **Fall 90–10 %** | The time the first rising or falling edge takes between 10 % and 90 % of the signal's swing |
| **Overshoot** | How far a rising signal goes past the level it settles at |
| **Settling to 2 %** | From when the signal first leaves its starting level until it stays within 2 % of the step from its final value. For a falling step too |

A settling time is shown only for one step that has finished: the signal ends at another level than it began, doesn't go back, and stays flat for the last fifth of the time measured. If it is missing, make **Stop time** longer.

**Example.** 1 kΩ and 1 µF make a time constant of 1 ms. After a step, the capacitor's voltage rises in 2.2 ms (ln 9 time constants) and settles in 3.9 ms (ln 50). Run for at least 7 ms after the step.

Each of these figures also works in [Find a value](sweeps.md#find-the-value-that-gives-a-result), in tolerance limits and as a column of a sweep.

## Read harmonics and distortion (THD)

After a **Transient** run, choose **Spectrum** above the plot. With **Measure** on, a table under the spectrum gives the numbers for the first four plotted signals:

| Column | Is |
| --- | --- |
| **Fundamental** | The lowest frequency of any size in the signal. For a full-wave rectifier's ripple that is twice the mains |
| **Amplitude (peak)** | The size of the fundamental |
| **DC** | The average level |
| **THD** | Total harmonic distortion: harmonics 2 to 50, added by their squares, as a share of the fundamental |
| **H2** to **H10** | Each harmonic as a share of the fundamental. Point at one for its value, frequency and dB |

The table reads whole cycles at the end of the run, up to ten of the source, and leaves start-up out when the run is long enough. It takes the period from the sine, mains or pulse sources, and measures the signal's own where none fits, as for an oscillator. The spectrum plot above covers the whole run, so its lines can differ a little from the table.

**To measure an amplifier's distortion:**

1. Drive it with a **Sine** source, for example at 1 kHz.
2. Set **Stop time** to 20 cycles or more (`20m`) and **Max step** to 1/200 of a cycle (`5u`).
3. Run, tick the output and choose **Spectrum**.

The simulator's own accuracy sets a floor, so treat a THD under about 0.1 % with care. A note appears when the signal is still settling, or when a cycle has too few points.

**Check:** a square wave's third harmonic is a third of its fundamental, its fifth a fifth, and its THD up to the 50th is 47 %. A voltmeter counts up to the 15th harmonic, so it shows a little less.

## See where the power goes

After a **Transient** run, choose **Power** above the plot. After a **DC op** run, the same table is beside the voltages and currents.

Each part has a row with its current and power. The sources that supply the circuit come first, then the biggest users. For a DC run you also get the voltage across each two-pin part, so you can check that the power supplied equals the power taken.

**To read the efficiency**, tick the parts that are your load. Lamps, motors, LEDs and a resistor named `RL` or `Rload` are ticked already.

After a transient run, the figures are averages over the settled part of the run. Place both cursors to choose the time yourself.

**For a transistor that switches**, the table also shows where it loses power:

| Loss | When | To lower it |
| --- | --- | --- |
| **conducting** | Fully on | A transistor with a lower on-resistance |
| **switching** | Between on and off, from 10 % to 10 % | A smaller gate resistor, or a lower frequency |
| **gate** or **base** | Driving it | A transistor with less gate charge, or a lower frequency |

The table doesn't list logic gates, which have no supply pins. When the powers don't add up, a line below says why: energy still being stored in a coil or capacitor, or a part that isn't measured.

### Plot an impedance

In an AC run, divide a voltage by a current: `V(in)/I(R1)`, where R1 carries all the current into the circuit. The plot shows ohms, on a scale of decades, and the measurements give the lowest and highest impedance with their frequencies.

AC runs have the current of every part with two pins, except current sources and voltmeters. I(V1) of a source counts current *into* its + pin, so the impedance it drives is `-V(in)/I(V1)`.

**Example.** For 10 Ω, 1 mH and 1 µF in series, the lowest is 10 Ω at 5.03 kHz: the resonance.

### Phase shift between two signals

In a transient run, tick two signals of the same frequency and leave **Measure** on. The second one shows **Phase from** the first, such as *−45.0° (125 µs later)*. It uses the last half of the run, or of the part between the cursors.

The angle is between the fundamentals, the sine waves at the signals' own frequency. When one signal is high for longer than the other, its edges are not all late by the same time, so only the angle is shown. Nothing is shown while the angle is still changing: make the run longer.

## Plot one signal against another

After a transient run or a DC sweep, choose **X-Y** and pick the signal for the bottom axis. The other ticked signals are drawn against it.

- A Schmitt trigger's output against its input shows the hysteresis loop.
- A diode's current against its voltage shows its curve.
- Two sine waves show their phase as an ellipse.

Point at a curve to read both values and when they happened. With both cursors placed in **Overlay**, only the part of the run between them is drawn.

## Save the plot as a picture

Choose **Picture** above the plot. You get a PNG of the plots as they are on screen, with the circuit's title and the signals' names. **Export CSV** gives the numbers instead.

## Compare with an earlier run

1. Run the circuit, then choose **Hold** above the plot.
2. Change something and run again.

The held run stays on the plot as a dotted line in the same colour. Where a measurement changed, the old value follows it: *−3 dB corner 1.59 kHz (was 159 Hz)*. The cursor table has a row for it too.

Choose **Release** to drop it. A swept run can't be held, and a held run shows only on the same kind of analysis.

## Compare with a measurement

You built the circuit and measured it. To see how close the simulation came:

1. Save the trace on the instrument as a **CSV** file.
2. Run the same analysis here: a transient run for an oscilloscope, an AC run for a network analyser.
3. Choose **Import CSV** above the plot and pick the file.
4. Check which signal each column was measured on, then choose **Compare**.

The measured curve is dotted, in its signal's colour. The measurements show both values, and how far apart the two are.

- **Move by** lines the times up. An oscilloscope counts from its trigger and a run counts from 0, so this is worked out from the shape of the first signal. **Line up** works it out again after a change.
- **Multiply by** corrects a probe. Enter 10 for a ×10 probe that the instrument wasn't told about.
- **In** is the unit a column was read in. If the heading names none, MackDin says so: check it there.
- For an AC run, a column can be a gain in dB, a gain as a ratio, or a phase. Without a phase, a loop gain shows its crossover but no margins.
- If the wave fits only upside down, MackDin says so and leaves it where it was. Multiply by −1 to turn it.
- A stepped export from LTspice holds several runs. Choose which one to compare.
- A stretch without readings stays empty on the plot, and isn't compared.

Change a part and run again: the measurement stays, until you choose **Release** or open another circuit. The file is read in your browser. It isn't uploaded, and it isn't saved with the circuit.

## AC plots

An AC run shows two plots: magnitude and phase.

- **dB** or **Linear** sets the magnitude scale.
- **Unwrapped** or **±180°** sets how phase is drawn.

## Read a noise run

The plot shows noise density: volts for each square root of a hertz of bandwidth. **Output noise** is ticked to begin with. Tick a part to compare its share.

Beside the plot:

- **RMS** is the total over the band. Place both cursors to total only the band between them.
- **Peak to peak** is 6.6 times the RMS. Noise stays inside it 99.9 % of the time, so it is about what a scope shows.
- **Referred to** the input source is the output noise divided by the gain: compare it with your signal.
- **Share** is each part's part of the noise power. Noise adds as squares, so a part that makes half as many volts matters only a quarter as much. Improve the top part first.

Densities are read at 1 kHz, or at cursor A if you place it.

The light on a photodiode, phototransistor or optocoupler adds the shot noise of its current. **Other** is noise from your own SPICE lines, which belong to no part on the board.

**Example.** A 1 kΩ resistor makes about 4 nV/√Hz. In an inverting amplifier with a gain of 10 it gives 41 nV/√Hz at the output, while the 10 kΩ feedback resistor gives only 13.

## Make a truth table

For a circuit of logic gates, put a **Logic input** on each input and a **Logic probe** on each output. Run a *DC op* analysis and choose **Make truth table** above the results.

- The app tries every combination of up to 6 inputs and reads each probe: 1, 0, or **?** when the output has no level of its own. Nothing drives it, two outputs fight, or it depends on what came before.
- Under the table is the shortest formula for each output, as a sum of products. `·` is AND, `+` is OR and a bar is NOT.
- Choose a row to set the inputs on the board to it.
- **Export CSV** saves the table.

Flip-flops, latches, counters and the 555 remember their state, and so do gates that feed back to themselves. A circuit with one of them has no truth table. Use a transient run instead.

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
| `d(V(vout))` | How fast the voltage changes, such as a slew rate |
| `integ(V(vout)*I(R1))` | Energy used so far |

`V( )` takes the name of a net or of a voltage probe. The gray hint in the box is an expression that works for the present run. The full rules are in [Plot expressions](../reference/values.md#plot-expressions).

`V( )` also takes any pin, such as `V(Q1.C)`.

### Slopes and running totals

`d( )` gives the slope of a signal and `integ( )` the area under it. The units follow: V/s, A/s, coulombs (C) or joules (J). A slope is usually far bigger or smaller than its signal, so choose **Stack** to give each its own scale.

| To find | Run | Plot |
| --- | --- | --- |
| How fast an output slews | Transient | `d(V(out))` |
| The charge a pulse moves | Transient | `integ(I(R1))` |
| The energy a switching edge costs a transistor | Transient | `integ(V(Q1.C)*I(R1))`, with R1 in series with the collector and the emitter on ground |
| A stage's gain at each input voltage | DC sweep | `d(V(out))` |
| A diode's dynamic resistance | DC sweep | `d(V(d))/d(I(D1))` |

**Between two moments.** Place both cursors on an `integ( )` curve: the difference in the cursor table is the charge or energy between them.

**Example.** A 5 V source charges 1 µF through 1 kΩ, from empty. Over 5 ms, `integ(I(R1))` rises to 4.97 µC, which is C × V less the last 0.7 %. `d(V(out))` starts at 5000 V/s, which is V/(R × C).

A slope shows the simulator's steps more than the signal does. If it looks jagged, set a smaller **Max step**.

An expression stays while you work on the circuit, and is worked out again after each run. If a signal it uses is gone, it is listed under the box with the reason. Choose ✕ beside an expression to remove it. Opening another circuit or reloading the page removes them all.

## Related

- [Sweeping values](sweeps.md)
- [Glossary](glossary.md) for RMS, duty cycle, −3 dB and other terms

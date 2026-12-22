# Getting started: simulate your first circuit

First try a finished circuit, which takes two minutes. Then build a filter yourself in about ten. There is nothing to install and no account to make.

## Open the editor

Go to [mackdin.com/app](https://mackdin.com/app), or choose **Open the editor** on the [home page](https://mackdin.com). Use a desktop browser for this tutorial.

There is nothing to set up. On your first visit the simulator downloads in the background; you can draw while it does.

The toolbar at the top shows icons only. **Point at an icon to see its name.** The [toolbar guide](interface.md#toolbar) has them all.

## Try it in two minutes

1. Choose **Examples** (the open book) in the toolbar.
2. Pick **Lamps and a fuse** and choose **Open example**.
3. Press `F` to see the whole circuit. Two lamps glow, and moving dots show the current.
4. Double-click the switch **S1** to add a third lamp.

The fuse blows and all the lamps go out. A message explains why: *F1 blew: 1.25 A > 1 A rating*.

![The lamps example after closing the switch: the fuse is marked blown, the lamps are off, and a message says F1 blew](images/live-fuse.png)

To recover, double-click **S1** to open it, then double-click the fuse to replace it.

## Build a filter in ten minutes

You'll build an RC low-pass filter. It lets slow signals through and weakens fast ones.

### 1. Start with an empty board

Choose **New** in the toolbar. If a dialog asks about unsaved changes, choose **Save & start new** to keep the open circuit, or **Don't save**.

### 2. Place four parts

After placing each part, press `Esc`. Otherwise the next click places another one.

| Part | How | Where to click |
| --- | --- | --- |
| Sine source | Press `/`, type `sine`, press `Enter` | On the left |
| Resistor | Press `Shift R` | Above and to the right of the source |
| Capacitor | Press `Shift C`, then `R` to stand it upright | To the right of the resistor and lower |
| Ground | Press `G` | Below the source |

Leave the values as they are: 1 V at 1 kHz, 1 kΩ and 1 µF.

### 3. Connect them

Parts have a small circle at each unconnected pin. Drag from one pin to the next:

1. Top (**+**) of the source to the left of the resistor.
2. Right of the resistor to the top of the capacitor.
3. Bottom of the capacitor to the ground.
4. Bottom of the source to the ground.

Made a mistake? Press `Ctrl Z` (`Cmd Z` on a Mac).

### 4. Add a probe

Press `P` and click the wire between the resistor and the capacitor, then press `Esc`. The probe marks the voltage you want to see: the filter's output.

### 5. Run it

Press `Ctrl Enter` (`Cmd Enter` on a Mac). A plot opens under the circuit.

![The finished filter with its plot: a large input wave and a small output wave measured at probe P1](images/tutorial-transient.png)

- **P1** is the output. You may also see the input, called **V(R1.1)**: the voltage at pin 1 of R1.
- The output is much smaller than the input. The filter is weakening the 1 kHz signal.
- Choose **Measure once settled** under the plot. The peak of **P1** is now about 0.16 V, from a 1 V input.

### 6. Find where the filter starts to work

1. In the **Simulation** panel on the right, choose **AC**.
2. Press `Ctrl Enter`.

![The filter's frequency response, flat at first and then falling, with the −3 dB corner given as 158.8 Hz](images/tutorial-ac.png)

The plot now shows gain and phase at each frequency. Under it, **−3 dB corner** reads about 159 Hz. That is where the filter starts to cut, and it matches the formula 1 / (2π × 1 kΩ × 1 µF).

### 7. Change a value

Click the resistor. In the panel on the right, set **Resistance** to `10k` and press `Enter`. The plot updates by itself, and the corner moves to about 16 Hz.

### 8. Save it

1. Press `Esc` so that nothing is selected.
2. Type a name under **Title** on the right.
3. Press `Ctrl S`.

Without an account, the circuit is saved in this browser. Press `Ctrl O` to open it again. See [Saving circuits](saving.md) for the other places.

## Next

- [The editor window](interface.md) shows what every button does.
- [Common workflows](workflows.md) has more tasks to follow.
- [Troubleshooting](troubleshooting.md) helps if something didn't work.

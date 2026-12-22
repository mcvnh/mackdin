# Getting started

In this tutorial you build an RC low-pass filter, watch it run and measure its corner frequency. It takes about ten minutes. You need a desktop browser; there is nothing to install and no account to make.

Open the editor at [mackdin.com/app](https://mackdin.com/app), or at `http://localhost:5173/app` if you run MackDin yourself.

## 1. Start with an empty board

Click **New** in the toolbar. If the open circuit has unsaved changes, choose **Save & start new** or **Don't save**.

The parts list is on the left. Properties and simulation settings are on the right.

## 2. Place the parts

Press the key, click the board to place the part, then press `Esc`. `R` turns a part while you are placing it.

| Part | How |
| --- | --- |
| Sine source | Press `/`, type `sine`, press Enter, then click the left of the board |
| Resistor | `Shift R`, then click above and to the right of the source |
| Capacitor | `Shift C`, press `R` to stand it upright, then click to the right of the resistor and below it |
| Ground | `G`, then click below the source |
| Voltage probe | `P`, then click to the right of the resistor |

The default values are what this tutorial needs: a 1 V, 1 kHz sine, 1 kΩ and 1 µF.

## 3. Wire them

Drag from one pin to another. The wire finds its own way around the parts.

1. Source **+** to the left end of the resistor.
2. Right end of the resistor to the top of the capacitor.
3. Bottom of the capacitor to the ground.
4. Source **−** to the ground.
5. Probe to the right end of the resistor.

If something goes wrong, press `Ctrl Z` (`Cmd Z` on macOS). While pins are still loose, a hint names them.

## 4. Run it

Press `Ctrl Enter`. The results panel opens with the voltage at the probe, over 10 ms.

- The output is about 0.16 V at its peak once it settles, from a 1 V input. The filter is cutting the 1 kHz signal.
- Click **Measure once settled** to measure without the start-up.
- Press **Play on schematic** to watch the same run on the circuit itself.

## 5. Find the corner frequency

In the **Simulation** panel, choose **AC** and press `Ctrl Enter` again. You now see gain and phase against frequency.

Under the plot, the measurements show **−3 dB corner** at about 159 Hz. That matches the formula: 1 / (2π × 1 kΩ × 1 µF) = 159 Hz.

## 6. Change a value

Click the resistor and set **Resistance** to `10k`. With **Live** on, the plot updates by itself, and the corner moves to about 16 Hz.

To compare several values at once, open **Sweep a value**, tick **Run once per value**, choose the resistor and type `1k 2.2k 4.7k`. Each value gets its own curve.

## 7. Keep it

Press `Ctrl S`. Without an account, the circuit is saved in this browser. Open it again with `Ctrl O`.

## Next

- Open **Examples** and try **Lamps and a fuse**: double-click the switch and the fuse blows.
- [Drawing circuits](editor.md) covers the rest of the editor.
- [Simulating and reading results](simulation.md) explains each analysis.

# Glossary of MackDin and circuit terms

## MackDin terms

| Term | Meaning |
| --- | --- |
| **Board** | The area where you draw, and the circuit on it |
| **Bottom panel** | The area under the board with the Results, Netlist, Log and Notes tabs |
| **Circuit link** | A share link that always shows your latest saved version |
| **Component** | A part you made or imported, listed under *My components* |
| **Component pin** | A marker for where a component connects to the outside |
| **Live** | Simulation that updates after every edit |
| **My circuits** | The window that lists your saved circuits |
| **Net label** | A name tag. Two with the same name are connected without a wire |
| **Playback** | Showing a transient run on the schematic, moment by moment |
| **Properties panel** | The area on the right with the settings of the selected part |
| **Snapshot link** | A share link that shows the circuit as it was when you made the link |
| **Sweep** | Running the same analysis with several values |
| **Voltage probe** | A marker that picks a voltage to plot |

## Circuit and simulation terms

| Term | Meaning |
| --- | --- |
| **AC** | Current that keeps changing direction, like mains. Also the analysis that shows a circuit's response to each frequency |
| **Bode plot** | Two curves of gain and phase against frequency |
| **Breaker** | A switch that opens itself when too much current flows |
| **Convergence** | The simulator settling on an answer. If it can't, results may be wrong |
| **Corner frequency (−3 dB)** | Where a filter starts to cut: the output is about 71% of its full level |
| **DC** | Current that flows one way, like a battery's |
| **DC operating point** | All voltages and currents once a circuit has settled |
| **Decibel (dB)** | A scale for ratios. A voltage gain of 10 is 20 dB, and of 1 is 0 dB |
| **Duty cycle** | The share of each cycle that a signal is high |
| **Footprint** | The shape and pads a part needs on a circuit board |
| **Gain** | Output divided by input |
| **Ground** | The 0 V point that all other voltages are measured from |
| **KiCad** | A free program for designing circuit boards |
| **Model** | A description of how a part behaves |
| **Net** | Everything joined by wires, all at the same voltage |
| **Netlist** | A circuit written as text: its parts and how they connect |
| **PCB** | Printed circuit board |
| **Peak-to-peak** | The distance from a signal's lowest to its highest point |
| **Phase** | How far one wave is ahead of or behind another, in degrees |
| **Power factor** | How much of the current in an AC load does useful work, from 0 to 1 |
| **RCD** | A safety switch that opens when current leaks to earth |
| **Ripple** | The leftover wobble on a power supply's output |
| **RMS** | The steady voltage that would give the same heating. 230 V mains is an RMS value |
| **Schematic** | A circuit drawing made of symbols |
| **SPICE** | The standard method and language for simulating circuits |
| **Tolerance** | How far a real part may differ from its printed value |
| **Transient** | The analysis that shows a circuit over time |

## Units you'll type

| You type | It means |
| --- | --- |
| `p` | × 0.000000000001 |
| `n` | × 0.000000001 |
| `u` | × 0.000001 |
| `m` | × 0.001 |
| `k` | × 1,000 |
| `Meg` | × 1,000,000 |

The full list is in [Values and expressions](../reference/values.md).

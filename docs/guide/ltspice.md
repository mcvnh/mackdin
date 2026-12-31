# LTspice schematics

MackDin opens LTspice drawings (`.asc` files) as circuits you can edit, run, share and lay out on a breadboard. It also [saves circuits for LTspice](#save-a-circuit-for-ltspice).

## Open a schematic

1. Choose **Open** in the toolbar, then **Import…**, and pick the `.asc` file. Or drop the file on the board.
2. Read the **Notes** tab at the bottom. It lists everything that was left out or changed.
3. Press `Ctrl Enter` to run it.

The file is read in your browser and isn't uploaded.

## What you get

| In LTspice | In MackDin |
| --- | --- |
| The drawing | The same layout and wires. Every connection is checked against the file |
| Resistors, capacitors, inductors, transmission lines, sources, diodes, transistors, switches, controlled and behavioral sources, op-amps, optocouplers, the NE555 and simple logic gates | The matching part, with its values. A source keeps its waveform and AC magnitude |
| Net names, grounds and comments | Net labels, grounds and notes. `GND` is node 0, as in LTspice |
| `.tran`, `.ac`, `.dc`, `.op`, `.noise`, `.temp` | The analysis and its settings |
| `.step` | A [sweep](sweeps.md), when one part uses the value |
| `.param`, `.func`, `.ic`, `.model`, `.options` | [Extra SPICE directives](simulation.md#extra-spice-directives) |

LTspice reads `1M` as a thousandth and `1F` as a femtofarad. The import takes that into account, so a value means the same as before.

## What to check

- **Transistors and diodes.** A `.model` line in the drawing is used. Common types, such as the 2N3904 and 1N4148, become MackDin's own. For any other, a general model stands in and the notes say so. To use the real one, add its `.model` line under **Extra SPICE directives**, then [choose it](components.md#use-a-model-line) under **Model**.
- **Op-amps.** LM358, LM741, TL07x and MCP600x become MackDin's models. Others become a general op-amp. For a better match, [import the maker's model](components.md#import-a-spice-model).
- **Symbols that MackDin doesn't have**, such as its flip-flops, instrumentation amplifiers and power-supply chips. A red note marks where each one was. Place a similar part there and wire it up.
- **What is in parallel inside a part**, `Rpar` and `Cpar`. The notes name it, and you can add a resistor or capacitor across the part. The series resistance `Rser` of a source, a capacitor or an inductor is kept.
- **Parts in parallel or in series**, set with `m=` or `n=`. A MOSFET with a width gets a wider channel. For other parts the notes say that only one is there.
- **Formulas in the settings of a run**, such as `.tran {T}`. They become the number they stand for at the start, so a sweep doesn't change them.
- **Ideal diodes**, whose `.model` line has `Ron`, `Vfwd` or `Vrev`. A near-ideal diode with the same three values stands in.
- **Settings in a `.model` line that the simulator doesn't know**, such as `mfg=` or `Vceo=`. They are skipped, and a note under the results names them.
- **`.lib`, `.include` and `.meas`** are left out.

If a wire can't be followed exactly, net labels take its place. The circuit is still connected as it was.

## Save a circuit for LTspice

1. Open the circuit in MackDin.
2. Choose **Open** in the toolbar, then **Export to LTspice…**. The dialog says what will be different.
3. Choose **Download .asc**, and open the file in LTspice.

| In MackDin | In LTspice |
| --- | --- |
| Resistors, capacitors, inductors, transmission lines, sources, diodes, transistors, op-amps, voltage-controlled sources and switches | LTspice's symbol, with the value and the model used here |
| Any other part, such as a lamp, a relay or a 555 | SPICE lines on the sheet that behave the same, joined to the drawing by net labels |
| Names of labels and probes | Net names |
| The analysis, a sweep of one value or the temperature, and extra SPICE directives | The same directives. A sweep becomes `.step` |

An ESP32 board comes along without its program, so its pins do nothing. Text is written without accents and symbols: Ω becomes `Ohm`.

## Related

- [Opening a KiCad schematic](kicad-import.md)
- [Saving circuits](saving.md)
- [Components and SPICE models](components.md)

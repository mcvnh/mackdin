# How to open a KiCad schematic

MackDin opens KiCad drawings (`.kicad_sch` files, from KiCad 6 and later) as circuits you can edit, run, share and lay out on a breadboard.

1. Choose **Open** in the toolbar, then **Import…**, and pick the `.kicad_sch` file. Or drop the file on the board.
2. Read the **Notes** tab at the bottom. It lists everything that was left out or changed.
3. Press `Ctrl Enter` to run it.

The file is read in your browser and isn't uploaded.

A drawing from KiCad 5 or earlier ends in `.sch`. Open it in a newer KiCad and save it there first.

## What you get

| In KiCad | In MackDin |
| --- | --- |
| The drawing | The same layout and wires. Every connection is checked against the file |
| Resistors, capacitors, inductors, potentiometers, diodes, LEDs, transistors, switches, op-amps, comparators, logic gates, 78xx and 1117 regulators, LM317, TL431, 555, optocouplers and more | The matching part, with its value. `4k7`, `R47` and `100u/25V` are understood |
| Simulation settings of a source | The same waveform |
| Labels and power symbols | Net labels and grounds. Two names that MackDin would read as one, such as `RESET` and `~{RESET}`, stay apart: one gets a number, and the notes say which |
| Text such as `.tran 10u 5m` | The analysis and its settings |
| Other text | Notes |

A pin that sits elsewhere on MackDin's symbol gets a short wire, or a net label such as `n001` when a wire would cross something.

## What to check

- **Supplies.** A power symbol such as `+5V` only names its net. When nothing on the sheet feeds it, MackDin adds a voltage source of that voltage. For a name without a voltage, such as `VCC`, the notes ask you to add one.
- **Connectors** are left out. Put a source or a load where they were.
- **Transistors and diodes.** Common types become MackDin's own. For any other, a general model stands in and the notes say so. To use the real one, add its `.model` line under **Extra SPICE directives**, then [choose it](components.md#use-a-model-line) under **Model**.
- **Chips that MackDin doesn't have.** A red note marks where each one was.
- **More than one sheet.** Only the sheet you open is read. Open the others from their own files.
- **Parts marked “Do not populate” or “Exclude from simulation”** are left out.
- **The analysis.** KiCad keeps it in the project, not in the drawing. Without a directive on the sheet, MackDin picks one that suits the sources.

## Related

- [Exporting for a PCB](pcb-export.md), for the way back to KiCad
- [Opening an LTspice schematic](ltspice.md)
- [Saving circuits](saving.md)

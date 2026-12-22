# Exporting for a PCB

MackDin doesn't lay out boards. It exports the circuit to [KiCad](https://www.kicad.org), which is free and does.

## Export

1. Run a simulation first, ideally a transient. MackDin uses it to choose sizes for resistors, capacitors, inductors and heatsinks. Without one, it uses default sizes.
2. Click **PCB** in the toolbar.
3. Choose **Through-hole** or **SMD** as the default.
4. Check the table and read the warnings.
5. Choose **Download .net** for the netlist, and **BOM (.csv)** for the parts list.

To set the footprint or part number of a single part, select it and use the **PCB** section of its properties. A part's own footprint wins over the default.

## Open it in KiCad

1. Open the PCB Editor with a new board.
2. Choose **File → Import → Netlist…**, pick the file and click **Update PCB**.
3. Place the parts, route the tracks and run **Inspect → Design Rules Checker**.
4. Choose **File → Fabrication Outputs** for Gerbers and drill files.

## What each part becomes

| In MackDin | On the board |
| --- | --- |
| Resistors, capacitors, diodes, transistors, common ICs | Their usual footprint |
| Supplies, batteries, switches, lamps, motors | A pin header or screw terminal |
| Transformers | A pin header. Pick the real footprint in KiCad |
| Your own components | The parts inside them |
| Meters and probes | Left out |
| Ideal blocks, such as controlled sources | Left out, with a warning, since no such part exists |

## Before you order

- Check every pinout against the datasheet. It differs between makers, and the export warns where that is likely.
- Sizes come from one simulation. Check the worst case yourself.
- **Mains voltage is dangerous.** The export doesn't check creepage, clearance, fusing or earthing.

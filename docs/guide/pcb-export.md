# How to export a circuit to KiCad and make a PCB

MackDin doesn't lay out printed circuit boards. It exports your circuit to [KiCad](https://www.kicad.org), a free program that does. You get the list of parts, a footprint (the shape on the board) for each, and how they connect.

## Export

1. **Run a simulation first**, preferably **Transient**. MackDin uses the real currents and power to choose part sizes. Without one, it uses default sizes.
2. Choose **PCB** in the toolbar.
3. Choose **Through-hole**, which is easier to solder by hand, or **SMD** for small surface-mount parts.
4. Check the table and read any warnings under it.
5. Choose **Download .net** for KiCad, and **BOM (.csv)** for a shopping list.

![The export window with the parts table, the footprint choice and the download buttons](images/pcb-export.png)

## Choose a footprint for one part

1. Select the part and open **PCB** in the properties panel.
2. Click one of the suggestions, or type the name of a KiCad footprint.
3. Add a **Part number (MPN)** if you know it. It goes in the parts list.

A part's own footprint is used instead of the default.

## Open it in KiCad

1. Open the PCB Editor with a new board.
2. Choose **File → Import → Netlist…**, pick the file and choose **Update PCB**.
3. Place the parts, draw the tracks and run **Inspect → Design Rules Checker**.
4. Choose **File → Fabrication Outputs** to make the **Gerbers** and **Drill Files** that a PCB maker needs.

## What each part becomes

| In MackDin | On the board |
| --- | --- |
| Resistors | The size for their **Power rating**, or for twice the simulated power if that is more. Above 5 W the biggest footprint stands in, with a warning |
| Capacitors, diodes, transistors, common ICs | Their usual footprint |
| Bridge rectifiers | A DB104 (1 A), or a KBL04 (4 A) when the simulated output current needs it. Both count 20 % less, as with a reservoir capacitor |
| Supplies, batteries, switches, lamps, motors | A connector for wires |
| Transformers | A connector. Pick the real footprint in KiCad |
| [Your own components](components.md) | The parts inside them |
| Meters and probes | Left out |
| Ideal blocks, such as controlled sources | Left out, with a warning. No such part exists |

## Before you order a board

- **Check every pinout against the datasheet.** It can differ between makers of the same part.
- Sizes come from one simulation. Check the worst case yourself.
- **Mains voltage can kill.** The export doesn't check the spacing, fuses or earthing that mains needs.

## Related

- [Opening a KiCad schematic](kicad-import.md), for the other direction
- [Breadboard layout](breadboard.md) and [perfboard layout](perfboard.md), to build it by hand instead
- [Workflow: from schematic to PCB](workflows.md#take-a-circuit-to-a-pcb)

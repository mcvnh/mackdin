# How to lay out a circuit on a perfboard

A perfboard is a board full of holes, each with its own copper pad. You push the parts through and solder them together by hand, with no board to order. MackDin arranges your circuit on one, helps you wire it, and checks the wiring against the schematic.

![The perfboard view: parts and wiring on the board, with the side panel at the right](images/perfboard.png)

This is for **pad-per-hole** board, where no holes are joined when you buy it. It doesn't suit stripboard, whose holes are joined in rows.

## Lay out a circuit

1. Open your circuit and choose **Perfboard** in the toolbar, or press `B`. The parts are already arranged.
2. Set the board size in the side panel. Count the holes on yours, as makers differ.
3. Drag parts where you want them. Press `R` to rotate one.
4. Choose **Route the rest**. MackDin adds the wiring that's missing, and tells you if some of it didn't fit.
5. Check that the panel says **Everything is connected as in the schematic**, and read **Before you build**.

Press `B` again to go back to the schematic. The layout is saved with the circuit, and undo works in both views.

## Wire it yourself

Thin straight lines show connections you still have to make. Choose a net in the side panel to point it out.

| Tool | Key | What it draws |
| --- | --- | --- |
| **Trace** | `T` | A line of solder or bare wire on the solder side. It joins every hole it passes |
| **Jumper** | `J` | An insulated wire on the component side. It joins only its two ends, so it can cross others |

Drag from hole to hole. For a trace with bends, click each corner and finish on a pad. Click wiring and press `Delete` to remove it.

- **Route the rest** never moves or removes what you drew. **Clear automatic** removes only what it added.
- When you move a part, the automatic wiring at that part goes. Choose **Route the rest** again.
- Each hole takes one lead or one wire end.
- **Solder side** (`X`) brings the traces to the front. Every hole stays in the same position, as if you look through the board. When you turn the real board over to solder, left and right are swapped, so go by the hole names or a mirrored print.
- With a resistor or another two-lead part selected, **−** and **+** bend its leads closer or further apart.

## When you change the schematic

The layout stays. New parts wait under **Not on the board yet**: click one to place it. Parts you delete leave the board. Wiring that is now wrong is listed as a problem, and stays until you remove it.

## Build it

- **Print 1:1** prints both sides at real size, and the checklist. In the print window, choose **100 %** or **Actual size**, then measure the 50 mm line on the paper.
- **Mirror the solder side in print** is on at first, so that page matches the board turned over, as when you solder. Turn it off to print every hole where it is on the component side. This browser remembers your choice.
- **PNG** and **SVG** save a picture of the side you're looking at.
- **BOM** saves the list of parts to buy.
- **Build checklist** gives every step in order: jumpers, parts from low to high, then the solder side. It names the hole for each lead and says which way round parts go. Ticks are kept in this browser only.

## What each part becomes

| In MackDin | On the board |
| --- | --- |
| Resistors, capacitors, diodes, transistors, common ICs | The part itself |
| Supplies, batteries, switches, lamps, motors | A connector for wires |
| Parts only made for surface mounting | A breakout board, as a row of pins |
| [Your own components](components.md) | The parts inside them |
| Meters, probes and ideal blocks | Left out |

## Before you solder

- **Check every pinout against the datasheet.** It can differ between makers of the same part.
- **Compare the printed page with your real parts and board** before you solder anything.
- Part sizes are the usual ones, not chosen from the simulation. Check that each part can take its power and voltage.
- **Never put mains voltage on a perfboard.** The holes are too close together. MackDin marks those connections and doesn't wire them.

## Related

- [Workflow: build a blinker on perfboard](workflows.md#build-a-circuit-on-perfboard)
- [Exporting for a PCB](pcb-export.md), to have a board made instead

# How to lay out a circuit on a perfboard

Turn a schematic into a perfboard layout you can solder: MackDin places the parts, routes the wiring, checks it against your schematic, and prints it at real size.

A perfboard (also called protoboard) is a board full of holes, each with its own copper pad. You push the parts through and solder them together by hand, with no board to order.

![The perfboard view: parts and wiring on the board, with the side panel at the right](images/perfboard.png)

This is for **pad-per-hole** board, where no holes are joined when you buy it. It doesn't suit stripboard, whose holes are joined in rows. To build without soldering, use a [breadboard](breadboard.md).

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

## Wire colours

Jumpers are coloured by what they connect: **black** for ground, **red** for the supply, and another colour for each other net. To choose one yourself, click a jumper and pick a colour in the side panel. **Go by net** takes your choice back.

## Power and current

After a simulation, the panel warns about what gets too hot on the board:

- a resistor that needs a bigger size than the one drawn. Type the new **Power rating** in its properties to draw it at that size
- a bridge rectifier whose average output current is too high for the one drawn. Choose a bigger footprint under **PCB** in its properties
- a part over its limit, or one that needs a heatsink
- a part that turns 1 W or more into heat within three holes of an electrolytic capacitor, which heat wears out early. The first arrangement keeps them apart where it can
- a trace that may carry more than 1 A, or a jumper that may carry more than 3 A

The currents in wires are the most they may carry, and the limits are rules of thumb. When the current of several parts at a wire isn't known, as with logic gates, the panel says so. For the best answer, run a **Transient** analysis that covers the hardest moment.

## When you change the schematic

The layout stays. New parts wait under **Not on the board yet**: click one to place it. Parts you delete leave the board. Wiring that is now wrong is listed as a problem, and stays until you remove it.

Layouts with a small DB104 bridge rectifier saved before 28 December 2026 used a wrong pinout, and now show short circuits at the bridge. Choose **Arrange again**, then **Route the rest**. **If you built one from such a layout, don't power it** until you have checked the bridge against its datasheet.

Some parts were corrected later on 28 December 2026, so older layouts with them may show problems too. Arrange and route those again:

- **BS250, 2N5457 and 2N5460 transistors had the wrong pin order.** If you built a board with one, check it against the datasheet before you power it.
- RGB LEDs, 7-segment displays, buzzers and phototransistors now have their real shape and pins, not a row of pins.
- Watch crystals, capacitors over 10 µF, and very large or high-voltage electrolytics have a different size.

## Build it

- **Print 1:1** prints both sides at real size, and the checklist. In the print window, choose **100 %** or **Actual size**, then measure the 50 mm line on the paper.
- **Mirror the solder side in print** is on at first, so that page matches the board turned over, as when you solder. Turn it off to print every hole where it is on the component side. This browser remembers your choice.
- **PNG** and **SVG** save a picture of the side you're looking at.
- **BOM** saves the list of parts to buy. After a simulation, its power and voltage ratings leave room for what the simulation found.
- **Wire to cut** lists the length and colour of every jumper, with the ends to strip counted in, and how much wire you need in all.
- **Build checklist** gives every step in order: jumpers, parts from low to high, then the solder side. It names the hole for each lead and says which way round parts go. For a chip it names three corners: pin 1, the other end of its row, and the pin opposite pin 1. Ticks are kept in this browser only.

## What each part becomes

| In MackDin | On the board |
| --- | --- |
| Resistors | The size for their **Power rating**, up to 5 W. Bigger ones are drawn as 5 W: pick a real part and keep it off the board |
| Capacitors, diodes, transistors, common ICs | The part itself |
| Bridge rectifiers | A DB104 (1 A), unless you choose the bigger KBL04 (4 A) footprint |
| Capacitors over 10 µF drawn without polarity | An electrolytic's can. Put its − lead at the lower voltage |
| Buzzers | A 12 mm round one, with pins 7.6 mm apart |
| RGB LEDs | A 5 mm one with four leads: R, K (the longest), G, B |
| 7-segment displays | One 0.56 inch digit with ten pins, such as an LTS-6980HR or 5161AS |
| Phototransistors | A 5 mm LED case |
| Relays, transformers | Only a row of pins, as they come in many shapes. Find each pin on yours by its name |
| Supplies, batteries, switches, lamps, motors | A connector for wires |
| Parts only made for surface mounting | A breakout board, as a row of pins |
| [Your own components](components.md) | The parts inside them |
| Meters, probes and ideal blocks | Left out |

## Before you solder

- **Check every pinout against the datasheet.** It can differ between makers of the same part.
- **Compare the printed page with your real parts and board** before you solder anything.
- **Wire up amplifiers you don't use.** An LM358 has two and an LM324 four. **Before you build** names the pins of those left over, and what to do with them.
- Part sizes are the usual ones. Check that each part can take its power and voltage, also when [no warning](#power-and-current) is shown.
- **Never put mains voltage on a perfboard.** The holes are too close together. MackDin marks those connections and doesn't wire them.

> A layout is a drawing aid, not a guarantee. You build at your own risk. MackDin is provided as is, without warranty of any kind.

## Related

- [Workflow: build a blinker on perfboard](workflows.md#build-a-circuit-on-perfboard)
- [Breadboard layout](breadboard.md), to try it without soldering
- [Ask the AI assistant](ai-assistant.md#ask-for-something) to lay a circuit out
- [Embed a layout](sharing.md#embed-it-in-a-web-page) in a web page
- [Exporting for a PCB](pcb-export.md), to have a board made instead

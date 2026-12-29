# How to lay out a circuit on a breadboard

Turn a schematic into a breadboard layout: MackDin places the parts, adds the jumper wires, and checks every connection against your schematic, for free in your browser.

A solderless breadboard needs no soldering. You push leads into holes that are already joined inside, so it's the quickest way to try a circuit for real, and to change it.

![The breadboard view: a 555 timer circuit with coloured jumper wires, with the side panel at the right](images/breadboard.png)

## Lay out a circuit

1. Open your circuit, press `B`, and choose **Breadboard** at the top left. The parts are already arranged.
2. Choose the size you have under **Board**: **Half size, 400 points** or **Full size, 830 points**.
3. Drag parts where you want them. Press `R` to rotate one.
4. Choose **Route the rest**. MackDin adds the jumper wires that are missing, and tells you if some didn't fit.
5. Check that the panel says **Everything is connected as in the schematic**, and read **Before you build**.

The breadboard and the [perfboard](perfboard.md) are two layouts of the same circuit. Changing one leaves the other as it is. Both are saved with the circuit.

## Which holes are joined

| Holes | Joined |
| --- | --- |
| The five holes of a column, **a** to **e** | With each other |
| The five holes of a column, **f** to **j** | With each other, but not with **a** to **e** |
| A rail, **+** or **−** | All along the board |

- Two leads in the same group of five are connected, without a wire.
- Chips sit across the gap in the middle, so that each pin has its own group.
- MackDin uses the rails for the supply (**+**) and ground (**−**). The supply is what a battery or DC voltage source feeds. In a circuit fed by AC, it is the output of the regulator, or of the bridge rectifier if there is no regulator.
- A lead plugged into the wrong group shows up as a short circuit under **Problems**.

Point at a hole to see its name, such as **e12**, and what is connected to it.

## Add a wire yourself

Choose **Jumper** or press `J`, then drag from hole to hole. Click a wire to select it, and press `Delete` to remove it. With a wire selected you can choose its [colour](perfboard.md#wire-colours).

**Route the rest** never moves or removes what you placed.

## Build it

- **Build checklist** gives every step in order, with the hole for each lead and which way round parts go. For a chip it names three corners, starting with pin 1.
- **Wire to cut** lists each jumper's length and colour. With ready-made jumper wires, take the next longer one.
- **Print 1:1** prints the board at real size, and the checklist.
- Connect the supply last.

## Know the limits of a breadboard

- **About 1 A.** The contacts get hot and can melt above that. After a simulation, the panel [warns about it](perfboard.md#power-and-current).
- **Thin leads only.** Some parts, such as terminal blocks and large diodes, have pins that are too thick. **Before you build** lists them: solder thin wires to those.
- **Not every part fits.** Relays and transformers are drawn only as a row of pins. **Before you build** lists them too.
- **Low frequencies.** Neighbouring strips act as small capacitors, so circuits above a few MHz may behave differently from the simulation.
- **Rails can be split.** On many full size boards the rails are cut in the middle. Join the halves with a jumper.
- **Never mains voltage.** MackDin leaves those parts off the board.

## Check it before you power it

> A layout is a drawing aid, not a guarantee. You build at your own risk. Before you connect power, check every connection, each part's pinout, polarity and ratings against its datasheet, and test for short circuits with a meter.

## Related

- [Perfboard layout](perfboard.md), to solder the finished circuit
- [Workflow: try a circuit on a breadboard](workflows.md#try-a-circuit-on-a-breadboard)
- [Exporting for a PCB](pcb-export.md), to have a board made

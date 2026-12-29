---
name: breadboard-design
description: Lay out, review or debug a circuit on a solderless breadboard - placing chips and parts, planning rails and jumpers, giving hole-by-hole build steps, and finding wiring faults. Use when the user wants to prototype or build a circuit on a breadboard, asks which hole a lead goes in, has a breadboard circuit that doesn't work, or is judging or changing MackDin's breadboard layouts (src/perfboard/bread.ts). For soldered boards use perfboard-design; to choose the circuit or its values use electrical-design.
---

# Breadboard design

The schematic is the truth. Finish and check it first (electrical-design), and fix a wrong connection there, not on the board.

## Is a breadboard right for it?

| Limit | Rule |
| --- | --- |
| Current | About 1 A per contact. Wire heavier paths (motors, heaters) off the board |
| Voltage | Low voltage only. **Never mains** |
| Frequency | Trouble above a few MHz: neighbouring strips couple by a few pF, and long jumpers add inductance |
| Precision | Contacts add resistance that varies. Poor for µV signals and low-ohm sensing |
| Leads | Thick pins (terminal blocks, large diodes) don't fit: solder thin wires to them. Surface-mount parts need a breakout board |

If it fails one of these, say so and suggest perfboard or a PCB.

## The board

- Columns are numbered. Rows **a–e** are one strip of five holes in each column, **f–j** another. The middle gap separates them.
- Rails run lengthwise. MackDin uses **+** for the main supply (what a DC source or battery feeds; with AC input, the regulator's output, or else the bridge's +) and **−** for ground, and treats each rail as one unbroken strip. **Many real full-size boards split their rails in the middle**: tell the user to test with a meter and bridge them.
- The top and bottom rails aren't joined to each other. Jumper both pairs if both are used, and never join + rails that carry different voltages.
- MackDin's sizes are 30 columns (400 points) and 63 columns (830 points). It names holes `e12`, `top +3`, `bottom −3`.

## Place

1. **Chips first**, across the gap, pin 1 (by the notch) the same way for all. Leave a few columns between chips for parts and wires.
2. Follow the signal from left to right: input, processing, output. Keep power stages at the supply end, away from sensitive inputs.
3. Put a 100 nF capacitor right at each chip's supply and ground pins, and bulk capacitance where power enters.
4. Let the strips do the wiring: two leads of one net in the same strip need no jumper.
5. **Never put both leads of a part in one strip.** That shorts it out. A part lies along the row, or crosses the gap.
6. Keep high-impedance nodes (op-amp inputs, timing nodes, crystals) in one strip, short, and away from switching nodes.
7. Leave at least one free hole in every strip in use, for a wire or a probe.

## Wire

Power and ground first, then signals. Black for ground, red for the supply, one other colour per net. Keep jumpers flat, short, and around chips instead of over them, so that a chip can be replaced. Run a motor's or relay's ground back to the supply on its own wire, not through the ground of the analogue part.

## Do it in MackDin

Open the circuit, press `B`, choose **Breadboard**, set the size, move parts, then **Route the rest**. Without a browser, follow [headless.md](../electrical-design/headless.md).

A layout is done only when nothing is missing, nothing is waiting to be placed, and there are no problems (`short`, `hole`, `overlap`, `covered`, `outside`, `mains`). That proves it matches the schematic. It doesn't prove that the schematic, a pinout or the real board is right.

## Build steps to give

1. A table with each part, its value, and the hole for **every** lead by pin name, lowest parts first. Say which way polarised parts go: cathode is the band on a diode and the short lead or flat side on an LED; the stripe is − on an electrolytic.
2. The jumpers: from hole, to hole, net, colour. Strip about 8 mm of insulation.
3. Before power: no short between + and − with a meter, chip orientation, polarity.
4. First power-up from a current-limited supply. Give the voltage expected at two or three named holes. If anything gets hot, disconnect.

Check that no hole is used twice and that every net in the schematic is accounted for. TO-92 pinouts differ between part families, so always send the user to the datasheet of their own part.

## Debug a build

Ask for a clear photo from above, and the readings. Check in this order:

1. Voltage at the chip's **own pins**, not at the rail: this finds split rails and loose contacts.
2. All grounds joined, including those of a separate supply or microcontroller.
3. Leads one column off, or both leads in one strip.
4. Chip backwards, transistor pinout, LED or electrolytic reversed.
5. Unused inputs floating, decoupling missing.
6. A worn contact: move the part to other columns.

From a photo, say what you can read and what you can't. Don't guess a hole number.

## Changing the layout code

Holes and strips are in `src/perfboard/layout.ts`, package shapes in `shapes.ts`, automatic placing and wiring in `bread.ts`, the checks in `check.ts`. Run `pnpm exec vitest run tests/breadboard.test.ts`: it lays out every example.

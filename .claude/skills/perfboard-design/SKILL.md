---
name: perfboard-design
description: Lay out, review or debug a soldered circuit on perfboard (protoboard, pad-per-hole) - part placement, solder-side traces, jumpers, current and heat, build order and soldering checks. Use when the user wants to solder a circuit on perfboard or protoboard, move a breadboard prototype to a permanent board, plan traces and jumpers, or is judging or changing MackDin's perfboard layouts (src/perfboard/). For solderless boards use breadboard-design; to choose the circuit or its values use electrical-design.
---

# Perfboard design

Solder is slow to undo, so test the circuit in simulation, and on a breadboard if its limits allow, before laying it out.

## Is it the right board?

- MackDin lays out **pad-per-hole** board: every hole is alone until you join it. On **stripboard** (Veroboard) the holes are already joined in rows, so these layouts would short. Ask which one the user has if they haven't said.
- **Never mains voltage.** At 2.54 mm pitch, the gap between pads is far too small for it.
- Choose a PCB instead for fine-pitch chips, fast switching converters, RF, controlled impedance, or more than a few copies.

## Place

1. Fix what the outside world decides first: connectors at the edges, controls and LEDs where they can be reached, mounting holes clear of copper.
2. Then chips, all with pin 1 the same way, in signal order. Use sockets.
3. Put each 100 nF capacitor beside its chip's supply pins, with the shortest possible loop. Put bulk capacitance at the power input.
4. Turn parts so that pins on the same net face each other. Good placement removes most crossings; rerouting doesn't.
5. Keep hot parts (regulators, power resistors) at an edge with room for a heatsink, away from electrolytics. Raise power resistors off the board.
6. Keep switching and high-current loops small, and away from high-impedance inputs.
7. Leave about one free hole around parts for the iron and for wires.

## Route

- A **trace** is solder or bare wire on the solder side. It runs horizontally or vertically and joins **every hole it passes**, so it can't cross another net or pass an unused pin.
- A **jumper** is insulated wire on the component side. It joins only its two ends and can cross anything. Each end needs a hole of its own, not under a part.
- Order: ground, supply, high current, sensitive signals, the rest. Give ground a wide bus. Bring the power stage and the signal stage back to the supply separately, and join them at one point.
- Prefer one jumper to a long detour.

| Current | Use |
| --- | --- |
| Up to 1 A | A solder trace |
| 1 to 5 A | A trace with bare copper wire of 0.8 mm or more laid along it |
| Over 5 A | A thick wire straight from part to part, not the pads |
| Jumper up to 3 A | 22 AWG hook-up wire; 18 AWG or thicker above that |

These are MackDin's own rules of thumb (`src/perfboard/stress.ts`). Size for the worst case, such as motor stall, and check the voltage drop in long runs.

## Do it in MackDin

Open the circuit, press `B`, choose **Perfboard**, and set the size by **counting the holes on the real board**, as makers differ. Place, draw the critical traces yourself (`T`, jumpers `J`), then **Route the rest**, which leaves your own wiring alone. Without a browser, follow [headless.md](../electrical-design/headless.md).

Run a transient that covers the hardest moment, then read the heat and current warnings. The panel says when a wire's current isn't known: work that one out by hand.

A layout is done only when nothing is missing, nothing is waiting to be placed, and there are no problems (`short`, `hole`, `overlap`, `covered`, `outside`, `mains`). That proves it matches the schematic, not that a pinout or a part's real size is right.

## Build steps to give

**Mirroring is the classic mistake.** Hole names are as seen from the component side: letters for columns, numbers for rows, `A1` at the top left. With the board turned over, left and right are swapped. Go by hole names, or use MackDin's print, whose solder side is mirrored by default. Print at 100 % and measure the 50 mm line.

1. Dry fit: compare the 1:1 print with the real parts. Drill holes for thick pins.
2. Jumpers on the component side (strip about 5 mm), then parts from lowest to tallest: resistors and diodes, sockets, small capacitors, transistors, electrolytics, connectors.
3. Give the hole for **every** lead by pin name, and the polarity: band is cathode, LED short lead or flat side is cathode, stripe is − on an electrolytic.
4. Traces on the solder side, hole by hole. Heat pad and lead together, then feed solder. A good joint is a smooth cone; a ball or a dull, cracked one needs reheating.
5. Before the chips go in: check continuity along each net, look for bridges between neighbours, and make sure + and − aren't shorted.
6. Power up from a current-limited supply with the sockets empty, and measure the supply at each socket. Disconnect, insert the chips, power up again, and feel for heat only on low-voltage parts.

Remind the user to work with ventilation and eye protection, and to check each pinout against the datasheet of their own part.

## Debug a build

Look for bridges and cold joints first, then a mirrored layout, wrong polarity, a trace touching a pin it passes, and a lifted pad. Measure from pin to pin on the component side: that tests the joint as well as the trace. Always disconnect the supply before resoldering, and let large capacitors discharge.

## Changing the layout code

`src/perfboard/`: `layout.ts` (holes, sizes), `shapes.ts` (packages), `place.ts`, `route.ts`, `check.ts`, `stress.ts` (heat), `output.tsx` (print and checklist). Run `pnpm exec vitest run tests/perfboard`: the automatic tests lay out every example.

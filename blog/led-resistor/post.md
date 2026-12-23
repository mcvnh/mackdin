---
title: Choose the right resistor for an LED
description: Work out the resistor an LED needs from three numbers, pick a value you can buy, and check the current and the heat before you build it.
level: beginner
status: published
date: 2026-12-23
cover_alt: A circuit with a 5 V source, an ammeter that reads 14.4 mA, a 220 Ω resistor and a glowing red LED.
---

You have a red LED and a 5 V supply, such as a USB charger. If you connect one straight to the other, far too much current flows and the LED can fail. One small resistor prevents that. Here you work out its value, choose one you can buy, and check it in a simulator before you touch a real part.

## Why an LED needs a resistor

An **LED** (light-emitting diode) is a part that lights up when current flows through it. **Current** is the flow of electricity. It is measured in amperes (A), and small currents in milliamperes: 1 mA is 0.001 A. **Voltage**, in volts (V), is the push that makes the current flow.

Think of water. Voltage is the pressure, current is the flow, and a **resistor** is a narrow piece of pipe that limits the flow. Its **resistance** is measured in ohms (Ω). More ohms means less current.

An LED does not limit its own current well. This plot shows a simulated red LED connected directly to a voltage that rises from 0 V to 2 V:

![Plot of the current in a red LED against its voltage: almost zero up to about 1.7 V, then a steep rise to 69 mA at 2 V](images/led-curve-results.png "AM1 is the current through the LED. The voltage is along the bottom.")

Below about 1.7 V, almost nothing flows. Then the current rises steeply: 9 mA at 1.8 V, 33 mA at 1.9 V and 69 mA at 2 V. A change of 0.1 V makes the difference between a normal current and too much. That is why the simulator shows a warning above the plot: 69.1 mA is over this LED's 30 mA maximum. Along the bottom, mV means millivolts: 1000 mV is 1 V.

So you don't try to give the LED an exact voltage. You put a resistor **in series** with it, which means one after the other, so that the same current flows through both. The LED takes the voltage it needs, and the resistor takes the rest and sets the current.

An LED also has a direction: it lights only when current enters at its positive side. On a new LED, that is normally the longer of the two leads (the metal legs). If you connect it backwards, it stays dark, whatever the resistor.

## Work out the resistor and check it

### Step 1: Find your three numbers

| Number | What it is | In this example |
| --- | --- | --- |
| Supply voltage | What your battery or power supply gives | 5 V |
| Forward voltage | The voltage across the LED when it is lit | 2 V |
| Current | How much you want through the LED | 15 mA |

The last two depend on the LED. They are in its **datasheet**, the document in which the maker lists the part's limits. For example, [the datasheet of one 5 mm red LED](https://www.kingbrightusa.com/images/catalog/SPEC/WP7113LSRD.pdf) gives a forward voltage of 1.65 V typical and 2.1 V at most, measured at 2 mA, and a maximum continuous current of 30 mA.

This example uses 2 V, a round number for a red LED, and 15 mA, which is half of that maximum. You now have all you need for the calculation.

### Step 2: Calculate the resistance

The resistor takes what the LED leaves: 5 V − 2 V = 3 V. Divide that by the current, in amperes:

**Resistance = (supply voltage − forward voltage) ÷ current**

(5 V − 2 V) ÷ 0.015 A = 200 Ω

This is Ohm's law: resistance is voltage divided by current. Your answer is the resistance that lets 15 mA through.

### Step 3: Pick a standard value

Resistors are sold in standard values. A common set is called [E12](https://en.wikipedia.org/wiki/E_series_of_preferred_numbers), and around 200 Ω it has these:

150 Ω, 180 Ω, **220 Ω**, 270 Ω

180 Ω and 220 Ω are equally near to 200 Ω. When you have to choose, take the higher one: more resistance means less current, which is the safe side for the LED.

Use the same formula the other way round to see what 220 Ω gives: 3 V ÷ 220 Ω = 0.0136 A, or 13.6 mA. That is a little under the 15 mA you wanted, and well under 30 mA.

### Step 4: Check the current in the simulator

Go to [the circuits at the end of this page](#run-the-circuits) and choose **Open in the editor** under the first one. It has a 5 V source (**V1**), an ammeter (**AM1**), which is a meter that measures current, the 220 Ω resistor (**R1**) and a red LED (**D1**).

The circuit opens read-only. Choose **Duplicate to edit** below the board to get a copy that you can change, then press `F` to see all of it.

**Live** simulation is on, so the values are there at once. The LED glows, and **AM1** reads 14.4 mA.

![The circuit with 220 Ω: the ammeter reads 14.4 mA, the LED glows red, and its voltage is 1.83 V](images/led-220-schematic.png "With 220 Ω, the LED gets 14.4 mA.")

Why not 13.6 mA? The simulated LED takes 1.83 V at this current, not the 2 V you assumed. The resistor therefore gets 3.17 V, and 3.17 V ÷ 220 Ω = 14.4 mA. Real LEDs differ from the assumed value in the same way, so a small difference is normal.

### Step 5: Check the resistor's power

A resistor turns electricity into heat. The heat per second is its **power**, in watts (W), and every resistor has a **power rating** that it must stay under. For small ones, 0.25 W is common. That is 250 mW.

**Power = voltage across the resistor × current**

3.17 V × 0.0144 A = 0.046 W, or 46 mW

Click **R1**. In the panel on the right, **Power rating** is `250m`, which means 250 mW. Under **Operating point**, **Power** shows 45.7 mW. That is less than a fifth of the rating, so this resistor stays cool enough.

### Step 6: Make the resistor much too small

It is easy to pick up 22 Ω instead of 220 Ω. In the simulator, this mistake costs nothing. With **R1** still selected, set **Resistance** to `22` and press `Enter`.

![The circuit with 22 Ω: the ammeter reads 130 mA, and the LED and the resistor both have a red dashed outline](images/led-22-schematic.png "With 22 Ω, both the LED and the resistor are over their limits.")

**AM1** now reads 130 mA, more than four times the LED's 30 mA maximum. Two parts get a red dashed outline, which means that they are over a limit. Click each one to read why:

- **D1** carries 130 mA, over its 30 mA maximum.
- **R1** takes 370 mW, over its 250 mW rating.

The simulated LED only glows and shows the warning. A real one can lose brightness for good or stop working: the datasheet above warns of "severe light degradation or premature failure" when the current is too high. The resistor would overheat too.

Set **Resistance** back to `220` and press `Enter`. The outlines disappear.

## How far to trust the result

- **LEDs vary.** The forward voltage differs between colors, and between two LEDs of the same type. If your LED takes 1.65 V, 220 Ω gives 15.2 mA. If it takes 2.1 V, you get 13.2 mA. Both are fine.
- **A low supply makes this worse.** The less voltage is left for the resistor, the more a small difference in the LED changes the current.
- **The supply voltage matters too.** In the formula, use the highest voltage that your supply can have. A new battery can be above the voltage printed on it. If your supply is adjustable, don't turn it up after you choose the resistor: more voltage means more current.
- **The limit is not the goal.** 30 mA is the maximum of this example. Look up yours, and stay well below it.

## Run the circuits

**Run it here** starts the circuit on this page. To change its values, choose **Open in the editor**, then **Duplicate to edit**.

[Red LED on 5 V with 220 Ω](circuits/led-220.json)

[Red LED on 5 V with 22 Ω](circuits/led-22.json)

Two things to try with the first circuit in the editor:

1. Click **V1** and set **Voltage** to `9`. The current rises to 32.3 mA and the LED gets a red outline: a resistor that suits 5 V is too small for 9 V. Use the formula from step 2 to find a better one. For 15 mA you get 467 Ω, and the nearest standard value is 470 Ω.
2. Put **Voltage** back to `5`, click **R1** and set **Resistance** to `470`. The current falls to 6.84 mA and the LED glows less. If that is bright enough for you, a higher value saves power.

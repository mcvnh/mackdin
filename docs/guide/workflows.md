# Common workflows: circuit tasks step by step

Each task stands alone and starts from a built-in example, so you can follow along. Choose **Examples** in the toolbar to open one, then press `F` to see all of it.

| Task | Level |
| --- | --- |
| [Choose a resistor for an LED](#choose-a-resistor-for-an-led) | Beginner |
| [See why a breaker trips](#see-why-a-breaker-trips) | Beginner |
| [Watch a motor start](#watch-a-motor-start) | Beginner |
| [Reduce the ripple of a power supply](#reduce-the-ripple-of-a-power-supply) | Intermediate |
| [Check a design with real part tolerances](#check-a-design-with-real-part-tolerances) | Intermediate |
| [Publish a circuit for a class](#publish-a-circuit-for-a-class) | Intermediate |
| [Plot the gain of an amplifier](#plot-the-gain-of-an-amplifier) | Advanced |
| [Try a circuit on a breadboard](#try-a-circuit-on-a-breadboard) | Beginner |
| [Build a circuit on perfboard](#build-a-circuit-on-perfboard) | Intermediate |
| [Take a circuit to a PCB](#take-a-circuit-to-a-pcb) | Advanced |

## Choose a resistor for an LED

**Goal:** a bright LED on 9 V, without burning it out.

1. Open **LED with a switch**. Check that **Live** is on.
2. Click the LED. Its **Rated current** is 20 mA, and its **Max current** is 30 mA. **Operating point** shows about 15 mA, which is fine.
3. Click the resistor, set **Resistance** to `220` and press `Enter`.

**Result:** the LED gets a red outline. Click it to read *D1 carries 32.3 mA, over its 30 mA maximum: add or increase its series resistor.*

4. Try other values:

| Resistor | Current | Verdict |
| --- | --- | --- |
| 470 Ω | 15 mA | Good |
| 330 Ω | 22 mA | Slightly over the rated 20 mA |
| 220 Ω | 32 mA | Too much |

## See why a breaker trips

**Goal:** understand what overloads a kitchen circuit, and what protects a person.

1. Open **House wiring: living room, bedroom and kitchen on 220 V**. Close the bottom panel with `\` and press `F`.
2. In the kitchen, double-click **PLUG4** (kettle) and **PLUG5** (microwave). The breaker holds.
3. Double-click **PLUG6** (toaster).

**Result:** *CB_KITCHEN tripped: 20.1 A on a 16 A breaker.* Open **PLUG6** again and double-click the breaker to reset it.

Now an earth fault:

4. Double-click **PLUG2**, then **EARTH** to break the earth wire, then **FAULT**.

**Result:** *RCD tripped: 220 mA leaking to earth (it trips at 30 mA).* That current is far too small for a breaker to notice. The RCD is what protects the person.

> This is a teaching model. Don't use it to design or work on real house wiring.

## Watch a motor start

**Goal:** see how much current a motor takes at switch-on.

1. Open **DC motor start-up**. It runs by itself.
2. Read **I(M1)** in the measurements. It peaks at about 6 A and settles near 0.12 A.
3. Choose **▶ Play on schematic** and watch the motor speed up while the current falls.

**Result:** the supply, switch and fuse must cope with about 50 times the running current for a moment.

## Reduce the ripple of a power supply

**Goal:** pick a smoothing capacitor.

1. Open **Half-wave rectifier**.
2. Choose **Measure once settled**. The **Peak-to-peak** value of `out` is the ripple: about 1.5 V.
3. Open **Sweep a value**, choose **C1** as the **Part** and turn on **Run once per value**. The suggested values are `47u 100u 220u`.
4. Choose **Measure once settled** again if the cursors are gone.

**Result:** the darkest curve, 220 µF, is the smoothest. The table under the plot names the worst case: a swing of about 2.8 V with 47 µF.

5. Click C1, set the value you want, and turn off **Run once per value**.

## Check a design with real part tolerances

**Goal:** find out how far a filter moves when its resistor is 5% off.

1. Open **RC low-pass filter** and choose **AC**.
2. Open **Sweep a value**, choose **R1**, turn on **Run once per value** and type `1k ±5%`.
3. Press `Ctrl Enter`.
4. In the signal list, untick the three `in` signals. Only the first four signals are measured, and you want the outputs.

**Result:** the **−3 dB corner** is about 159 Hz with the exact value, and 167 Hz when the resistor is 5% low.

To vary the capacitor too, choose **+ Add a variable**.

## Publish a circuit for a class

**Goal:** a circuit that students can try, with an explanation.

You need to be [signed in](saving.md#in-your-account).

1. Open an example, or draw your own. Change something, so that it is saved as your own copy.
2. Set the **Title** on the right.
3. Open the **Notes** tab at the bottom. Explain what the circuit does and what to try. The first paragraph becomes the link's description.
4. Add **Note** parts on the board to label each section.
5. Choose **Share**, then **Share** again.
6. Copy the **Link**, or the code under **Embed in a web page**.

**Result:** students can run the circuit, flip its switches and read your notes. **Duplicate to edit** gives them their own copy. If you fix a mistake later, the same link shows it.

## Plot the gain of an amplifier

**Goal:** a curve of output divided by input.

1. Open **Inverting amplifier**.
2. In the signal list, click ✎ next to `out` and type `vo`. Do the same for `in` with `vi`. This names the nets.
3. Choose **AC** and press `Ctrl Enter`.
4. In **Add expression**, type `V(vo)/V(vi)` and press `Enter`.

**Result:** a new curve appears with the gain at each frequency. Expect about 20 dB, which is a gain of 10.

## Try a circuit on a breadboard

**Goal:** a blinking LED on your desk, without soldering.

1. Open **555 LED blinker** and choose **Duplicate to edit**.
2. Press `B` and choose **Breadboard**. The parts are already in place.
3. Choose **Route the rest**. The panel says that everything is connected.
4. Open **Build checklist**. Plug in each part and wire where it says, and tick it off.
5. Compare your board with the picture, then connect the 9 V battery.

**Result:** the LED blinks about twice a second. See [Breadboard layout](breadboard.md) for how the holes are joined.

## Build a circuit on perfboard

**Goal:** a board you can solder this evening.

1. Open **555 LED blinker** and choose **Duplicate to edit**.
2. Press `B`. The parts are on a board, with thin lines for the connections to make.
3. Choose **Route the rest**. The panel says that everything is connected.
4. Press `X` to see the traces on the solder side. Every hole stays in the same position.
5. Choose **Print 1:1**, print at 100 % and measure the 50 mm line.
6. Lay the parts on the paper to check that they fit. Then solder, ticking off the **Build checklist**.

**Result:** a blinking LED. See [Perfboard layout](perfboard.md) for wiring it your own way.

## Take a circuit to a PCB

**Goal:** order a real board.

1. Open **Regulated supplies: 7805 and LM317**, or your own circuit.
2. Run it, so that part sizes come from real currents.
3. Choose **PCB**, pick **Through-hole** or **SMD**, and read the warnings.
4. Download the **.net** file and the **BOM (.csv)**.
5. Follow [Open it in KiCad](pcb-export.md#open-it-in-kicad).

**Result:** a KiCad board with every part ready to place. Check each pinout against its datasheet before you order.

## Related

- [Example circuits](../reference/examples.md), with more things to try
- [Make a reusable RC filter](components.md#make-a-component-from-a-circuit)

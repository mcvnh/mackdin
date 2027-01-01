# Design calculators

A calculator works out the part values of a common circuit for you, and puts the finished circuit on the board. Use one when you know what a circuit should do, but not which resistors and capacitors it needs.

## Use a calculator

1. In the parts list on the left, choose **Design calculators…**.
2. Pick a circuit from the list.
3. Type what you need. Values take the usual suffixes, such as `10m`, `4.7k` or `2.2Meg`. The answer changes as you type.
4. Choose **Add to the board**.
5. Press `Ctrl Enter` to run it.

On an empty board the circuit comes with a source and the right analysis, so you can run it at once. On a board that has parts already, it goes to the right of them, selected and ready to move. Turn on **With a source, to try it out** to get the source there too.

## The circuits

| Calculator | You give | You get |
| --- | --- | --- |
| Resistor for an LED | Supply, color, current, LEDs in series | The resistor, the real current and the heat |
| Voltage divider | Input, output, current | Two resistors, and how much a load changes the output |
| Transistor as a switch | The load's supply and current, the pin's voltage | The transistor, its base resistor and the current from the pin |
| RC filter | Low or high pass, corner frequency | A resistor and a capacitor |
| Second-order low-pass filter | Corner frequency | The parts of a Sallen-Key filter with a flat passband |
| Op-amp amplifier | Inverting or not, gain | Two resistors, and how high a frequency it can amplify |
| 555 timer as an oscillator | Frequency, time it is high, supply | Two resistors and a capacitor |
| Adjustable supply (LM317) | Input, output, load current | Two resistors, the heat and the efficiency |

## How the values are chosen

Resistors come from the E24 series (5 % steps) and capacitors from E12, because those are the ones you can buy. Few circuits come out exact with them. **You get** shows what the chosen values give, and how far that is from what you asked.

Real parts differ from their printed value too. To see what that does, [run the circuit with tolerances](sweeps.md).

## Good to know

- The LED's voltage comes from MackDin's own LED model. A real LED of the same color can differ by a few tenths of a volt.
- The LED's resistor is rounded up, so its current is never above what you asked for.
- A calculator can say that something can't be done, and why. For example, three white LEDs don't light from 5 V.

## Related

- [Common workflows](workflows.md)
- [Drawing circuits](editor.md)
- [Simulating a circuit](simulation.md)

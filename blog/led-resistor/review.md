---
verdict: approved
hash: ef5f42accbd37a9b
---

# Review: Choose the right resistor for an LED

Approved. The one required change from the last round is made correctly, the three optional ones are made too, and the calculations, simulated values, pictures and steps are right.

## Must change

Nothing.

Earlier points, all fixed:

1. **"The supply voltage matters too."** It now speaks of the voltage to use in the formula, and says not to turn an adjustable supply up afterwards.
2. **Direction of the LED** (optional). Added, and correct: the longer lead is normally the positive one. The linked datasheet's drawing agrees: the cathode lead is the shorter.
3. **Duplicate to edit** (optional). Repeated in the last section.
4. **The warning above the plot, and mV** (optional). Both explained.

## Optional

- On a phone, some values break between the number and the unit ("5 / V", "200 / Ω"). A no-break space would prevent it. This is better solved for all posts in the page generator.

## Checked

| Quantity | In the post | Calculated | Simulated |
| --- | --- | --- | --- |
| LED current at 2 V | 69 mA (69.1 in the warning) | - | 69.15 mA |
| LED current at 1.8 / 1.9 V | 9 / 33 mA | - | Agrees with the plot; exact values not run again |
| Resistance for 15 mA at 5 V | 200 Ω | 200 Ω | - |
| Current with 220 Ω, LED at 2 V | 13.6 mA | 13.64 mA | - |
| Current with 220 Ω | 14.4 mA | 3.17 V ÷ 220 Ω = 14.41 mA | 14.41 mA |
| LED voltage with 220 Ω | 1.83 V | - | 1.83 V |
| Power in 220 Ω | 46 mW, app 45.7 mW | 45.7 mW | 45.7 mW |
| Current with 22 Ω | 130 mA | (5 − 2.146) V ÷ 22 Ω = 129.7 mA | 129.7 mA |
| Power in 22 Ω | 370 mW | 370 mW | 370 mW |
| Current if the LED takes 1.65 / 2.1 V | 15.2 / 13.2 mA | 15.23 / 13.18 mA | - |
| Current at 9 V with 220 Ω | 32.3 mA | - | 32.3 mA |
| Resistance for 15 mA at 9 V | 467 Ω, so 470 Ω | 466.7 Ω | - |
| Current at 5 V with 470 Ω | 6.84 mA | - | 6.84 mA |

- `pnpm blog check` found no problems. `pnpm blog simulate` gave the values above.
- The Kingbright datasheet, opened again: 5 mm, 1.65 V typical and 2.1 V maximum at 2 mA, 30 mA DC maximum, and the quoted words. Wikipedia's E12 list has the four values in step 3.
- I looked at the cover and the three pictures at full size. They match the text and the alt text.
- With Playwright, in a separate profile so that nothing was saved among the user's boards: both circuits ran with **Run it here** and matched their pictures, and both opened in the editor. I followed steps 4 to 6 and both suggestions at the end. Names, values and warnings were as written, with no console errors.
- At 375 px, nothing overflows and every picture loads.

Not checked: the editor steps on a phone, and a real circuit.

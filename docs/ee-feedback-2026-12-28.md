# MackDin — EE feedback, 2026-12-28

Low-voltage circuits taken from requirements to a buildable breadboard and perfboard.

- **Commit:** `dfc0049`, branch `fix/ee-feedback-2026-12-28`, dev server on port 5179.
- **Browser:** headless Chromium 1259 driven by Playwright scripts: parts placed from the library, wired by dragging or with net labels, values typed, buttons pressed. Laid-out circuits were reopened by restoring the app's own autosave.
- **IDs** go on from EE-28 of the [previous report](ee-feedback-2026-12-22.md).

**Verdict:** the simulations agree with hand calculation, and the wiring check is right: rebuilt independently from the printed checklists, all six layouts match their schematics. What surrounds the wiring can't be trusted yet: the bridge rectifier's pinout, the resistor ratings, and the currents given for wires at a transistor, relay or chip.

**Since then:** EE-29 to EE-35 are fixed in the working tree on the same branch, each with a test and a check in the browser. The missing features below are still open.

## Jobs

Not every prediction came before the run. Worked out or refined afterwards: the motor's speed and the MOSFET's RMS current and loss in job 2; the ripple (its first estimate was 2.3 to 2.7 V) and the 7805's dissipation in job 3, which uses the simulated 13.96 V average input.

### 1. Breathing LED: NE555, LM358 buffer, 2N3904 follower, 9 V

RA 1 k, RB 68 k, CT 10 µF, D1 through 470 Ω from OUT, D2 through 330 Ω from the follower. Transient 6 s, step 1 ms.

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Period | 0.693 (RA + 2RB) CT = 949 ms, ±2 % | 958 ms | +0.9 % (DIS doesn't reach 0 V) |
| CT voltage | VCC/3 to 2VCC/3 = 3 to 6 V | 3.003 to 5.997 V | none |
| D1 current, on | (9 − 1.7 − 1.8) / 470 = 11.7 mA, ±10 % | 11.48 mA peak | −2 % |
| D2 current, peak | (6 − 0.7 − 1.8) / 330 = 10.6 mA, ±10 % | 10.3 mA | −3 % |

### 2. PWM motor: IRLZ44N, 1N5819 flyback, 12 V, 1 kHz, 80 %

Motor 2 Ω, 1 mH, Ke 19 mV·s/rad, load 66 mN·m. Transient 0.5 s, step 10 µs, measured from 250 ms.

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Motor current, average | (TL + B·ω) / Ke = 3.49 A, ±3 % | 3.497 A | +0.2 % |
| Ripple | V·D(1 − D)·T / L = 1.92 A, ±10 % | 1.901 A | −1 % |
| Speed | (9.44 − 6.99) / 0.019 = 129 rad/s, ±5 % | 128.3 rad/s | −0.5 % |
| MOSFET current, RMS | √0.8 × 3.54 = 3.17 A, ±5 % | 3.222 A | +2 % (the ramps are curved: L/R is 0.5 ms) |
| MOSFET conduction loss | 3.22² × 25 mΩ = 0.26 W, ±15 % | 262 mW | +1 % |

### 3. 12 V AC → bridge → 2200 µF → 7805, with a relay switching 10 Ω

Relay coil 70 Ω, 2N2222, 1N4148 flyback, power LED. Transient 0.6 s, step 50 µs, measured from 300 ms.

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Output | 5 V ± 2 % | 4.995 V | −0.1 % |
| Load current | 5 / 10 = 0.5 A | 499 mA | −0.2 % |
| Coil current | (5 − 0.1) / 70 = 70 mA, ±5 % | 69.7 mA | −0.4 % |
| Reservoir ripple | 0.585 A × 7.9 ms / 2200 µF = 2.10 V, ±10 % | 2.089 V | −0.5 % |
| 7805 dissipation | (13.96 − 5) × 0.58 + 13.96 × 5 mA = 5.27 W, ±5 % | 5.26 W | −0.2 % |

## Findings

### Critical

#### EE-29: the DB104 bridge has the wrong pinout, so a real one shorts the AC supply

**Status:** fixed (test: `tests/ee-round6.test.ts`, EE-29)

**After the fix, in the browser:** The DIP-4 now has pads 1 +, 2 −, 3 ~, 4 ~ and the symbol `D_Bridge_+-AA`; the KBL keeps its own. A footprint chosen by hand gets the pads of that package (before, a KBL chosen by hand was still called a DB104). Perfboard: + O5, − O3, ~ L3, ~ L5. A layout saved before the fix opens with shorts named at BR1: choose **Arrange again**, then **Route the rest**. Clearing and routing alone isn't enough, because on a breadboard the strips themselves join the wrong pins.

- **Steps:** new circuit; Sine voltage source (17 V, 50 Hz) to the ~ pins of a Bridge rectifier; 4700 µF and 6 Ω on + and −; ground on −. Press `B`, choose either board, then Route the rest. The same happens in job 3.
- **Expected:** + and − next to each other on one side of the DIP-4 (5.08 mm apart), both ~ on the other side. That is the top view in the [Diodes Inc. DB101–DB107 datasheet](https://www.diodes.com/assets/Datasheets/products_inactive_data/ds21211_R5.pdf). KiCad's own symbols for this footprint (DF01M, B40C800DM) number it 1 +, 2 −, 3 ~, 4 ~.
- **Actual:** pad 1 +, 2 ~, 3 ~, 4 −, so + and − are opposite each other. No turn of the real part fits. The panel still says "Everything is connected as in the schematic".
- **Effect:** a DB104 with its + where the checklist says puts one of its diodes straight across the AC source on every other half-cycle. Run through `runNetlist` with a 0.5 Ω source: 29.8 A peak instead of 2.7 A, and 0 V out. The note "Check the pinout … BR1" is shown, but no orientation can work.
- **Cause:** `src/model/kicad.ts:451`, `case "bridge"`: `pads: ["2", "3", "1", "4"]` and symbol `D_Bridge_+AA-` serve both packages. They match KiCad's numbering of in-line bridges, not the DIP-4. **The KiCad export has the same error** while the bridge takes 1 W or less.
- **Fix:** for the DIP-4 use pads `["3", "4", "1", "2"]` (pins ~1, ~2, +, −) and symbol `Device:D_Bridge_+-AA` (check that name in KiCad's library). Keep the present order for the KBL. Test both packages. Saved layouts will then show shorts at the bridge, which is right.

### High

#### EE-30: a resistor's power rating is ignored, and the board's BOM orders ¼ W

**Status:** fixed (test: `tests/ee-round6.test.ts`, EE-30)

**After the fix, in the browser:** The size is the larger of the power rating and twice the simulated power; ¼ W by default. The board draws the power rating's size only, and its BOM takes the ratings of the last run. The same circuit's BOM now says `≥ 62 W` for R1 (0.25 W before) and `100 W` for R2. A rating that isn't a number above zero counts as ¼ W, in the overload check too, and is named in a warning. A layout saved with a small drawing of a resistor rated above ¼ W will show it in the way of its neighbours, as it is drawn bigger now.

- **Steps:** 12 V DC source across a 4.7 Ω resistor with Power rating `50`; run a transient; open either board; choose **BOM**. Also job 3: R3, 10 Ω, rated `5`.
- **Expected:** a BOM power of at least the rating typed, and a resistor drawn at that size.
- **Actual:** the BOM says `R1,4.7 Ω,R_Axial_DIN0207…,0.25 W` for a part that takes 30.6 W, and `0.25 W` for R3, which takes 2.49 W. It is drawn as ¼ W. The panel above the BOM button says to use 5 W, so the two disagree.
- **Cause:** `src/model/kicad.ts:338` sizes a resistor by `st?.pAvg` only and never reads `p.prated`. `src/perfboard/parts.ts:79` calls it without stress on purpose (a layout must not change with a simulation), so every resistor gets the smallest size. The user's rating isn't a simulation result.
- **Fix:** in `case "resistor"`, use the larger of `prated` and `2 × pAvg`. The default of 250 mW changes nothing. Give the board's BOM the simulated stress too, for the rating column only.

#### EE-31: "Use a 5 W one" for a resistor that turns 30 W into heat

**Status:** fixed (test: `tests/ee-round6.test.ts`, EE-31)

**After the fix, in the browser:** The table ends at 5 W. 30.6 W now gives "Use one rated 62 W or more, on a heatsink and off the board", and 27.8 W gives `≥ 56 W` in the KiCad export. The biggest footprint stays, with a warning that it is a stand-in.

- **Steps:** as EE-30, and read **Power and current**. Also with 6 Ω after the bridge (EE-29).
- **Expected:** twice the power, as below 2.5 W: a 60 W part, on a heatsink and off the board.
- **Actual:** "R1 turns 30.6 W into heat … Use a 5 W one". 27.8 W and 47.7 W get the same advice. The KiCad export's Rating column also says 5 W for the 27.8 W resistor.
- **Cause:** `src/model/kicad.ts`, `R_AXIAL`: the last row is `[Infinity, …, "5 W"]`, so `resistorFor` returns 5 W for anything above 2.5 W. `src/perfboard/stress.ts:104` and on puts it in the sentence.
- **Fix:** end the table at 5 W. Above it, keep the largest footprint but return the power really needed (next of 10, 15, 25, 50, 100 W), with a warning to mount it off the board.

#### EE-32: currents in wires at a relay, transistor or chip are far too high, or unknown

**Status:** fixed (test: `tests/ee-round6.test.ts`, EE-32)

**After the fix, in the browser:** Pin currents are kept for every part whose pins were all measured. No wire in the circuit above or in jobs 1 to 3 is unknown any more. Ground there: at most 6.58 A on the breadboard and 4.03 A on the perfboard, where it said 13.1 A; a wire to the coil alone carries 44.9 mA (44.4 mA, and 1 % for a resistor in the relay's model). Job 2's drain wiring: 3.54 A at most (5.01 A before), with the right advice, and M1 is in the breadboard's list. The bound is also tighter: a wire carries no more than either side of it can, so N003 of EE-33 says 4.08 A, not 5.57 A. No separate cap at what the sources deliver was added.

- **Steps:** 12 V source; R1 4.7 Ω to ground; Relay (SPST) with a 270 Ω coil across the supply, its contact feeding R2 3 Ω. Transient 10 ms, step 10 µs. Perfboard, Route the rest.
- **Expected:** the coil's ground trace, P3 → S1, carries 44 mA. The whole supply is 6.585 A.
- **Actual:** "GND: the traces S1 → V2, P3 → S1, V4 → V2 may carry up to **13.1 A** … run a thick wire straight from part to part instead". That is twice what the supply gives. The breadboard says 13.1 A for the coil's jumper j2 too.
- **More of the same:**
  - Job 2: drain wiring "may carry up to 5.01 A … too much for a perfboard's pads", where the Power table shows 3.222 A. The right advice is copper wire along the trace.
  - Job 2, breadboard: "V1, MOT, D1: more than 1 A" leaves out M1, at 3.22 A. In job 3 it leaves out BR1.
  - Job 1: the current of 13 of 13 jumpers "isn't known", and in job 3 of 8 of 12, though the run measured those pins.
- **Cause:** `src/sim/tranStats.ts:332` keeps pin currents only for user-made components (`isUserType`), though `mainOptions` measures them for every part with more than two pins. So `padAmps` (`src/perfboard/stress.ts:31`) returns undefined and `linkAmps` falls back to adding up all other pads. Proof: on the **DC op** tab the same board gives 6.54 A, and the coil's trace isn't listed.
- **Fix:** keep `pins` for every part whose `pinVecs` are all there, and carry them through the merge of swept runs (`tranStats.ts:182`). Never show more than a net's sources can deliver.

#### EE-33: a bridge above its rating gets no warning, and the board disagrees with the KiCad export

**Status:** fixed (test: `tests/ee-round6.test.ts`, EE-33)

**After the fix, in the browser:** Rated by the average current out of +, less 20 % for a reservoir capacitor: 0.8 A for a DB104 and 3.2 A for a KBL04. The board says "BR1 puts out 2.15 A on average, too much for a DB104 … Use a KBL04", and so does the export when the user's own footprint is too small. The export changes over at the same 0.8 A, so where the two name different parts the board says so. Both packages are offered under **PCB**. Job 3 (0.58 A) is a DB104 in both. The DB104's figures are from its datasheet. The KBL04's 4 A is from listings of Vishay's 88655: the datasheet itself could not be opened, so its 20 % is an assumption. There is still no warning under the results, as the schematic has no package.

- **Steps:** the circuit of EE-29. The load takes 2.15 A RMS and the bridge turns 5.61 W into heat.
- **Expected:** a warning that a DB104 is rated for 1 A average (same datasheet; 20 % less into a capacitor), and one part number everywhere.
- **Actual:** no warning for BR1, neither under the results nor on the board, where it stays a DB104 in the drawing, checklist and BOM. Export for PCB lists a KBL04. Job 3, at 1.27 W, has the same disagreement.
- **Cause:** `ratingOf` (`src/model/power.ts:101`) has no case for a bridge. `boardHeat` (`src/perfboard/stress.ts:104` and on) finds the changed footprint but only words a message for resistors and inductors.
- **Fix:** rate the bridge by its average output current, and add a bridge sentence to `boardHeat`: "BR1 …: too much for the DB104 drawn here. Use a KBL04 (4 A) …".

### Medium

#### EE-34: a relay is laid out as five pins in a row, without a word

**Status:** fixed (test: `tests/ee-round6.test.ts`, EE-34)

**After the fix, in the browser:** **Before you build** now says "These come in many shapes, so they are drawn only as a row of pins. Find each pin on yours by its name …: K1". Transformers get it too.

- **Steps:** any circuit with a relay (job 3, or the **button-relay** example); open either board; read **Before you build** and the checklist.
- **Expected:** a note that this is a stand-in. A PCB relay's pins aren't in one row at 2.54 mm, and most don't fit a breadboard.
- **Actual:** "K1 Relay A1 in h10, A2 in h11, NO in h12, NC in h13, COM in h14", and no note about K1.
- **Cause:** `src/perfboard/BoardPanel.tsx:227` drops every warning that contains "KiCad", and `W_PICK` ("…swap in the real footprint in KiCad") is one. RGB LEDs, 7-segment displays, buzzers and phototransistors use the same warning.
- **Fix:** give the board its own sentence for these: "No standard shape: drawn as a row of pins. Wire yours to them, by the pin names". Add them to the table in `docs/guide/perfboard.md`.

### Low

#### EE-35: the checklist gives only pin 1 of a chip

**Status:** fixed (test: `tests/ee-round6.test.ts`, EE-35)

**After the fix, in the browser:** "BR1 DB104 + in O5, − in O3, ~ in L3, ~ in L5: go by the marks on its case" and "U2 LM358 pin 1 (by the notch) in K11, pin 4 in N11, pin 8 in K8; use a socket". The drawing of the bridge shows + − ~ ~ instead of a notch. Step ids are unchanged.

- **Steps:** job 1 on perfboard: "U2 LM358 pin 1 (by the notch) in K11; use a socket". Job 3: "BR1 DB104 pin 1 (by the notch) in K6".
- **Expected:** enough to place it from the text. `docs/guide/perfboard.md` says the checklist "names the hole for each lead".
- **Actual:** with pin 1 in K6 the bridge can lie four ways, and only one matches the wiring. A DB104 has no notch: its body is marked +, − and ~.
- **Cause:** `src/perfboard/output.tsx:51`: everything drawn as a DIP gets this sentence.
- **Fix:** name the last pin of pin 1's row and the pin opposite pin 1. For a bridge, list + − ~ ~ by hole.

## Known, seen again

Every circuit with a 555 ends with "Done · check convergence" and "Its values can be wrong", though they were right within 1 %. It is documented for the 555 example (`docs/guide/troubleshooting.md`), but it is true of any 555 circuit, which teaches people to ignore the warning.

**Fixed on 2026-12-29** (test: `tests/ee-round7.test.ts`): the 555 now finds its starting point normally.

## Missing features

1, 2 and 4 were added on 2026-12-29 (test: `tests/ee-round7.test.ts`), and 3 on 2026-12-30 (test: `tests/board-heat.test.ts`): electrolytics are arranged away from hot parts, and the board warns when they are close. Room for a heatsink isn't kept.

1. **Unused op-amp halves.** Job 1 leaves LM358 pins 5, 6 and 7 open. Say so under **Before you build**: join output to −, and tie + to a level.
2. **A + rail for a regulated supply.** With AC input (job 3) no net counts as the supply, so both + rails stay empty and 5 V goes round in orange jumpers. Use the regulator's output.
3. **Heat in the placing.** The 7805, at 5.26 W, was put next to the 2200 µF electrolytic with no room for a heatsink.
4. **Better names for supplies.** A 12 V AC feed is called "Signal input" in the checklist and BOM.

## What worked well

- Pinouts and polarity checked and right: NE555, LM358, 2N3904, 2N2222, 7805, 78L33 (reversed order, as it should be), IRLZ44N, LED flat side, diode band, electrolytic stripe.
- Mistakes are caught, with clear messages: a chip turned round (four shorts named), a resistor along one strip, a 7805 changed to a 78L33 after layout, a capacitor grown to 4700 µF, a part deleted or added.
- Moving a part removes only its own automatic wiring, and **Route the rest** repairs it.
- Heatsink advice for the 7805, and the split between solder and copper-reinforced traces.

## The design skills

The first two statements below were corrected with the fixes.

- **electrical-design:** "MackDin sizes them with the same 2× margin" holds only up to 2.5 W (EE-31), and not on the boards (EE-30).
- **breadboard-design:** "MackDin uses + for the main supply" holds only when a DC source or battery feeds the circuit. Since 2026-12-29 it also holds with a regulator or bridge rectifier.
- **Both board skills** ask for the hole of every lead by pin name. The app's checklist doesn't give that for chips (EE-35).
- "That proves it matches the schematic, not that a pinout … is right" is borne out by EE-29. The snippet in `headless.md` runs as written.

## Not tested

- Printing, PNG and SVG, sharing and embedding of layouts, phone size, Firefox and WebKit
- Full-size breadboards, drawing traces by hand, parts on breakout boards, user-made components on a board
- The KBL04's pinout against a maker's datasheet (only against KiCad's similar parts)
- KiCad itself: the export dialog was read, but no netlist was opened in KiCad
- Wrong values typed into fields, and tolerance or temperature sweeps

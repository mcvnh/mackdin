# MackDin — EE feedback, 2026-12-22

## Round 1: linear supply and MOSFET switch

- **Commit:** `4e2e792` on `main`, dev server on port 5179.
- **Browser:** the desktop app's built-in Browser pane. Circuits were drawn by hand: parts placed from the search box, pins wired by dragging, values typed.
- **Layer checks:** some findings were also run through `generateNetlist` and `runNetlist` in throwaway scripts outside the repo.
- **Jobs:** (1) 12 V to 5 V supply with a 7805 at 500 mA. (2) IRLZ44N low-side switch at 5 kHz with an inductive load, with and without a flyback diode.
- **Verdict:** the simulated voltages and currents agree with hand calculation. The problems are in what the app adds around them: the auto-router, the measurement window, the part readouts and the warnings. EE-5 and EE-2 come first.

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| EE-5 | Critical | A second wire to a ground symbol is routed through other pins and shorts parts | fixed |
| EE-2 | Critical | Old cursors stay after a new run, and power and ratings come from one sample | fixed |
| EE-1 | High | A regulator that drops out under load gives no warning | fixed |
| EE-4 | High | The 78L33 is simulated and rated as a 1.5 A TO-220, but exported as a TO-92 | fixed |
| EE-6 | High | "Once settled" averages of a PWM circuit don't cover whole cycles | fixed |
| EE-7 | High | An ideal inductor shows watts of average power | fixed |
| EE-8 | High | Regulators deliver up to about 1.25 A more than their current limit | fixed |
| EE-3 | Medium | Junction shown in red above 125 °C, but no overload warning | fixed |
| EE-9 | Medium | A reversed regulator input gives no warning | fixed |
| EE-10 | Medium | Overshoot and rise time shown for signals that have none | fixed |

### Job 1: 7805, 12 V in, 100 µF in and out, 10 Ω load

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Output voltage | 5.00 V ±1 % | 4.996 V | −0.1 % |
| Load current | 5 / 10 = 500 mA | 500 mA | 0 |
| Input current | 500 + 5 mA = 505 mA | 505 mA | 0 |
| Regulator power | 7 × 0.5 + 12 × 5 m = 3.56 W | 3.56 W | 0 |
| Efficiency | 2.5 / 6.06 = 41 % | 41 % | 0 |
| Junction, 40 °C air, 62 °C/W | 40 + 3.56 × 62 = 261 °C | 261 °C | 0 |
| Start of dropout (DC sweep, 4 to 15 V) | 5 + 2 = 7.0 V | knee at 7 V | 0 |
| Output at 6.043 V in | 6.043 − 2 = 4.043 V | 4.039 V | −0.1 % |

The overload warnings for U1 (3.56 W, about 2 W allowed) and R1 (2.5 W, 250 mW rating) were correct.

### Job 2: IRLZ44N, 12 V, 2 mH + 6 Ω, 1N5819, 0–5 V gate drive through 100 Ω, 5 kHz, 50 %

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Average load current | (0.5 × 12 − 0.5 × 0.42) / 6 = 965 mA | 968 mA | +0.3 % |
| Ripple, peak to peak | (12.42 / 6) × (1 − a) / (1 + a), a = e^(−0.3) → 308 mA | 307 mA | −0.3 % |
| Load power (R2) | (0.965² + 0.308² / 12) × 6 = 5.64 W | 5.67 W | +0.5 % |
| On-state drop at 0.979 A | × 25 mΩ = 24.5 mV | 24.6 mV | +0.4 % |
| Diode average current | 0.5 × 0.965 = 483 mA | 477 mA | −1 % |
| MOSFET average power | about 12 mW conduction + 13 mW switching = 25 mW (±40 %) | 22.1 mW | within tolerance |
| Drain peak with the diode | 12 + 0.42 = 12.42 V | 12.43 V | 0 |
| Inductor average power (ideal L) | **0 W** | **5.95 W** | wrong, see EE-7 |
| *No diode:* drain peak | avalanche at 55 V | 55.6 V | +1 % |
| *No diode:* peak load current | 2 × (1 − e^(−0.3)) = 518 mA | 520 mA | +0.4 % |
| *No diode:* MOSFET average power | 55 V × 6.0 µC × 5 kHz = 1.66 W | 1.67 W | +0.6 % |

Without the diode, the drain-voltage warning (55.6 V, over 55 V) appeared as it should.

### Findings

#### EE-5 — A second wire to a ground symbol is routed through other pins and shorts parts

**Severity:** Critical. **Status: fixed.** Seen on 2 boards and in a script.

**Steps**

1. New board. Place a battery at the left, a resistor at the right level with it, an IRLZ44N directly below the resistor, and a ground symbol directly below the MOSFET.
2. Drag wires: battery + to the resistor's top, the resistor's bottom to the drain, the source to ground.
3. Drag from battery − to the same ground symbol.

**Expected:** the wire goes around the parts, as `docs/guide/editor.md` says ("The wire finds its own way around parts").

**Actual:** the wire runs level from battery − to the resistor's bottom pin, then straight down through the drain and the source to ground. It joins every pin it crosses. The drain is shorted to the source: with a 1 kΩ load, 8.99 mA flows although the gate is not driven. No warning appears, and the wire hides behind the MOSFET symbol. From the script, the netlist reads `M1 0 N001 0 IRLZ44N`.

**Cause:** `src/editor/router.ts`

- The ground symbol's box starts at its pin (`x: -10, y: 0, w: 20` in `src/parts/library.ts`, about line 1565), so the cells left and right of the pin are blocked. The pin can only be reached from above, and the first wire already uses that way. The same call to `routeWire` finds a good route before the first ground wire exists.
- When no route is found, `fallback()` (line 301, called at 272) returns a plain L with no check for pins or parts.

`src/store/store.ts:303` and `:319` use `routeWire` when parts move, so moving a part may cause the same short. That was not tested.

**Suggested fix**

- The fallback must never cross a pin or a wire end that isn't its target. If nothing is clear, don't add the wire, and say why.
- Let a wire reach a ground pin from the sides, or end on a wire already joined to that pin.
- Test: for the layout above, assert that the drain and the source are different nets.

**Fix:** when no clear route exists, the router (`src/editor/router.ts`) now tries, in order: the plain L if it touches nothing on another net, the way in beside the pin, and a way across a part's body. It never touches a pin or wire end on another net. With no such route, no wire is added and a message says why; when a part is moved, the wire's end is left open instead of shorting. The 21 examples route exactly as before. Tests: `tests/ee-round1.test.ts`.

#### EE-2 — Old cursors stay after a new run, and power and ratings come from one sample

**Severity:** Critical. **Status: fixed.** Seen on 2 boards, by 2 routes.

**Steps (A), PWM circuit of job 2**

1. Run a 10 ms transient and choose **Measure once settled**. The cursors go to 5 ms and 10 ms.
2. Change **Stop time** to `4.05m`.
3. Select D1.

**Steps (B), 7805 circuit of job 1**

1. Run a DC sweep of V1 and place cursors at 9.98 V and 6.04 V.
2. Switch to **Transient**.

**Expected:** cursors outside the new run, or from another kind of axis, are removed, and the figures use the settled part of the run.

**Actual**

- (A) The parts panel says "between the cursors, 4.04 ms–4.05 ms". D1 shows 31.7 µA average "of 1 A rated" and 380 µW. The settled values are 477 mA and 199 mW.
- (A) The measurement strip says "Measured between the cursors, 5 ms to 10 ms" but gives whole-run figures, start-up included: 1.122 A of ripple instead of 307 mA.
- (B) The cursors become "A = 9.981 s, B = 6.043 s" on a 10 ms run.
- Nothing on the plot shows that the cursors are out of range. Overload warnings use the same one-sample window, so they can be missed.

**Cause**

- `plotCursors` is cleared only when a circuit is loaded (`src/store/store.ts:444`), not when a result has a new range or kind.
- `src/sim/tranStats.ts:95` moves a window that misses the run to the last sample.
- `src/results/Results.tsx:765` turns the "not found" −1 into index 0, which means the whole run. Line 664 (the corner table) has the same pattern.

**Suggested fix:** clear the cursors when the analysis kind changes. When a window doesn't overlap the run, treat it as no cursors in all three places. Test `tranStats` with a window past the end of the run, and expect the settled figures.

**Fix:** a new result now drops cursors that lie outside it, and all of them when the axis is another quantity (`src/results/cursors.ts`, called by the runner). The part readouts, the measurement strip and the corner table share one window: cursors that miss the run count as no cursors, so the settled figures are used. Checked in the browser with steps (A): D1 shows 472.5 mA average over 2.03 to 4.05 ms.

#### EE-1 — A regulator that drops out under load gives no warning

**Severity:** High. **Status: fixed.** Seen on 2 boards (7805 and AMS1117-3.3), and in a script for a mains supply.

**Steps:** 7805, 6 V DC in, 10 Ω load, live or transient. Select U1. Also: AMS1117-3.3, 3.5 V in, 10 Ω.

**Expected:** "U1 drops out of regulation…", which the app has text for.

**Actual:** the 7805 gives 4 V and the AMS1117-3.3 gives 2.4 V, with no outline or warning on U1. The panel looks fine: "Headroom 2 V at its lowest (needs 2 V)".

The case the warning was written for fails too. In a script with a 10 V peak 50 Hz source, a bridge, a 470 µF reservoir, a 7805 and 10 Ω, the output falls to 1.73 V in every half-cycle and `tranOverloads` returns nothing for the regulator.

**Cause:** `src/model/power.ts:165` and `:171` warn when IN − OUT is below the dropout voltage. The model (`regPass`, `src/parts/library.ts:37`) holds IN − OUT at the dropout voltage plus about I / gm: 2.003 V at 400 mA. The output falls instead, so the limit is never crossed under load.

**Suggested fix:** judge the output, not the headroom. Warn when the regulator is powered and OUT is more than about 2 % below its rated voltage (OUT − ADJ against `vref` for the LM317). If it is in current limit, say that instead. Show the lowest output in the panel. Test the 6 V DC case and the 470 µF mains case, and check that 4700 µF gives no warning (its output stays at 4.996 V).

**Fix:** the warning now judges the output: more than 2 % under its rated voltage for at least 1 % of the window, while the input is on. IN − OUT at the lowest point tells a dropout from the current limit, and the message says which. The panel shows the lowest output, in red when it is out of regulation. The 470 µF mains case warns and the 4700 µF one doesn't.

#### EE-4 — The 78L33 is simulated and rated as a 1.5 A TO-220, but exported as a TO-92

**Severity:** High. **Status: fixed.** Seen on 2 boards.

**Steps:** search `78L33` and place it. 8 V in, 10 Ω load. Select it.

**Expected:** a 78L part is a 100 mA regulator in a TO-92. It should limit at a little over 100 mA, and warn above about 0.6 W.

**Actual:** it supplies 330 mA at 3.3 V. The panel says "1.59 W of ~2 W (TO-220)" with no warning, while the PCB line of the same panel says `TO-92_Inline`. At 200 °C/W a TO-92 would reach about 360 °C.

**Cause:** the current limit defaults to 1.5 A for every type (`src/parts/library.ts`, `reg78`), and `src/model/power.ts:59` returns TO-220 for all of them. `src/model/kicad.ts` does treat `78L` as a TO-92.

**Suggested fix:** take the default limit and the package from the chosen type: about 0.1 to 0.15 A and TO-92, 0.625 W, for `78L…`. Saved circuits may hold `ilim = 1.5`, so decide how to treat them. EE-8 must be fixed too, or the lower limit won't hold.

**Fix:** a 78L now limits at 150 mA by default and is rated as a TO-92 (0.43 W, with the assumptions of EE-3). **Current limit** is empty by default, meaning the type's own. A 78L can't be set above 150 mA, so a saved 78L33 that still holds the old 1.5 A default behaves like the real part; its file is not changed.

#### EE-6 — "Once settled" averages of a PWM circuit don't cover whole cycles

**Severity:** High. **Status: fixed.** Seen on 2 boards.

**Steps:** pulse source at its defaults (0–5 V, 1 kHz, 50 %) into 1 mH in series with 10 Ω. Transient, stop time `5m`. Select the resistor. Then set the stop time to `6m`.

**Expected:** 1.00 W both times (V × average current = 5 × 0.5 × (0.5 − 0.1)).

**Actual:** 856 mW with `5m` (window 2.5–5 ms, two and a half cycles) and 1.01 W with `6m` (three cycles). In job 2 at 1 kHz, the MOSFET shows 16.5 mW and then 19.7 mW. The panel gives no hint. The error grows as fewer cycles are simulated, and it feeds the ratings check.

**Cause:** `settledWindow` (`src/sim/tranStats.ts:57`) trims to whole cycles using `acPeriod` (`src/model/measure.ts:121`), which only knows sine sources.

**Suggested fix:** also use the period of pulse sources, when at least one full period fits. Take care with single pulses that have a very long period, and with several sources. `acPeriod` also sets the meters and the spectrum span, so check those or use a separate function. Self-oscillating circuits (a 555) need the period from the waveform, which could come later.

**Fix:** **Measure once settled** and the settled window now use whole cycles of pulse sources too (a separate function from `acPeriod`, so the meters and the spectrum are unchanged). A pulse whose period doesn't fit in half the run counts as a single step. With several sources, the window fits all of them if it can, else the slowest. R1 now reads 1.01 W with `5m` and with `6m`. Self-oscillating circuits still use the plain second half of the run.

#### EE-7 — An ideal inductor shows watts of average power

**Severity:** High. **Status: fixed.** Seen on 2 boards.

**Steps:** job 2, or the circuit of EE-6. Select L1, with **Series resistance** empty.

**Expected:** about 0 W on average, because the energy stored is given back.

**Actual:** "Power avg 5.95 W" in job 2, more than the 5.67 W load itself. In the EE-6 circuit, 246 mW. An engineer would pick a much larger inductor, or look for a loss that isn't there.

**Cause:** `src/sim/tranStats.ts:118` takes |v × i| at each sample before averaging, so energy going in and coming out both count. The same line serves capacitors, which were not checked in the app.

**Suggested fix:** average the signed power and take the magnitude at the end, over whole cycles (EE-6). For inductors and capacitors, show the loss in the series resistance only. Keep |v × i| for the peak.

**Fix:** the sign of the power now counts in the average, and an inductor or capacitor shows only the loss in its series resistance (I²R). In job 2 the inductor reads 0 W, and what V1 gives equals what R2, M1 and D1 lose. The peak is still the largest |v × i|.

#### EE-8 — Regulators deliver up to about 1.25 A more than their current limit

**Severity:** High. **Status: fixed.** Seen on 2 boards and in a script.

**Steps:** 7805 with **Current limit** 1.5 A, 12 V in, 1 Ω load.

**Expected:** about 1.5 A, so about 1.5 V out.

**Actual:** 2.2 A, 2.2 V and 21.6 W in U1. From the script, 12 V in:

| Part | Limit | 3 Ω | 2 Ω | 1 Ω | 10 mΩ |
| --- | --- | --- | --- | --- | --- |
| 7805 | 1.5 A | 1.57 A | 1.83 A | 2.20 A | 2.74 A |
| AMS1117-3.3 | 1 A | 1.05 A | 1.28 A | 1.63 A | 2.24 A |
| 7805 | 0.1 A | 0.78 A | 0.90 A | 1.08 A | 1.35 A |

A short on the supply rail is worked out with nearly twice the current that was set, and a low limit has little effect.

**Cause:** in `regPass` (`src/parts/library.ts:37–42`) the error amplifier drives up to gm × Vset = 1250 A into the clamp diode. That diode has Rs = 1 mΩ (line 49), so the clamp rises by up to 1.25 V, which the model reads as 1.25 A.

**Suggested fix:** limit the amplifier's output to a few amperes with the existing smooth clamp, or give the limiting diode a much lower resistance. `tests/powerModels.test.ts` guards the convergence of this model, so run it. Test that a 1 Ω load and a short stay within about 5 % of the limit.

**Fix:** confirmed. The error amplifier is now bounded to 100 A and the limiting diode is stiffer, so the current stays within 5 % of the limit from a mild overload to a short, for the 78xx, AMS1117 and LM317. The convergence tests in `tests/powerModels.test.ts` pass unchanged.

#### EE-3 — Junction shown in red above 125 °C, but no overload warning

**Severity:** Medium. **Status: fixed.** Seen on 2 boards.

**Steps:** 7805, 8.5 V in, 10 Ω. Transient. Select U1.

**Expected:** one verdict. If the junction is over its limit, the part has a red outline and a warning.

**Actual:** "Junction ≈ 151 °C with no heatsink" in red, beside "1.79 W of ~2 W (TO-220)" with no outline, and nothing in the warning strip. The IRLZ44N without its diode shows 144 °C at 1.67 W, with a warning for voltage only.

**Cause:** the power limits in `src/model/power.ts` assume 25 °C air and Tj up to 150 °C. `JunctionReadout` in `src/ui/Inspector.tsx:507` uses 40 °C air and 125 °C. For a TO-220 that is 1.37 W, not 2 W. By the same arithmetic a TO-92 is 0.43 W, not 0.625 W.

**Suggested fix:** choose one set of assumptions, use it in both places, and state it in the message.

**Fix:** one set of assumptions is used everywhere (ratings, junction readout, PCB warnings): 40 °C air, 125 °C junction, no heatsink. A TO-220 is good for 1.37 W, a TO-92 for 0.43 W, an SOT-223 for 0.94 W, a DIP-8 for 0.85 W and the AO34xx SOT-23s for 0.68 W. The message states the assumptions. The test in `tests/power.test.ts` that expected 0.625 W for a TO-92 now expects 0.425 W.

#### EE-9 — A reversed regulator input gives no warning

**Severity:** Medium. **Status: fixed.** Seen on 2 boards.

**Steps:** 7805 or 78L33 with V1 set to −12 V or −8 V.

**Expected:** a warning. A real 78xx conducts through its substrate and is usually destroyed. An electrolytic wired backwards already gets a warning of this kind.

**Actual:** 0 V out, about 1 µW, "Input −12 V", and no outline or message. The 0 V output is a clue, so this is Medium.

**Cause:** `stressesOf` in `src/model/power.ts` checks only the highest input voltage.

**Suggested fix:** warn when IN is more than about 0.5 V below GND, for all three regulators (IN below OUT for the LM317).

**Fix:** a warning appears when IN is more than 0.5 V below GND (78xx, 78L, AMS1117) or below OUT (LM317), live and in a run.

#### EE-10 — Overshoot and rise time shown for signals that have none

**Severity:** Medium. **Status: fixed.** Seen on 3 boards.

**Steps:** (a) plot the inductor current of the EE-6 circuit. (b) Plot the 7805's output in a transient with a DC input.

**Expected:** no overshoot. (a) is a first-order rise, which can't overshoot. (b) is a flat line.

**Actual:** (a) "Overshoot 3.9 %". The ripple current in job 2 gives 1.1 %. (b) With 1.3 µV of numerical noise on 4.996 V, "Rise 10–90 % 81.6 ns, Overshoot 7.0 %". (b) was seen while the cursors of EE-2 were out of range.

**Cause:** `src/results/measurements.ts:146` takes the median of the samples above the midpoint as the settled level. A curve still rising has a median below its peak. The samples aren't weighted by time either, although ngspice puts more of them at edges. Line 102 calls a signal flat only below 1 part in 10⁹.

**Suggested fix:** report overshoot only when the signal turns back and stays near a lower level after its peak. Raise the flat limit to about the simulator's own tolerance (`reltol`, 10⁻³ of the level, or a smaller figure you can justify).

**Fix:** overshoot now needs a peak in the first half of the high phase and a signal that then stays near a lower level, weighted by time (`src/results/measurements.ts`). A cut-off exponential, a sine and a ripple have none; second-order steps still give e^(−πζ/√(1−ζ²)). A swing under 10⁻⁵ of the level counts as a flat line, so millivolts of real ripple on a rail are still measured; rise time and overshoot need a swing over 10⁻³ (ngspice's `reltol`).

### Missing features, most useful first

1. **MOSFET drain current rating.** `POWER_MOS` has `idCont` for each model, but nothing uses it. Job: choosing a switch for a motor or relay.
2. **Name the flyback diode in the drain warning.** With an inductor on the drain, "clamp the voltage" could say "add a flyback diode across L1". Job: any inductive load.
3. **Switching and conduction loss shown separately.** Job: choosing the gate resistor and the frequency.

### What worked well

- The DC sweep, cursor values and plotted expressions gave the right numbers.
- Values typed as `8V5`, `2mH`, `100R` and `10m` were read correctly.
- The regulator panel (input ripple, efficiency, heatsink needed) is what a designer wants, apart from EE-1 and EE-3.
- The frequency and duty helper on the pulse source saves working out the width and period.
- The floating gate was reported by part and pin, with a convergence warning.

### Not tested

AC analysis, temperature and tolerance sweeps, relay and motor parts, ground wires when parts are moved, the LM317 in the browser, capacitor power readings, a KiCad export file, mobile layout, saving and sharing. The console held 272 error lines by the end, mostly from half-wired boards. The roughly 60 that were read were all ngspice convergence messages ending in "Transient op finished successfully"; the rest were not read.

## Round 2: moving parts on a wired board

- **Commit:** `4e2e792` plus the uncommitted round 1 fixes, dev server on port 5179.
- **Browser:** the built-in Browser pane for the cases with numbers below, and Playwright (Chromium) for the counts. Both used real mouse drags on the page. The page's state was only read, to compare the nets before and after.

- **Jobs:** (1) moving parts on wired boards. (2) Checking the round 1 fixes EE-3, EE-5 and EE-8 in the browser. (3) A 1 kHz Sallen-Key low-pass.
- **Verdict:** moving a part can silently change the circuit, so results after a move can't be trusted yet. The round 1 fixes checked here hold, and the AC results match hand calculation.

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| EE-11 | Critical | Moving a probe takes the wire with it and disconnects the part | fixed |
| EE-12 | Critical | Moving a part drags its wires over other pins and shorts nets | fixed |
| EE-15 | High | A branch wire comes off the wire it joins when that wire gets shorter | fixed |
| EE-13 | Medium | A probe stays behind when the part under it moves, and its trace disappears | fixed |
| EE-14 | Medium | A label or ground placed directly on a pin comes off when the part moves | fixed |
| EE-16 | Medium | A new probe isn't plotted, and colours change hands when the circuit is edited | fixed |

### How often a small move changes the connections

Every part of 20 examples was dragged by 20 and by 40 units (2 and 4 grid steps) in each direction, with an undo after each. Of the 2191 moves that landed, 202 are left out because the part was dropped on another pin or wire. That leaves 1989.

| What happened | Moves | Notes |
| --- | --- | --- |
| Two nets shorted (EE-12) | 64 (3.2 %) | 12 of the 20 examples |
| Probe moved, and the wire under it left the part (EE-11) | 126 of 188 probe moves (67 %) | A part is disconnected from the circuit |
| Part moved, and the probe on its pin stayed behind (EE-13) | 110 | The reading is lost |
| Part and label, or two parts, joined pin on pin came apart (EE-14) | 326 | Nearly all are a net label on a part's pin |

(The groups can overlap.) 473 more drags didn't move the part, mostly small parts on the two largest boards, and aren't counted. On a hand-drawn Sallen-Key filter with every probe on its own wire, 3 of 108 moves shorted two nets and none disconnected anything.

### Findings

#### EE-11 — Moving a probe takes the wire with it and disconnects the part

**Severity:** Critical. **Status: fixed.** Seen on the RC low-pass and half-wave rectifier examples in the pane, and on a hand-drawn RC filter.

**Steps:** open `/app?example=rectifier`. Drag the **out** probe one grid step up and right.

**Expected:** only the probe moves. The rectifier's circuit is unchanged.

**Actual:** the wire to R1 follows the probe. R1, the 1 kΩ load, is disconnected, and the output is still called "out":

| Circuit | Reading | Before | After |
| --- | --- | --- | --- |
| Rectifier, 100 µF, 1 kΩ | "out", average over the run | 8.4 V with ripple | 9.17 V, flat |
| RC low-pass, 1 kΩ, 1 µF, 1 kHz | "out", peak to peak | 410 mV | 2 V, equal to the input |

There is a hint: an orange ring on the open pin, and a strip ("R1 pin 1 isn't connected to anything" for the rectifier; for the RC filter, only a general convergence warning is visible until **See all**). But the plot looks plausible, and nobody expects moving a probe to change the circuit.

**Cause:** `reattachWires` in `src/store/store.ts` moves every wire that ends on a moved pin. It doesn't check whether a part that stays has a pin at the same point.

**Suggested fix:** when the moved part is a probe and something else is at that point, leave the wire where it is. More generally, if a pin that stays shares the point, keep the wire on that pin (see EE-13 and EE-14). Test: for each example, moving a probe never changes which part pins are joined.

**Fixed:** a moved probe leaves the wires alone unless one wire is there for the probe only. The probe is then reported as loose if it is on nothing. Rectifier: "out" reads the same ripple before and after.

#### EE-12 — Moving a part drags its wires over other pins and shorts nets

**Severity:** Critical. **Status: fixed.** Seen on the regulators example in the pane, and on a hand-drawn Sallen-Key filter.

**Steps (A):** open `/app?example=regulators`. Drag U1 40 units (4 grid steps) to the right.

**Steps (B):** draw a unity-gain Sallen-Key filter. R2's right pin and the op-amp's − input are at the same height, and the wire from R2 steps down to the + input. Drag R2 one grid step (10 units) to the right.

**Expected:** the wires go around, or an end is left open with a message.

**Actual**

- (A) The wire from IN to U2 moves 40 units with U1 and lands on U1's old ground symbol. The 9 V battery is shorted to ground: I(BT1) goes from 70 mA to 6 A and both outputs to 0 V. The status is "Done", with no warning.
- (B) The wire moves onto the − input. The + input, the − input and the output become one net, and the filter no longer works.

Other shorts from the same cause: mains L to N on the house-wiring example (MAINS, 20 units up), the relay coil's supply to ground on relay-fan (D1, 40 up), the op-amp's inputs (Rin, 20 down).

**Cause:** `reattachWires` shifts the whole wire by the same distance as the part (`moved = pts.map(...)`) and routes only the last stretch, with `routeWire`. The shifted stretch is never checked. In the 52 shorts whose contact points were traced, the shifted stretch met a pin, wire end or corner in 51. In many, a corner of the moved wire landed on a wire that stayed. The round 1 fix covers only the routed stretch.

**Suggested fix:** after the move, compare which pins are joined with before (`extractNets`). If two nets have merged, route the wire again from the moved pin to its far end with `routeWire`. If there is no clear route, leave it open and say so. Test: run the moves above over all examples and expect no merged nets, unless the part itself was dropped on something.

**Fixed:** every wire is checked against the nets of the circuit before the move. One that would touch another net is routed again, and is left open with a message if there is no way through. All single-part drags of 20 and 40 units over all examples: 0 shorts (88 of 3303 before).

#### EE-13 — A probe stays behind when the part under it moves, and its trace disappears

**Severity:** Medium. **Status: fixed.** Seen on the RC low-pass example and a hand-drawn RC filter.

**Steps:** RC filter with a probe placed on C1's top pin. Drag C1 20 units to the right.

**Expected:** the probe comes along, or stays on the wire.

**Actual (the hand-drawn filter):** the circuit is still correct, but the probe's tip is left at C1's old pin position, touching nothing. The reading P1 is missing from the results and nothing says why. When the new wire runs past it, the probe looks connected. Rotating C1 does the same. Selecting the part and the probe together avoids it.

**Cause:** as in EE-11: only wires follow a moved pin, not probes on it.

**Suggested fix:** let a probe that sits on a moved pin move with it, and warn about a probe that touches nothing.

**Fixed:** a probe on a moved pin, or on a wire that moves away, goes along. A probe on nothing gives a warning.

#### EE-14 — A label or ground placed directly on a pin comes off when the part moves

**Severity:** Medium. **Status: fixed.** Seen on bjt-amp in the pane, and by script on night-light, temp-alarm, cmos-inverter and others.

**Steps:** open `/app?example=bjt-amp`. Drag R1 20 units in any direction.

**Expected:** `docs/guide/editor.md` says "Wires follow when you move a part". R1 should stay on VCC.

**Actual:** R1's top pin leaves the VCC label with no wire between them, so the bias resistor is open: the collector goes from 5.67 V to 12 V and the amplifier stops. The strip says "R1 pin 1 isn't connected to anything", but R1 is now drawn under the VCC label and looks connected. Moving the label does the same.

**Cause:** `reattachWires` handles only existing wires.

**Suggested fix:** when two pins that touched move apart, add a wire between them. If the present behaviour is meant, say so in the guide and show a message.

**Fixed:** a label or ground on a part's pin goes along with the part. When the label is moved, or two parts touch pin to pin, a wire is added between them. The guide now says so.

#### EE-15 — A branch wire comes off the wire it joins when that wire gets shorter

**Severity:** High. **Status: fixed.** Seen on the opamp-inverting example, in the pane and by script. Three of the 1989 counted moves did this, on two examples.

**Steps:** open `/app?example=opamp-inverting`. Drag Rin 20 units (2 grid steps) to the right, towards the op-amp.

**Expected:** Rf stays joined to the wire between Rin and the − input.

**Actual:** Rf's wire ends 10 units inside the op-amp, past the − pin. The feedback is open and the output reads ±200 kV instead of ±2 V. The strip says "Rf pin 1 isn't connected to anything", although the wire is still drawn from Rf and seems to reach the op-amp. A move of 10 units is fine; 30 fails too.

**Cause:** the last loop of `reattachWires` (`src/store/store.ts`) sends a branch to its old point plus the move. The wire it joined goes from x = 230–270 to 250–270, and the branch point goes from 260 to 280, which is no longer on it.

**Suggested fix:** if the shifted point isn't on the moved wire, use the nearest point that is, or leave the branch where it was if the wire still passes there. Compare nets before and after, as in EE-12.

**Fixed:** the branch stays where it is if the wire still passes there, or else joins it at the nearest free point. The output stays at ±2 V.

#### EE-16 — A new probe isn't plotted, and colours change hands when the circuit is edited

**Severity:** Medium. **Status: fixed.** Seen on two hand-drawn boards (AC and transient) and on bjt-amp.

**Steps (A):** with Live on, draw a filter, then add a probe on the output last. Choose **AC** and run.

**Steps (B):** the bjt-amp steps of EE-14.

**Expected:** the probe is plotted (`docs/guide/results.md`: "When you run, the plot picks its signal"), and each signal keeps its colour.

**Actual**

- (A) The plot and the measurement strip show V(R1.1) and V(R1.2), and P1 is in the list but unticked. For the Sallen-Key filter the strip gives a −3 dB corner of 1.27 kHz, Q ≈ 0.809 and −21 dB/decade, which belong to V(R1.2). The filter's own figures, after ticking P1, are 998.8 Hz and −39.8 dB/decade. The labels are right, so this is Medium.
- (B) "in" was blue and "out" orange. After the edit "in" is orange and "out" is blue, and V(Q1.E) is plotted without being asked for.

**Cause:** `updateTraces` in `src/sim/runner.ts` (line 140) remembers colour and visibility by node name (`v(n002)`). Those names are renumbered as the circuit changes. A probe on a node name already seen is shown only if nothing else is visible.

**Suggested fix:** remember a probe's trace by the probe, not the node, and show a probe the first time it appears.

**Fixed:** a trace goes with its probe, or with its net's pins if it has no probe. A probe is plotted the first time it has a reading; if the user then unticks it, it stays off.

### Round 1 fixes checked in the browser

Boards drawn from scratch in Chromium with Playwright.

| Finding | Check | Result |
| --- | --- | --- |
| EE-3 | 7805, 8.5 V in, 10 Ω | 1.79 W of ~1.37 W, junction 151 °C, and a warning that states 125 °C and 40 °C air. Correct |
| EE-3 | 7805, 7.5 V in, 10 Ω: 40 + 1.29 × 62 = 120 °C | 1.29 W, 120 °C, no warning for U1. Correct |
| EE-8 | 7805, 12 V in, 1 Ω | 1.497 A, 1.497 V, "in current limit" warning. Correct |
| EE-8 | 7805, 12 V in, 10 mΩ | 1.497 A, 18 W. Correct |
| EE-8 | Current limit set to 0.1 A, 1 Ω | 101.8 mA (+1.8 %). Correct |
| EE-5 | Battery, resistor and MOSFET in a column, second wire to the ground symbol | The wire goes around; drain and source are separate nets. Correct |
| EE-5 | Wire to a pin with a ground symbol on each of its four sides | No wire is added, and the message says why and what to do. Correct |

When a *moved* part's wire is left open, no such message appears.

### Job 3: Sallen-Key low-pass, unity gain, ideal op-amp

R1 = R2 = 11.254 kΩ, feedback capacitor 20 nF, capacitor to ground 10 nF, so f₀ = 1 / (2πR√(C1·C2)) = 1000 Hz and Q = ½√(20 / 10) = 0.707.

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Gain at 1 kHz | −3.010 dB | −3.010 dB | 0 |
| −3.000 dB corner | 0.9988 × f₀ = 998.8 Hz | 998.8 Hz | 0 |
| Phase at 1 kHz | −90° | −90.000° | 0 |
| Gain at 10 kHz | −40.00 dB | −40.00 dB | 0 |
| Phase at 10 kHz | −171.87° | −171.87° | 0 |
| Slope, 2 to 20 × f₀ | −39.7 dB/decade | −39.8 dB/decade | 0.1 |
| Gain at 100 kHz | −80.00 dB | −80.00 dB | 0 |

Values typed as `11k254`, `11.254k`, `20nF` and `10n` were read correctly.

### Not tested in round 2

Moving several parts, groups or wires at once (one box selection of a part with its probe was fine), touch, mirroring, and moves inside the two largest examples that the script couldn't grab. The Sallen-Key with a real op-amp model, component tolerances, and the other round 1 fixes. Runs on half-wired boards logged convergence errors in the console, as in round 1; no page errors appeared.

## Round 3: retest of moves, copy and paste, and a relay driver

- **Commit:** `4e2e792` plus the uncommitted round 1 and 2 fixes, dev server on port 5179.
- **Browser:** Chromium through Playwright, in its own empty profile, not the built-in pane. Parts were clicked from the list, pins wired and parts moved with real mouse drags, values typed. The page's state was only read, to compare nets.
- **Comparison:** some cases were repeated on a scratch copy of the last commit (`4e2e792`, without the fixes) to see what the fixes changed. It is called "before the fixes" below.
- **Jobs:** (1) moves on a hand-drawn relay driver. (2) Paste and duplicate. (3) 12 V relay driver with a 2N3904. (4) Supply and coil tolerance sweep, 85 °C run, KiCad export.
- **Verdict:** the round 2 move fixes hold for single parts, selections and named groups. But duplicating a part can short the original circuit, and since the round 2 fix, dragging the copy away no longer undoes it (EE-17). The relay figures match hand calculation.

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| EE-17 | Critical | A pasted or duplicated part joins the original circuit, and stays joined when dragged away | fixed, verified |
| EE-18 | High | 4.3 kV on a 2N3904 gives no warning | fixed, verified |
| EE-19 | High | A run of one switching period is judged on its "off" half: 721 mW reads as 1 mW, with no overload warning | fixed, verified |
| EE-20 | High | A 2N3904 carrying 396 mA gives no warning | fixed, verified |
| EE-21 | Medium | Wires of a moved part loop through other parts, and the loops build up | fixed |
| EE-22 | Medium | A moved pin that lands on a passing wire shorts nets with no message | fixed, verified |
| EE-23 | Medium | In a two-variable sweep, the worst-case table hides the plot | fixed |
| EE-24 | Low | KiCad export gives a 500 mH inductor the smallest axial footprint, and the value `0.5` with no unit | fixed |

### Retest of the round 2 move fixes

Board: V1, relay K1 (SPST), flyback diode D1, Q1, base resistor R1, pull-down R2, pulse source V2, lamp LA1 and five grounds, with 14 wires. Each move was followed by an undo.

| Case | Moves | Nets changed | Notes |
| --- | --- | --- | --- |
| Single parts, 20 and 40 units each way, 30 diagonally | 130 | 2 | Both dropped a pin on a passing wire (EE-22) |
| Shift-click selections: Q1+R1+R2, K1+D1, V1+LA1 | 33 | 4 | All 4 dropped a pin on another pin or wire |
| Box selections of the driver and of the relay with its diode | 22 | 4 | As above |
| Named group "Driver" (3 parts, 2 wires) | 11 | 2 | As above. The name and members were kept |
| One part of the group, with `Alt` | 1 | 0 | The group was kept |
| Rotate, 4 times: each single part, the box selection, the group | 60 | 0 | |
| Mirror, 4 times: the same | 60 | 0 | |
| 30 moves in a row without undo | 30 | 0 | Very untidy: EE-21 |

- No move added a surplus wire or left one open, and undo restored the wires each time.
- Two parts placed pin to pin and moved apart got one wire. Deleting it separated them, and they then moved freely.
- Dropping a pin on another part's pin, or on a wire, still connects it.

### Findings

#### EE-17 — A pasted or duplicated part joins the original circuit, and stays joined when dragged away

**Severity:** Critical. **Status: fixed, verified.** Confirms what the release engineer read in the code. Seen on 3 boards.

**Steps**

1. Draw this board (x, y in grid units of the page; 10 is one step). V1 at (−100, 150), K1 (Relay SPST) at (200, 60), D1 at (130, 60) with its cathode up, Q1 (NPN) at (160, 170). Join V1+ to K1.A1 and to K1.COM, D1's cathode to K1.A1, its anode to K1.A2, and K1.A2 to Q1's collector. Add the base drive, the lamp on NO and the grounds.
2. Drag a box around K1 and D1. Press `Ctrl D`.
3. Drag the copy (K2, D2) to an empty part of the board.
4. Run.

**Expected:** a separate copy. The original circuit is unchanged.

**Actual**

- After step 2 the copy, 40 units away, touches the +12 V wire and the collector wire. K1.A1 and K1.A2 become one net: the original coil is shorted. No message appears.
- After step 3 the copy is still attached. The move adds 3 wires (19 instead of 16) that keep the short.
- Deleting K2 and D2 leaves those wires, and the short, behind.

| 12 V, 400 Ω coil, 4.7 kΩ base resistor | Before | After steps 2 and 3 |
| --- | --- | --- |
| Peak coil current, K1 | 29.6 mA | 0 A |
| Peak collector current, Q1 | 29.6 mA | 99.5 mA |
| Average power, Q1 | 2.56 mW | 597 mW |

An overheating warning for Q1 appears in this case, but nothing says the copy caused it. Smaller cases give no sign at all: duplicating only K1 joins K2.A2 to +12 V, and duplicating only D1 joins D2 to the collector. `Ctrl C` and `Ctrl V` do the same. Duplicating the whole circuit shorts the coil too.

**Before the fixes**, step 2 made the same join, but step 3 undid it: the copy came away clean with 16 wires. So the round 2 fix turned a brief join into a lasting one.

**Cause**

- `paste()` in `src/store/store.ts:596` always uses an offset of 40 and doesn't check what is there.
- `reattachWires` (`src/store/reattach.ts`) then treats the accidental joins as connections to keep.

**Suggested fix:** choose the offset so that the copy touches nothing: try 40, 80 and so on, and compare the nets of the existing pins before and after with `extractNets`. If no nearby place is free, put the copy beside the circuit. Labels and grounds in the copy should still join by name. Test: for each part of each example, and for a selection of several parts, duplicating never changes which existing pins are joined, and no copied pin joins an existing one except through a label or ground.

**Fixed:** a copy goes to the first place, 40, 80 and more units away, where none of its pins or wires touches anything on the board. With no room nearby it goes to the right of the circuit, and a message says so. Paste and duplicate share this. Parts placed from the list or dragged in only go where the user clicks, and the assistant looks for a free spot itself. Duplicating every part, every two neighbours and the whole of every example joins nothing to the original.

#### EE-18 — 4.3 kV on a 2N3904 gives no warning

**Severity:** High. **Status: fixed, verified.** Seen on 2 boards.

**Steps:** the relay driver of job 3, with a 0.5 H inductor in series with the 400 Ω coil, and no flyback diode. Transient, `100m`, max step `20u`.

**Expected:** a warning, as a MOSFET gets. A 2N3904 is rated for 40 V (V_CEO), so it would break down and probably fail.

**Actual:** the collector reaches 4317 V. No outline, no warning, status "Done". The panel for Q1 shows an average of 3.66 mW of 425 mW. The plot does show the spike.

**Cause:** `src/model/power.ts` has voltage limits for MOSFETs, diodes and regulators, but none for bipolar transistors. The model has no breakdown either, so the peak itself isn't realistic.

**Suggested fix:** add V_CEO for the built-in models (2N3904 40 V, others from their datasheets) and warn as for MOSFETs. If an inductor is on the collector, suggest a flyback diode. Test: this circuit warns without the diode and doesn't with it (peak 12.75 V).

**Fixed:** the bipolar models with a datasheet have a V_CEO limit: 40 V for the 2N3904 and 2N3906, 30 V for the 2N2222 (its A version takes 40 V). The warning suggests a flyback diode. The generic models have no limit. This circuit warns without the diode, and not with it. The models still have no breakdown, so the peak itself is not realistic.

#### EE-19 — A run of one switching period is judged on its "off" half

**Severity:** High. **Status: fixed, verified.** Seen on 2 boards. The same before the fixes, so EE-6 left this case open.

**Steps:** pulse source, 0 to 12 V, default timing (0.5 ms on, 1 ms period), into 100 Ω, 250 mW. Transient. Set **Stop time** to `1m`, then `2m`. Select R1.

**Expected:** 12² / 100 × 0.5 = 720 mW, and an overload warning, both times.

**Actual**

| Stop time | "Once settled" window | Power avg | Warning |
| --- | --- | --- | --- |
| `1m` (1 period) | 0.5 to 1 ms | 1.01 mW | none |
| `1.5m` (1.5 periods) | 0.75 to 1.5 ms | 962 mW | yes |
| `2m` (2 periods) | 1 to 2 ms | 721 mW | yes |

The relay driver with a 100 ms period and a 100 ms run is the same: Q1 shows 653 nW and the lamp 31.4 mW "once settled", although the lamp is on at 5 W for half the time.

**Cause:** `settledWindow` in `src/sim/tranStats.ts:76` uses a period only if it fits in half the run. Otherwise it takes the plain second half, which here is exactly the off time.

**Suggested fix:** when at least one whole period fits in the run, but not in half of it, use the last whole period. Keep the present rule when not even one fits. Test the three rows above: 720 mW within 1 % each time.

**Fixed:** when the slowest source completes a period in the run but not in half of it, the averages cover the last whole period. All three rows now read 720 to 721 mW and warn, in the browser too. A period longer than the run is still treated as a single step. When the window is the whole run, the text says "over the whole run" instead of "once settled".

#### EE-20 — A 2N3904 carrying 396 mA gives no warning

**Severity:** High. **Status: fixed, verified.** Seen on 2 boards.

**Steps:** 12 V, a 12 V 5 W lamp from +12 V to the collector of a 2N3904, emitter to ground, base from 5 V through 330 Ω.

**Expected:** a warning. The 2N3904's maximum collector current is 200 mA.

**Actual:** Ic = 396 mA and Vce = 586 mV. Q1 shows "244 mW of ~425 mW" and a junction of 89 °C, with no outline or warning. This is the usual mistake when a small transistor is asked to drive a lamp or motor directly.

**Cause:** nothing in `src/model/power.ts` checks a transistor's current. The MOSFET `idCont` gap is already listed under round 1's missing features.

**Suggested fix:** add the maximum collector current for the built-in models (2N3904 200 mA, others from their datasheets) and warn on the largest settled current. Do the MOSFETs at the same time with `idCont`.

**Fixed:** the peak collector current is checked for the same models: 200 mA for the 2N3904 and 2N3906, 600 mA for the 2N2222 (makers give 600 to 800 mA, so the lower). MOSFETs are checked on their RMS drain current, because the limit is a continuous one: 200 mA for the 2N7000, 180 mA for the BS250 (makers give 180 to 230 mA), and `idCont` for the power MOSFETs. Both checks work live and over a run. No example gives a warning.

#### EE-21 — Wires of a moved part loop through other parts, and the loops build up

**Severity:** Medium. **Status: fixed, verified.** Seen on 3 boards. Not caused by the round 2 fix: about the same before it.

**Steps:** on the EE-17 board, drag K1 down by 40. Or drag Q1 by (−30, −30).

**Expected:** a short, tidy route.

**Actual:** the nets are right, but the drawing isn't.

- K1 down 40: the +12 V wire loops through V1's body and around it, and another loops through the lamp. V1 and LA1 look shorted. No new pin is joined.
- Q1 by (−30, −30): the wire from R2 to the base goes up around the relay and back, adding 960 units to a board that had 1680 in all.
- In 24 of 64 single moves of 20 or 40 units, a wire crosses or overlaps itself (25 of 64 before the fixes).
- Moving K1 out and back to its old place leaves 2240 units of wire. After 30 moves in a row there were 3120, with loops at the grounds and short spurs that go nowhere.

An engineer can't check such a drawing by eye, so real mistakes hide in it.

**Cause:** the "shift" way in `src/store/reattach.ts` keeps the wire's old shape and adds a stretch back to its far end. It is accepted if it shorts nothing, whatever it looks like.

**Suggested fix:** reject a shifted wire that crosses or overlaps itself or runs through a part's body, and use the direct route if that is clean. Of two clean routes, keep the shorter unless they are close. Remove spurs with `simplify`. Test: over the examples, no wire overlaps itself after a move if it didn't before.

**Fix:** a drag first bends the wire at its nearest corner, and takes the tidiest route that shorts nothing. If any connection would change, the earlier ways are used. A wire whose two pins now touch is removed. Over 3,656 single moves of the examples, moves that leave a wire crossing or overlapping itself went from 404 to 0, and after 30 moves in a row from 68 wires to 0. The round 2 counts of shorts, opens and lost probes are still zero. Moves that put more wires through a part's body went from 757 to 591, so some remain, partly where a part is dropped on a wire. The EE-17 board itself was not redrawn.

#### EE-22 — A moved pin that lands on a passing wire shorts nets with no message

**Severity:** Medium. **Status: fixed, verified.** Seen on 2 boards.

**Steps:** on the EE-17 board, the +12 V wire to K1.COM crosses the collector wire at (170, 120) without joining. Drag Q1 up by 20.

**Expected:** the join is documented ("unless you drop a pin on another pin or wire, which joins them"), but a message should say that it happened.

**Actual:** the collector pin lands on the crossing and joins +12 V, so the coil is shorted. Nothing says so. Of 130 single moves, 2 did this, and both shorted the coil.

**Suggested fix:** when a drop joins two nets that both had other parts on them, show a message that names the two pins, such as "Q1.C is now joined to V1.+. Undo to separate them." A label, ground or loose part dropped on purpose needs no message.

**Fixed:** when a move, turn or mirror joins two nets that both connected something, a message names the pins: "Q1.C is now joined to V1.+. Undo to separate them." It shows for 2.6 s, like every message. A loose part, a label, a ground or a probe gives none. The join itself is unchanged.

#### EE-23 — In a two-variable sweep, the worst-case table hides the plot

**Severity:** Medium. **Status: fixed, verified.** Seen on 3 boards, in a 1600 × 1000 window with the results panel at its default height.

**Steps:** relay driver, transient. Sweep V1 `12 ±10%`, add K1's coil resistance `400 ±10%`. Run with the signals chosen by default.

**Expected:** nine curves per signal, and the table under them.

**Actual:** the measurement strip and the table cover the plot completely. Its canvas is 119 px high but none of it can be seen. Unticking signals or making the panel taller are the ways round it. All 54 curves are ticked by default. To plot one signal, filter for it and choose **All**.

**Suggested fix:** keep a minimum visible height for the plot and let the strip and the table scroll.

**Fixed:** in a sweep the plot keeps at least half of the results area, and the table and measurements under it scroll together, with the worst-case table first. Measured at 1600 × 1000 on a similar nine-run sweep: 25 px of plot area before, 142 px after. Which curves are ticked by default is unchanged.

#### EE-24 — KiCad export: footprint and value of a large inductor

**Severity:** Low. **Status: fixed, verified.** Seen on 2 boards.

**Steps:** export the job 3 circuit, with L1 = `0.5` (500 mH, 30 mA).

**Actual:** L1 gets `L_Axial_L5.3mm_D2.2mm`, the smallest axial choice, and isn't in the list of parts to check. No part of that size reaches 500 mH; that is from experience, not a catalogue search. In the `.net` file its value is `0.5`, while the BOM says `500 mH`.

**Cause:** `inductorFor` in `src/model/kicad.ts:96` looks at the current only. Line 347 writes the value as typed.

**Suggested fix:** warn above about 10 mH that no standard footprint fits, and write the value with its unit, as the BOM does.

**Fixed:** an inductor above 10 mH is listed among the parts to check ("No standard footprint fits an inductor over about 10 mH"), and its value has its unit in the `.net` file too: `500 mH`. The footprint is still the one for its current, as a stand-in. Resistors and capacitors keep the short KiCad form, such as `4.7k`.

### Job 3: 12 V relay driver

K1: 400 Ω coil, pull-in at 9 V. L1: 0.5 H in series, because the relay part has no inductance. D1: 1N4148 across both. Q1: 2N3904, base from a 5 V pulse (50 ms on, 100 ms period) through 4.7 kΩ, with 10 kΩ to ground. Load: 12 V 5 W lamp on the contact.

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Coil current | (12 − 0.136) / 400 = 29.66 mA | 29.63 mA | −0.1 % |
| Current through R1 | (5 − 0.75) / 4700 = 904 µA | 899.6 µA | −0.5 % |
| Base current (R1 less R2) | 904 − 75 = 829 µA | 822 µA | −0.8 % |
| Vce(sat), gain forced to 36 | about 106 mV + 30 mA × 1 Ω = 136 mV (±20 mV) | 148.7 mV | within tolerance |
| Pull-in delay | 1.25 ms × ln(29.66 / (29.66 − 22.5)) = 1.776 ms | 1.775 ms | −0.1 % |
| Collector peak at turn-off | 12 + 0.755 = 12.755 V | 12.755 V | 0 |
| Release delay | 1.25 ms × ln(31.5 / 24.4) = 0.32 ms | 0.324 ms | +1 % |
| Lamp current | 12 / 28.8 = 416.7 mA | 416.5 mA | 0 |
| *No diode:* collector peak | far over 40 V | 4317 V, no warning | EE-18 |

### Job 4: tolerance, temperature and export

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Largest coil current, V1 ±10 %, coil ±10 % | (13.2 − 0.16) / 360 = 36.2 mA | 36.21 mA at 13.2 V, 360 Ω | 0 |
| Largest collector voltage | 13.2 + 0.76 = 13.96 V | 13.97 V | +0.1 % |
| Vbe change, 27 to 85 °C (`.temp 85`) | (0.77 − 1.11 − 0.08) / 300 = −1.4 mV/K → −81 mV | −82.8 mV | 2 % |

`.options temp=85` gives the same as `.temp 85`. The KiCad netlist has the right connections and pads: Q1 E, B, C on pads 1, 2, 3, and D1's cathode on pad 1. K1 becomes a 4-pin header, and the dialog says so. The file wasn't opened in KiCad.

### Missing features, most useful first

1. **Relay coil inductance, and a flyback reminder.** The part's description says inductance isn't modelled. So a relay switched by a transistor with no diode peaks at 12.0 V and looks safe (2 boards). Job: any relay driver. Until the coil has an inductance, a design check could say "no flyback diode across K1".
2. **A temperature setting.** It works only through **Extra SPICE directives**, and the guide and reference don't mention it. Job: checking a design hot and cold, or sweeping temperature.

### Not tested in round 3

The built-in Browser pane, touch, a motor load, the SPDT relay, a PNP or MOSFET driver, a temperature sweep over several values, groups inside other groups, paste between tabs, and moves on the example circuits. No console or page errors were logged in the runs where the log was checked.

## Round 4: short final check of the round 3 fixes

- **Commit:** `4e2e792` plus the uncommitted fixes for rounds 1 to 3, dev server on port 5179.
- **Browser:** headless Chromium through Playwright, in its own empty profile. Parts, wires, values and moves were all entered with the mouse and keyboard. The page's state was only read.
- **Job:** 12 V relay driver, 400 Ω coil with 0.5 H in series, 2N3904, 4.7 kΩ base resistor, 1N4148 flyback diode, 12 V 5 W lamp, 5 V drive on for 50 ms of a 100 ms period. Run of 100 ms.
- **Verdict:** EE-17, 18, 19, 20 and 22 are fixed. No regression was seen. One new finding, EE-25, which is older than the fixes.

| Quantity | Hand calculation | Simulated | Difference |
| --- | --- | --- | --- |
| Peak coil current | (12 − 0.15) / 400 = 29.6 mA | 29.63 mA | < 1 % |
| Average lamp power, one period | 5 W × 48.5 % = 2.43 W (closes 1.8 ms late, opens 0.3 ms late, with L/R = 1.25 ms) | 2.43 W | < 1 % |
| Average power, 12 V pulse into 100 Ω, one 1 ms period | 12² / 100 × 0.5 = 720 mW | 721 mW | < 1 % |

| Finding | Check | Result |
| --- | --- | --- |
| EE-17 | Duplicated K1 with D1, pasted twice, dragged one copy away, deleted it, then undid everything | The original nets never changed. After the two pastes, the drag and the delete, a new run gave the same coil current: 29.63 mA peak, 20.68 mA RMS. Undo restored the board exactly. The delete left a wire behind: EE-25 |
| EE-18 | Same board without D1 | Warns: 4.32 kV against 40 V, and suggests a flyback diode |
| EE-20 | Coil 40 Ω, base resistor 330 Ω | Warns: 284 mA against 200 mA |
| Healthy board | With D1, 400 Ω coil | No warning |
| EE-19 | 12 V pulse into 100 Ω, 250 mW, stop time `1m` | 721 mW, and an overload warning |
| EE-22 | Dragged Q1 up by 20 on the EE-17 board, on 2 new boards | "Q1.C is now joined to V1.+. Undo to separate them." Undo restored the board exactly |

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| EE-25 | Low | Deleting parts selected by clicking leaves their wires behind, attached to nothing | fixed |

#### EE-25 — Deleting parts selected by clicking leaves their wires behind

**Severity:** Low. **Status: fixed, verified.** Seen on 3 boards. Not a regression: `deleteSelection` is the same as in `4e2e792`.

**Steps:** on the EE-17 board, click K1, `Shift`-click D1, press `Ctrl D`, and drag the copy away. Click an empty place, click K2, `Shift`-click D2, and press `Delete`.

**Expected:** the copy is gone, with the two wires that joined K2 to D2. The board has 14 wires again.

**Actual:** 16 wires. The two that joined K2 to D2 stay, with both ends free. In the test they lay across the lamp's wire and looked like part of it. No net of the original circuit changed, and no message appeared.

**Workaround:** delete the copy straight after pasting, or drag a box around it. Both select its wires too. The box case was not tried on its own, but a delete straight after the drag left 14 wires.

**Cause:** `deleteSelection` in `src/store/store.ts:497` removes only the wires that are selected.

**Suggested fix:** also remove a wire when every part it connects is being deleted. Keep a wire that still reaches a remaining part, so that a part can be swapped without rewiring. Test: duplicate, click both copies, delete, and expect the original wires only.

**Fix:** deleting parts now also deletes wires that were on them, directly or through other wires, when they reach no part that stays. Undo is still one step. Checked in the browser on the RC low-pass example.

### Not tested in round 4

EE-23 and EE-24, the live (not transient) warnings, touch, the built-in Browser pane, and the test suites. The console showed only ngspice "singular matrix" warnings, in the session that ran with unconnected copies on the board.

## Round 5: last check of EE-17, 21, 23, 24 and 25

- **Commit:** `4e2e792` plus the uncommitted fixes for rounds 1 to 4, dev server on port 5179.
- **Browser:** headless Chromium through Playwright, in its own empty profile, with mouse and keyboard input. The page's state was only read.
- **Job:** 12 V relay driver, wired by hand (13 parts, 14 wires; 14 parts with the 500 mH inductor for the sweep and export).
- **Verdict:** all five are fixed. New: EE-26 to EE-28.

| Finding | Check | Result |
| --- | --- | --- |
| EE-21 | Three boards, 34 to 38 drags in a row on each: 20 or more single, then 14 of 2 to 4 parts. Then 132 separate drags from the original board, each undone | No wire crossed or overlapped itself, and none was left loose. K1 down 40 and back leaves 1880 units of wire (2240 in round 3; 1680 at the start). Wires still cross parts: EE-27 |
| Nets, same drags | Compared which pins are joined after every drag | They changed only when a moved pin was dropped on a wire or pin of another net: 12 times in the runs in a row, 5 in the 132. Every change gave a message, and undo restored the nets |
| EE-17 | Duplicated K1 with D1 (by clicks and by box) and K1 alone, then dragged the copy | Original nets and wires unchanged. Each undo restored the exact earlier board |
| EE-25 | Deleted the copies, and originals K1, Q1, K1 with D1, R1 with V2 | The copy's wires go. Wires that reach a remaining part stay |
| EE-23 | V1 `12 ±10%` with coil `400 ±10%`, 1600 × 1000, default panel | Nine runs. The whole plot is visible, 72 px high inside the axes, with the worst-case table under it |
| EE-24 | Exported with L1 = `0.5` | `500 mH` in the dialog, the BOM and the `.net` file, and L1 is listed as needing a real footprint |

**Notes**

- EE-21: on crowded boards, 2 of the 12 changes came from a relay pin landing on the relay's own +12 V wire, which the move redraws anyway. One drag of V1, K1 and D1 together shorted the coil with "no room for its wire". Neither happened in the 132 drags from the tidy board.
- EE-25: a copy's wire that was dropped across LA1's pin stays after the copy is deleted, with both ends loose. It counts as reaching a remaining part. The drag had given the "now joined" message.

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| EE-27 | Medium | Rerouted wires run through the symbols of parts they don't connect to | open |
| EE-26 | Low | "Undo to separate them" stays on screen after the undo | open |
| EE-28 | Low | The sweep heading counts only the first variable's runs | open |

#### EE-26 — "Undo to separate them" stays on screen after the undo

**Severity:** Low. **Status: open.** Seen on 3 boards.

**Steps:** on the EE-17 board, drag Q1 up by 20. "Q1.C is now joined to V1.+. Undo to separate them." appears. Press `Ctrl Z` at once.

**Expected:** the message goes, since the pins are separate again.

**Actual:** the board is restored, but the message stays until its 2.6 s are up. An engineer who believes it and presses undo again loses the edit before: here the last wire, 14 wires to 13.

**Cause:** `showToast` in `src/store/store.ts:680` clears a message only by time, and `undo` (line 326) leaves it.

**Suggested fix:** clear the message on undo. Test: join by a drag, undo, and expect no message.

#### EE-27 — Rerouted wires run through the symbols of parts they don't connect to

**Severity:** Medium. **Status: open.** Seen on 4 boards. This is the part of EE-21 that its fix left, not a regression.

**Steps:** on the EE-17 board, make many small drags of single parts and groups. For a single case, drag D1 by (30, 30).

**Expected:** wires go round symbols, or the message says there was no room.

**Actual:** the nets are right, but after 34 drags one board had the base wire from R1 running across D1's symbol, and the +12 V wire running through K1's coil to its COM contact. The diode looks wired to the base. In 42 of the 132 separate drags a wire entered a part's box by more than 4 units. The starting board had none. That count includes wires that only clip the edge of a box, so fewer look wrong to the eye.

**Cause:** not traced in this run. The EE-21 fix takes the tidiest of four fixed ways to bring a wire along, and none may avoid every symbol.

**Suggested fix:** when the best way still crosses a symbol, try `routeWire` with all part boxes blocked. Test: count wires through part boxes over the example moves, and expect fewer than the 591 noted under EE-21.

#### EE-28 — The sweep heading counts only the first variable's runs

**Severity:** Low. **Status: open.** Seen on 2 boards.

**Steps:** open the RC low-pass example, sweep R1 `1k ±10%`, and add C1 `1n 2n 3n`.

**Expected:** "Sweep a value · 9 runs".

**Actual:** the heading says "3 runs". The text below it says "9 runs in all", and nine are run.

**Cause:** the heading in `src/ui/AnalysisPanel.tsx`, which doesn't use the total from `sweepCount` that the text below uses.

**Suggested fix:** use `sweepCount` in the heading too.

### Not tested in round 5

Touch, the built-in Browser pane, rotating or mirroring wired parts, and the test suites. No page errors; the console showed only ngspice "singular matrix" warnings while unconnected copies were on the board.

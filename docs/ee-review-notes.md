# MackDin — EE hands-on review notes

Reviewer role: electrical engineer, ~1 hour of real design work in the app (local dev build, 2026-12-21).
Each entry is written as it happens. Priority: **P1** blocks professional use · **P2** slows real work · **P3** polish.

Circuits built: (1) GPIO LED driver with a 2N3904, (2) Sallen-Key 1 kHz low-pass with a TL072 on ±12 V, (3) 230 V → 5 V / 0.5 A linear supply with a 7805, plus a ±10 % line sweep and a KiCad export.

## Top recommendations (in order)

1. **Make every number follow the transient, not t = 0.** The Inspector's current/power, the transistor region readout and *all* overheat/rating warnings come from the live DC operating point and are switched off during playback (`src/results/Results.tsx:155`, `src/editor/Canvas.tsx:550`). In circuit 3 a 250 mW resistor ran at 2.5 W and the 7805 at ≈ 4.5 W (rated ~2 W) with no warning. Compute P(avg)/P(peak) over the settled part of the run, check ratings against it, and show playback-time values while playing. *Biggest win: it catches the mistakes that burn real boards.*
2. **Never show a non-converged result as "Done".** The TL072 op failed gmin and source stepping, fell back to a pseudo-transient op, and showed capacitor DC currents of 25 nA under a green Done. Turn the status amber and show the warning with the results.
3. **Fix model robustness.** Smooth the `max/min/?:` B-source macromodels (op-amps, 78xx), give transformer windings series resistance (singular DC matrix today), and run every built-in part through a CI test bench that fails on convergence warnings. Auto-retry a failed transient with tighter settings and say what changed.
4. **Add electrical-rules checks before simulating.** Capacitor V > rating, diode VR > VRRM, regulator Vin max / dropout, mains with no fuse. Real defaults too: a 10 mH 1:1 "mains" transformer is not a part anyone buys. Specify transformers as Vpri / Vsec / VA instead.
5. **Name nets, and allow expression traces.** Use net names in plots and the netlist (not `V(U1.−)` for an op-amp output, or `N004`). Allow `V(out)/V(in)`, differential traces and power traces.
6. **Measure like a scope.** Compute stats between the cursors / after settling (ripple, not 0→peak). Don't plot zero-AC nets in Bode by default (they become −∞ dB and wreck autoscale), and report the roll-off slope just after the corner.
7. **PCB export should use the design data.** Choose the footprint from value × voltage and simulated power (2200 µF / 25 V is not a 5 mm can; a 2.5 W resistor is not 0207). Map bridges to real KiCad footprints. Add heatsink/θ to power parts. Handle multi-unit ICs (TL072 = U1A/U1B in one package).
8. **Corner analysis:** 2–3 swept variables with a corner summary table.

What already feels professional: SPICE suffix entry, auto-routed pin-to-pin wiring, `AC 1` on sine sources by default, an accurate −3 dB readout (1.121 kHz vs 1.127 kHz theory), real Sallen-Key HF feedthrough in the model, scope-style auto measurements, the "stopped early" banner, the one-field tolerance/Monte-Carlo sweep syntax, and the mains creepage warning in the PCB export.

## Implementation status (2026-12-21)

All eight top recommendations and the P2/P3 items below are implemented. `npx tsc -b` is clean, and the full suite passes: 31 files, 366 tests. That includes the new `tests/convergence.test.ts`, `tests/expr.test.ts` and `tests/sweep-multi.test.ts`, plus new cases in `tests/kicad.test.ts`. I checked circuit 3 again in the browser after the changes.

| # | What changed | Where |
|---|---|---|
| 1 | Ratings are checked against the transient, not just t = 0. Average/peak power, RMS/peak current and V max/min are computed once the run has settled (whole cycles of the second half), between the cursors when both are placed, and as the worst case across sweep runs. The canvas, the warning strip and the Inspector all use these values, and keep using them during playback. To make that possible, transient runs now measure pin currents on parts with more than two pins. | `src/sim/tranStats.ts`, `src/sim/useTranStats.ts`, `runner.ts` (`mainOptions`), `Inspector.tsx`, `Canvas.tsx`, `Results.tsx` |
| 2 | A run whose operating point needed the pseudo-transient fallback now shows an amber "Done · check convergence" pill. It also gets a warning-strip entry and a Convergence block in the Log. | `engine.ts` (`convergenceMessage`), `Results.tsx` |
| 3 | Models are smoother. Op-amp gain uses tanh slew limiting, and the output stage, the 78xx/LDO/LM317 pass element and the 555, comparator and opto outputs use smooth ramps. The op-amp's internal rail clamp stays piecewise on purpose: a rounded clamp let Newton settle on a false solution. Transformers now have winding resistance, and a bench runs every op-amp model, the transformer on mains and a loaded 7805 with no convergence warnings allowed. A transient that stops early is retried once with looser tolerances (0.18 s against 2 s for a smaller step on the stalled PSU), and the app says so. A failed retry keeps the first run's partial result. | `parts/library.ts`, `sim/runner.ts` (`simulateWithRetry`), `tests/convergence.test.ts` |
| 4 | New checks: diode/bridge reverse voltage against VRRM, regulator input maximum, regulator dropout headroom (only judged while the input is powered), transformer secondary current against its VA rating, mains with no fuse, and an explanation when an operating point puts AC through a transformer. Transformers are now specified as Vp / Vs / VA (defaults 230 V : 12 V, 10 VA). Turns ratio and Lp still work and override those, and the turns-ratio field accepts `12/220`. | `model/power.ts` (`stressesOf`, `stressOverload`), `model/netlist.ts`, `parts/library.ts` (`transformerModel`), `model/units.ts` |
| 5 | Nets are now named after an output pin (`U1.out`) rather than an input on the same net. There are expression traces such as `V(out)/V(in)` (complex for AC), `V(a)-V(b)` and `V(out)*I(R1)`, with abs, sqrt and db, one trace per sweep run. | `sim/runner.ts`, `results/expr.ts`, `Results.tsx` (`ExprBox`) |
| 6 | Measurements are taken between the cursors when both are placed. Bode plots floor at −200 dB and hide nets with no AC by default. Roll-off is measured 2–20× past the corner, and a stopband floor that rises again is reported. | `Results.tsx` (`MeasureStrip`), `results/data.ts`, `results/measurements.ts` |
| 7 | PCB export now sizes parts from the simulation. Resistors are picked by power with 2× margin (DIN0207 up to a 5 W power resistor; 0805 to 2512 for SMD), electrolytics by C × V can size, and ceramics get a voltage rating. Bridges map to DB104 (DIP-4) or KBL footprints, and the transformer placeholder gets a warning and its rating as the value. TO-220/TO-92/SOT-223/DIP-8 parts get a heatsink θ requirement. Two dual op-amps on the same supplies are packed into one package as units A and B. The BOM gains tolerance, voltage and power columns. | `model/kicad.ts`, `ui/KicadModal.tsx` |
| 8 | Sweeps can take up to three variables, and every combination runs (capped at 36 runs). A corner table shows each signal's lowest, highest and widest swing, with the run each came from. | `sim/sweep.ts` (`sweepCombos`), `ui/AnalysisPanel.tsx`, `Results.tsx` (`CornerTable`) |
| P2/P3 | Several selected parts can have a shared parameter edited at once. The file buttons show their names on screens 1280 px and wider. A wide part's name and value sit beside a lead that leaves its top or bottom (an op-amp's V+/V−), not on top of it, and the router knows about it. The Inspector adds readouts for transformer secondary V × I against its rated VA, and for regulator input range, ripple and lowest headroom. | `Inspector.tsx` (`SharedParams`, `RegulatorReadout`), `styles.css`, `editor/router.ts` (`labelAnchors`), `Canvas.tsx` |

Notes:
- **Op-amp feedback wire through the body.** A fresh route already goes around the body, so I couldn't reproduce it. It most likely came from how I drew that wire by hand.
- **Bipolar op-amp offset.** The Sallen-Key bench allows the offset that input bias current puts across R2. That offset is real behaviour, not a convergence fault.

## Session log

### Circuit 1 — GPIO LED driver (3.3 V logic → 2N3904 low-side switch → red LED, 150 Ω from 5 V)

Design intent: 3.3 V GPIO, R1 = 1 kΩ base resistor (Ib ≈ 2.5 mA, forced β ≈ 8 for hard saturation), LED at ~20 mA.
Result: Ic = 20.3 mA, Vce(sat) = 96 mV, Vf(LED) = 1.85 V. Matches hand calculation. Good.

What worked well
- The per-trace measurement row (min/max, p-p, RMS, frequency, duty, 10–90 % rise, overshoot) is exactly what I'd reach for on a scope. Rise time on the collector (35 µs) immediately shows the saturation storage delay of a 2N3904 with no speed-up cap — a real teaching point.
- "Play on schematic" with current dots and live node voltages is excellent for explaining a switching stage.

Findings
- **P1 · Inspector shows stale values during playback.** With playback paused at t = 2.45 ms the schematic labels R2 at 20.3 mA, but the Inspector for R2 says `Current 0 A · Power 0 W` (the t = 0 DC-op values). An engineer checking dissipation will trust the Inspector and get the wrong number. The Inspector should follow the playback time, or say which time it's showing.
- **P2 · Power rating check needs a time basis.** R2 has a 250 mW rating and "warns when it would overheat", but it's unclear whether that's checked against peak, average or RMS power in a transient. Show `P(avg)` and `P(peak)` in the Inspector for transient runs and say which one the warning uses (resistors care about average, pulse-rated parts about peak energy).
- **P2 · Trace names are pin-based** (`V(Q1.C)`, `V(R2.2)`, `V(D1.A)`). Engineers think in nets. Use the net name when one exists (and auto-name nets like `Q1_C`/`LED_K` when not), and offer a one-click "name this net" from the trace list.
- **P2 · Pause control is unclear.** Clicking *Pause* during playback didn't visibly change state (label stayed "Pause", time jumped). A single play/pause toggle with a clear icon state would help.
- **P2 · Transistor readout only describes t = 0.** (Correction after checking the code: the Inspector *does* have a region / Ic / Ib / forced-β readout, `src/ui/Inspector.tsx:214`.) But it's computed at the live operating point, and for a pulse-driven switch t = 0 is the *off* state, so it reports cut-off. The readout is most useful in the on-state: tie it to the playback time like the other Inspector values (same root cause as the P1 above).

### Circuit 2 — 2nd-order Sallen-Key low-pass, unity gain, TL072 on ±12 V

Design intent: Butterworth-ish LPF, R1 = R2 = 10 kΩ, C1 (feedback) = 22 nF, C2 = 10 nF → fc ≈ 1.07 kHz, Q ≈ 0.74.

Drawing it (≈ 5 min, 11 parts, 13 wires)
- Pin-to-pin drag wiring with auto-routing is fast and the junction dots appear correctly. Typing SPICE suffixes (`10k`, `22n`) just works. The sine source defaults to `AC 1`, so a Bode run needs no extra setup — nice.
- Live DC labels and supply current (1.4 mA, matches a TL072 channel) appeared the moment the last wire landed.

Findings
- **P1 · Non-converged DC operating point reported as "Done".** The Log shows `Dynamic gmin stepping failed → True gmin stepping failed → source stepping failed → Transient op started`. ngspice fell back to a pseudo-transient op, and the app still shows a green **Done** with only a small dot on the Log tab. The DC table it shows is physically impossible: `I(C1) = 24.7 nA`, `I(C2) = −26.3 nA` (no DC current can flow through a capacitor), and KCL doesn't close at the R1/R2 node (1.8 nA in R1 vs 26.5 nA in R2), so V(+) reads 284 µV where it should be a few µV. Any convergence warning must turn the status amber ("Converged with fallback — check results") and show the warning next to the results, not hide it in Log.
- **P1 · Root cause looks like the op-amp macromodel.** The generated `OC_OP_TL072` subckt uses `max()/min()` and ternary `? :` in B-sources (hard corners, discontinuous derivatives). That's the classic recipe for Newton failure. Use smooth limiting (`tanh`, or `limit()` with a soft knee) and give every behavioural node a DC path / small `gmin` resistor. Worth running every built-in op-amp in a standard test bench (follower, inverting ×10, comparator into rail) as a CI test that fails on any gmin/source-stepping warning.
- **P2 · TL072 is a dual op-amp but placed as one amplifier.** For a real board I need U1A/U1B (and U1C power unit or hidden power pins) sharing one package, so the BOM and PCB netlist show one 8-pin IC, not two. Same for LM358 and MCP6002.
- **P2 · Built-in models aren't vendor models.** For signal work I'd want the TI TL072 macromodel (noise, CMRR, output current limit, phase reversal). The "Import a SPICE model" path exists; shipping vendor-supplied models where the licence allows would make results trustworthy.
- **P3 · Wire routing over symbols and labels.** The − input → output feedback wire is drawn straight through the op-amp triangle, and the V+ supply wire runs through the `U1` reference label. A router cost for crossing a symbol body/label would fix both.
- **P3 · Multi-edit.** Setting R1 and R2 to the same value needed two separate edits. Multi-select + edit a shared field (value, footprint, tolerance) is standard in schematic tools.

AC (Bode) run on the same filter
- The −3 dB readout says **1.121 kHz**; theory for f0 = 1.073 kHz, Q = 0.742 gives 1.127 kHz. Accurate. The model also shows the real Sallen-Key high-frequency feedthrough (output bottoms out near −75 dB around 300 kHz and climbs back) — that's a genuine, often-missed effect and it's great that it shows up.
- **P2 · Bode autoscale is wrecked by −∞ dB traces.** By default every node is plotted, including the ±12 V rails, which have zero AC and show as `−∞ dB`. The magnitude axis became `0 dB / −∞ dB / −∞ dB` and the filter response was a flat line until I unticked the rails by hand. Don't plot nets with zero AC by default (or clip at e.g. −200 dB), and default to the nets that matter (sources, op-amp outputs, named nets).
- **P2 · "Slope" readout picks the wrong region.** For the output it reports `Slope 18.2 dB/dec` (positive!) because it measures the last decade, where feedthrough dominates. Report the roll-off in the decade after the −3 dB corner instead, and add: attenuation at a chosen frequency, peaking/Q, and gain/phase margin when a loop is detected.
- **P2 · No expression traces.** I want `V(out)/V(in)`, `V(a)−V(b)` (differential), `I(R1)*V(R1)` (power) and `20*log10(...)` on the plot. Right now only raw node voltages/branch currents are available. (The output is labelled `V(U1.−)` because the − input shares the output net — another reason for net names.)

### Circuit 3 — Linear 5 V / 0.5 A supply (230 V mains → transformer → bridge → 2200 µF → 7805 → 10 Ω load)

Design intent: 12 V RMS secondary (ratio 0.0545), ≈ 15 V peak on the reservoir cap, 7805 output 5 V at 500 mA.
Result after fixes: V(out) = 4.99 V, reservoir averages 14.1 V with ≈ 0.75 V ripple (from cursors). Correct for 2200 µF at 100 Hz and 0.5 A (ΔV ≈ I/(2fC) ≈ 2.3 V worst case with full-wave; the model's diode drop/ESR give a bit less).

Findings
- **P1 · Rating/overheat checks never see the transient.** At t = 200 ms of playback R1 carries 499 mA (**2.5 W in a 250 mW resistor**, 10× over) and the 7805 drops 8.9 V at 0.5 A (**≈ 4.5 W against the "~2 W (TO-220)" rating**). No warning appears anywhere. The Inspector shows `Power 51 µW of ~2 W` and `R1: 0 A / 0 W` — the t = 0 operating-point values. For a power supply, the steady-state of the transient *is* the design. Compute P(avg) over the last N cycles (or the cursor window) for every part and run the rating checks on that. This is the single most valuable fix for "professional" use: it's the mistake that burns real boards.
- **P1 · Default transformer is a 10 mH, 1:1 part.** Primary inductance 10 mH on 230 V / 50 Hz is ≈ 3 Ω of reactance — a real mains transformer has several henries. With the defaults the circuit pulls tens of amps of magnetising current and, with 311 V peak on a 1N4001 bridge and a 25 V capacitor, the run failed with `Timestep too small; trouble with d1n4001-instance dbr1_2`. Defaults should be a plausible part (e.g. 230 V → 12 V, a few H, VA rating), and the transformer should be specified the way it's bought: **primary V, secondary V, VA** — the app derives ratio and inductance.
- **P1 · Voltage-rating checks are missing where they matter most.** That first run put 311 V across a 25 V electrolytic and 1N4001s (50 V PIV) and the only feedback was a solver error. A pre-flight "electrical rules" pass should flag: capacitor voltage > rating, diode reverse voltage > VRRM, regulator Vin > max, Vin − Vout < dropout. The electrolytic already carries a 25 V rating, so the data is there.
- **P2 · Turns ratio field rejects `12/220`.** The field displayed `12/220` but the netlist kept the old value with no error shown. Either evaluate simple expressions (very common: `12/230`, `1/10`) or mark the field invalid in red. Silently ignoring input is worse than either.
- **P2 · Transient defaults stop early on a normal rectifier.** With max step 50 µs the run stopped at 1.93 ms ("the simulator could not find a solution past that point"). 5 µs worked (60 k points, 0.5 s). The warning banner here is clear and well placed — good. But a bridge + large cap is the most common power circuit there is; the app should auto-retry with a smaller step / `RSHUNT` / `ITL4` before giving up, and say what it changed.
- **P2 · Measurements need a window.** Peak-to-peak on the reservoir reads 15.1 V because it includes start-up from 0 V. Ripple is what I need. Cursors A/B give point values and Δ, but the min/max/avg/RMS row ignores them. Compute the stats between the cursors (or "last N periods" / "after settling"), the way a scope measures over the gated region.
- **P3 · Missing power-supply readouts.** Regulator headroom (Vin(min) − Vout vs dropout), ripple p-p, efficiency (Pout/Pin), transformer RMS current vs VA rating, and diode peak/avg current. These are the five numbers every PSU review asks for.

Root cause, confirmed in code: `overloads()` is only fed the live DC operating point — `src/results/Results.tsx:155` (`live ? overloads(circuit, liveOp)`) and `src/editor/Canvas.tsx:550` (`liveOn && !play ? overloads(...)`, i.e. switched **off** during playback). The Inspector's power figure uses the same live values. Feeding these from transient averages (and from the playback sample when playing) fixes the three "stale value" findings at once.

### PCB export (KiCad netlist) of circuit 3

What worked well
- The dialog is clear: footprint table, THT/SMD default, BOM CSV, and step-by-step KiCad import instructions.
- **The mains creepage/clearance warning is exactly right** and the kind of thing that sets a tool apart.

Findings
- **P1 · Footprints don't follow the part's value or rating.** C1 (2200 µF / 25 V) is given `CP_Radial_D5.0mm_P2.00mm` — a real 2200 µF 25 V can is 12.5–16 mm across, so the board would be wrong. R1 dissipates 2.5 W and gets a 0.25 W `R_Axial_DIN0207`. Choose the default footprint from value × voltage (capacitors) and from simulated power (resistors), or at least warn when the footprint class can't carry the simulated power.
- **P2 · Inconsistent "no standard footprint" warning.** BR1 is warned about (pin header placeholder) but T1 gets the same `PinHeader_1x04` placeholder silently. KiCad does ship bridge footprints (`Diode_THT:Diode_Bridge_*`, GBU/KBP families) — map BR1 to one by default.
- **P2 · Power parts need thermal follow-through.** U1 is `TO-220-3_Vertical` with no heatsink, while the transient says it dissipates ≈ 4.5 W. Ask "heatsink: none / clip-on / θsa = …" in the Inspector, compute Tj = Ta + P·(θjc + θcs + θsa), and carry the heatsink into the BOM/footprint.
- **P2 · Mains input without protection.** A mains-connected design with no fuse is flagged for creepage but not for the missing fuse (or MOV / earth on the transformer). A short "mains checklist" in the export would be valuable and cheap.
- **P3 · BOM values lack units.** R1 shows `10`, C1 `2200u 25V`. Use `10 Ω` / `10R` and `2200 µF 25 V` style values, and add tolerance, voltage and power columns to the BOM CSV.
- **P3 · Toolbar is icon-only.** I opened *Examples* when I wanted *PCB* — the two icons sit side by side with no labels at a 1180 px-wide window. Show labels when there's room, or at least distinct icons + tooltips on hover.

### Line-voltage corner sweep on circuit 3 (198 / 220 / 242 V RMS, ±10 %)

- It works and it's quick: 3 runs in ≈ 1 s. At low line the reservoir averages 12.4 V (trough ≈ 11.6 V from cursors), the 7805 still holds 4.994 V. Good — this is the real worst-case check for a linear supply, and the app made it a 30-second job.
- **P2 · One swept parameter only.** Real corner analysis is line × load × temperature (and tolerance). Allow 2–3 sweep variables (nested or full-factorial) with a results table: one row per corner, columns for the measurements I pick (V(out) min, ripple, P(U1)).
- **P2 · Sweep output is hard to read.** The trace list triples (`V(BR1.+) @ V1=198V`, …) and the measurement block stacks per run under a short plot. A compact "corner table" (rows = runs, columns = chosen measurements, worst value highlighted) would replace a lot of scrolling.
- **P2 · Live DC op on a mains transformer is singular.** The console logs `singular matrix: check node lt1_p#branch` repeatedly: a voltage source straight across an inductor is a short at DC. That's why the t = 0 schematic labels for circuit 3 are nonsense (`220V`, `1.71 A` through the secondary, `175 mV` on the reservoir). Add a tiny series resistance to the transformer windings (copper resistance is real anyway — make it a parameter) so the op solves cleanly.


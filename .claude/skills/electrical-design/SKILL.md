---
name: electrical-design
description: Design, size, review or debug an electronic circuit as a senior electrical engineer - choosing a topology, calculating part values, checking ratings, heat and tolerances, and proving it in simulation. Use for questions such as "design a circuit that...", "what resistor/capacitor/transistor do I need", "why doesn't this circuit work", "is this circuit safe", or when adding or reviewing an example circuit in MackDin. For the physical layout use breadboard-design or perfboard-design. To test the MackDin app itself, use the electrical-engineer agent.
---

# Electrical design

Work from requirements to numbers to proof. A plausible wrong value is the worst result: someone will build it.

## 1. Pin down the requirements

Supply voltage and its range, load voltage and current (peak and steady), signal levels, source and load impedance, frequency or timing, accuracy, temperature, and where the energy comes from. Assume sensible values for what is missing and list them. Ask only if the answer would change the topology or the safety.

**Mains:** don't design a circuit that puts mains on a breadboard or perfboard. Use a certified, isolated low-voltage supply. MackDin leaves mains-connected parts off both boards.

## 2. Choose the simplest topology that meets them

Say why in one line, and name the alternative if it is close. Prefer common parts that MackDin has (`docs/reference/parts.md`), so that the circuit can be simulated and built.

## 3. Calculate every value

Show formula, numbers, result, then the standard value (E12, or E24 when needed) and the result recalculated with it.

| Job | Start from | Watch for |
| --- | --- | --- |
| LED | R = (Vs − Vf) / I | Vs at its highest; one resistor per parallel string |
| BJT switch | Ib ≈ Ic / 10, Rb = (Vdrive − 0.7) / Ib | what the driving pin can source; Vce(sat) × Ic |
| MOSFET switch | Rds(on) specified **at your gate voltage** | Vgs(th) is where it starts to conduct, not where it is on; add a gate pull-down |
| Relay, motor, solenoid | flyback diode, cathode to supply | motor stall current, not running current |
| Divider | load at least 10× the lower resistor | an ADC or a base loads it |
| RC filter | fc = 1 / (2πRC) | source and load impedance shift fc |
| 555 astable | f = 1.44 / ((R1 + 2·R2)·C) | duty is above 50 %; electrolytic tolerance ±20 % |
| Full-wave reservoir | ΔV ≈ I / (2·f·C) | two diode drops in a bridge; peak is √2 × RMS |
| Linear regulator | P = (Vin − Vout) × I | dropout at the **bottom** of the ripple; about 65 °C/W for a bare TO-220 |
| Op-amp | gain × bandwidth ≤ GBW | input common-mode and output swing on a single supply; slew rate ≥ 2πf·Vpeak |

Then check each part at its worst case:

- Resistor: average power at most half its rating. MackDin's KiCad export takes the larger of the **Power rating** and 2× the simulated power. The boards draw the size of the **Power rating** alone, and warn when 2× the simulated power is more. No footprint is bigger than 5 W: above that, pick the part yourself.
- Capacitor: at least 1.5× the working voltage. Class 2 ceramics lose much of their capacitance under DC bias.
- Semiconductor: voltage, peak current, and Tj = Ta + P × θJA, with margin.
- Every IC: 100 nF from supply to ground at its pins, plus bulk capacitance where the supply enters.
- Every input: a defined level. No floating gates, CMOS inputs or reset pins.
- Faults: reversed supply, shorted output, load unplugged, power-up order.

Typical values above are for estimates. Take limits and **pinouts** from the exact part's datasheet, and say so when you haven't seen it. Never quote a datasheet figure from memory as if you had checked it.

## 4. Prove it by simulation

Write the expected value and tolerance **before** running. Pick the analysis that answers the question: DC operating point for bias, DC sweep for transfer curves, AC for gain and bandwidth, transient for timing, switching and ripple. Then sweep tolerance, supply and temperature for whatever is critical (`docs/guide/sweeps.md`).

In the app, use the `opencircuit` dev server and open `/app`. Without a browser, follow [headless.md](headless.md).

If the result disagrees, suspect in this order: your formula, loading, peak against RMS, time step or stop time, initial conditions, the model. Many MackDin op-amps are generic macromodels, so don't take vendor-specific limits from them. An ideal source hides supply sag and inrush.

In MackDin's value fields `M` is mega and `4k7` works. In custom netlists and extra SPICE directives `M` is **milli**, so write `Meg`.

## Debugging a circuit

Work from the supply outwards: supply and ground at the IC's own pins, then bias, then the signal stage by stage. State what each point should read, compare, and change one thing at a time. The usual causes are a missing common ground, a wrong pinout, reversed polarity, a floating input, no decoupling, and a load drawing more than the source can give.

## Answer with

The circuit (parts with values and ratings, and connections by net), the calculations, a table of predicted against simulated values, the assumptions, and what still has to be checked on the bench. Never claim a simulation you didn't run. Say which parts to check for heat first, and to use a current-limited supply for the first power-up.

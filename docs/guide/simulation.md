# How to simulate a circuit: live mode and analyses

MackDin works out the voltages and currents in your circuit in two ways. **Live simulation** updates the drawing as you edit, with steady values or [running in time](#watch-it-run). An **analysis** answers a specific question and draws a plot.

Before you start, the circuit needs a source, a [ground](editor.md#add-ground) and no loose pins.

## Live simulation

Live simulation is on by default. Switch it with **Live** in the Simulation panel, or `Shift L`.

While it is on:

- Voltages and currents appear on the wires.
- LEDs and lamps glow, and motors turn.
- Fuses, breakers and RCDs open when they should.
- A part over its limit gets a red outline and a warning. Heat limits assume no heatsink, 40 °C air and a junction of at most 125 °C. Transistors are also checked against the voltage and current limits in their datasheets. Generic models have no datasheet, so only their heat is checked. An op-amp IC is checked against its supply range and the range its inputs work in, such as 1.5 V below V+ for an LM358.

Under **Current flow**, choose how the dots move:

| Choice | Dots move |
| --- | --- |
| **Conventional** | From + to −, as in most textbooks |
| **Electrons** | From − to + |
| **Off** | Not shown |

### Live values are steady values

Unless you choose **Running**, live mode shows the circuit once everything has settled: the *DC operating point*. This has two effects that surprise people:

- **AC sources don't wave.** Live, sine and mains sources behave as DC at their RMS value, which is what a meter would read.
- **Nothing passes through a transformer.** Transformers only pass changing voltages, so everything after one reads about 0.

To see waves, choose [**Running**](#watch-it-run), or run a **Transient** analysis. A badge at the top of the board reminds you when the drawing and the plot show different things.

### Watch it run

Under **Live values**, choose **Running** (or press `Shift S`). Time starts to pass: capacitors charge, a blinker blinks, motors speed up and mains sources wave. The **Scope** tab at the bottom draws the signals as they happen.

You can keep working while it runs. Flip a switch, move a slider or change a part, and the circuit goes on from where it was: capacitors keep their charge, and new parts start empty. If the circuit is incomplete for a moment, it waits.

The controls are at the top left of the board:

| Control | What it does |
| --- | --- |
| **❚❚** / **▶** | Pauses, and goes on (`Shift P`). You can edit while it is paused |
| **⟲** | Starts again from time 0 |
| The speed list | How much circuit time passes each second. It starts at a speed that suits the sources in the circuit |
| **Steady** | Goes back to steady values |

In the **Scope** tab:

- Choose the signals to show. Voltage probes come first.
- Choose how much time fits on the screen.
- **Hold** pauses, so that you can look closely.

Good to know:

- Changes too fast to see are averaged on the board: a dimmed LED looks dim, and numbers settle on their average. The scope shows the real wave.
- Meters, warnings and part limits go by the last stretch of time, as after a transient run.
- A fuse or breaker opens when it has heated up enough, not at once.
- A circuit that takes long to work out runs slower, and the controls say how fast. It is never less accurate for it.
- **Run simulation** pauses the scope and shows the analysis you chose.
- Custom netlists and lessons use steady values.

## Run an analysis

1. Choose an analysis in the **Simulation** panel.
2. Fill in its settings.
3. Press `Ctrl Enter`, or choose **Run simulation**.

The bottom panel shows the [results](results.md).

| Analysis | Question it answers | Example |
| --- | --- | --- |
| **DC op** | What is every voltage and current at rest? | Is this transistor biased correctly? |
| **DC sweep** | What happens as I raise a source? | At what input voltage does this gate switch? |
| **AC** | How does it treat each frequency? | Where does this filter cut off? |
| **Noise** | How quiet is it? | Can this amplifier see a 10 µV signal? |
| **Transient** | What happens over time? | How big is the ripple on this supply? |

### DC op

No settings. The result is a table of voltages and currents.

### DC sweep

| Setting | Meaning |
| --- | --- |
| **Source to sweep** | The source to vary |
| **Start**, **Stop**, **Step** | The range, and the distance between points |

MackDin suggests a range that suits the source.

### AC

| Setting | Meaning |
| --- | --- |
| **Sweep** | How points are spread. **Decade** suits most circuits |
| **Points / decade** | More points give a smoother curve |
| **Start**, **Stop** | The frequency range |

At least one source needs an **AC magnitude**. Sine sources have it set to 1, so the output reads directly as gain.

AC analysis assumes small signals. It won't show clipping or an op-amp that is too slow for a large swing. If an op-amp's output is stuck at a supply rail, the response means nothing: with **Live** on, a warning names the op-amp.

### Noise

Noise shows how much an output wanders with no signal on it, and which parts are to blame. It uses the AC analysis's frequency range.

1. Choose **Noise**.
2. Under **Output**, pick the net to look at. A voltage probe there gives it a name.
3. Leave **Measured from** on *Ground*. For a differential output, pick the other output here: noise that both share then cancels, as it does in the circuit.
4. Under **Input source**, pick the source that stands for your sensor or signal.
5. Choose **Run simulation**. [Reading a noise run](results.md#read-a-noise-run) explains the numbers.

Resistors, diodes and transistors add the noise physics gives them. Op-amp ICs add their datasheet's voltage noise, its rise at low frequencies, and the noise current of their inputs. The rise is approximate, and the LM741 has none, because its datasheet gives no figure.

Ideal op-amps, comparators, regulators and the 555 add no noise here, though real ones do. The results name them.

These choices are saved with the circuit.

### Transient

| Setting | Meaning | How to choose |
| --- | --- | --- |
| **Stop time** | How long to simulate | A few cycles of your slowest signal |
| **Max step** | Largest gap between points | 1/100 of your fastest cycle, or less |
| **Start saving at** | Skips the beginning of the plot | `0` to see everything |

**Example.** For a 50 Hz supply, one cycle is 20 ms. Use a stop time of `100m` (five cycles) and a max step of `50u`.

**Oscillators.** A run starts where the circuit is at rest. An oscillator or a flip-flop can be exactly balanced there, and with no noise to upset it, it would stay so for ever. When a run finds a circuit like that, MackDin runs it again with a short push at the start, and a note names the parts. A circuit that is really at rest isn't changed.

### Temperature

**Temperature** in the Simulation panel applies to the whole circuit, in live mode too. It's 27 °C unless you change it. A diode drops about 2 mV less for each degree, for example, and a transistor's bias moves with it. To compare hot and cold in one plot, [sweep the temperature](sweeps.md#sweep-the-temperature).

### Is the feedback loop stable?

1. Put a **Loop gain probe** (in *Probes & wiring*) in series with the feedback path: for an op-amp, between its output and the feedback network. In every other analysis it's a plain wire.
2. Choose **AC**. No source needs an AC magnitude for this.
3. Read **Phase margin** and **Gain margin** under the plot.

| Phase margin | What you'll see |
| --- | --- |
| 60° or more | Settles quickly |
| 30° to 45° | Rings after each step |
| Near 0° | Hardly settles, or oscillates |

The example **Op-amp stability: driving a capacitor** shows how a small resistor brings the margin back.

### Fuses, breakers and relays over time

- **Fuses** heat up during a transient run. The bigger the overload, the sooner they blow, and a slow-blow type takes longer. A line above the results says when: *F1 blew 148 ms into this run*. The fuse on the drawing stays intact, and each run starts with a cold one.
- **Breakers and RCDs** trip in transient runs too.
- **Relay coils** have inductance. Switch one off with a transistor and no diode, and you'll see the voltage spike that would destroy the transistor. MackDin warns you when the diode is missing.

## Status messages

The status is at the right of the bottom panel.

| Status | What it means | What to do |
| --- | --- | --- |
| **Ready** | Nothing has run yet | Press `Ctrl Enter` |
| **Loading engine…** | The simulator is downloading | Wait. This is slow only the first time |
| **Simulating…** | A run is in progress | Wait |
| **Done** | The run finished | Read the results |
| **Out of date** | The circuit changed since the run | Click it to run again |
| **Done · check convergence** | The simulator struggled and the values may be wrong | Click it, then see [Troubleshooting](troubleshooting.md#the-results-look-wrong) |
| **Stopped early** | The run gave up part of the way | The plot shows what it reached. See [Troubleshooting](troubleshooting.md#the-results-look-wrong) |
| **Error** | Nothing was simulated | Click the **Log** tab for the reason |

## Extra SPICE directives

This is for people who know SPICE, the language simulators use. Open **Extra SPICE directives** in the Simulation panel to add lines such as:

| Line | Effect |
| --- | --- |
| `.param R=1k` | Defines a value you can use as `{R}` in any part |
| `.ic v(out)=0` | Sets a starting voltage |
| `.options reltol=1e-4` | Asks for more precision |
| `.model MyNPN NPN(Bf=200)` | Defines a diode or transistor you can then [choose under **Model**](components.md#use-a-model-line) |

They are saved with the circuit. Lines that run scripts or read files are refused, because circuits can come from other people.

## Limitations

- A run is stopped after 30 seconds.
- If an analysis takes longer than 1.5 seconds, live mode updates only the drawing. Choose **Run simulation** to refresh the plot.
- A fuse's blow time is typical for its type, not taken from a datasheet curve.
- Regulator models don't show the oscillation that a missing output capacitor causes on a real board.

## Related

- [Reading results](results.md)
- [Sweeping values](sweeps.md)
- [Writing a netlist](netlist.md)

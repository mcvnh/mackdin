# Parts reference

<!-- Generated from the code by tests/docs.test.ts. Don't edit: run `pnpm test tests/docs.test.ts -u` instead. -->

All 128 built-in parts, by the group they are in. In the app, **i** next to a part opens the same details and the SPICE it generates, at `/app#/parts/<type>`.

**Type** is the part's name in [circuit files](file-format.md). **Key** is a parameter's name there. Values are written as described in [Values and expressions](values.md).

- [Passive](#passive): 19
- [Switches](#switches): 13
- [Sources](#sources): 12
- [Sensors](#sensors): 12
- [Semiconductors](#semiconductors): 17
- [Amplifiers](#amplifiers): 4
- [Controlled sources](#controlled-sources): 5
- [ICs](#ics): 11
- [Logic](#logic): 25
- [Probes & wiring](#probes--wiring): 10

## Passive

### Resistor

Ideal linear resistor. Voltage across it equals current times resistance (Ohm's law).

**Type** `resistor` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Resistance | `R` | `1k` | Ω |  |
| Power rating | `prated` | `250m` | W | warns when it would overheat |

### Capacitor

Ideal capacitor, with a series resistance if you set one. A transient run starts with it charged to the initial voltage, if you set one; otherwise it starts as the circuit would have charged it.

**Type** `capacitor` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Capacitance | `C` | `1u` | F |  |
| Initial voltage | `ic` |  | V | Leave empty for none |
| Series resistance (ESR) | `esr` |  | Ω | Leave empty for none. A ceramic one has about 10 mΩ |

### Electrolytic capacitor

Polarized capacitor for large values (smoothing, decoupling, timing). The + lead must stay positive: live simulation warns when it is reverse biased by more than a volt, or charged past its voltage rating. Includes its equivalent series resistance (ESR).

**Type** `electrolytic` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Capacitance | `C` | `100u` | F |  |
| Voltage rating | `vrated` | `25` | V | warns above this |
| ESR | `esr` | `0.1` | Ω |  |
| Initial voltage | `ic` |  | V | Leave empty for none |

### Inductor

Ideal inductor with optional series resistance.

**Type** `inductor` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Inductance | `L` | `1m` | H |  |
| Series resistance | `rser` |  | Ω |  |
| Current rating | `irated` |  | A | RMS current it is rated for. Leave empty to skip the check. |
| Saturation current | `isat` |  | A | Peak current its core can take before it loses inductance. Leave empty to skip the check. |

### Potentiometer

Three-terminal variable resistor. Drag the wiper slider in the properties panel while live simulation is on to see the circuit respond.

**Type** `potentiometer` · **Pins** `A`, `B`, `W`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Total resistance | `R` | `10k` | Ω |  |
| Wiper position | `pos` | `50` | % | Slider, 0 to 100 |

### Transformer

A transformer specified the way it's bought: primary and secondary RMS voltage and a VA rating (230 V → 12 V, 10 VA by default). Its magnetising inductance and winding resistance follow from those, so the secondary sags under load like a real one. Set the turns ratio Ns/Np or the primary inductance only to override them. Dots mark the in-phase ends.

**Type** `transformer` · **Pins** `P1`, `P2`, `S1`, `S2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Primary voltage (RMS) | `Vp` | `230` | V |  |
| Secondary voltage (RMS) | `Vs` | `12` | V |  |
| Rating | `VA` | `10` | VA | warns when the secondary current is over it |
| Turns ratio Ns/Np | `n` |  |  | empty: Vs/Vp. Accepts 12/230 |
| Primary inductance | `Lp` |  | H | empty: from the rating |
| Primary winding resistance | `Rw` |  | Ω | empty: about 10 % drop at full load |
| Coupling | `k` | `0.999` |  |  |

### Transformer with centre tap

A transformer with a tap in the middle of its secondary, sold as "12-0-12". The ends S1 and S2 swing opposite ways about CT, each by the voltage you set. With CT on ground, two diodes make a full-wave rectifier, and a bridge with two capacitors makes a supply of plus and minus. The VA rating is for both halves together. The dots mark the ends that are in phase.

**Type** `transformer_ct` · **Pins** `P1`, `P2`, `S1`, `CT`, `S2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Primary voltage (RMS) | `Vp` | `230` | V |  |
| Each half of the secondary (RMS) | `Vs` | `12` | V | 12 for a 12-0-12 V transformer |
| Rating | `VA` | `10` | VA | both halves together |
| Turns ratio, one half to the primary | `n` |  |  | empty: Vs/Vp. Accepts 12/230 |
| Primary inductance | `Lp` |  | H | empty: from the rating |
| Primary winding resistance | `Rw` |  | Ω | empty: about 10 % drop at full load |
| Coupling | `k` | `0.999` |  |  |

### Transmission line

A cable without losses, such as a coax, or a long track on a board. A signal comes out at the other end after the delay. While it travels, the source sees only the line's own impedance Z0. If the load at the far end isn't equal to Z0, part of the signal comes back as a reflection: all of it from an open end, and all of it upside down from a short. A+ and B+ are the two ends of the core, A− and B− those of the screen. For a DC operating point it is a plain connection from A+ to B+. In a transient run, use a max step of a tenth of the delay or less.

**Type** `tline` · **Pins** `A+`, `A−`, `B+`, `B−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Impedance (Z0) | `Z0` | `50` | Ω | coax: 50 or 75. Twisted pair: about 100 |
| Delay | `Td` | `50n` | s | about 5 ns for each metre of coax |

### Quartz crystal

Quartz resonator, as its standard equivalent circuit: a series motional R, L and C (resonant at the set frequency, with a very high Q) in parallel with the holder capacitance C0. An AC sweep across the frequency shows its sharp series and parallel resonances. Oscillators built with it take many cycles to start, so transient runs need patience.

**Type** `crystal` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Frequency | `freq` | `1Meg` | Hz |  |
| Series resistance (ESR) | `rm` | `50` | Ω |  |
| Motional capacitance | `cm` | `10f` | F |  |
| Holder capacitance C0 | `c0` | `4p` | F |  |

### Lamp

Incandescent lamp, modelled as its hot resistance R = V²/P from the rated voltage and power. In live simulation it glows in proportion to the power it dissipates (full brightness at rated power).

**Type** `lamp` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Rated voltage | `V` | `12` | V |  |
| Rated power | `P` | `5` | W |  |

### Fuse

Overcurrent protection. In live simulation the fuse blows (opens) when the steady current exceeds its rating. In a transient run it heats up with the square of the current and blows when it gets too hot, sooner the bigger the overload: at ten times its rating a fast fuse takes about 5 ms and a slow one 0.1 s, so a slow fuse survives a motor's or a supply's start-up surge. A transient run always starts with a cold fuse and leaves the one on the schematic intact. Double-click a blown fuse, or use Replace fuse in the properties panel, to put a new one in.

**Type** `fuse` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Current rating | `rating` | `1` | A |  |
| Resistance | `r` | `10m` | Ω |  |
| Type | `speed` | `fast` |  | One of `fast` (Fast (F)), `slow` (Slow-blow (T)) |
| State | `state` | `intact` |  | One of `intact` (Intact), `blown` (Blown) |

### Varistor (MOV)

Surge protection: next to nothing flows below its varistor voltage, and far more the higher the voltage goes above it, whichever way round. Put it across what it protects, after the fuse. The two voltages and the current come from its datasheet, and the values it starts with are typical of a 14 mm disc for 230 V mains (275 V AC). A transient run shows the energy it takes in and warns when that is more than one surge may bring. The model doesn't age or fail: a real one wears a little with every surge, and burns if the supply stays above its rated voltage.

**Type** `varistor` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Varistor voltage (1 mA) | `vn` | `430` | V |  |
| Clamping voltage | `vc` | `710` | V |  |
| Clamping voltage is at | `ic` | `50` | A |  |
| Energy, one surge | `energy` | `71` | J |  |
| Average power | `prated` | `600m` | W |  |
| Capacitance | `c` | `400p` | F |  |

### DC motor

Brushed DC motor with an electrical and a mechanical side. Electrically it is the armature resistance and inductance in series with a back-EMF of Ke × ω. Mechanically the torque Kt × I (Kt = Ke) spins up the rotor inertia against friction and the load torque. In live simulation it spins and shows its steady speed; a transient run shows the start-up current surge. Defaults are a small 12 V motor: about 6,000 rpm and 0.1 A with no load, and 6 A at stall.

**Type** `motor` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Armature resistance | `ra` | `2` | Ω |  |
| Armature inductance | `la` | `1m` | H |  |
| Back-EMF constant Ke | `ke` | `19m` | V·s/rad | Also the torque constant Kt in N·m/A. Ke ≈ rated V ÷ no-load speed in rad/s. |
| Rotor inertia | `j` | `10u` | kg·m² |  |
| Friction | `b` | `3u` | N·m·s |  |
| Load torque | `tl` | `0` | N·m |  |
| Transient start | `rest` | `yes` |  | One of `yes` (From rest), `no` (Already running) |

### Servo motor (SG90)

A small hobby servo. Send its signal wire a pulse about 50 times a second: the length of the pulse is the angle, 0.5 ms for 0° up to 2.5 ms for 180°. From an ESP32 board that is PWM(Pin(18), freq=50) with duty_ns(500000) to duty_ns(2500000). It turns at a limited speed, slower with a lower supply or a load, and stops where it is when the pulses stop. Power it from 5 V, never from the board's 3V3 pin: it takes about 0.2 A while it moves and 0.65 A when something blocks it. The horn turns in Running mode and in transient runs. In Steady mode there are no pulses, so it rests at its start angle.

**Type** `servo` · **Pins** `GND`, `V+`, `SIG`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Start angle | `start` | `90` | ° | where the horn stands before the first pulse |
| Pulse for 0° | `pmin` | `500u` | s |  |
| Pulse for 180° | `pmax` | `2.5m` | s |  |
| Time for 60° | `speed` | `0.1` | s | at 4.8 V with no load, as data sheets give it |
| Stall torque | `stall` | `0.18` | N·m | at 4.8 V. 1 kg·cm is 0.098 N·m |
| Load torque | `load` | `0` | N·m | against its movement. At the stall torque it no longer turns |

### Stepper motor with driver (28BYJ-48)

A small geared stepper motor on its ULN2003 driver board. Turn on IN1 to IN4 one after the other, and the shaft moves on by a step each time: 2048 steps are one turn. The opposite order turns it back. With two inputs on at a time it is stronger, and with one and two in turn it makes half steps, 4096 to a turn. Wait at least 2 ms after each step: quicker than that it can't follow, and stands still or loses steps. Power it from 5 V: each coil that is on takes about 85 mA, also while it stands still. The inputs take the 3.3 V of an ESP32 board's pins. The shaft turns in Running mode and in transient runs.

**Type** `stepper` · **Pins** `IN1`, `IN2`, `IN3`, `IN4`, `5V`, `GND`

### Appliance (AC load)

A mains appliance by its rating: power, voltage and power factor. A heater, kettle or toaster is resistive (power factor 1). A motor appliance such as a fridge or a fan is inductive: its current lags the voltage, so it draws more current than its watts suggest (I = P ÷ (V × power factor)). A transient run models it as a resistance and inductance in series, so the lag shows on the plot; live simulation uses the resistance that draws the same RMS current.

**Type** `appliance` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Rated power | `P` | `1k` | W |  |
| Rated voltage (RMS) | `V` | `220` | V |  |
| Power factor | `pf` | `1` |  | 1 for heaters and lamps; about 0.7–0.85 for motors |
| Mains frequency | `freq` | `50` | Hz |  |

### Wiper motor (2-speed, self-parking)

A car's windscreen wiper motor: a geared DC motor with LOW and HIGH speed brushes (the common brush goes to ground) and a cam-operated park switch. The cam connects PARK to B+ while the blades are anywhere on the screen and to ground when they reach the rest position. Wired the usual way (the switch's OFF position feeds the motor from PARK), switching off mid-sweep keeps the motor running until the blades park, then shorts the armature so it stops at once. Shaft rotation and parking show in transient runs; live runs treat the blades as parked. Wipes per minute show on the canvas.

**Type** `wiper_motor` · **Pins** `LO`, `HI`, `PARK`, `B+`, `GND`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Armature resistance | `ra` | `0.8` | Ω |  |
| Back-EMF constant Ke | `ke` | `35m` | V·s/rad | low-speed brush; Ke ≈ rated V ÷ no-load speed |
| High-speed ratio | `hi` | `1.4` |  | the high brush sees Ke ÷ this, so it runs about this much faster |
| Gear ratio | `gear` | `60` |  | motor turns per wipe cycle |
| Inertia (motor + linkage) | `j` | `200u` | kg·m² |  |
| Friction | `b` | `20u` | N·m·s |  |
| Blade drag torque | `tl` | `80m` | N·m | wet glass; more for a dry or icy screen |
| Park zone | `zone` | `50` | ° | how far the cam holds PARK at ground, in output-shaft degrees |

### Buzzer (active)

Active buzzer: it has its own oscillator, so it beeps whenever it gets enough DC voltage. Electrically it is a load drawing its rated current at its rated voltage. In live simulation it shows sound waves when it gets at least half its rated current, and can play a tone (turn Sound on in the properties panel).

**Type** `buzzer` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Rated voltage | `vrated` | `5` | V |  |
| Rated current | `irated` | `25m` | A |  |
| Tone | `freq` | `2.3k` | Hz |  |
| Sound in live mode | `sound` | `off` |  | One of `off` (Off), `on` (On) |

### Loudspeaker

A loudspeaker as an amplifier sees it: its voice coil's resistance and inductance in series (an 8 Ω speaker is about 6.5 Ω plus a fraction of a millihenry). It makes no sound by itself here; drive it with an AC signal and look at the power it takes. Live simulation warns when it takes more than its power rating.

**Type** `speaker` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Coil resistance | `rdc` | `6.5` | Ω |  |
| Coil inductance | `lvc` | `0.3m` | H |  |
| Power rating | `prated` | `1` | W | warns above this |

## Switches

### Switch (SPST)

Single-pole single-throw switch, modelled as a very small or very large resistance. Double-click it on the canvas to toggle.

**Type** `switch` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| State | `state` | `open` |  | One of `open` (Open), `closed` (Closed) |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Switch (SPDT)

Single-pole double-throw (changeover) switch: the common pin connects to A or to B. Double-click it on the canvas to flip it.

**Type** `spdt` · **Pins** `COM`, `A`, `B`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Position | `pos` | `A` |  | One of `A` (COM–A), `B` (COM–B) |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Circuit breaker (MCB)

A miniature circuit breaker: a switch that opens itself when too much current flows, and can be reset. Its thermal trip lets a short surge through but trips on a lasting overload: above 1.13 × its rating, sooner the bigger the overload (about 20 s at twice the rating). Its magnetic trip opens at once on a short circuit: at 5, 10 or 20 × the rating for curves B, C and D. In live simulation it trips when the steady current is over 1.13 × its rating; a transient run models both trips over time. Double-click it to switch it off and on, or to reset it once tripped.

**Type** `breaker` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Rated current | `rating` | `16` | A |  |
| Trip curve | `curve` | `B` |  | One of `B` (B (instant at 5 × rating)), `C` (C (instant at 10 × rating)), `D` (D (instant at 20 × rating)) |
| State | `state` | `on` |  | One of `on` (On), `off` (Off), `tripped` (Tripped) |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Residual-current device (RCD)

Switches both live and neutral, and trips when the current going out on live does not all come back on neutral: the difference is leaking to earth, perhaps through a person. A 30 mA RCD trips within about 40 ms, long before a shock through the body can stop the heart, and works even where an overcurrent breaker never would (220 mA through a person is nothing to a 16 A breaker). Its part current is that residual current. In live simulation it trips when the steady residual current is over its rating; a transient run models its quick trip. Double-click it to switch it off and on, or to reset it.

**Type** `rcd` · **Pins** `L in`, `N in`, `L out`, `N out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Rated residual current IΔn | `idn` | `30m` | A |  |
| State | `state` | `on` |  | One of `on` (On), `off` (Off), `tripped` (Tripped) |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Push button (NO)

Momentary push button, normally open: it conducts only while pressed. Press and hold it on the canvas to close it; it springs back when you let go.

**Type** `button_no` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| State | `pressed` | `no` |  | One of `no` (Released), `yes` (Pressed (held)) |
| Transient: press for | `hold` | `0` | s | pressed from the start of a transient run for this long, then released (0: off) |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Push button (NC)

Momentary push button, normally closed: it conducts until pressed. Press and hold it on the canvas to open it; it springs back when you let go.

**Type** `button_nc` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| State | `pressed` | `no` |  | One of `no` (Released), `yes` (Pressed (held)) |
| Transient: press for | `hold` | `0` | s | pressed from the start of a transient run for this long, then released (0: off) |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Keypad (4 × 4)

Sixteen keys on eight wires. Each key joins one row to one column while it is held, so a program finds it by scanning: it pulls one row low at a time and looks which column follows. Give the columns a pull-up, from the board with Pin.PULL_UP or with resistors. Press and hold a key on the canvas, or in the Actions panel. One key at a time can be held.

**Type** `keypad` · **Pins** `R1`, `R2`, `R3`, `R4`, `C1`, `C2`, `C3`, `C4`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Key held | `key` |  |  | One of  (None), `1`, `2`, `3`, `A`, `4`, `5`, `6`, `B`, `7`, `8`, `9`, `C`, `*`, `0`, `#`, `D` |

### Rotary encoder (KY-040)

A knob that turns without an end, in clicks. At each click CLK and DT go low and high again, one just before the other. Clockwise, CLK goes first, and the other way DT does. So when CLK falls, DT still high means clockwise. Connect + to 3V3, as it feeds the pull-ups of CLK and DT. Pressing the knob connects SW to GND, and SW has no pull-up on the module: use Pin.PULL_UP. Turn it with its slider, and hold it on the canvas to press it. It turns in Running mode and in transient runs. Real contacts bounce for a few milliseconds, and these don't.

**Type** `encoder` · **Pins** `CLK`, `DT`, `SW`, `+`, `GND`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Position | `pos` | `0` | clicks | Slider, -50 to 50. clockwise is up. 20 clicks are a turn |
| Knob | `pressed` | `no` |  | One of `no` (Released), `yes` (Pressed (held)) |

### Joystick (KY-023)

A thumb stick: two 10 kΩ potentiometers, one for each direction, and a button under it. VRX and VRY give half the supply in the middle, less to the left and up, more to the right and down. Connect the pin marked +5V to 3V3 with an ESP32, whose inputs take 3.3 V at most. Pressing the stick connects SW to GND, and the module has no pull-up there: use Pin.PULL_UP. Move it with its sliders, and hold it on the canvas to press it. A real one is a few per cent off in the middle, so leave a dead zone in your program.

**Type** `joystick` · **Pins** `GND`, `+5V`, `VRX`, `VRY`, `SW`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Left to right | `x` | `0` | % | Slider, -100 to 100 |
| Up to down | `y` | `0` | % | Slider, -100 to 100 |
| Stick | `pressed` | `no` |  | One of `no` (Released), `yes` (Pressed (held)) |

### Relay (SPDT)

Electromechanical relay with one changeover contact. The coil has resistance and inductance; when its current (either polarity) reaches what the pull-in voltage drives through it, COM switches from NC to NO. Switch the coil off with a transistor and its inductance throws a spike of hundreds of volts, so put a flyback diode across it. In live simulation the contact on the symbol moves. In a transient run it releases at 90 % of that current. Contact bounce is not modelled.

**Type** `relay` · **Pins** `A1`, `A2`, `NO`, `NC`, `COM`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Coil resistance | `rcoil` | `100` | Ω |  |
| Coil inductance | `lcoil` | `100m` | H | 0 for a coil without inductance |
| Pull-in voltage | `vpull` | `3.75` | V |  |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Relay (SPST)

4-pin relay with one normally open contact, like an automotive or module relay (coil 85/86, contact 30/87). The coil has resistance and inductance; when its current (either polarity) reaches what the pull-in voltage drives through it, COM connects to NO, otherwise the contact is open. Switch the coil off with a transistor and its inductance throws a spike of hundreds of volts, so put a flyback diode across it. In live simulation the contact on the symbol moves. In a transient run it releases at 90 % of that current. Contact bounce is not modelled.

**Type** `relay_spst` · **Pins** `A1`, `A2`, `NO`, `COM`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Coil resistance | `rcoil` | `100` | Ω |  |
| Coil inductance | `lcoil` | `100m` | H | 0 for a coil without inductance |
| Pull-in voltage | `vpull` | `3.75` | V |  |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Voltage-controlled switch

An ideal electronic switch (SPICE S element): pins 1 and 2 connect (on resistance) while the control voltage V(ctl+) − V(ctl−) is above the threshold, and are open (off resistance) below it. Set a hysteresis to make it snap: it then turns on above threshold + hysteresis and off below threshold − hysteresis. The control pins draw no current.

**Type** `vswitch` · **Pins** `1`, `2`, `ctl+`, `ctl−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Threshold | `vt` | `2.5` | V |  |
| Hysteresis | `vh` | `0` | V |  |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

### Rotary switch (2-pole, 4-way)

Selector with two poles that turn together, like a car's wiper stalk or a fan-speed knob. In each position, COM A connects to one of A1–A4 and COM B to the matching B1–B4. Name the positions (e.g. OFF,INT,LO,HI) and double-click it on the canvas to step to the next one. Unused positions can be left unconnected.

**Type** `rotary` · **Pins** `COM A`, `A1`, `A2`, `A3`, `A4`, `COM B`, `B1`, `B2`, `B3`, `B4`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Position | `pos` | `1` |  | One of `1`, `2`, `3`, `4` |
| Position names | `names` | `1,2,3,4` |  | comma-separated, e.g. OFF,INT,LO,HI |
| On resistance | `ron` | `10m` | Ω |  |
| Off resistance | `roff` | `1G` | Ω |  |

## Sources

### DC voltage source

Constant voltage source. Set an AC magnitude to use it as the stimulus for AC (frequency response) analysis.

**Type** `vdc` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Voltage | `V` | `5` | V |  |
| AC magnitude | `ac` |  | V | For AC analysis, e.g. 1 |
| Series resistance | `rser` |  | Ω | Leave empty for none. A signal generator has 50 Ω |

### Battery

A battery: its open-circuit voltage behind an internal resistance, so its terminal voltage sags under load. Pick a common type, or Custom to set the voltage and internal resistance yourself.

**Type** `battery` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Type | `type` | `pp3` |  | One of `aa` (AA alkaline (1.5 V, 0.15 Ω)), `aaa` (AAA alkaline (1.5 V, 0.3 Ω)), `pp3` (9 V PP3 (9 V, 1.5 Ω)), `liion` (Li-ion cell (3.7 V, 50 mΩ)), `cr2032` (CR2032 coin cell (3 V, 15 Ω)), `lead12` (12 V lead-acid (12.6 V, 10 mΩ)), `custom` (Custom) |
| Voltage (custom) | `V` | `9` | V | Used when Type is Custom |
| Internal resistance (custom) | `rint` | `1` | Ω | Used when Type is Custom |

### Sine voltage source

Sinusoidal voltage: offset + amplitude·sin(2π·f·t + phase). Also carries an AC magnitude (default 1 V) for frequency-response analysis.

**Type** `vsin` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| DC offset | `offset` | `0` | V |  |
| Amplitude | `amp` | `1` | V |  |
| Frequency | `freq` | `1k` | Hz |  |
| Phase | `phase` | `0` | ° |  |
| Delay | `delay` | `0` | s |  |
| AC magnitude | `ac` | `1` | V |  |
| Series resistance | `rser` |  | Ω | Leave empty for none. A signal generator has 50 Ω |

### Mains supply (AC)

The household supply between live (L) and neutral (N). A transient run gives the real sine wave (peak = √2 × RMS, so 311 V for 220 V). Live simulation and DC analysis use its RMS value as a steady voltage instead: for lamps, heaters and other resistive loads that gives the same power and the RMS currents a meter would read, so lamps glow and fuses blow as they would on the mains.

**Type** `mains` · **Pins** `L`, `N`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Voltage (RMS) | `V` | `220` | V |  |
| Frequency | `freq` | `50` | Hz |  |

### Pulse voltage source

Periodic pulse / square wave between two levels, with rise and fall times. Use a long period for a single step.

**Type** `vpulse` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Initial value | `v1` | `0` | V |  |
| Pulsed value | `v2` | `5` | V |  |
| Delay | `delay` | `0` | s |  |
| Rise time | `rise` | `1u` | s |  |
| Fall time | `fall` | `1u` | s |  |
| Pulse width | `width` | `0.5m` | s |  |
| Period | `period` | `1m` | s |  |
| AC magnitude | `ac` |  | V |  |
| Series resistance | `rser` |  | Ω | Leave empty for none. A signal generator has 50 Ω |

### Piecewise-linear source

Voltage defined by time/value pairs, linearly interpolated: "0 0 1m 5 2m 0".

**Type** `vpwl` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Time / value pairs | `points` | `0 0 1m 5 2m 5 3m 0` |  |  |
| AC magnitude | `ac` |  | V |  |
| Series resistance | `rser` |  | Ω | Leave empty for none. A signal generator has 50 Ω |

### Exponential voltage source

Starts at the initial value, then after the rise delay heads for the pulsed value along an exponential with the rise time constant; after the fall delay it heads back with the fall time constant (SPICE EXP). Good for RC-like stimuli and lightning-style surges.

**Type** `vexp` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Initial value | `v1` | `0` | V |  |
| Pulsed value | `v2` | `5` | V |  |
| Rise delay | `td1` | `0` | s |  |
| Rise time constant | `tau1` | `0.1m` | s |  |
| Fall delay | `td2` | `1m` | s |  |
| Fall time constant | `tau2` | `0.2m` | s |  |
| AC magnitude | `ac` |  | V |  |
| Series resistance | `rser` |  | Ω | Leave empty for none. A signal generator has 50 Ω |

### DC current source

Constant current source. Current flows out of the terminal the arrow points to.

**Type** `idc` · **Pins** `out`, `in`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Current | `I` | `1m` | A |  |
| AC magnitude | `ac` |  | A |  |

### Sine current source

Sinusoidal current source. Current flows out of the terminal the arrow points to.

**Type** `isin` · **Pins** `out`, `in`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| DC offset | `offset` | `0` | A |  |
| Amplitude | `amp` | `1m` | A |  |
| Frequency | `freq` | `1k` | Hz |  |
| AC magnitude | `ac` | `1m` | A |  |

### Pulse current source

Periodic current pulse between two levels, with rise and fall times. Current flows out of the terminal the arrow points to. Use a long period for a single step.

**Type** `ipulse` · **Pins** `out`, `in`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Initial value | `i1` | `0` | A |  |
| Pulsed value | `i2` | `1m` | A |  |
| Delay | `delay` | `0` | s |  |
| Rise time | `rise` | `1u` | s |  |
| Fall time | `fall` | `1u` | s |  |
| Pulse width | `width` | `0.5m` | s |  |
| Period | `period` | `1m` | s |  |
| AC magnitude | `ac` |  | A |  |

### Piecewise-linear current source

Current defined by time/value pairs, linearly interpolated: "0 0 1m 10m 2m 0". Current flows out of the terminal the arrow points to. Handy as a changing load on a supply.

**Type** `ipwl` · **Pins** `out`, `in`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Time / value pairs | `points` | `0 0 1m 10m 2m 10m 3m 0` |  |  |
| AC magnitude | `ac` |  | A |  |

### Split supply (±V)

Two equal supplies in series: + is V above COM and − is V below it. Connect COM to ground and the rails to the op-amps' V+ and V−.

**Type** `vsplit` · **Pins** `+`, `COM`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Each rail | `V` | `12` | V |  |

## Sensors

### Light-dependent resistor (LDR)

Photoresistor: its resistance falls as light increases, R = R₁₀ × (lux / 10)^−γ, up to its dark resistance. Drag the light slider in the properties panel with live simulation on to see the circuit respond.

**Type** `ldr` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Light level | `light` | `50` | % | Slider, 0 to 100. 0 % ≈ 0.1 lux (dark), 50 % ≈ 100 lux (indoors), 100 % ≈ 100,000 lux (sunlight) |
| Resistance at 10 lux | `r10` | `20k` | Ω |  |
| Gamma (slope) | `gamma` | `0.7` |  |  |
| Dark resistance | `rdark` | `1Meg` | Ω |  |

### Thermistor (NTC)

NTC thermistor: its resistance falls as it gets hotter, R = R₂₅ × e^(β(1/T − 1/298.15 K)). Drag the temperature slider in the properties panel with live simulation on to see the circuit respond.

**Type** `thermistor` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Temperature | `temp` | `25` | °C | Slider, -40 to 150 |
| Resistance at 25 °C | `r25` | `10k` | Ω |  |
| Beta (β) | `beta` | `3950` | K |  |

### Photodiode

A diode whose reverse current is proportional to the light falling on it. Reverse bias it (cathode positive) through a resistor, or feed it into an op-amp's inverting input (a transimpedance amplifier), and the voltage follows the light. Drag the light slider with live simulation on.

**Type** `photodiode` · **Pins** `A`, `K`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Light level | `light` | `50` | % | Slider, 0 to 100. 0 % ≈ 0.1 lux (dark), 50 % ≈ 100 lux (indoors), 100 % ≈ 100,000 lux (sunlight) |
| Current at 1000 lux | `at1k` | `50u` | A |  |

### Phototransistor

NPN transistor whose base current comes from light instead of a base lead, so its collector current rises with the light: about the set current at 1000 lux, limited by the circuit once it saturates. Use it with a pull-up or a load resistor from the collector, or in place of an LDR. Drag the light slider with live simulation on.

**Type** `phototransistor` · **Pins** `C`, `E`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Light level | `light` | `50` | % | Slider, 0 to 100. 0 % ≈ 0.1 lux (dark), 50 % ≈ 100 lux (indoors), 100 % ≈ 100,000 lux (sunlight) |
| Collector current at 1000 lux | `at1k` | `1m` | A |  |

### Temperature sensor (LM75A, I2C)

A digital temperature sensor on a small module, read by an ESP32 board over I2C. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VCC to 3V3. Its register 0 holds the temperature in steps of 0.125 °C. Drag the temperature slider while the program runs. The module has its own 10 kΩ pull-ups. The bus is simulated message by message: its wires stay high, so you won't see clock pulses on a scope.

**Type** `lm75` · **Pins** `GND`, `VCC`, `SCL`, `SDA`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Temperature | `temp` | `25` | °C | Slider, -40 to 125 |
| I2C address | `addr` | `0x48` |  | One of `0x48`, `0x49`, `0x4A`, `0x4B`, `0x4C`, `0x4D`, `0x4E`, `0x4F` |

### Weather sensor (BME280, I2C)

Temperature, humidity and air pressure from one small module, read by an ESP32 board over I2C. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VIN to 3V3. Drag its sliders while the program runs. It sleeps after power-up: write to registers 0xF2 and then 0xF4 to start it, and give it about 10 ms for a measurement. What it gives are raw numbers. A driver works out the real ones with the calibration that each chip carries in its registers 0x88 to 0xA1 and 0xE1 to 0xE7. The example has a small driver, and the usual ones for MicroPython work too. Its filter isn't simulated, and it has no noise. A BMP280 is the same without humidity.

**Type** `bme280` · **Pins** `VIN`, `GND`, `SCL`, `SDA`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Temperature | `temp` | `22` | °C | Slider, -40 to 85 |
| Humidity | `hum` | `45` | % | Slider, 0 to 100 |
| Air pressure | `press` | `1013` | hPa | Slider, 300 to 1100 |
| I2C address | `addr` | `0x76` |  | One of `0x76`, `0x77` |

### Motion sensor (MPU-6050, I2C)

An accelerometer and a gyroscope on a small module (GY-521), read by an ESP32 board over I2C. Tilt it with its sliders: it is at rest otherwise, so its acceleration is only gravity, 1 g, spread over three axes. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VCC to 3V3. It sleeps after power-up: write 0 to register 0x6B first. The acceleration is in registers 0x3B to 0x40, the turning rate in 0x43 to 0x48. The simulated one has no noise and no offset, which a real one has. Its FIFO, its interrupt pin and its motion processor (DMP) aren't simulated.

**Type** `mpu6050` · **Pins** `VCC`, `GND`, `SCL`, `SDA`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Tilt sideways (around X) | `roll` | `0` | ° | Slider, -180 to 180 |
| Tilt forward (around Y) | `pitch` | `0` | ° | Slider, -90 to 90 |
| Turning (around Z) | `spin` | `0` | °/s | Slider, -500 to 500 |
| I2C address | `addr` | `0x68` |  | One of `0x68`, `0x69` |

### Current sensor (INA219, I2C)

Measures the current through a wire, and the voltage at its end, for an ESP32 board to read over I2C. Put it in the plus wire of a load: the supply on VIN+, the load on VIN−. The current runs through a 0.1 Ω shunt, so up to 3.2 A can be read. VIN+ and VIN− take up to 26 V, whatever its own supply is. Connect SCL and SDA to two of the board's pins, such as 22 and 21, VCC to 3V3, and GND to the ground of the board and of the load. Register 1 holds the voltage across the shunt in steps of 10 µV, register 2 the voltage at VIN− in steps of 4 mV from bit 3 up. Registers 3 and 4 hold power and current once register 5, the calibration, is written. The simulated one measures at the moment it is read; a real one averages over half a millisecond, which matters with PWM.

**Type** `ina219` · **Pins** `VCC`, `GND`, `SCL`, `SDA`, `VIN−`, `VIN+`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Shunt | `shunt` | `0.1` | Ω |  |
| I2C address | `addr` | `0x40` |  | One of `0x40`, `0x41`, `0x44`, `0x45` |

### Distance sensor (HC-SR04)

Measures the distance to an object, 2 cm to 4 m, by ultrasound. Give TRIG a pulse of 10 µs, then measure how long ECHO stays high: 58 µs for each centimetre. In MicroPython, time_pulse_us measures it. Drag the distance slider while the program runs. When nothing is in range ECHO stays high for 38 ms. ECHO is as high as the supply: at 5 V it needs two resistors (1 kΩ and 2 kΩ) before a 3.3 V board. The HC-SR04P works from 3.3 V and connects directly.

**Type** `sonar` · **Pins** `VCC`, `TRIG`, `ECHO`, `GND`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Distance | `d` | `50` | cm | Slider, 2 to 400 |
| Object | `object` | `yes` |  | One of `yes` (In front of it), `no` (Nothing in range) |
| Model | `model` | `HC-SR04` |  | One of `HC-SR04` (HC-SR04 (5 V)), `HC-SR04P` (HC-SR04P (3 to 5.5 V)) |

### Motion detector (PIR)

An HC-SR501: OUT goes to 3.3 V when someone moves in front of it, and back to 0 V a while after the last movement. Hold the mouse on it to move, or set Movement in the properties panel. It needs 4.5 to 20 V on VCC, so connect that to 5V, not to 3V3. OUT suits an ESP32's input directly, but can't drive a load: it comes through 1 kΩ. The real one has a knob for the time, from about 3 s to 5 minutes, and another for the distance. It also needs up to a minute after power-up before it can be trusted; this one works at once. It has the jumper set so that each movement starts the time again.

**Type** `pir` · **Pins** `VCC`, `OUT`, `GND`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Movement | `motion` | `no` |  | One of `no` (Nothing moves), `yes` (Someone moves (held)) |
| Stays on for | `hold` | `3` | s | after the last movement |

### Temperature and humidity sensor (DHT22)

Measures temperature and humidity and sends them over one wire. In MicroPython, dht.DHT22(Pin(4)) reads it: measure(), then temperature() and humidity(). Connect DATA to a pin of the board and VCC to 3V3. DATA needs a pull-up: the usual module with three pins has one of 10 kΩ, the bare sensor needs one of its own. A DHT22 can be read every 2 s, a DHT11 every second and only in whole degrees. Drag the sliders while the program runs. The answer is simulated as one message: on a scope the wire shows the board's start pulse only.

**Type** `dht` · **Pins** `VCC`, `DATA`, `GND`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Temperature | `temp` | `22` | °C | Slider, -40 to 80 |
| Humidity | `hum` | `50` | % | Slider, 0 to 100 |
| Model | `model` | `DHT22` |  | One of `DHT22` (DHT22 (AM2302)), `DHT11` |
| Pull-up on DATA | `pull` | `yes` |  | One of `yes` (10 kΩ, on the module), `no` (None (bare sensor)) |

### Temperature sensor (DS18B20)

A thermometer that needs one pin of the board, and shares it: each sensor has a number of its own, so many can be on the same wire. In MicroPython, ds18x20.DS18X20(onewire.OneWire(Pin(4))) reads them: scan(), convert_temp(), then 750 ms later read_temp(). Read sooner, it gives the old value, and that is 85 °C right after power-up. Connect VDD to 3V3, and put 4.7 kΩ from DQ to 3V3: one for the whole wire. Drag its slider while the program runs. The messages are simulated whole: on a scope the wire shows the board's reset pulses only.

**Type** `ds18b20` · **Pins** `GND`, `DQ`, `VDD`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Temperature | `temp` | `22` | °C | Slider, -55 to 125 |
| Pull-up on DQ | `pull` | `no` |  | One of `no` (None (bare sensor or probe)), `yes` (4.7 kΩ, on a module) |

## Semiconductors

### Diode

PN-junction diode. Current flows from anode (A, triangle side) to cathode (K, bar).

**Type** `diode` · **Pins** `A`, `K`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `D1N4148` |  | One of `D1N4148` (1N4148 small-signal), `D1N4001` (1N4001 rectifier), `D1N4007` (1N4007 rectifier, 1000 V), `D1N5819` (1N5819 Schottky), `DIDEAL` (Ideal-ish diode) |

### Zener diode

Diode that conducts in reverse above its breakdown (Zener) voltage. Used for simple voltage references.

**Type** `zener` · **Pins** `A`, `K`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Zener voltage | `bv` | `5.1` | V |  |
| Series resistance | `rs` | `2` | Ω |  |
| Power rating | `prated` | `500m` | W |  |

### Schottky diode

Metal-semiconductor diode with a low forward voltage and fast switching.

**Type** `schottky` · **Pins** `A`, `K`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `D1N5819` |  | One of `D1N5819` (1N5819 Schottky) |

### Bridge rectifier

Four diodes in one package that turn AC into DC: whichever way round the AC on ~ is, current leaves by + and returns by −. Add a smoothing capacitor across + and − for a DC supply. The output is about two diode drops (1.4 V) below the AC peak.

**Type** `bridge` · **Pins** `~1`, `~2`, `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `D1N4001` |  | One of `D1N4148` (1N4148 small-signal), `D1N4001` (1N4001 rectifier), `D1N4007` (1N4007 rectifier, 1000 V), `D1N5819` (1N5819 Schottky), `DIDEAL` (Ideal-ish diode) |

### LED

Light-emitting diode. In live simulation it glows in proportion to its current (full brightness at the rated current).

**Type** `led` · **Pins** `A`, `K`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Color | `color` | `red` |  | One of `red` (Red), `yellow` (Yellow), `green` (Green), `blue` (Blue), `white` (White) |
| Rated current | `irated` | `20m` | A |  |
| Max current | `imax` | `30m` | A | warns above this |

### RGB LED (common cathode)

Red, green and blue LEDs in one package with a shared cathode (K). In live simulation it glows in the mix of colours set by each anode's current (full brightness at the rated current).

**Type** `rgbled` · **Pins** `R`, `G`, `B`, `K`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Rated current (each) | `irated` | `20m` | A |  |

### 7-segment display (common cathode)

One digit of seven LED segments a–g with a shared cathode (COM to ground). Drive each segment through its own resistor (about 330 Ω from 5 V). In live simulation a segment lights when its current passes about 5% of the rated current.

**Type** `seg7` · **Pins** `a`, `b`, `c`, `d`, `e`, `f`, `g`, `COM`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Colour | `color` | `red` |  | One of `red` (Red), `yellow` (Yellow), `green` (Green), `blue` (Blue), `white` (White) |
| Rated current (each) | `irated` | `20m` | A |  |

### NPN transistor

NPN bipolar junction transistor. Collector on top, emitter (arrow) at the bottom, base on the left.

**Type** `npn` · **Pins** `C`, `B`, `E`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `Q2N3904` |  | One of `Q2N3904` (2N3904), `Q2N2222` (2N2222), `QNPN` (Generic NPN (β=100)) |

### PNP transistor

PNP bipolar junction transistor. Emitter (arrow) on top, collector at the bottom, base on the left.

**Type** `pnp` · **Pins** `C`, `B`, `E`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `Q2N3906` |  | One of `Q2N3906` (2N3906), `QPNP` (Generic PNP (β=100)) |

### N-channel MOSFET

Enhancement-mode N-channel MOSFET with the body tied to the source. Drain on top, source at the bottom.

**Type** `nmos` · **Pins** `D`, `G`, `S`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `MNMOS` |  | One of `MNMOS` (Generic NMOS (level 1)), `M2N7000` (2N7000 (level-1 approx.)), `IRLZ44N` (IRLZ44N logic-level, 55 V (approx.)), `IRF540N` (IRF540N, 100 V (approx.)), `AO3400A` (AO3400A logic-level, 30 V SOT-23 (approx.)), `N90` (90 nm NMOS (BSIM4)) |
| Width | `W` |  | m |  |
| Length | `L` |  | m |  |

### P-channel MOSFET

Enhancement-mode P-channel MOSFET with the body tied to the source. Source on top, drain at the bottom.

**Type** `pmos` · **Pins** `D`, `G`, `S`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `MPMOS` |  | One of `MPMOS` (Generic PMOS (level 1)), `MBS250` (BS250 (level-1 approx.)), `IRF9540N` (IRF9540N, −100 V (approx.)), `AO3401A` (AO3401A logic-level, −30 V SOT-23 (approx.)), `P90` (90 nm PMOS (BSIM4)) |
| Width | `W` |  | m |  |
| Length | `L` |  | m |  |

### N-channel JFET

Junction FET (depletion mode): it conducts with the gate at the source voltage, and taking the gate below the source pinches the channel off (at Vto, about −1 to −3 V). Drain on top, source at the bottom. Keep the gate–source junction reverse biased; it is a diode.

**Type** `njfet` · **Pins** `D`, `G`, `S`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `J2N3819` |  | One of `J2N3819` (2N3819 (approx.)), `J2N5457` (2N5457 (approx.)), `JNJF` (Generic N-JFET) |

### P-channel JFET

P-channel junction FET (depletion mode): it conducts with the gate at the source voltage, and taking the gate above the source pinches the channel off. Source on top, drain at the bottom. Keep the gate–source junction reverse biased; it is a diode.

**Type** `pjfet` · **Pins** `D`, `G`, `S`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `J2N5460` |  | One of `J2N5460` (2N5460 (approx.)), `JPJF` (Generic P-JFET) |

### Thyristor (SCR)

Silicon-controlled rectifier: a diode that stays off until a pulse of gate current fires it, then keeps conducting from anode to cathode on its own until the current falls below its holding current (at the end of each half-cycle on AC). Modelled as two transistors feeding each other. A transient run shows the latching; live simulation has no memory, so there it conducts only while the gate is driven.

**Type** `scr` · **Pins** `A`, `K`, `G`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Gate–cathode resistance | `rgk` | `1k` | Ω | lower needs more gate current to fire and raises the holding current |

### TRIAC

Bidirectional thyristor for AC: a pulse of gate current, either polarity, fires it and it conducts between MT1 and MT2 in either direction until the current next passes through zero. With a DIAC and an RC network on the gate it makes a light dimmer. Modelled as two SCRs back to back sharing the gate; the gate is referenced to MT1. A transient run shows the latching.

**Type** `triac` · **Pins** `MT2`, `MT1`, `G`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Gate–MT1 resistance | `rgk` | `1k` | Ω | lower needs more gate current to fire |

### DIAC

Trigger diode: it blocks either way until the voltage across it reaches the breakover voltage (about 32 V for a DB3), then snaps back to a lower voltage and conducts, dumping a capacitor into a TRIAC's gate. Modelled as a voltage that rises to the breakover voltage with a few microamps and falls back by the snap-back voltage once milliamps flow.

**Type** `diac` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Breakover voltage | `vbo` | `32` | V |  |
| Snap-back | `dv` | `6` | V | how far the voltage drops once it conducts |

### NeoPixel strip (WS2812B)

A strip of colour LEDs that an ESP32 board sets one by one through a single wire. Connect DIN to one of the board's pins, best through 330 Ω, and use NeoPixel from the module neopixel in the code. Each LED takes up to 60 mA when it is fully white, so power eight or more white ones from a 5 V supply of their own, with its ground connected to the board's. DOUT goes to the DIN of the next strip. The data sheet asks for 3.5 V on DIN when the strip has 5 V. Most strips also work with the board's 3.3 V, and here they do. The colours show while a program runs. The data is simulated message by message: on a scope each message is one long pulse.

**Type** `neopixel` · **Pins** `GND`, `5V`, `DIN`, `DOUT`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| LEDs | `count` | `8` |  | One of `1`, `4`, `8`, `16`, `24`, `32`, `64` |

## Amplifiers

### Op-amp (ideal)

Ideal operational amplifier: very high gain, no supply rails, no bandwidth limit. Output is referenced to ground.

**Type** `opamp` · **Pins** `−`, `+`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Open-loop gain | `A` | `1e6` |  |  |

### Op-amp (with supplies)

Single-pole op-amp model with finite gain and gain-bandwidth product. The output clips at the supply rails (V+ and V−).

**Type** `opamp5` · **Pins** `−`, `+`, `out`, `V+`, `V−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Open-loop gain | `A` | `100k` |  |  |
| Gain-bandwidth | `GBW` | `1Meg` | Hz |  |

### Op-amp IC (LM358, LM741, TL072…)

A real op-amp, from its datasheet figures: open-loop gain, gain-bandwidth, slew rate, how close the output gets to each supply rail, input offset voltage, input bias current and supply current. Compare a slow LM741 with a fast TL072 on a square wave to see slew rate, or an LM358's output reaching ground on a single supply.

**Type** `opamp_ic` · **Pins** `−`, `+`, `out`, `V+`, `V−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Model | `model` | `LM358` |  | One of `LM358` (LM358 (single supply, 1 MHz)), `LM741` (LM741 (classic, 1 MHz)), `TL072` (TL072 (JFET, 3 MHz, fast)), `MCP6002` (MCP6002 (rail-to-rail, low power)), `LM324` (LM324 (quad LM358, single supply)), `NE5532` (NE5532 (low-noise audio, 10 MHz)), `OPA2134` (OPA2134 (hi-fi audio, FET input)), `LMV358` (LMV358 (cheap rail-to-rail out, 5 V)), `OPA333` (OPA333 (zero-drift precision, µV offset)), `AD8605` (AD8605 (precision CMOS rail-to-rail)), `OPA356` (OPA356 (high-speed, 200 MHz)) |

### Comparator

Voltage comparator: the output goes high when + is above −, and low otherwise. With an open-collector output (like the LM393) the output can only pull low, so it needs a pull-up resistor; a push-pull output drives both ways between V− and V+.

**Type** `comparator` · **Pins** `−`, `+`, `out`, `V+`, `V−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Output | `output` | `oc` |  | One of `oc` (Open collector (LM393)), `pp` (Push-pull) |

## Controlled sources

### Voltage-controlled voltage source

Output voltage = gain × (V(ctl+) − V(ctl−)).

**Type** `vcvs` · **Pins** `out+`, `out−`, `ctl+`, `ctl−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Voltage gain | `gain` | `1` |  |  |

### Voltage-controlled current source

Output current = gm × (V(ctl+) − V(ctl−)). It flows as the arrow shows, from out+ through the source to out−, as in SPICE's G element and a transistor's small-signal model: with a load from out+ to a supply or ground, a higher control voltage pulls out+ down. Swap the control pins for the other direction.

**Type** `vccs` · **Pins** `out+`, `out−`, `ctl+`, `ctl−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Transconductance | `gain` | `1` | S |  |

### Current-controlled voltage source

Output voltage = r × current flowing from ctl+ to ctl− (the control pins act as an ammeter).

**Type** `ccvs` · **Pins** `out+`, `out−`, `ctl+`, `ctl−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Transresistance | `gain` | `1` | Ω |  |

### Current-controlled current source

Output current = gain × current flowing from ctl+ to ctl− (the control pins act as an ammeter). It flows as the arrow shows, from out+ through the source to out−, as in SPICE's F element and a transistor's collector current. Swap the control pins for the other direction.

**Type** `cccs` · **Pins** `out+`, `out−`, `ctl+`, `ctl−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Current gain | `gain` | `1` |  |  |

### Behavioural source (formula)

A voltage or current set by a formula you type, re-evaluated at every moment: node voltages as V(net) (name the net with a net label), voltage differences as V(a,b), time as time, and functions such as sin, exp, log, sqrt, abs, min, max, tanh and the ternary a > b ? x : y. For example 2*V(in)*V(lo) makes a mixer, and 5*(time > 1m) a step. A current output flows out of + through the external circuit.

**Type** `bsource` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Output | `out` | `v` |  | One of `v` (Voltage), `i` (Current) |
| Formula | `expr` | `1 + 0.5*sin(6.2832*1k*time)` |  | e.g. 2*V(in), V(a,b)^2, 5*(time > 1m) |

## ICs

### 555 timer

The classic 555 timer. A low TRIG (below 1/3 of VCC) sets the output high; a high THR (above 2/3 of VCC) sets it low and turns on DIS, which discharges the timing capacitor. RESET low forces the output low (here it is pulled up internally, so you can leave it open). Run a transient analysis to see it oscillate; in an astable, f ≈ 1.44 / ((R1 + 2·R2)·C).

**Type** `ne555` · **Pins** `GND`, `TRIG`, `OUT`, `RESET`, `CTRL`, `THR`, `DIS`, `VCC`

### ESP32 board (DevKitC)

An ESP32-DevKitC V4 you program in MicroPython. Double-click it to open its code, then press Run code: the program sets and reads the pins while the circuit runs, so a button on the schematic reaches the code, and an LED follows it. It has digital pins with pull-ups and pull-downs, analog inputs, PWM, I2C, NeoPixel strips, interrupts, timers, SPI, analog outputs, time and print(). Wi-Fi, Bluetooth and Arduino C++ aren't simulated. Pins work at 3.3 V: 5 V on one would damage a real board. GPIO 34, 35, 36 and 39 are inputs only, and the pins marked CLK, CMD and D0 to D3 belong to the board's flash memory. In Steady mode and in the other analyses the code doesn't run and every pin is an open input.

**Type** `esp32` · **Pins** `3V3`, `EN`, `36`, `39`, `34`, `35`, `32`, `33`, `25`, `26`, `27`, `14`, `12`, `GND`, `13`, `D2`, `D3`, `CMD`, `5V`, `GND2`, `23`, `22`, `1`, `3`, `21`, `GND3`, `19`, `18`, `5`, `17`, `16`, `4`, `0`, `2`, `15`, `D1`, `D0`, `CLK`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Program | `code` | a program that blinks GPIO 2 |  |  |
| USB power | `usb` | `yes` |  | One of `yes` (Plugged in (feeds 5V and 3V3)), `no` (Not plugged in) |

### OLED display 128×64 (SSD1306, I2C)

A small display that an ESP32 board writes text and pictures on over I2C. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VCC to 3V3. In the code, SSD1306_I2C from the module ssd1306 draws on it. The module has its own 4.7 kΩ pull-ups. The picture shows while a program runs. The bus is simulated message by message: its wires stay high, so you won't see clock pulses on a scope.

**Type** `oled` · **Pins** `GND`, `VCC`, `SCL`, `SDA`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| I2C address | `addr` | `0x3C` |  | One of `0x3C`, `0x3D` |

### LCD 16×2 (HD44780, I2C)

Two lines of 16 characters that an ESP32 board writes over I2C, through the small board (PCF8574) on the display's back. In the code, I2cLcd from the module i2c_lcd writes on it. Displays for 3.3 V go on 3V3. Most kits have the 5 V kind: on 3V3 its text is too faint to read, and on 5V its pull-ups put 5 V on the board's pins, which damages them, so put a level shifter in the two wires. The text shows while a program runs. The bus is simulated message by message: its wires stay high, so you won't see clock pulses on a scope.

**Type** `lcd1602` · **Pins** `GND`, `VCC`, `SDA`, `SCL`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Made for | `supply` | `3.3` |  | One of `3.3` (3.3 V), `5` (5 V (most kits)) |
| I2C address | `addr` | `0x27` |  | One of `0x27`, `0x3F`, `0x26`, `0x25`, `0x24`, `0x23`, `0x22`, `0x21`, `0x20` |

### Clock (DS3231, I2C)

A clock that knows the date and the time, for an ESP32 board to read over I2C. Its battery keeps it running while the power is off. Connect SCL and SDA to two of the board's pins, such as 22 and 21, and VCC to 3V3. Registers 0 to 6 hold the seconds, minutes, hours, day of the week, date, month and year, each as two decimal digits (BCD). Write them to set it. A module with a new battery starts at 1 January 2000, and bit 7 of register 0x0F says that its time can't be trusted. Its two alarms set their flags in that register. Its SQW and 32K outputs aren't simulated. It shares address 0x68 with the MPU-6050: set that one to 0x69 to use both. The time runs with the simulation's, which can be slower than real time.

**Type** `ds3231` · **Pins** `GND`, `VCC`, `SCL`, `SDA`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Time at the start | `start` | `now` |  | One of `now` (This computer's time), `set` (The time below), `lost` (Never set (new battery)) |
| Date and time | `time` | `2027-01-01 12:00:00` |  | for “The time below”: year-month-day hours:minutes:seconds |

### Voltage regulator (78xx)

Fixed linear regulator: holds OUT at its rated voltage above GND as long as IN is at least 2 V higher (the dropout), and limits the output current (1.5 A, or 150 mA for a 78L, the small one in a TO-92). It draws about 5 mA from IN for itself. The pass element only sources current, as in the real part.

**Type** `reg78` · **Pins** `IN`, `OUT`, `GND`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Type | `model` | `7805` |  | One of `7805` (7805 (5 V)), `7809` (7809 (9 V)), `7812` (7812 (12 V)), `7815` (7815 (15 V)), `78L33` (78L33 (3.3 V)) |
| Current limit | `ilim` |  | A | empty: the type's own, 1.5 A, or 150 mA for a 78L (which can't be set higher) |

### LDO regulator (AMS1117)

Low-dropout fixed regulator, the one most hobby boards use to make 3.3 V from 5 V: OUT holds its rated voltage while IN is at least about 1.1 V higher, the current is limited near 1 A, and it draws about 5 mA for itself. The real part needs a capacitor of 10 µF or more on OUT to stay stable.

**Type** `ldo` · **Pins** `IN`, `OUT`, `GND`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Output | `model` | `3.3` |  | One of `1.2` (AMS1117-1.2 (1.2 V)), `1.5` (AMS1117-1.5 (1.5 V)), `1.8` (AMS1117-1.8 (1.8 V)), `2.5` (AMS1117-2.5 (2.5 V)), `3.3` (AMS1117-3.3 (3.3 V)), `5.0` (AMS1117-5.0 (5 V)) |
| Dropout | `dropout` | `1.1` | V |  |
| Current limit | `ilim` | `1` | A |  |

### Adjustable regulator (LM317)

Adjustable linear regulator: it keeps OUT 1.25 V above ADJ, so with R1 from OUT to ADJ and R2 from ADJ to ground, Vout = 1.25 V × (1 + R2/R1) + 50 µA × R2. It needs IN at least 1.5 V above OUT, and limits the output current. The model has the typical load regulation (0.1 % over 1.5 A) and a finite response to load steps; it leaves out thermal shutdown, the lower current limit above 15 V from IN to OUT, and the 3.5 to 10 mA minimum load the real part needs.

**Type** `lm317` · **Pins** `IN`, `OUT`, `ADJ`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Reference voltage | `vref` | `1.25` | V | OUT − ADJ: 1.20 to 1.30 V over the LM317's full range. Sweep it (1.25 ±4%) to see the output's spread. |
| Current limit | `ilim` | `1.5` | A |  |

### Adjustable reference (TL431)

A Zener whose voltage you set with two resistors, and far more exact than one. It draws current through its cathode K until REF is 2.495 V above its anode A. With R1 from K to REF and R2 from REF to A, the cathode is held at 2.495 V × (1 + R1/R2). With REF on K it is a 2.5 V reference. Feed the cathode through a resistor, from a higher voltage, that leaves it at least 1 mA and at most 100 mA. As a comparator, it switches when REF passes 2.5 V, and pulls K down to about 2 V, not to 0. A real one can oscillate with certain capacitors from K to A (see its data sheet), and this one doesn't.

**Type** `tl431` · **Pins** `K`, `A`, `REF`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Reference voltage | `vref` | `2.495` | V | 2.44 to 2.55 V for a standard one, ±1 % for an A type and ±0.5 % for a B type |

### Motor driver (H-bridge)

Drives a DC motor either way from two pins of a microcontroller. Put the motor between OUT1 and OUT2, and the motor's supply on VS. IN1 high and IN2 low turns it one way, IN1 low and IN2 high the other. PWM on EN sets the speed. This is one of the two channels of an L298N or TB6612FNG module. The L298N loses about 2 V at 1 A and gets hot; with EN low it lets the motor run out, and with both inputs the same it brakes. The TB6612 loses about 0.5 V at 1 A; with its EN (the pin marked PWM) low it brakes, and with both inputs low it lets the motor run out. EN left open is on for the L298N, as with the jumper on its module, and off for the TB6612. Flyback diodes are included. The chip's own logic supply isn't drawn: the L298N's 5 V, and the TB6612's VCC and STBY.

**Type** `hbridge` · **Pins** `IN1`, `IN2`, `EN`, `VS`, `GND`, `OUT1`, `OUT2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Chip | `model` | `L298N` |  | One of `L298N` (L298N (up to 46 V, 2 A)), `TB6612` (TB6612FNG (up to 13.5 V, 1.2 A)) |

### Optocoupler

An LED and a phototransistor sealed in one package (like a PC817 or 4N35), so a signal crosses with no electrical connection between the two sides. LED current into A and out of K turns the transistor on; the collector current is the LED current times the current transfer ratio (CTR), until the circuit saturates it. Drive the LED through a resistor, as you would any LED.

**Type** `optocoupler` · **Pins** `A`, `K`, `C`, `E`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Current transfer ratio | `ctr` | `100` | % |  |
| LED max current | `ifmax` | `50m` | A | warns above this |

## Logic

### NOT gate (inverter)

NOT gate (inverter) with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `not` · **Pins** `in`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### AND gate

AND gate with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `and` · **Pins** `A`, `B`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### NAND gate

NAND gate with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `nand` · **Pins** `A`, `B`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### OR gate

OR gate with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `or` · **Pins** `A`, `B`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### XOR gate

XOR gate with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `xor` · **Pins** `A`, `B`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### NOR gate

NOR gate with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `nor` · **Pins** `A`, `B`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### XNOR gate

XNOR gate with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `xnor` · **Pins** `A`, `B`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### Buffer

Buffer with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `buffer` · **Pins** `in`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### 3-input AND gate

3-input AND gate with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `and3` · **Pins** `A`, `B`, `C`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### 3-input OR gate

3-input OR gate with a smooth (convergence-friendly) transfer curve. Inputs switch at half of the logic-high voltage and have 1 GΩ to ground.

**Type** `or3` · **Pins** `A`, `B`, `C`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### Tri-state buffer

Buffer with an enable: while EN is high the output copies the input; while EN is low the output lets go (high impedance), so several tri-state outputs can share one bus wire as long as only one is enabled at a time. Inputs switch at half the logic-high voltage.

**Type** `tristate` · **Pins** `in`, `EN`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### Schmitt-trigger inverter

Inverter with hysteresis (like one gate of a 74HC14): the output goes low when the input rises above VT+, and high only when it falls below VT−. Slow or noisy inputs give one clean edge each way.

**Type** `schmitt` · **Pins** `in`, `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high voltage | `vdd` | `5` | V |  |
| Upper threshold VT+ | `vtp` | `3` | V |  |
| Lower threshold VT− | `vtn` | `2` | V |  |

### SR latch

Set–reset latch, the simplest memory: a high S sets Q high, a high R resets it low, and with both low Q keeps its last value. If both are high, reset wins. No clock: it reacts at once. It powers up with Q low.

**Type** `srlatch` · **Pins** `S`, `R`, `Q`, `Q̅`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### D flip-flop

Rising-edge D flip-flop (like half a 74HC74): on each rising edge of CLK, Q takes the value of D and holds it until the next rising edge; Q̅ is its inverse. Wire Q̅ back to D to divide a clock by two. It powers up with Q low. Inputs switch at half the logic-high voltage.

**Type** `dff` · **Pins** `D`, `CLK`, `Q`, `Q̅`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### JK flip-flop

Rising-edge JK flip-flop: on each rising edge of CLK, J high sets Q, K high resets it, both low keeps it, and both high toggles it. Tie J and K high to divide a clock by two. It powers up with Q low.

**Type** `jkff` · **Pins** `J`, `CLK`, `K`, `Q`, `Q̅`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### T flip-flop

Rising-edge toggle flip-flop: on each rising edge of CLK, Q flips if T is high and holds if T is low. With T high it halves the clock frequency; chain several for a ripple counter. T may be left open only if you want it to hold (it reads low). It powers up with Q low.

**Type** `tff` · **Pins** `T`, `CLK`, `Q`, `Q̅`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### Decade counter (4017)

CD4017 decade counter: one of its ten outputs Q0…Q9 is high at a time, and each rising edge of CLK moves it to the next, wrapping from Q9 back to Q0 (an LED chaser with a 555). CO (carry out) is high for counts 0–4, so it divides the clock by ten. RST high returns it to Q0 at once; EN (clock inhibit) high stops counting. EN and RST may be left open (they read low). Inside it is a five-stage Johnson counter, as in the real chip (package pins 3, 2, 4, 7, 10, 1, 5, 6, 9, 11 for Q0–Q9).

**Type** `cd4017` · **Pins** `CLK`, `EN`, `RST`, `Q0`, `Q1`, `Q2`, `Q3`, `Q4`, `Q5`, `Q6`, `Q7`, `Q8`, `Q9`, `CO`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### Shift register (74HC595)

Gives a microcontroller eight more outputs for three pins. On each rising edge of SRCLK it takes the bit on SER into QA's place and moves the others one along; a rising edge of RCLK then shows all eight at once on QA to QH. The first bit sent ends up at QH. Connect OE̅ to ground (high switches the outputs off) and SRCLR̅ to VCC (low clears it). QH' goes to SER of the next chip. It works from 2 to 6 V. An input is high above about half of VCC; the data sheet asks for 70%, so run it from the board's 3V3, not from 5V. All outputs together may take 70 mA. The real chip powers up with random outputs, this one with all of them low.

**Type** `hc595` · **Pins** `SER`, `SRCLK`, `RCLK`, `SRCLR̅`, `OE̅`, `VCC`, `GND`, `QA`, `QB`, `QC`, `QD`, `QE`, `QF`, `QG`, `QH`, `QH'`

### 4-bit binary counter

Synchronous 4-bit binary counter: each rising edge of CLK adds one to the binary number on Q3 Q2 Q1 Q0 (Q0 is the 1s bit), counting 0 to 15 and wrapping round. Q0 is the clock divided by 2, Q1 by 4, Q2 by 8, Q3 by 16. CO is high on count 15 (to chain another counter). RST high returns it to 0 at once; EN low stops counting. EN reads high and RST low when left open.

**Type** `counter4` · **Pins** `CLK`, `EN`, `RST`, `Q0`, `Q1`, `Q2`, `Q3`, `CO`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### 7-segment decoder (CD4511)

Shows a binary number from 0 to 9 on a 7-segment display with a common cathode. The number is on D C B A, and A is the 1s bit. Put a resistor in series with each segment. 10 to 15 leave the display dark. LT̅ low lights every segment as a test, and BL̅ low makes it dark; both may stay open. While LE is high the chip holds the digit it had; leave LE open or on ground to follow the inputs. As on the real chip, 6 has no top bar and 9 no bottom one.

**Type** `cd4511` · **Pins** `A`, `B`, `C`, `D`, `LT̅`, `BL̅`, `LE`, `a`, `b`, `c`, `d`, `e`, `f`, `g`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### 3-to-8 decoder (74HC138)

Pulls one of its eight outputs low: the one whose number is on C B A, where A is the 1s bit. The others stay high. Use it to select one of several chips, or one row of a display. It works only while E1̅ and E2̅ are low and E3 is high, which is also what they read when left open; otherwise every output is high. With the signal on E1̅ it is a demultiplexer: the chosen output follows the signal.

**Type** `hc138` · **Pins** `A`, `B`, `C`, `E1̅`, `E2̅`, `E3`, `Y0̅`, `Y1̅`, `Y2̅`, `Y3̅`, `Y4̅`, `Y5̅`, `Y6̅`, `Y7̅`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### Analog multiplexer (CD4051)

An electronic selector switch with eight positions. It joins COM to one of the channels CH0 to CH7: the one whose number is on C B A, where A is the 1s bit. The signal may be analog and go either way, so one analog input of a microcontroller can read eight sensors, or one output can feed eight places. The switch has some resistance, about 125 Ω at 5 V. INH high opens every channel; it may stay open. Keep signals between 0 V and the supply: a real chip's protection diodes conduct beyond that, which isn't simulated.

**Type** `cd4051` · **Pins** `COM`, `A`, `B`, `C`, `INH`, `CH0`, `CH1`, `CH2`, `CH3`, `CH4`, `CH5`, `CH6`, `CH7`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |
| On resistance | `ron` | `125` | Ω |  |

### 4-bit adder (74HC283)

Adds two binary numbers from 0 to 15. A3 A2 A1 A0 is the first and B3 B2 B1 B0 the second; A0 and B0 are the 1s bits. S3 S2 S1 S0 is the sum, and COUT is 1 when it is 16 or more. CIN adds one more: connect it to COUT of another adder for longer numbers. To subtract B, invert its four bits and set CIN to 1. Open inputs read 0.

**Type** `hc283` · **Pins** `A0`, `A1`, `A2`, `A3`, `B0`, `B1`, `B2`, `B3`, `CIN`, `S0`, `S1`, `S2`, `S3`, `COUT`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

### Logic input (toggle)

A digital input you flip by hand: it drives its pin to the logic-high voltage (1) or to 0 V (0) through 50 Ω, without needing a supply, switch and resistor. Double-click it to flip it; with live simulation on, the gates and flip-flops downstream respond at once.

**Type** `logicin` · **Pins** `out`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| State | `state` | `0` |  | One of `0` (0 (low)), `1` (1 (high)) |
| Logic high | `vdd` | `5` | V |  |

### Logic probe

Shows the logic level on its pin: 1 (lit) above 70 % of logic high, 0 below 30 %, and ? in between (a weak or undecided signal). It draws no real current, so you can put one on any wire. Works in live simulation and when playing back a transient run.

**Type** `logicprobe` · **Pins** `in`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Logic high | `vdd` | `5` | V |  |

## Probes & wiring

### Ground

The 0 V reference node. Every circuit needs at least one ground.

**Type** `ground` · **Pins** `0`

### Net label

Names a net. All labels with the same name are connected, without drawing a wire. The name is also used in the netlist and the plot legend.

**Type** `label` · **Pins** `net`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Net name | `net` | `out` |  |  |

### Component pin

Marks an outside connection when you turn this circuit into your own component (Make component, in the circuit panel). Its name becomes the pin name. In a normal circuit it works like a net label.

**Type** `port` · **Pins** `net`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Pin name | `net` | `in` |  |  |
| Side of the symbol | `side` | `auto` |  | One of `auto` (Automatic), `left` (Left), `right` (Right), `top` (Top), `bottom` (Bottom) |

### Note

Text on the board, to explain a part of the circuit or leave a reminder. It isn't connected to anything and isn't simulated. Double-click a note to edit its text; it can be grouped with the parts it describes. Its background and text can have their own colors, as #rrggbb.

**Type** `note`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Text | `text` | `Note` |  |  |
| Background color | `bg` |  |  | #rrggbb; empty for the usual yellow |
| Text color | `color` |  |  | #rrggbb; empty to match the background |

### Voltage probe

Marks a node to plot. When probes are present, the results show only probed signals by default.

**Type** `vprobe` · **Pins** `tip`

### Voltmeter

Measures the voltage from its + lead to its − lead, like a 10 MΩ digital multimeter, and shows the reading on the schematic. In live simulation it reads the steady value. After a transient run it reads the waveform over whole cycles of the AC sources: RMS, average, peak or peak-to-peak, with the frequency and distortion when you hover over it.

**Type** `voltmeter` · **Pins** `+`, `−`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Reading | `reading` | `auto` |  | One of `auto` (Auto: RMS with AC sources, else DC), `dc` (DC / average), `rms` (RMS (AC + DC)), `peak` (Peak), `pp` (Peak-to-peak) |

### Ammeter

Measures the current flowing from pin 1 to pin 2 (a 0 V source). The current is added to the plot.

**Type** `ammeter` · **Pins** `1`, `2`

| Parameter | Key | Default | Unit | Notes |
| --- | --- | --- | --- | --- |
| Reading | `reading` | `auto` |  | One of `auto` (Auto: RMS with AC sources, else DC), `dc` (DC / average), `rms` (RMS (AC + DC)), `peak` (Peak), `pp` (Peak-to-peak) |

### Ohmmeter

Measures the resistance between its leads, like a multimeter on its Ω range: it applies a small test voltage (0.5 V, too little to turn on a diode) and works out R = V ÷ I. It reads OL (open) above 100 MΩ. As with a real meter, measure with the circuit unpowered, or other sources upset the reading.

**Type** `ohmmeter` · **Pins** `+`, `−`

### Wattmeter (power meter)

Measures the power flowing through it, like a plug-in power meter: wire the supply's live to L in, the load to L out, and N to neutral. After a transient run it shows the real power (W) and the power factor, with the apparent (VA) and reactive (var) power when you hover. A heater has a power factor of 1; a motor's current lags the voltage, so it draws more current than its watts suggest. Live simulation can only show V × I.

**Type** `wattmeter` · **Pins** `L in`, `L out`, `N`

### Loop gain probe

Measures a feedback loop's gain, to tell whether it is stable. Put it in series with the feedback path, where all of the loop's signal passes: between an op-amp's output and its feedback network, for example. It is a plain wire in every other analysis. An AC run plots the loop gain and reads off the crossover frequency, the phase margin and the gain margin. It works without breaking the loop, so the operating point stays as it is, and it can face either way. Sources need no AC magnitude for it.

**Type** `loop_probe` · **Pins** `1`, `2`

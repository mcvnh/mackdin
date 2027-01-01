/**
 * Longer write-ups for the example circuits, shown in the Examples dialog next to the preview.
 * Keyed by Example.id; the short `blurb` in examples.ts stays the one-line summary.
 */

export const EXAMPLE_GROUPS = ["Basics", "Switching and loads", "Sensors", "ICs", "Op-amps", "Logic and transistors", "Programmable board"] as const;
export type ExampleGroup = (typeof EXAMPLE_GROUPS)[number];

export interface ExampleInfo {
  group: ExampleGroup;
  /** paragraphs explaining how the circuit works */
  details: string[];
  /** short suggestions for things to change or watch */
  tryIt: string[];
}

export const EXAMPLE_INFO: Record<string, ExampleInfo> = {
  "rc-lowpass": {
    group: "Basics",
    details: [
      "A resistor in series with a capacitor to ground is the simplest filter there is. At low frequencies the capacitor barely conducts, so the output follows the input; at high frequencies it shorts the signal to ground.",
      "The corner frequency is fc = 1/(2πRC). With 1 kΩ and 1 µF that is about 159 Hz, so the 1 kHz input comes out roughly six times smaller and lagging behind the input.",
    ],
    tryIt: [
      "Switch to AC to see the Bode plot: −3 dB at 159 Hz, then −20 dB per decade.",
      "Open Sweep a value and sweep R1 to watch the corner frequency move.",
      "Swap R1 and C1 to turn it into a high-pass filter.",
    ],
  },
  "rlc-bandpass": {
    group: "Basics",
    details: [
      "A series inductor and capacitor cancel each other's reactance at one frequency, f₀ = 1/(2π√LC). There the current is limited only by the resistor, so the voltage across it peaks.",
      "Above and below f₀ either the inductor or the capacitor dominates and the output falls away, so the circuit passes a band around about 1.59 kHz.",
    ],
    tryIt: [
      "Lower the resistance to make the peak sharper (a higher Q).",
      "Change C and check that f₀ moves as 1/√C.",
      "Read the exact peak with the plot cursors.",
    ],
  },
  rectifier: {
    group: "Basics",
    details: [
      "A diode only conducts while the input is higher than the output, so it tops up the capacitor once per cycle at the positive peak of the 50 Hz sine.",
      "Between peaks the load drains the capacitor and the output sags: this is the ripple. The output also sits about 0.7 V below the input peak, the diode's forward drop.",
    ],
    tryIt: [
      "Make the capacitor larger and watch the ripple shrink.",
      "Plot the diode current (I(D1)) to see the short, tall charging pulses.",
      "Reduce the load resistance to draw more current and increase the ripple.",
    ],
  },
  "led-switch": {
    group: "Switching and loads",
    details: [
      "An LED needs a series resistor: without one the current is limited only by the supply and the LED burns out. The resistor sets the current to roughly (V − Vf)/R.",
      "With Live on, the switch is operated by double-clicking it, and the LED glows in proportion to its current.",
    ],
    tryIt: [
      "Double-click the switch to turn the LED on and off.",
      "Lower the resistor until the LED is flagged as over its maximum current.",
      "Change the LED colour: each colour has a different forward voltage.",
    ],
  },
  "lamps-fuse": {
    group: "Switching and loads",
    details: [
      "Each 12 V, 5 W lamp draws about 0.42 A, so two of them take 0.83 A, inside the 1 A fuse's rating.",
      "Closing the switch adds a third lamp in parallel. The total rises to about 1.25 A and the fuse blows, cutting power to all of them, just like an overloaded circuit in a house or a car.",
    ],
    tryIt: [
      "Double-click the switch to add the third lamp and blow the fuse.",
      "Double-click the fuse to replace it, or give it a higher rating.",
      "Turn on current flow in the Simulation panel to see where the current goes.",
    ],
  },
  "button-relay": {
    group: "Switching and loads",
    details: [
      "A relay lets a small control circuit switch a separate, bigger one. Pressing the button puts 5 V across the relay coil, which pulls the contact over.",
      "The changeover contact moves the 12 V lamp feed from the normally closed (NC) side to the normally open (NO) side, so one lamp goes out and the other lights.",
    ],
    tryIt: [
      "Press and hold the button to energise the coil.",
      "Raise the relay's pull-in voltage above 5 V and see that it no longer switches.",
    ],
  },
  "dc-motor": {
    group: "Switching and loads",
    details: [
      "A DC motor behaves like a resistor until it spins up. At standstill there is no back-EMF, so the start-up current is limited only by the winding resistance: about 6 A here.",
      "As the motor speeds up it generates a back-EMF that opposes the supply, and the current settles at the 0.1 A needed to overcome friction.",
    ],
    tryIt: [
      "Run the transient analysis to see the start-up surge and speed curve.",
      "Add a load torque in the properties panel and watch the speed drop and the current rise.",
    ],
  },
  "relay-fan": {
    group: "Switching and loads",
    details: [
      "This is how a car switches its radiator fan. The dashboard switch only carries the relay coil's 0.14 A, so its wiring can be thin, while the relay contact switches the motor's 4 A straight from the fused battery feed.",
      "The diode across the coil clamps the voltage spike when the coil switches off. Without it, the collapsing magnetic field could damage the switch.",
    ],
    tryIt: [
      "Double-click S1 to start the fan (about 3,500 rpm).",
      "Switch to Transient with S1 closed to see the motor's start-up surge.",
      "Remove D1 and look at the coil voltage at switch-off.",
    ],
  },
  wipers: {
    group: "Switching and loads",
    details: [
      "The wiper motor has a cam-operated park switch. While the blades are on the screen it connects PARK to 12V; at the rest position it connects PARK to ground. With the relay released, the low-speed brush is fed from PARK, so a motor switched off mid-sweep keeps running until the blades park. There PARK grounds the brush, shorting the armature, and the motor brakes to a stop at once.",
      "Q1 pulls the relay in whenever its drive line (DRV) is high. Three things can drive it, each through its own diode: the stalk's LO position (continuous wiping), the 555 timer in INT, and the wash timer.",
      "In INT the 555 runs as an astable with a diode across the delay pot. It gives a short pulse (RA × CT), just long enough to start a sweep, then a long pause (DELAY × CT). The park switch finishes each sweep.",
      "Pressing WASH runs the pump and charges CW through D5. CW keeps the relay in for a few seconds after the button is released, so the wipers clear the washer fluid with about three sweeps and then park.",
      "HI feeds the high-speed brush directly from the stalk's first pole, while the second pole disconnects the low brush.",
    ],
    tryIt: [
      "Run the transient analysis: the 1 s wash press gives three sweeps, then the blades park.",
      "Double-click the stalk to step it to INT and run again: one sweep about every 4 s. Turn the DELAY pot to change the pause.",
      "Set the stalk to LO or HI with Live on to see the wipe rate, about 48 and 61 a minute.",
      "Make CW bigger for more sweeps after washing.",
      "Raise the blade drag torque (a dry screen) and watch the motor current climb.",
    ],
  },
  "house-wiring": {
    group: "Switching and loads",
    details: [
      "Power arrives between live (L) and neutral (N). Neutral is joined to earth only at the supply; the ground symbols here are earth. Every load sits between a live feed and N, so all of them are in parallel and each gets the full 220 V.",
      "The consumer unit has a main switch, then a 30 mA RCD on both live and neutral, then one circuit breaker per room: 10 A for the living room and bedroom, 16 A for the kitchen, where the heavy appliances are. Switches and breakers are in the live wire, so a switched-off light has no voltage on it.",
      "A breaker trips on a lasting overload, after a delay that is shorter the bigger the overload, and at once on a short circuit. That is why it can hold a kettle's switch-on surge. The RCD does something different: it checks that all the current going out on live comes back on neutral. Any difference is leaking to earth, perhaps through a person, and at 30 mA it trips within about 40 ms.",
      "Appliances are given by their rated power. Heaters, kettles and toasters are resistive. The fridge and fan have motors (power factor 0.8 and 0.7), so their current lags the voltage, and they draw more current than their watts suggest.",
      "The bedroom ceiling light uses two-way switching: two changeover switches joined by two wires. Flipping either switch changes the light.",
      "Live simulation treats the mains as its RMS value, which gives the same power and the currents a meter would read, so breakers and the RCD trip as they would.",
      "PMAIN is a power meter for the whole house and VMAINS a voltmeter on the supply. Live, the power meter can only show volts × amps (VA). A transient run gives the real power in watts and the power factor.",
    ],
    tryIt: [
      "Double-click S4_DOOR or S5_BED: each one toggles the bedroom light.",
      "In the kitchen, switch on the kettle and the microwave (about 16 A with the light and fridge), then the toaster: at 20 A, CB_KITCHEN trips. Switch the toaster off and double-click the breaker to reset it.",
      "Switch the heater on (PLUG2), then close FAULT: its live wire touches the metal case. With the earth wire in place the fault current is huge, so both CB_BED and the RCD trip. Reset them, open EARTH (a broken earth wire) and try again: now 220 mA would flow through PERSON. That is far too little for the breaker, but the RCD trips.",
      "Switch to a transient analysis from 0 to 100 ms: VMAINS reads 220 V RMS, and the plot shows the 311 V peak sine wave behind it. PMAIN shows the real power and power factor; switch on the fan and the power factor drops, because its current peaks about 45° after the voltage.",
      "With the transient run done, choose Spectrum above the plot to see the mains' single 50 Hz line, and hover over a meter for its peak, frequency and distortion.",
      "Run the earth fault as a transient (FAULT closed, EARTH open, 0 to 100 ms) and press Play on schematic: watch the current through PERSON stop as the RCD opens.",
    ],
  },
  ecm: {
    group: "Switching and loads",
    details: [
      "The ECM, the sensors, the injector, the ignition coil and the EGR valve are components: boxes with a circuit of ordinary parts inside. Select one and choose Edit inside to see how it works. The fuses, relays, motors, throttle potentiometer and temperature sensors are library parts, so you can drag their values live.",
      "Power: the ignition switch wakes the ECM, which grounds the main relay's coil. The relay's contact then feeds the switched 12 V (EFI) to the injector, the coil, the EGR valve, the MAF and the oxygen sensor heater. Each circuit has its own fuse. Inside the ECM, a zener and a pass transistor make the 5 V reference (VREF) for the sensors.",
      "Sensors: the throttle (TPS) and pedal (APP) sensors are potentiometers on VREF; the pedal has two tracks so the ECM can tell a fault from a real movement. The coolant (ECT) and intake air (IAT) sensors are NTC thermistors pulled up inside the ECM. The MAF gives about 1.8 V at idle, and the oxygen sensor swings between 0.1 V (lean) and 0.9 V (rich).",
      "Engine position: the inductive crank sensor makes an AC signal from a toothed wheel, and the ECM rectifies it to know the engine is turning: only then does it ground the fuel pump relay. The Hall effect cam sensor pulls CMP low for a short window once per cam turn.",
      "Fuel and spark: the window's falling edge triggers a 555 one-shot whose threshold is the MAF voltage, so more air gives a longer injector pulse (about 2.2 ms at idle, 7 ms or more at full load). During the same window a Darlington driver charges the ignition coil to about 6 A (the dwell). When the window ends the current stops, the primary flies back, and the 1:100 secondary fires the plug at about 8 kV.",
      "Fan and EGR: LM393 comparators compare the coolant sensor's voltage with fixed thresholds. Above about 96 °C the fan relay pulls in. The EGR valve opens only when the engine is warm (above about 70 °C) and the throttle is not wide open: two open-collector outputs share one pull-up, so either one can close it. THERMO_SW is a backup radiator switch that runs the fan by itself.",
      "CAN: the ECM's transceiver drives CAN H up to about 3.5 V and CAN L down to about 1.5 V for a dominant bit; for a recessive bit both float at 2.5 V. There is a 120 Ω terminator at each end of the bus. The frames here are simplified (no bit stuffing or CRC) and slowed to 2 kbit/s, so they show up next to the engine signals. Real CAN runs at 500 kbit/s.",
    ],
    tryIt: [
      "Run the transient analysis (0.3 s, about 2 s to run) and compare the cam window, the injector pulse and the coil primary's flyback, once per cam turn.",
      "Set the MAF's flow to 100 g/s and run again: the injector pulses get about three times longer.",
      "With Live on, drag the ECT temperature below 96 °C: the fan relay drops out. Below 70 °C the EGR valve closes too. So does setting TPS above 80 %, wide-open throttle.",
      "Set rpm to 0 on both CKP and CMP (a stalled engine): the fuel pump stops, as a safety measure after a crash.",
      "Plot CAN H and CAN L together and zoom into a frame: the two lines mirror each other around 2.5 V.",
    ],
  },
  "mains-surge": {
    group: "Switching and loads",
    details: [
      "SURGE is the standard test surge for mains equipment, 1.2/50 µs (it rises in about 1.2 µs and falls to half in 50 µs), and RLINE stands for the 2 Ω of the line it comes along. It strikes at 5 ms, at the top of the mains sine.",
      "A varistor passes almost nothing at the mains' 325 V peak. A little above its 430 V it starts to conduct, and ever harder, so the voltage across it hardly rises while the surge's current flows through it and is lost over RLINE.",
      "RV1 comes after the fuse. A varistor wears out a little with every surge and fails short in the end, and then the fuse has to cut it off.",
    ],
    tryIt: [
      "Zoom in on 5 ms, and measure the peak at the load. Then open S1 and run again.",
      "Select RV1 to see its worst surge and the energy it took in.",
      "Set RV1's varistor voltage to 330 V and its clamping voltage to 545 V. The load gets a lower peak, but MackDin warns: on 230 V mains such a varistor can burn.",
      "Double the surge to 4 kV and see how much more the varistor has to take.",
    ],
  },
  "night-light": {
    group: "Sensors",
    details: [
      "A light-dependent resistor (LDR) has a high resistance in the dark and a low one in bright light. With the 47 kΩ resistor it forms a voltage divider that drives the transistor's base.",
      "In the dark the divider's voltage rises, the transistor turns on and the LED lights. In daylight the base voltage drops below about 0.6 V and the LED goes out.",
    ],
    tryIt: [
      "Select the LDR and drag its light slider down until the LED turns on.",
      "Change the 47 kΩ resistor to set how dark it must get.",
    ],
  },
  "temp-alarm": {
    group: "Sensors",
    details: [
      "An NTC thermistor's resistance falls as it warms up, so the voltage of its divider changes with temperature. An LM393 comparator compares that voltage with a fixed reference.",
      "When the thermistor passes about 40 °C, the comparator's open-collector output pulls low and switches on the buzzer.",
    ],
    tryIt: [
      "Drag the thermistor's temperature above 40 °C to sound the alarm.",
      "Turn on the buzzer's Sound to hear it.",
      "Change the reference divider to move the trip point.",
    ],
  },
  "555-blinker": {
    group: "ICs",
    details: [
      "In astable mode the 555 charges the timing capacitor through R1 and R2 and discharges it through R2 alone, switching whenever the capacitor crosses 1/3 and 2/3 of the supply.",
      "Its output is a square wave at f ≈ 1.44/((R1 + 2·R2)·C), about 2 Hz here, which blinks the LED.",
    ],
    tryIt: [
      "Plot the capacitor voltage to see it ramp between 1/3 and 2/3 of the supply.",
      "Halve the capacitor to double the blink rate.",
      "Raise R1: the LED stays on longer, since R1 only affects the charging time.",
    ],
  },
  regulators: {
    group: "ICs",
    details: [
      "A linear regulator holds its output steady while its input changes, burning the difference as heat. The 7805 gives a fixed 5 V.",
      "The LM317 is adjustable: it keeps 1.25 V between its output and adjust pins, so the divider sets Vout = 1.25 V × (1 + 390/240) ≈ 3.3 V.",
      "The battery sags under the load, but both outputs hold steady as long as the input stays a couple of volts above them.",
    ],
    tryIt: [
      "Lower the battery voltage until the regulators drop out.",
      "Change the LM317's 390 Ω resistor to set another output voltage.",
    ],
  },
  "slew-rate": {
    group: "Op-amps",
    details: [
      "An op-amp's output can only change so fast: its slew rate. The same ±5 V square wave drives two voltage followers built with different op-amps.",
      "The TL072 slews at about 13 V/µs and follows almost instantly. The older LM741 manages about 0.5 V/µs, so it takes some 20 µs to swing 10 V.",
    ],
    tryIt: [
      "Zoom into an edge and measure the ramp with the two cursors.",
      "Raise the input frequency until the LM741's output turns into a triangle wave.",
    ],
  },
  "function-generator": {
    group: "Op-amps",
    details: [
      "U1 is an integrator: with a steady voltage on R1, its output is a straight ramp. U2 is a comparator with hysteresis: R2 and R3 make it flip when the triangle reaches half of the square wave's height. The square wave then turns the ramp around.",
      "One period takes 2 · R1 · C1 here, because R3 is twice R2. That is 0.94 ms, or about 1.06 kHz. The supply voltage isn't in it: with more volts the ramp is steeper, but it has further to go.",
      "At the very start both op-amps are exactly balanced, and nothing would happen. On a board noise upsets that at once. The simulator gives U2 a short push instead, and a note says so.",
    ],
    tryIt: [
      "Change C1 to 1n: ten times the frequency. Look at the square wave's edges, which the op-amp can only change so fast.",
      "Raise R3 to 40k: the triangle gets smaller and the frequency higher.",
      "Put a 10k resistor from U1's + input to ground and 1k from there to VCC: one ramp gets steeper than the other.",
    ],
  },
  "rgb-mix": {
    group: "Logic and transistors",
    details: [
      "An RGB LED holds red, green and blue LEDs in one package with a common cathode. Each colour has its own potentiometer and resistor setting its current.",
      "The canvas mixes the three currents into the colour you would see, so you can dial in any colour.",
    ],
    tryIt: [
      "Turn on Live and drag the three wiper sliders.",
      "Set all three to the same current for white.",
    ],
  },
  schmitt: {
    group: "Logic and transistors",
    details: [
      "A slow 100 Hz sine with 3 kHz noise on top feeds two inverters. A plain gate switches at one threshold, so the noise makes it switch back and forth at every crossing.",
      "A Schmitt trigger has two thresholds: it switches high at about 3 V and low at about 2 V. This hysteresis ignores noise smaller than the gap and gives one clean edge each way.",
    ],
    tryIt: [
      "Compare the two outputs on the Stack view.",
      "Raise Vnoise's amplitude above the 1 V hysteresis gap and the Schmitt trigger chatters too.",
    ],
  },
  "opamp-inverting": {
    group: "Op-amps",
    details: [
      "Negative feedback through Rf holds the op-amp's inverting input at 0 V (a virtual ground). The input current Vin/Rin must all flow through Rf, which sets the output.",
      "The gain is −Rf/Rin = −10, so the 0.2 V input becomes a 2 V output, inverted.",
    ],
    tryIt: [
      "Change Rf to set another gain.",
      "Raise the input amplitude until the output clips at the supply rails.",
    ],
  },
  "phase-margin": {
    group: "Op-amps",
    details: [
      "A follower feeds its whole output back to its inverting input. The op-amp's output resistance and the 10 nF load make a low-pass inside that loop, so what comes back is late. If it is late by half a cycle (−180°) while the loop still amplifies, the circuit oscillates.",
      "The loop gain probe LP1 sits in the feedback wire. An AC run plots the loop gain and shows the phase margin: how far the phase still is from −180° where the gain crosses 0 dB. Here it is about 22°, so a step on the input rings for a long time.",
      "RISO, between the op-amp and the capacitor, lets the feedback see the op-amp's output directly at high frequencies, and the margin comes back.",
    ],
    tryIt: [
      "Switch to Transient to see the output ring after each step.",
      "Set RISO to 47 Ω: the phase margin rises to over 80° and the ringing goes.",
      "Sweep CL over 1n 10n 100n to see how much load the follower takes.",
    ],
  },
  "bjt-amp": {
    group: "Logic and transistors",
    details: [
      "A voltage divider biases the 2N3904 so it sits halfway between off and saturated. A small change in base voltage then makes a large change in collector current, and so in collector voltage.",
      "The emitter resistor stabilises the bias, and its bypass capacitor removes it from the signal path so the gain stays high. The 10 mV input comes out about 100 times larger and inverted.",
    ],
    tryIt: [
      "Remove the emitter bypass capacitor: the gain drops but becomes more predictable.",
      "Raise the input until the output starts to distort.",
      "Run an AC analysis to see the amplifier's bandwidth.",
    ],
  },
  "cmos-inverter": {
    group: "Logic and transistors",
    details: [
      "A CMOS inverter stacks a P-channel MOSFET above an N-channel one. With a low input the P-channel conducts and pulls the output high; with a high input the N-channel pulls it low.",
      "Sweeping the input from 0 to 5 V traces the transfer curve, which switches sharply near VDD/2.",
    ],
    tryIt: [
      "Plot the supply current: it only flows near the switching point.",
      "Change the transistor models to move the threshold.",
    ],
  },
  "cable-reflections": {
    group: "Basics",
    details: [
      "Until the reflection returns, the generator can't know what is at the far end. It sees only the cable's impedance, so its 50 Ω and the cable's 50 Ω halve the 5 V: every run starts with 2.5 V at the near end.",
      "The part of the wave that comes back is (RL − Z0) / (RL + Z0). That is 0 for 50 Ω, almost +1 for 10 kΩ, and −0.67 for 10 Ω.",
      "The generator's own 50 Ω absorbs what returns, so everything is settled after one trip there and back. Without it, the wave would go on bouncing.",
    ],
    tryIt: [
      "Set V1's series resistance to 5: the near end no longer absorbs the reflections, and the open end rings for many trips.",
      "Set the cable's delay to 5n, for 1 m: the steps come ten times sooner. When the delay is much shorter than the signal's rise time, reflections can be ignored.",
      "Set RL to 100: the reflection coefficient is 1/3, and the far end settles at 3.33 V.",
    ],
  },
  "tl431-supply": {
    group: "ICs",
    details: [
      "R2 and R3 halve the output, and the TL431 compares that with its own 2.495 V. When the output rises, it takes more of the current from R1, less is left for Q1's base, and the output comes down again. So the output is 2.495 V × (1 + R2/R3), about 5 V.",
      "Q1 only passes the current on, so a small chip can control a bigger load. The price is heat: Q1 has the difference between input and output across it, at the full load current.",
    ],
    tryIt: [
      "Set R2 to 3.3k: the output becomes 3.3 V.",
      "Set R1 to 22k. Too little current is left for Q1's base, and the output drops.",
      "Lower V1's offset to 6 V: whenever the input falls below about 6 V, the output follows it down.",
    ],
  },
  "dual-supply": {
    group: "ICs",
    details: [
      "The two halves of the secondary swing opposite ways. Whenever S1 is positive, S2 is negative, and half a cycle later they swap. The bridge always passes the positive one to C1 and the negative one to C2.",
      "Each capacitor is filled twice per cycle, 100 times a second, to the peak of one half: 12 V × √2, less one diode drop of 0.7 V, is 16.3 V. The winding's own resistance takes about a volt of that under load.",
    ],
    tryIt: [
      "Remove RL2: only the plus side is loaded now, and the minus side rises.",
      "Plot the current of each load and the ripple, with Measure once settled.",
      "Add a 7812 after C1 for a steady +12 V.",
    ],
  },
  "digit-counter": {
    group: "Logic and transistors",
    details: [
      "The counter's outputs Q3 to Q0 are a binary number. The CD4511 knows which of the seven segments each number needs, and every segment has its own resistor: 330 Ω lets through about 9 mA.",
      "Without the AND gate the counter would go on to 15, and the decoder shows nothing for 10 and more. Ten is 1010 in binary, so Q3 and Q1 are both 1 for the first time there. The gate then resets the counter at once, and the 10 lasts well under a microsecond.",
    ],
    tryIt: [
      "Move the gate's inputs to Q2 and Q1: it counts from 0 to 5, like the tens of a clock's minutes.",
      "Set the clock's period to 1 and its width to 0.5 to count seconds.",
      "Put a push button from BL̅ to ground. Hold it to make the display dark while the counter goes on.",
    ],
  },
  "esp32-blink": {
    group: "Programmable board",
    details: [
      "The program sets GPIO 2 to 3.3 V, waits half a second, sets it to 0 V and waits again. The LED needs its 330 Ω resistor: it limits the current to about 4 mA, and a pin can give 40 mA at most.",
      "The simulated board keeps to the same clock as the circuit, so a second of sleep in the program is a second in the simulation.",
    ],
    tryIt: [
      "Change the two sleep times, then press Run code again.",
      "Add print(\"on\") after led.on() and watch the output.",
      "Open the Scope tab and probe GPIO 2.",
    ],
  },
  "esp32-button": {
    group: "Programmable board",
    details: [
      "With nothing pressed, the pull-up inside the ESP32 holds GPIO 4 at 3.3 V and the program reads 1. The button connects the pin to ground, so pressed reads 0.",
      "The program remembers the last reading and acts only when it changes from 1 to 0. Without that, holding the button would switch the LED on and off hundreds of times a second.",
    ],
    tryIt: [
      "Hold SW1 down: the LED changes once.",
      "Take out Pin.PULL_UP and run it again: the pin then floats, and the button does nothing useful.",
      "Make the LED light only while the button is held.",
    ],
  },
  "esp32-night-light": {
    group: "Programmable board",
    details: [
      "The light sensor's resistance rises in the dark, so the voltage at GPIO 34 falls. The ADC turns 0 to 3.3 V into a number from 0 to 4095.",
      "Two limits instead of one keep the LED from flickering at dusk, when the reading wanders around a single limit.",
    ],
    tryIt: [
      "Drag the light slider down until the LED lights, then up again: it goes out at a brighter level.",
      "Set DARK and LIGHT to the same number.",
      "Use PWM to make the LED brighter as it gets darker.",
    ],
  },
  "esp32-level": {
    group: "Programmable board",
    details: [
      "At rest, an accelerometer feels only gravity: 1 g straight up. How that spreads over its three axes gives the two angles, by atan2.",
      "Each axis is a number of 16 bits. In the range used here, ±2 g, 16384 stands for 1 g.",
      "The sensor sleeps after power-up and then answers with zeros. Writing 0 to its register 0x6B wakes it.",
      "A real one has noise and an offset of a few hundredths of a g, and shaking disturbs it. Average several readings, and take away what it shows when it lies flat.",
    ],
    tryIt: [
      "Take out the line that wakes it: both angles stay 0.",
      "Turn it upside down, with the sideways tilt at 180°.",
      "Print the turning rate: struct.unpack(\">h\", i2c.readfrom_mem(MPU, 0x47, 2))[0] / 131 is in degrees per second.",
    ],
  },
  "esp32-power-meter": {
    group: "Programmable board",
    details: [
      "The current runs through a shunt of 0.1 Ω inside the sensor. At 417 mA, one lamp's current, that drops 42 mV: the sensor measures this small voltage and the lamps hardly notice it.",
      "The sensor sits in the plus wire, the high side. The lamps stay joined to ground, and a short to ground behind the sensor would be seen, too.",
      "Register 5 tells the sensor how much current one step stands for. Until it is written, the current register stays 0.",
      "Power times time is energy. The program adds up a little for each turn of its loop: 3600 J are one watt-hour.",
    ],
    tryIt: [
      "Close S1: the current and the power double.",
      "Swap the wires at VIN+ and VIN−: the current turns negative.",
      "Lower V1 to 6 V. The simulated lamp is a plain resistor, so the power falls to a quarter; a real filament is colder then and takes more.",
    ],
  },
  "esp32-altimeter": {
    group: "Programmable board",
    details: [
      "The height comes from the pressure by the formula of the standard atmosphere: 44330 m × (1 − (p / p0)^0.1903). At 955 hPa that is 497 m.",
      "p0 is the pressure at sea level, and the weather changes it by ±30 hPa: that is 250 m. An altimeter is therefore set at a known height before a walk.",
      "The sensor gives raw numbers. Each chip was measured at the factory and carries its own calibration, which the driver in bme280.py reads once and then uses.",
      "The driver starts one measurement and waits 10 ms for it. The chip sleeps in between, so that it doesn't warm itself.",
    ],
    tryIt: [
      "Set the pressure to 314 hPa: that makes about 8,860 m, the height of Mount Everest.",
      "Take out the 10 ms: the program then shows the measurement before.",
      "Show how far it has climbed since the program started.",
    ],
  },
  "esp32-clock": {
    group: "Programmable board",
    details: [
      "The clock keeps each part of the time as two decimal digits in one byte: 0x59 is 59. This is called BCD.",
      "All seven bytes are read in one go. The chip holds them still meanwhile, so that a new minute can't come between two of them.",
      "Bit 7 of register 0x0F is set when the clock stood still: a new module, or an empty battery. The program then sets a time.",
    ],
    tryIt: [
      "Select the clock and set Time at the start to Never set: the program finds out and sets it itself.",
      "Set a date and time just before midnight on 28 February 2028, and watch what follows.",
      "Show the hours as 1 to 12 with AM and PM.",
    ],
  },
  "esp32-thermometer": {
    group: "Programmable board",
    details: [
      "Every module on an I2C bus has an address: 0x3C for the display and 0x48 for the sensor. The board calls one of them, and only that one answers.",
      "The sensor gives the temperature in eleven bits, in steps of 0.125 °C, with the sign in the highest one.",
      "Each module pulls both wires up to 3.3 V through resistors of its own. An I2C bus needs those: no chip on it ever drives a wire high.",
    ],
    tryIt: [
      "Drag the temperature below zero.",
      "Give U3 another address: the program stops, because nothing answers at 0x48.",
      "Swap SCL and SDA in the code and read what it prints.",
    ],
  },
  "esp32-keypad": {
    group: "Programmable board",
    details: [
      "Sixteen keys need only eight wires: each key joins one row to one column. The program pulls the rows low in turn, and a column that goes low with a row gives away the key.",
      "The columns have the board's pull-ups, about 45 kΩ. A pressed key is about 100 Ω, so the column then follows its row.",
    ],
    tryIt: [
      "Change CODE, and run it again.",
      "Take out Pin.PULL_UP: the columns float, and the program sees keys that nobody pressed.",
      "Lock it by itself after five seconds, with time.ticks_ms().",
    ],
  },
  "esp32-encoder": {
    group: "Programmable board",
    details: [
      "Each click closes and opens both contacts once, one a little before the other. When CLK falls and DT is still high, the knob went clockwise. When DT is low already, it went the other way.",
      "The program can't miss a click while it sleeps: the interrupt counts them, and the loop only shows the result.",
    ],
    tryIt: [
      "Look at V(U1.19) and V(U1.18) on the scope while you drag the slider.",
      "Swap CLK and DT in the code: the knob works the wrong way round.",
      "Real contacts bounce. Ignore a second edge within 2 ms with time.ticks_diff().",
    ],
  },
  "esp32-ds18b20": {
    group: "Programmable board",
    details: [
      "Each sensor has a number of 64 bits from the factory. The program first asks for all the numbers, then reads the sensors one by one with theirs.",
      "A measurement takes 750 ms. Read sooner, a sensor gives its last value, and right after power-up that is 85 °C.",
    ],
    tryIt: [
      "Take out sleep_ms(750): the first line then says 85.0 C.",
      "Delete R1. The wire has only the weak pull-up inside the board then, and a note says what a real one needs.",
      "Copy a sensor onto the same wire and run it again: the code needs no change.",
    ],
  },
  "esp32-stepper": {
    group: "Programmable board",
    details: [
      "Each step moves the magnet inside to the next pair of coils. A gear makes 2048 such steps one turn of the shaft, so the program knows the angle without any sensor. Many real motors have a slightly different gear and need about 2038: let yours turn ten times, and correct the number.",
      "A pin of the board can't drive a coil: each takes about 85 mA. The ULN2003 on the driver board has a transistor for each, and a diode that catches the coil's kick when it is switched off.",
    ],
    tryIt: [
      "Change sleep_ms(5) to sleep_us(700). The coils switch too quickly, and the shaft stops following.",
      "Switch on one coil at a time: drop the part after \"or\".",
      "Look at the current of M1: it is the same when the motor stands still.",
    ],
  },
  "esp32-humidity": {
    group: "Programmable board",
    details: [
      "To start a reading the board pulls the wire low for 18 ms and lets go. The sensor then sends 40 bits: humidity, temperature and a check byte. Something has to pull the wire up in between: here a 10 kΩ resistor on the sensor's module.",
      "measure() raises an OSError when nothing answers. Real wires do come loose, so the program catches it and tries again.",
    ],
    tryIt: [
      "Drag the humidity from 50% to 70%. The LED follows at the next reading.",
      "Delete the wire to the sensor's DATA pin while the program runs, then undo.",
      "Change the 2 in time.sleep(2) to 0.5 and read the note in the output.",
    ],
  },
  "esp32-weather": {
    group: "Programmable board",
    details: [
      "The display's controller, an HD44780, wants six wires. A PCF8574 on its back gets them over two: each byte the board sends sets eight outputs, and one of those switches the backlight.",
      "The controller has its own set of characters. Number 223 is the degree sign, and numbers 0 to 7 are yours to draw with custom_char().",
      "Text on an LCD stays until something is written over it. The program writes whole lines, with spaces at the end, so nothing old is left.",
    ],
    tryIt: [
      "Set U2 to Made for: 5 V. It still answers, but at 3.3 V nobody can read it.",
      "Add lcd.backlight_off() at the end of the program and look closely.",
      "Take the spaces out of a text and change the number of its digits.",
    ],
  },
  "esp32-shift-register": {
    group: "Programmable board",
    details: [
      "Each rising edge on SRCLK moves the bits one place along and takes the next one from SER. The outputs keep showing the old digit until RCLK rises, so the display doesn't flicker while the bits move.",
      "The chip runs from 3V3, as the board's pins do. At 5 V its data sheet asks for 3.5 V on an input, which a 3.3 V pin doesn't reach.",
      "Each segment takes about 4 mA through its 330 Ω. The whole chip may take 70 mA: with brighter LEDs, eight at once can be too much for it.",
    ],
    tryIt: [
      "Plot the voltage on SRCLK and SER, and count eight clock pulses for each digit.",
      "Connect a second 74HC595: its SER to QH' of the first, and the two clocks to the same pins. Send two bytes before the pulse on latch.",
      "Move OE̅ from ground to a PWM pin to dim the display.",
    ],
  },
  "esp32-neopixel": {
    group: "Programmable board",
    details: [
      "Each LED has a chip inside. It keeps the first 24 bits it gets, eight for each colour, and hands the rest on to the next LED. That is how one wire sets them all: 8 LEDs take 0.24 ms.",
      "One colour at its brightest takes 20 mA, so a white LED takes 60 mA and this strip 0.48 A. With the board's own 55 mA that is already more than the 0.5 A of a USB port. The rainbow here takes far less. For white light or more LEDs, use a 5 V supply of their own, and connect the grounds.",
    ],
    tryIt: [
      "Turn RV1 up and watch the current on the strip's supply.",
      "Change the 32 in the code to 8: the colours lie closer together.",
      "Add a second strip: connect its DIN to DOUT of the first, and write 16 in place of 8.",
    ],
  },
  "esp32-parking": {
    group: "Programmable board",
    details: [
      "Sound covers 343 m in a second, so one centimetre there and back takes 58 µs. The sensor holds ECHO high for that long, and time_pulse_us measures it: 5.8 ms for one metre.",
      "A timer calls blink() by itself, also while the program measures or sleeps. That is why the LED keeps its beat. Keep such a function short: the rest of the program waits for it.",
      "ECHO is a 5 V signal and the board's pins take 3.6 V at most. R1 and R2 divide it by 1.5, to 3.3 V.",
    ],
    tryIt: [
      "Drag the distance from 150 down to 5 cm.",
      "Set the sensor's object to Nothing in range: ECHO then stays high for 38 ms, longer than the program waits.",
      "Remove R2 and read the warning on the board: the pin gets 5 V.",
    ],
  },
  "esp32-motor": {
    group: "Programmable board",
    details: [
      "Four switches in the shape of an H, with the motor as the bar in the middle. Close one pair across and the current runs through the motor one way; close the other pair and it runs the other way. IN1 and IN2 choose the pair, and EN switches it on and off.",
      "The program puts a 100 Hz PWM signal on EN. The longer it is on in each period, the faster the motor turns.",
      "The L298N's transistors keep about 2 V for themselves, so this motor gets 7 of the 9 V, and the chip turns the rest into heat. A TB6612 has MOSFETs and loses far less.",
    ],
    tryIt: [
      "Push the stick from one end to the other and watch the motor slow down, stop and turn the other way.",
      "Let the stick go back to the middle, then try the button: the motor runs out by itself in the first case and stops at once in the second.",
      "Change the driver's chip to the TB6612 and compare the voltage across the motor.",
    ],
  },
  "esp32-motion": {
    group: "Programmable board",
    details: [
      "The detector looks for changes in the warmth it sees, through a lens that divides the room into stripes. Someone who walks from one stripe to the next changes it, and OUT goes high. Someone who sits still doesn't.",
      "It takes its power from 5V, but makes 3.3 V for itself, so its output suits the board's pin as it is.",
      "The sensor does the waiting: OUT stays high for the set time after the last movement, so the program only has to read it.",
    ],
    tryIt: [
      "Hold the mouse on U2, let go, and count the seconds until it is quiet.",
      "Set how long it stays on to 10 s.",
      "Move its VCC from 5V to 3V3: it needs 4.5 V, and stops working.",
    ],
  },
  "esp32-servo": {
    group: "Programmable board",
    details: [
      "A servo has a motor, gears and a small controller in one case. The controller measures each pulse on the signal wire and turns the horn to the angle it stands for. How often the pulses come matters little; how long they are is everything.",
      "While it turns, the servo takes about 0.2 A, and 0.65 A when something holds it. A GPIO pin gives 40 mA at most and the 3V3 pin feeds the chip itself, so the servo gets its power from 5V. A USB port gives 0.5 A: for a bigger servo, or for two, use a 5 V supply of their own and connect the grounds.",
    ],
    tryIt: [
      "Drag RV1's slider from end to end quickly: the horn follows at its own speed, 60° in a tenth of a second.",
      "Move the servo's V+ from 5V to 3V3 and read what the Log says.",
      "Set the servo's load torque to 0.1 N·m. It turns more slowly and takes more current, also while it holds still.",
    ],
  },
  "esp32-fan": {
    group: "Programmable board",
    details: [
      "PWM switches the motor fully on and off a hundred times a second. Its inertia smooths that out, so it turns faster the longer it is on in each period. Between the pulses its current flows on through D1.",
      "Rpd holds the gate low while the pin floats, as it does until the program sets it up. Without it the MOSFET could switch the motor on by itself.",
    ],
    tryIt: [
      "Drag RV1's slider and watch the motor's speed. Below about a tenth it stands still: the pulses are too short to get the blades moving.",
      "Set the frequency to 1000. The motor's current gets smoother, but the simulation then runs slower than real time.",
      "Remove Rs and look at the MOSFET's drain voltage: it rings each time the motor's current reaches zero.",
    ],
  },
};

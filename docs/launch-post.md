# Launch post drafts

Drafts for announcing the latest OpenCircuits release. Pick one, attach `docs/screenshot.png`, and add the link.

## Short (X / Bluesky / Mastodon)

OpenCircuits can now play a simulation back on the schematic ⚡

Run a transient, press Play, and watch it happen: current dots flow, lamps glow, and windscreen wipers sweep three times after a wash, then park.

New examples include a car's complete wiper circuit and a 220 V house with breakers, an RCD and an earth fault you can switch on.

Free and in the browser, powered by ngspice. Built with a lot of help from Claude. Thank you, Claude!

## Longer (LinkedIn / blog / Reddit)

**OpenCircuits: watch your circuit simulation play out on the schematic**

OpenCircuits is a free circuit simulator that runs in the browser, using the real SPICE engine (ngspice, compiled to WebAssembly). This release is about seeing what a circuit does over time, not just reading it off a plot.

- **Play on schematic.** After a transient run, drag the time slider or press Play. Voltages, current dots, glowing lamps and spinning motors follow the moment you pick, and a line marks that moment on the plot.
- **Windscreen wipers example.** A car's full wiper circuit: a 4-position stalk (OFF, INT, LO, HI), a self-parking two-speed motor, a 555 interval timer, and wipe-after-wash. Press the washer for a second and watch three sweeps, then the blades park.
- **House wiring example.** A living room, bedroom and kitchen on 220 V. It has a main switch, a 30 mA RCD, a breaker for each room, two-way switching for the bedroom light, and appliances with real power factors. Switch everything on in the kitchen to trip its breaker. Or make the heater faulty, break the earth wire, and see the RCD save the person touching it.
- **New parts:** mains supply, circuit breaker (thermal and magnetic trip), RCD, appliance (by power and power factor), rotary switch, and wiper motor.
- **More honest results.** If the simulator gives up part-way through a run, OpenCircuits now says so instead of quietly showing a shorter plot.

A big thank-you to Claude, which helped design, build and test these features: the parts' SPICE models, the examples, and the playback.

Try it: <link>

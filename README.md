<p align="center">
  <picture>
    <img src="docs/guide/images/breadboard.png" alt="A free circuit simulator that runs entirely in your browser. It has a schematic editor with auto-routed wires, a real SPICE engine (ngspice compiled to WebAssembly) and an interactive waveform viewer.">
  </picture>
</p>


# MackDin

A free circuit simulator that runs entirely in your browser. It has a schematic editor with auto-routed wires, a real SPICE engine (ngspice compiled to WebAssembly) and an interactive waveform viewer. There's nothing to install and no account needed. Simulations run on your own machine, and your circuits stay in your browser unless you choose to sign in and save them to an account.

- **Draw** a schematic: drag parts in, then drag from pin to pin to wire them.
- **Watch it live**: voltages, currents, glowing LEDs and lamps, spinning motors and moving current dots update as you edit.
- **Analyse** it with DC operating point, DC sweep, AC (Bode), noise and transient runs, or anything ngspice supports from the netlist editor.
- **Build** it for real: turn the schematic into a breadboard or perfboard layout, with the wiring worked out and checked, or export it for a PCB.
- **Keep** your work in *My circuits* in browser storage or, on sites that set up accounts, in your account to open it on any device. Export it all to a file, share a circuit as a short link, or embed it in a web page.

![MackDin playing back the windscreen wipers example 2.2 s into its transient run: current dots on the wires, the wiper motor at 48 wipes a minute with its blade drawn mid-sweep, and a plot of the relay drive, low-speed brush, park switch and washer with a line marking the moment shown](docs/screenshot.png)

*The **Windscreen wipers** example, played back on the schematic. A 1 s press of the washer button gives three wipes, then the blades park. At 2.2 s, shown here, the washer has stopped and the blade is on its second sweep. (Regenerate this picture with `node scripts/screenshot.mjs`.)*

## Quick start

```bash
pnpm install
pnpm dev            # http://localhost:5173 (the editor is at /app)
```

Open the editor, pick **Examples → Relay-controlled cooling fan** and double-click switch **S1**. The relay pulls in and the fan spins up. Or open **Windscreen wipers**, run it and press **Play on schematic**. Press `?` at any time for every keyboard shortcut.

Requirements: Node 20+ and pnpm. The production build is a static site (see [Deploying](#deploying)).

## Using MackDin

This is an overview. The [full documentation](docs/README.md) has a tutorial, guides and reference pages.

### Drawing a circuit

| To… | Do this |
| --- | --- |
| Add a part | Drag it from the **Parts** panel, click it then click the canvas, or press `/` and type its name or a model number (`2n3904`, `lm358`, `battery`) and press Enter |
| Wire | Drag from one pin to another. Wires route themselves around parts and join existing wires with a junction dot. `W` gives a click-to-bend wire tool |
| Move, rotate, mirror | Drag parts (their wires re-route), `R` rotates and `M` mirrors, also while placing |
| Edit values | Select a part and use the **Inspector** on the right. Values take SPICE suffixes (`4k7`, `10u`, `1Meg`) |
| Select several | Drag a box on empty canvas, or Shift-click |
| Copy and paste | `Ctrl C` / `Ctrl X` / `Ctrl V`. This uses the system clipboard, so parts can be pasted into another tab or window |
| Name a net | Select a wire and type a name (e.g. `Vout`) in the Inspector. This adds or renames its net label |
| Group parts | Select them and press `Ctrl G`; `Ctrl Shift G` ungroups. Alt-click or double-click picks one part inside a group |
| Add a note | Place a **Note** (in *Probes & wiring*) and type its text in the Inspector |
| Undo | `Ctrl Z` / `Ctrl Shift Z` (`Cmd` on macOS) |

Every circuit needs a **ground** (`G`). Net **labels** (`L`) connect wires with the same name without drawing them.

### Parts

128 parts in ten groups. Each has a detail page with its parameters and the SPICE it generates: click the ⓘ next to a part, or open `/app#/parts/<type>`.

| Group | Parts |
| --- | --- |
| Passive | Resistor, capacitor, electrolytic capacitor, inductor, potentiometer (live slider), transformer (also with a centre tap), quartz crystal, lamp, fuse (blows when overloaded), varistor (surge protection), buzzer, loudspeaker, DC motor (electrical and mechanical model), 2-speed self-parking wiper motor, mains appliance by rated power and power factor (inductive loads lag) |
| Switches | SPST, SPDT, push buttons (NO and NC, press and hold, or a timed press in a transient run), relays (SPDT changeover and SPST), voltage-controlled switch, 2-pole 4-way rotary switch with named positions, keypad, rotary encoder, joystick, circuit breaker (thermal and magnetic trip, curves B/C/D), RCD (trips on 30 mA leaking to earth) |
| Sources | DC, sine, mains (220 V RMS by default: its RMS value in live simulation, the sine wave in a transient run), pulse, piecewise-linear, exponential, split supply (±V), current sources (DC, sine, pulse, piecewise-linear), batteries (AA, AAA, 9 V, Li-ion, coin cell, 12 V lead-acid, or custom, all with internal resistance) |
| Sensors | LDR with a light slider, NTC thermistor with a temperature slider, photodiode, phototransistor, I2C temperature sensor (LM75A), weather sensor (BME280), motion sensor (MPU-6050), current sensor (INA219), motion detector (PIR), distance sensor (HC-SR04), DHT22 and DS18B20 thermometers |
| Semiconductors | Diodes (1N4148, 1N4001…), Zener, Schottky, bridge rectifier, LEDs, RGB LED, 7-segment display, NPN/PNP BJTs and N/P MOSFETs with vendor models (including the IRLZ44N, IRF540N, AO3400A, IRF9540N and AO3401A power MOSFETs), N/P JFETs, thyristor (SCR), TRIAC, DIAC |
| Amplifiers | Ideal and rail-limited op-amps, LM358, LM741, TL072, MCP6002 (gain-bandwidth, slew rate, swing, offset), comparator |
| ICs | 555 timer, 78xx, LM317 and AMS1117 regulators, TL431 adjustable reference, motor driver (L298N or TB6612), optocoupler, ESP32 board you program in MicroPython, I2C OLED display, 16×2 LCD and battery clock (DS3231) |
| Logic | NOT, buffer, tri-state buffer, AND, NAND, OR, NOR, XOR, XNOR, 3-input AND and OR, Schmitt-trigger inverter, SR latch, D, JK and T flip-flops, 4017 decade counter, 4-bit binary counter, 7-segment decoder (CD4511), 3-to-8 decoder (74HC138), 4-bit adder (74HC283), analog multiplexer (CD4051), logic input and logic probe |
| Controlled sources | VCVS, VCCS, CCVS, CCCS, behavioural source (a formula) |
| Probes & wiring | Ground, net label, component pin, note, voltage probe, voltmeter and ammeter (with a reading on the schematic: DC, RMS, peak or peak-to-peak), ohmmeter, wattmeter (real power and power factor), loop gain probe (phase and gain margin) |

### Simulating

- **Live** (on by default): after every edit the circuit is re-solved.
  - *Steady* shows the operating point. *Running* lets time pass: the drawing follows the waveforms, a scope scrolls, and edits carry on from the charge the capacitors have. Pause, restart and set the speed on the board.
  - Node voltages appear on the wires, and wires are coloured by voltage.
  - LEDs, lamps and the RGB LED glow, motors spin, and buzzers sound if you enable it.
  - Fuses blow when the current exceeds their rating. A transient run also shows when: sooner for a bigger overload, later for a slow-blow type.
  - Moving dots show the current in each wire: conventional current (+ to −) by default, or electron flow (choose in the Simulation panel, or turn it off).
  - Double-click switches and buttons to operate them. Hover a part for its voltage, current and power.
  - Parts driven past their rating get a red outline and a warning: a resistor above its power rating (250 mW by default), an LED above its maximum current, or a lamp well over its wattage. The Inspector shows each part's current and power.
  - Unconnected pins are listed above the results, naming the part and pin.
- **Analyses** (Simulation panel, then **Run** or `Ctrl Enter`):
  - **DC op**: every node voltage and branch current.
  - **DC sweep**: sweep a source.
  - **AC**: Bode magnitude and phase.
  - **Transient**: waveforms over time.
  - **Sweep a value**: run DC sweep, AC or transient once for each of several values of a part, up to 12, and overlay the curves. **Add a variable** runs every combination, and a table shows the worst case across the runs. Values can be written as:

    | Values | Means |
    | --- | --- |
    | `1k 2.2k 4.7k` | These values |
    | `log 1k..100k 5` | 5 values, evenly spaced on a log scale |
    | `lin 1..5 5` | 5 values, evenly spaced |
    | `10k ±5%` | The value and both tolerance limits |
    | `10k ±5% mc 8` | 8 random values within the tolerance (Monte Carlo) |
- **Netlist** tab: shows the generated SPICE. Switch to **Custom** to write your own with highlighting and autocomplete, and run anything ngspice supports (`.noise`, `.disto`, `.four`, `.meas`, your own `.model` and `.subckt`).

### Results

- **Plots:** overlay or stacked. Drag to zoom, double-click to reset, and pick colours per signal.
- **Cursors:** click for cursor A and Shift-click for cursor B, with a readout table of values and differences.
- **AC runs:** magnitude and phase plots side by side.
- **Measure:** reads values off the plotted signals: gain, −3 dB corner, peak and roll-off for AC; peak-to-peak, average, RMS, frequency, duty cycle, rise and fall time, overshoot and settling time for a transient run.
- **Expressions:** plot a signal worked out from others, such as `V(out)/V(in)` for gain or `V(out)*I(R1)` for power.
- **Meters:** voltmeters, ammeters and wattmeters show their reading beside them. After a transient run they measure over the last whole cycles of the AC sources, like a true-RMS meter; hover for peak, frequency, distortion (THD), and apparent and reactive power. During playback they read the moment shown.
- **Spectrum:** after a transient run, plots each signal's amplitude against frequency, with a table of its fundamental, THD and harmonics.
- **Play on schematic:** after a transient run, drag the time slider or press Play to watch the run on the schematic: values, glowing lamps, turning motors and current dots follow the moment shown, marked by a line on the plot.
- **Export CSV:** downloads the full data of any run.
- **Image:** downloads the schematic as PNG or SVG, with its live values.

### Saving, exporting and sharing

Without an account, your circuits stay in your browser and are never uploaded. The site only counts how many boards are made.

| Feature | What it does |
| --- | --- |
| **Save** (`Ctrl S`) | Saves the open circuit to **My circuits** in the browser's local storage. The first save adds it, and later saves update that entry. A dot after the title means unsaved changes |
| **Open** (`Ctrl O`) | Opens **My circuits**: every saved circuit with its size and when it was saved. Open, rename, duplicate, download or delete each one. **Save as copy** keeps a new version |
| **Export all** | Downloads every saved circuit as one `mackdin-library-YYYY-MM-DD.json` file, for backup or for moving to another browser |
| **Import…** | Adds circuits from an *Export all* file, a single circuit file, or a schematic from [LTspice](docs/guide/ltspice.md) (`.asc`) or [KiCad](docs/guide/kicad-import.md) (`.kicad_sch`). You can also drop a file on the board. Existing circuits are never overwritten, and a single circuit opens straight away |
| **Export to LTspice…** | Saves the open circuit as an [LTspice schematic](docs/guide/ltspice.md#save-a-circuit-for-ltspice) (`.asc`) |
| Download one circuit | Use the ⤓ button in My circuits, or `Ctrl Shift S` for the open circuit |
| Working copy | The open circuit is autosaved, so a reload or closed tab picks up where you left off |
| **Share** | Signed in: a link to the circuit and embed code (see [Sharing and embedding](#sharing-and-embedding)). On a site without accounts: a link that contains the whole circuit, compressed into the URL fragment (`#c=…`), which never reaches a server |

Browser storage is per browser and per site. Clearing site data deletes it, so use **Export all** to keep a backup. A full storage quota is reported with a message, and the save is refused rather than losing data.

#### Accounts

If the site has accounts set up (see [docs/accounts.md](docs/accounts.md)), a **Sign in** button appears in the toolbar. Sign in with Google or GitHub, and:

- A new circuit is saved to your account as you work on it, until the account is full. **Save** does it straight away. *My circuits* gets two tabs: **Your account** and **This browser**.
- The first time you sign in on a browser that already has saved circuits, MackDin offers to copy them to your account. They stay in the browser too.
- If a circuit was saved from another tab or device after you opened it, Save asks whether to overwrite that version or save yours as a copy, so nothing is lost silently.
- **Account** (your picture in the toolbar) has Sign out and **Delete account**, which deletes the account and every circuit in it.

To keep the site free to run, an account keeps:

| | Limit |
| --- | --- |
| Saved boards | 3, each with up to 20 parts |
| Components in My components | 20 |
| Snapshot links | 10 |
| Size of one board, component or share | 32 KB |

When a save goes over a limit, MackDin offers to save it to Google Drive or this browser instead. Boards saved before these limits stay in the account and can still be opened, renamed and deleted.

What is stored is described in the [privacy policy](public/privacy.html), served at `/privacy` next to the [terms of service](public/terms.html) at `/terms`.

#### Google Drive

For more than the account keeps, connect **Google Drive** in *My circuits* (on sites that set it up, see [docs/accounts.md](docs/accounts.md)). It works with or without an account:

- Boards are saved as files in a **MackDin** folder in your Drive, with no limit on boards or parts. They use your own Drive space.
- My components are kept there too, in *My components.json*, and follow you to any browser where you connect Drive. The newest version of each wins, and a component deleted on one device is deleted everywhere.
- MackDin asks only for access to files it makes itself (the `drive.file` permission). It can't see anything else in your Drive.
- Google's access is kept in the browser tab for up to an hour and never reaches the MackDin server. After that, Drive asks again with one click.
- Deleting a board moves it to Drive's trash, where you can restore it for 30 days. **Disconnect** (in the Drive tab) stops access; your files stay in your Drive.

#### Sharing and embedding

On a site with accounts, sign in and choose **Share** to give the open circuit a link, such as `https://your-site/c/Ab3dEf9hKm`. You also get code to embed it in a web page, blog or course:

```html
<iframe src="https://your-site/e/Ab3dEf9hKm" title="RC filter" width="720" height="480" style="border:1px solid #ddd;border-radius:8px" loading="lazy"></iframe>
```

- **People with the link** see the circuit read-only, as you last saved it. They can run it and flip switches, and **Duplicate to edit** makes their own copy.
- **Your later changes** show up at the same link within a minute, so there's no need for a new one.
- **Stop sharing** turns the link off, including in pages that embed it. Deleting the circuit or your account does too.
- **Link previews:** pasted into a chat app or social site, a link shows the circuit's title, a description and a picture of the schematic. You can write the description in the Share dialog; otherwise it says what's in the circuit. The picture is made in your browser when you share, and **Update preview picture** makes a new one.
- **Search engines** are asked not to list links, unless you tick **Let search engines list this link**. Embeds are never listed.
- **The embed** shows the circuit with **Run**, **Reset** and **Open in MackDin**. If the circuit has a saved breadboard or perfboard layout, visitors can switch to it. They can flip switches, move parts and simulate, but nothing is saved. The full editor refuses to run inside another site's frame.

**Snapshot links.** A circuit that can't be in your account gets a snapshot link instead, such as `https://your-site/s/Ab3dEf9h`. This happens when the circuit is saved in this browser or in Google Drive, has more than 20 parts, or your account is full. A snapshot shows the circuit as it was when you made the link, so make a new link after changes. You can have 10, each up to 32 KB. **Your snapshot links** in the Share dialog lists them, and you can delete any of them.

Links with the long `#c=…` format open read-only too. Your own board stays as it was until you choose **Duplicate**.

### Building it on a breadboard or perfboard

Press `B` to turn the schematic into a layout you can put together by hand. MackDin places the parts, **Route the rest** adds the wiring, and every connection is checked against the schematic. [Watch it in 15 seconds](https://mackdin.com/#build).

**Breadboard**: plug it together, without soldering.

![The 555 blinker on a breadboard: parts plugged into the strips, with red, black and blue jumper wires, and a side panel that says everything is connected](docs/guide/images/breadboard.png)

**Perfboard**: solder it together. The grey dashes are traces on the solder side.

![The same circuit on a perfboard: parts, one red jumper, and the traces underneath](docs/guide/images/perfboard.png)

| Feature | What it does |
| --- | --- |
| **Two kinds of board** | A solderless breadboard with 400 or 830 points, or a pad-per-hole perfboard of any size up to 100 × 100 holes. A circuit keeps a layout for each |
| **Route the rest** | Adds the connections that are missing: jumpers on a breadboard, traces and jumpers on a perfboard. It never changes what you placed yourself |
| **Checks** | Lists missing connections, short circuits, overlapping parts and leads that share a hole |
| **Wire colours** | Black for ground, red for the supply, another colour for each other net, or your own choice |
| **Wire to cut** | The length and colour of every jumper, with the ends to strip counted in |
| **Power and current** | After a simulation, warns about parts and wires that would get too hot |
| **Build checklist** | Every step in order, with the hole for each lead and which way round parts go |
| **Print and download** | A 1:1 print, PNG and SVG pictures, and the parts list (BOM) as CSV |

The [AI assistant](#ai-assistant) can lay a circuit out too, and an [embedded circuit](#sharing-and-embedding) can show its layouts. The [breadboard](docs/guide/breadboard.md) and [perfboard](docs/guide/perfboard.md) guides have the details.

> A layout is a drawing aid, not a guarantee. You build at your own risk: check every connection, pinout and rating before you connect power, and never put mains voltage on either board.

### Exporting for a PCB

**Export for PCB** in the toolbar downloads a KiCad netlist, ready to lay out as a circuit board, and a parts list (BOM) as CSV.

- Choose through-hole or SMD footprints for the whole board. To set one part's footprint, use **PCB** in its Inspector.
- After a transient run, resistor, capacitor, inductor and heatsink sizes come from the power, current and voltage in that run.
- Meters and probes are left out. Supplies, switches and other parts that sit off the board become connectors.
- In KiCad's PCB Editor, choose **File → Import → Netlist…** and pick the file.

### My components

Turn any circuit into your own part and reuse it:

1. Draw the circuit. Put a **Component pin** (in *Probes & wiring*) on each outside connection and give it a name, such as `in`, `out` or `vcc`. Ground inside the circuit is the same ground as outside.
2. To make a value adjustable, write it as a name in braces, such as `{R}` or `{gain}`, and give it a test value with `.param R=1k` under *Extra SPICE directives*.
3. Choose **Make component…** in the circuit panel (shown when nothing is selected). Pick a name, default values and how the symbol looks (see *Symbol editor* below), and check the preview.

The component then sits under **My components** at the top of the parts list. Place it like any other part; its values appear in the inspector.

- **Editing:** the ✎ button in the parts list, or **Edit inside** on a placed copy, opens its circuit. Change it and choose **Update component…** to save a new version.
- **Versions:** placed copies keep the version they were placed with until you choose **Update to version N** on them, so changing a component never breaks a finished circuit. When you update, wires follow pins that moved. Where a wire can't follow without touching another, a pair of net labels makes the connection instead.
- **Sharing:** saved circuits, files and share links carry copies of the components they use, so they open anywhere. Someone who opens one can choose **Add to My components**.
- **Your account:** when you're signed in, up to 20 of My components are kept in your account too and follow you to other devices. The newest version of each wins, and deleting one while signed out deletes it from your account the next time you sign in. Beyond 20, the rest stay in this browser, or in Google Drive if you connect it. Components from one account are never sent to another account that signs in on the same browser.
- Components can contain other components. They're stored as data and turned into SPICE subcircuits by the app, so opening someone else's circuit never runs their code. The program of an ESP32 board in it starts only when you press **Run code**, and runs in a sandbox that can't reach your circuits, your account or the network.

#### Symbol editor

The Make component dialog, **Edit symbol** on a placed copy, and the SPICE import dialog all have the same controls. A change saves a new version:

- **Pins:** the side each pin goes on, and their order along each side (↑ ↓). For imported models you also name the pins.
- **Shape:** a box, or a triangle for amplifiers. On a triangle, top and bottom pins (such as supplies) sit on its slanted sides.
- **Wider** and **Taller:** extra size, in grid steps.
- **Label:** the text in the middle, or the component's name if left empty. **Pin names** shows or hides the names inside the body.

#### Importing SPICE models

**+ Import a SPICE model…** (under My components) makes a component from a manufacturer's model, such as an op-amp's `.subckt` from a `.lib` file. Paste the model or load the file. If it has several subcircuits, pick one. A transistor's or diode's bare `.model` line works too, and a MOSFET gets the MOSFET symbol.

- Pins come from the `.subckt` line, and parameters from its `params:` section, which become the component's settings. Common names get a starting side: supplies on top and bottom, outputs on the right.
- Comments, `+` continuation lines and helper `.model` lines are understood. Model names are made unique, so two imported models can't clash.
- For safety, only `.subckt`, `.ends`, `.model`, `.param` and `.func` are accepted. Anything that could run outside the model, such as `.control`, `.include` or `.lib`, is refused. Up to 200 KB.
- **Edit model** (✎ in the parts list, or on a placed copy) changes the model text and saves a new version.

### AI assistant

**AI** in the toolbar opens a chat sidebar. Describe a circuit ("an RC low-pass filter at 1 kHz", "a common-emitter amplifier with a gain of about 10") and the assistant builds it on the board, picks an analysis, runs the simulation and checks the result. It can also explain or change the circuit you have open.

- **Bring your own key.** Choose a provider in the sidebar's settings: Anthropic (Claude), OpenAI, OpenRouter, Google Gemini, Ollama running on your computer, or any other OpenAI-compatible API. Usage is billed to your account with that provider.
- **Your key stays in your browser.** It is kept in this tab only (sessionStorage) unless you tick *Remember on this device* (localStorage). Requests go straight from the page to the provider. The MackDin server never receives the key or the chat, and the key isn't saved with circuits, autosave or share links.
- The assistant works through tools: add parts, wire pins together, set values, choose an analysis, run the simulation, tidy the layout, and lay the circuit out on a breadboard or perfboard. Every connection is checked, so a wire can't silently join the wrong nets. A new circuit is laid out automatically; your own circuits keep their layout unless you ask it to tidy them.
- Everything the assistant does in one reply is a single undo step. **Stop** halts it at any time.
- With Claude, the default model is `claude-opus-5-5`. Server-side fallback is turned on for the models that support it: if Claude declines a request, the API retries it on a fallback model.
- **Your components:** the assistant can list your components (My components, and those in the open circuit) and use them like any part. It can also prepare a circuit to become a component, with Component pins and `{name}` values. You then choose **Make component**; it can't save components itself.
- Ollama must allow requests from the site: start it with `OLLAMA_ORIGINS` set to the site's address (for example `OLLAMA_ORIGINS=https://your-site ollama serve`).

### Examples

There are 49 ready-made circuits under **Examples**. Search them by name, part or topic; each shows a preview of the schematic, how it works and things to try:
- **Basics:** RC low-pass filter, series RLC resonance, half-wave rectifier.
- **Switching and loads:** LED with a switch, lamps and a fuse, push button and relay, DC motor start-up, relay-controlled cooling fan, windscreen wipers with intermittent mode and wipe-after-wash, house wiring on 220 V (RCD, room breakers, two-way switching, appliances, power and voltage meters, and an earth fault to try), engine management (ECM, sensors, injector, ignition and CAN).
- **Sensors:** night light (LDR), temperature alarm.
- **ICs:** 555 LED blinker, 7805 and LM317 regulators, 5 V supply with a TL431, ±12 V supply from a centre-tapped transformer.
- **Op-amps:** square and triangle generator, LM741 vs TL072 slew rate, inverting amplifier, phase margin with a capacitive load.
- **Logic and transistors:** RGB colour mixing, Schmitt trigger vs plain inverter, common-emitter amplifier, CMOS inverter transfer curve, a counter with a seven-segment digit.
- **Programmable board:** ESP32 programs that blink an LED, read a button, switch a night light, show a sensor's temperature on a display set a fan's speed, drive a motor both ways and sound an alarm when something moves.

### Programming an ESP32 board

Place an **ESP32 board**, wire it, double-click it to write MicroPython, and press **Run code**: the program and the circuit then run together in real time. It has digital pins, analog inputs, analog outputs, PWM, SPI, interrupts, timers, NeoPixel strips, I2C with an OLED display, a 16×2 LCD and a temperature sensor, DHT22 and distance sensors, servos, `asyncio`, `time` and `print()`; Wi-Fi, Bluetooth and Arduino C++ aren't simulated. The [guide](docs/guide/code.md) has the details. The program runs in a sandboxed frame, and only when you press the button.

### Lessons

**Examples → Lessons** has ten short exercises: choosing an LED's resistor, loading a divider, turning a transistor fully on, moving a filter's corner, smoothing a supply, keeping a regulator cool, sizing a fuse, the missing flyback diode, op-amp gain and op-amp phase margin. Each asks for a prediction, then has you change the circuit and recognises when it's right. They are in `src/lessons/lessons.ts`, and `tests/lessons.test.ts` solves each one with the real engine.

### Appearance

The theme follows your system's light or dark setting. The header button or `Shift T` cycles System, Light and Dark, and the choice is remembered.

## Development

```bash
pnpm dev            # dev server with hot reload (no accounts)
pnpm dev:api        # the Worker (sign-in, account saving) on :8787, with a local database
pnpm dev:accounts   # dev server on :5179 that forwards /api to the Worker
pnpm test           # unit and engine tests (Vitest)
pnpm test:e2e       # browser end-to-end tests (Playwright)
pnpm typecheck      # TypeScript, strict (app and Worker)
pnpm build          # production build into dist/
pnpm preview        # serve dist/ locally
```

The first time you run the browser tests, install the browsers for Playwright (WebKit is Safari's engine):

```bash
npx playwright install chromium firefox webkit
```

### Tests

- **`tests/`** (Vitest, runs ngspice in Node):
  - units and net extraction, the wire router and netlist generation;
  - every part type and every example simulating;
  - golden checks against hand calculations: voltage divider, RC time constant, −3 dB point, op-amp gain, motor speed and current, relay pull-in, fuse current;
  - share links and file round trips;
  - the My circuits library: save, overwrite, rename, duplicate, delete, export and import, corrupt storage and a full quota;
  - the account circuits API on a real SQLite database with the migrations: users kept apart, save conflicts, rename, duplicate, size limits, and deleting a user deleting their circuits.
- **`e2e/`** (Playwright, against the production build on port 5181): drives the real UI.
  - Builds an RC filter by dragging wires, simulates it and checks the exported CSV.
  - Checks Bode plots with cursors, and the fuse, relay and fan behaviour.
  - Checks running mode: the scope, pause, edits that keep a capacitor's charge, a fuse blowing in time.
  - Checks share links and the theme, and places every library part.
  - Checks that Live off clears the current dots, and the whole My circuits workflow, including that nothing is sent to a server.

### Project layout

| Path | What |
| --- | --- |
| `src/model/` | KiCad export, part ratings and meters, circuit types, net extraction (union-find), netlist generation, SPICE number parsing, current flow along wires, fuse rule |
| `src/parts/` | Part definitions (symbol, pins, parameters, SPICE emitter), device models, and user components (`user.ts`: generated symbol, subcircuit and updating copies; `spiceImport.ts`: reading and checking imported SPICE models) |
| `src/editor/` | SVG canvas, hit testing, A* wire router, current-flow animation, buzzer sound |
| `src/sim/` | ngspice wrapper, Web Worker, client (timeout and restart), live-simulation runner |
| `src/results/` | uPlot charts, cursors, Bode, CSV |
| `src/netlist/` | CodeMirror SPICE language and autocomplete |
| `src/ai/` | AI assistant: circuit tools and auto-layout, system prompt, Anthropic and OpenAI-compatible providers, key storage |
| `src/io/` | File format, autosave, share links (long `#c=` and short `/s/`), My circuits and My components (browser, account and Google Drive), account limits, sign-in state, example circuits |
| `src/store/` | Zustand store with undo/redo history |
| `src/ui/` | Header, panels, dialogs, keyboard shortcuts, icons, theme |
| `worker/` | Cloudflare Worker for `/api/*`: sign-in (Better Auth), and the circuits, components, share-link and feature-request APIs. Also the `/s/` and `/c/` pages with their link previews. Each file lists its routes at the top |
| `migrations/` | D1 database tables |

### How it works

- **Netlist:** the schematic becomes a SPICE netlist. Wires are merged into nets, and each part emits its own SPICE lines.
- **Simulation:** ngspice runs that netlist in a Web Worker, so the editor stays responsive. Each run has a 30 s timeout, after which the engine restarts.
- **Running mode:** a second ngspice in its own worker simulates a little ahead in short stretches and hands over only the new samples (see [architecture](docs/development/architecture.md#running-in-time)).
- **Live mode:** a fast operating-point run after each edit (debounced 90 ms) feeds the on-canvas values. The selected analysis also re-runs, unless it's slow.

### Adding a part

Add one `PartDef` to `src/parts/library.ts`: title, category, pins, symbol paths, parameters and a `spice()` emitter. The parts panel, search, detail page, inspector and netlist pick it up automatically. The existing tests then check that it simulates and that it can be previewed and placed in the browser.

### Adding an example

Add an entry to `EXAMPLES` in `src/io/examples.ts`, built with `CircuitBuilder`: `add()` places parts, `wire()` routes between pins and `tap()` joins a wire. Tests automatically check that every example has no errors or stray unconnected pins and that it simulates.

## Deploying

`pnpm build` writes a static site to `dist/`, which can be hosted on any static host. No server code is needed unless you want accounts, which use the Cloudflare Worker in `worker/` (see [docs/accounts.md](docs/accounts.md)).
- The ngspice engine is a ~19 MB chunk, downloaded once and then cached. The editor is usable while it loads.
- No special headers are required: the engine doesn't use `SharedArrayBuffer`, so cross-origin isolation isn't needed. Routes live in the URL fragment, so no rewrite rules are needed either, except for short share links (`/s/…`, `/e/…`), which need accounts and the Worker anyway: Cloudflare's single-page fallback serves the app for them.

### Cloudflare

The repo is set up for a Cloudflare Worker that serves the static files (`wrangler.jsonc`, Worker name `open-circuits`). The largest file is under Cloudflare's 25 MiB per-file limit. Accounts need a one-time setup (database, secrets, sign-in providers), described in [docs/accounts.md](docs/accounts.md). Until then the site works as before, without a Sign in button.

To deploy from Git, connect the repository under **Workers & Pages → Create** in the Cloudflare dashboard, with:
- Build command: `pnpm build`
- Deploy command: `npx wrangler deploy`
- `NODE_VERSION` = `24`

To deploy from your machine (the first run asks you to log in to Cloudflare):

```bash
pnpm build
```
```bash
npx wrangler deploy
```

`public/_headers` caches the hashed files in `/assets/` for a year, so returning visitors don't download the engine again. It always revalidates the page, so a new deploy shows up straight away. It also sends protective headers, such as a content security policy; the Worker sends the same ones (`worker/securityHeaders.ts`).

## Limitations

- 128 built-in parts, plus the ones you make or import. There is no community part library yet.
- A transient run that the simulator gives up on part-way is shown up to where it stopped, with a warning.
- Without an account, saved circuits live in one browser, so use Export all and Import to move them. A circuit open in two tabs or devices doesn't update live: if it was changed elsewhere, Save asks which version to keep.

## Licences

MackDin is released under the [MIT License](LICENSE). It bundles ngspice (BSD-3-Clause) through the MIT-licensed `eecircuit-engine` package, and MicroPython (MIT). Third-party notices are in [`LICENSES/THIRD_PARTY.md`](LICENSES/THIRD_PARTY.md).

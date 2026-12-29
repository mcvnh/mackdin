# Plan: a programmable ESP32

Status: built, 2026-12-29. The rest of this page is the plan as it was written before that; where the two differ, this section is right. [How it works now](architecture.md) and [the guide](../guide/code.md) describe the result.

## What was built, and what differs

| Plan | Built |
| --- | --- |
| Phases 0 to 3 | Done |
| Phase 4: memory | Done. MicroPython is built from source with a small patch that collects garbage while a program is paused (`scripts/build-micropython.mjs`). A program can hold 128 MB, then gets a `MemoryError` |
| Phase 4: record a program and play it back | Done: **Record** in the Code tab |
| Phase 4: I2C, a display and a sensor | Done: `machine.I2C`, an SSD1306 display and an LM75A sensor. Messages are simulated, not the bits on the wires |
| Phase 4: other boards | Not done |

- **A pin is a voltage behind a resistor**: 30 Ω when it drives, 45 kΩ for a pull-up or pull-down, 1 GΩ when it floats. The voltage follows the board's 3V3 when a supply feeds it.
- **The board has a worker of its own** with ngspice in it, next to the sandboxed frame that runs Python.
- **A new PWM duty waits for the next period**, as on the real chip. Above 20 kHz PWM is refused.
- **`ADC` reads up to 3.3 V by default**, as MicroPython does since 1.26.

An electrical review of the finished board found four serious problems, all fixed: a supply raised while a program ran could stop the simulation, a wrong voltage on the 5V pin and two supplies at once gave no warning, and the fan example had no load on its motor.

**Still open:**

- The sandbox was tested for ways out on 2026-12-29, in Chromium, Firefox and WebKit, against listeners on the same machine. **Nothing a program did arrived**, by HTTP, WebSocket, a nested worker or DNS, and WebRTC and navigation don't exist in the worker it runs in. Code in the frame around that worker, which no program was able to run, could get out by WebRTC, by navigating the frame and by DNS prefetch: those are closed now too. DNS lookups were only logged in Chromium and Firefox. This was not a full security audit: crafted input for MicroPython itself and faults in the browsers were not looked at. The memory limit guards against accidents, not against an attack.
- With a program's loads not simulated in Steady mode, the breadboard and perfboard check only what flows without the program.
- In a KiCad export, the board's three GND pads are joined only where they are wired.

## The goal

Place an ESP32 board on the schematic, wire it up, write MicroPython for it, press **Run code**, and watch the circuit and the code affect each other live. Press a button on the schematic and the code sees it.

**In the first version:** digital input and output, pull-ups and pull-downs, analog input, PWM, `time`, and `print()` to a console.

**Not in the first version:** Wi-Fi, Bluetooth, Arduino C++, I2C, SPI, displays, interrupts, timers, `asyncio`, deep sleep, a second board in one circuit, and exact chip timing. The part's page and the FAQ must say so.

It simulates MicroPython code driving ESP32-like pins. It does not emulate the chip, so firmware files can't run on it.

## Decisions to confirm

| # | Question | Proposal |
| --- | --- | --- |
| 1 | Which board? | ESP32-DevKitC V4, 38 pins: Espressif's own board, with published drawings |
| 2 | Does code start by itself? | Never. The reader presses **Run code**, also in shared and embedded circuits |
| 3 | Longest program | 16 KB, half of the 32 KB an account board may take (`src/io/limits.ts`) |
| 4 | Release before memory is fixed? | Yes, with the memory limit below. The fix is phase 4 |

## How it works

```text
main page                  live worker (exists today)       sandboxed frame (new)
---------                  --------------------------       ---------------------
schematic, code editor     ngspice + LiveRun                worker with MicroPython
console, Run / Stop   <->  BoardHost: pins <-> netlist <->  machine, time
                           (direct message channel)
```

1. Python runs until it needs time to pass or a voltage: `sleep()`, `Pin.value()`, `ADC.read()`.
2. It pauses and sends its pin changes and the time it wants to reach.
3. BoardHost applies the pin changes with ngspice's `alter`, resumes to that time, and returns the voltages.
4. Python carries on. While it is paused, the page can press buttons, edit the circuit or stop the code.

**Why two workers.** The tests ran ngspice and Python together in one worker. Splitting them has three advantages:

- Code stuck in an endless loop can be thrown away without losing the simulation.
- The simulation engine, about 19 MB, stays where it is and isn't loaded a second time.
- Only untrusted code goes in the sandbox.

**The catch:** the split is untested, and every read becomes a message there and back. Phase 0 measures it. If a read typically takes longer than 0.5 ms, use one worker for both, inside the sandboxed frame. That has known timing, but loading ngspice there is untested too.

### Changes to running mode

This is the riskiest part of the work in the app itself.

- **No running ahead.** Today `running.ts` simulates at least 0.25 s ahead of the picture, and an edit goes back to the moment shown. Python can't go back. With code running, the simulation stays close to the picture, and edits apply at the newest moment.
- **`LiveRun` moves into the live worker.** It restarts long runs and recovers from failed stretches, and both must happen while Python waits.
- **Circuit edits keep the code running.** The circuit carries on as it does today (`carryOver`), and Python stays paused meanwhile. Changing the code needs a new **Run code**.
- **Speed is real time by default** when the circuit has a board. Slower speeds work, because `sleep()` counts simulated time.
- **After each pin change**, the simulation takes a 1 µs stretch first. This fixed the timing drift seen in the tests.

Circuits without a board must behave exactly as they do now. Keep the present path for them.

## The part

A new `PartDef`, type `esp32`, in the **ICs** category, with `sparePins` so unused pins give no warnings.

### Parameters

| Key | Meaning |
| --- | --- |
| `code` | The program. A parameter, so files, autosave, share links and undo carry it without a format change |
| `usb` | Powered by USB, on by default: the board feeds its 5 V and 3V3 pins |

The code must not appear in the netlist. Typing would otherwise restart the simulation.

### Pins

| Pins | Behaviour |
| --- | --- |
| GPIO 0, 2, 4, 5, 12–19, 21–23, 25–27, 32, 33 | Input, output, pull-up, pull-down, PWM |
| GPIO 34, 35, 36, 39 | Input only, no internal pulls: using them as outputs is a Python error |
| GPIO 32–36, 39 (ADC1) and 0, 2, 4, 12–15, 25–27 (ADC2) | Analog input |
| GPIO 1, 3 | USB serial: usable, with a warning |
| GPIO 6–11 | Used by the board's flash memory: a Python error that says so |
| GPIO 0, 2, 5, 12, 15 | A note in the pin's help: they affect how a real board starts |
| 3V3, 5V, GND, EN | Power and reset. EN low stops the code |

Check this table and the pin order against Espressif's datasheet and the DevKitC drawing before building: it was written from memory.

### Electrical model of a pin

Each **connected** GPIO becomes one current source, controlled by four values the code sets: drive level, output on/off, pull-up, pull-down. The tests used 40 Ω for the driver and 45 kΩ for the pulls, and every mode came within 1 mV of the calculated voltage.

- **Unconnected pins** produce no SPICE, to keep the circuit fast.
- **Digital levels:** low below 0.25 × 3.3 V, high above 0.75 × 3.3 V, and the previous value in between.
- **Overload:** warn above 40 mA from a pin, or outside −0.3 V to 3.6 V, using the existing over-rating outline. Wiring 5 V to a pin is the mistake people most need to see.
- **Analog:** 12 bits over 0–3.3 V, ideal at first. Say that a real ESP32 is less linear, especially near the ends.
- **PWM:** a pulse source, not a stop at every edge. Changing one mid-run is untested, and so is the speed at 1–5 kHz.

### In the other analyses

With **Steady**, DC, AC and transient runs the code doesn't run: every GPIO is a floating input, and a note says so. Code can't run in lessons or with a custom netlist either, because running mode is off there (`src/sim/liveMode.ts`). Running the code in a transient run, then playing it back, fits the same design and is a good later step.

## Python

Module names and behaviour follow MicroPython's ESP32 port, so code can be copied to a real board.

| Module | First version |
| --- | --- |
| `machine.Pin` | `IN`, `OUT`, `OPEN_DRAIN`, `PULL_UP`, `PULL_DOWN`, `value()`, `on()`, `off()`, calling the pin |
| `machine.ADC` | `read()`, `read_u16()`, `read_uv()`, `atten()` |
| `machine.PWM` | `freq()`, `duty()`, `duty_u16()`, `deinit()` |
| `time` | `sleep`, `sleep_ms`, `sleep_us`, `ticks_ms`, `ticks_us`, `ticks_diff`, `ticks_add`, `time` |
| Built in | `math`, `random`, `json`, `re`, `struct`, `collections` |

Importing `network`, `bluetooth` or anything else missing gives a message that names the limit, not just `ImportError`.

**The build.** Take the official `@micropython/micropython-webassembly-pyscript` package (MIT) at a fixed version and add pausing with Binaryen's `asyncify` pass. A script in `scripts/` makes the file, the result is committed, and a test checks that it matches the package version. Binaryen is over 110 MB, so don't add it to the project's dependencies. Load MicroPython only when someone presses **Run code**.

Two traps found in the tests:

- Build with only widely supported WebAssembly features. `--all-features` makes a file browsers refuse.
- The call that pauses must take no arguments. MicroPython's glue overwrites decimal arguments, and resuming reads them again.

## Editor and console

- **Code tab** in the right panel, next to Properties (planned for the bottom panel, and still there in embeds, which have no right panel). It appears when the circuit has a board; double-clicking the board opens it. It uses CodeMirror, as the netlist editor does, plus a Python language package (a new dependency).
- **Run code / Stop** in the tab and beside the board. **Run code** switches live simulation to *Running* if needed. Buttons follow the icon rules of the bar they are in.
- **Console** under the code for `print()` and errors. An error links to its line and marks it.
- **State on the board:** running, stopped or error, with the on-board power light lit when powered.
- **Undo:** the editor keeps its own history while typing and saves to the circuit on a pause or when focus leaves, so the schematic's undo isn't filled with keystrokes.
- **Starter code:** a new board comes with a short blink program.
- **On a phone:** editing works, but it is not a target for the first version.

## Safety

MackDin promises today that opening someone's circuit never runs their code (`README.md` and `src/model/types.ts`). In the tests, Python in a normal worker could read the site's pages and open its browser database. So:

1. **Nothing runs until the reader presses Run code**, on every way in: links, files, embeds, examples and the AI assistant. Update the promise to say this.
2. **Python runs only in a sandboxed frame**, `sandbox="allow-scripts"` without `allow-same-origin`. In the tests this blocked both reading pages and opening the database, in all three browsers.
3. **The frame's page has its own strict policy**: nothing allowed but its own scripts and WebAssembly, and no network.
   - `public/_headers` applies the site policy to every path, and browsers enforce two policies together. The frame's path must remove the site policy first, and `tests/security-headers.test.ts` must cover it.
4. **Messages from the frame are untrusted.** BoardHost checks that pin numbers, times and values are of the right kind and range, and builds the `alter` commands itself. Text from Python never reaches ngspice. The console shows plain text only.
5. **A security audit before release**, with the `security-auditor` agent.

## Limits

| Limit | Value | When reached |
| --- | --- | --- |
| Program size | 16 KB | The editor shows the size and refuses more |
| Boards in a circuit | 1 | The second can't be placed, and the message says why |
| Board inside a component | Not allowed | The message says why |
| Python memory | Warn at 64 MB, stop at 128 MB | "The code has used too much memory. Run it again to start fresh" |
| Code that never pauses | 2 s | "The code is stuck in a loop without `sleep()`", with Stop. Stop discards Python, not the simulation |
| Console | Last 1,000 lines, 200 characters each | Older lines go |

**Memory.** MicroPython doesn't free memory while a program runs. The test loop used about 80 bytes per pass, or about 28 MB an hour at 100 passes a second. Every **Run code** starts with fresh memory. Real programs will differ.

**Speed.** Reading pins in a loop without `sleep()` still sees button presses but ran about 30 times slower than real time. Show the speed reached, as running mode already does, and suggest a `sleep_ms(1)`.

## The rest of the app

| Area | Change |
| --- | --- |
| Breadboard | Its two pin rows are 25.4 mm apart, so on one standard breadboard only one side keeps a free hole per pin. Needs a new shape in `src/perfboard/shapes.ts` and a check of the layout code |
| Perfboard and KiCad | Two 19-pin headers, and one line in the parts list |
| Inspector | Hide `code` from the list of values and link to the Code tab |
| AI assistant | It can write `code` through `set_params`. It must not start it |
| Examples | Blink; button and LED; night light with an LDR; fan speed with PWM and a MOSFET |
| Docs | A guide page, the FAQ and overview (both say microcontroller programs aren't simulated), `docs/reference/parts.md`, `docs/development/architecture.md` |
| Licences | Credit MicroPython (MIT) |

## Phases

Each phase ends in something that can be checked.

### Phase 0: settle the unknowns (throwaway)

| Test | Pass if |
| --- | --- |
| Python in the sandboxed frame, ngspice in the live worker, joined by a message channel | A read typically takes 0.5 ms or less in Chromium, Firefox and WebKit. Otherwise use one worker |
| Change a PWM source mid-run | Frequency and duty are right, with no false pulse at the change |
| PWM at 1 kHz and 5 kHz through a MOSFET and motor | Speed is known, and a highest live frequency is chosen |
| Live button on a larger example | Response time and speed are known |

### Phase 1: the board, without code

The part, its pins, the electrical model, warnings, breadboard shape and KiCad output. Useful by itself for checking wiring.

**Done when** unit tests cover every pin mode against calculated voltages, and existing tests still pass.

### Phase 2: running code, behind a hidden setting

The MicroPython build, the sandboxed frame, BoardHost, the running-mode changes, and `Pin`, `ADC`, `time` and `print()`. The editor can be plain.

**Done when**, in all three browsers:

- the analog-control test gives 14.14 ms, and the counter test counts all 20 pulses;
- a button press reaches an LED through Python within 50 ms;
- Stop works on `while True: pass` without restarting ngspice;
- a script can't reach the site's pages or database;
- circuits without a board give the same results as before.

### Phase 3: release

PWM, the full Code tab, console, limits, examples, docs, sharing and embeds. Then the security audit and a pass by the `electrical-engineer` agent.

**Done when** both reviews have no open serious findings, and the four examples run at real time in all three browsers.

### Phase 4: afterwards, in this order

1. Build MicroPython from source so that it frees memory.
2. Run code in a transient run and play it back.
3. I2C, with one small display and one sensor.
4. Other boards.

Arduino C++ would need a compile server or an interpreter, and deserves its own plan.

## Risks

| Risk | Effect | Answer |
| --- | --- | --- |
| The running-mode change breaks live simulation for everyone | High | Separate path for circuits with a board; the existing live tests must pass unchanged |
| Reads are slow across two workers | Medium | Measured first, with one worker as the fallback |
| Larger circuits can't keep up with real time | Medium | Simulated time slows down and the code stays correct; show the speed |
| PWM is too slow to show live | Medium | A highest live frequency, with a message above it |
| A MicroPython update breaks the pausing | Low | Fixed version, and tests of pausing inside functions, generators and error handling |

## What the tests showed

Run on one Mac with small circuits, in Playwright's Chromium 160, Firefox 162 and WebKit 27.2, unless marked Node.

| Question | Result |
| --- | --- |
| Can a pin change mid-run? | Yes. Within 7.8 mV of an uninterrupted run over 60 changes (Node) |
| Does it work with MackDin's own netlists? | Yes: the 4-bit counter counted correctly, and a MOSFET and motor circuit was within 0.9 mV (Node) |
| Analog reading controls a pin | 14.14 ms period, matching the exact maths, in all three browsers |
| Cost of one read or short sleep, in one worker | About 0.1–0.6 ms, including the simulation |
| Button to Python to LED, checked every 10 ms | 72 of 72 seen, typically 6–7 ms, worst 14 ms |
| Stop | 2–5 ms |
| Size of MicroPython with pausing | About 290 KB compressed |
| Python speed with pausing | About 15–60 % slower |

**Not tested:** phones, larger circuits with code, PWM, ngspice inside the sandboxed frame, and the two-worker split.

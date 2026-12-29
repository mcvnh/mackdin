# Architecture

MackDin is a static React app that does all its work in the browser. An optional Cloudflare Worker adds accounts and links.

```mermaid
flowchart LR
  subgraph Browser
    UI[Editor and panels] <--> Store[Zustand store]
    Store --> Net[Netlist generator]
    Net --> SW[Web Worker: ngspice]
    SW --> Store
    Store <--> LS[(Browser storage)]
  end
  Store <-->|optional| W[Cloudflare Worker]
  W --- D1[(D1: accounts, circuits)]
  W --- R2[(R2: preview pictures)]
  Store <-->|optional| GD[(User's Google Drive)]
  UI <-->|optional, user's key| AI[AI provider]
```

The app is complete without the Worker. If `/api/config` doesn't answer, everything about accounts is hidden.

## Where things are

| Path | Contains |
| --- | --- |
| `src/model/` | The circuit and what is worked out from it: nets, netlist, ratings, meters, KiCad export. No UI |
| `src/parts/` | Part definitions, device models, user components, SPICE import |
| `src/editor/` | The SVG canvas, hit testing, wire router, current animation |
| `src/perfboard/` | The perfboard and breadboard layouts: hole positions, checks, placement, routing, wire lists, heat warnings, their view and print. Loaded when first opened |
| `src/sim/` | Engine wrapper, its Web Worker, the runner, sweeps, playback |
| `src/board/` | The ESP32 board's program: the sandbox with MicroPython, its link to the simulation, the Code tab |
| `src/results/` | Plots, measurements, expressions, CSV |
| `src/netlist/` | The netlist editor |
| `src/lessons/` | The guided lessons: their text, and how each task is recognised as done |
| `src/io/` | File format, saving, sync, links, sign-in, examples |
| `src/ai/` | The assistant: tools, prompt, providers |
| `src/store/` | App state, undo and every editing action |
| `src/ui/` | Header, panels, dialogs, landing page, embed view |
| `src/admin/` | The owner's [dashboard](../accounts.md#dashboard) |
| `worker/` | The API and link previews |
| `migrations/` | Database tables |

The Worker shares a few files with the app, such as `src/io/limits.ts`, so both agree on the rules.

## From drawing to result

1. An action changes the circuit through `commit()`, which adds an undo step. Dragging uses `beginGesture()`, `mutate()` and `endGesture()`, so a whole drag is one step.
2. `extractNets()` joins touching pins, wires and labels into nets, using union-find on positions.
3. `generateNetlist()` asks each part for its SPICE lines, adds models and the analysis line, and collects errors and warnings. If there are errors, nothing runs.
4. `simulate()` sends the text to the Web Worker, which runs one netlist at a time.
5. The runner stores the result. The canvas and the plots draw from it.

### Two kinds of run

| | Live run | Main run |
| --- | --- | --- |
| When | 90 ms after an edit | On **Run**, and after a live run if the last main run took under 1.5 s |
| Analysis | Always the operating point | The one selected |
| Feeds | Values on the schematic | Plots, tables and meters |

Live runs put a 0 V source in series with every pin to measure its current. The current animation and the power of multi-pin parts both come from that.

Each run gets a sequence number, and a result that has been overtaken is dropped. A result is also dropped if its circuit was replaced by another.

### Running in time

With **Live values** set to *Running*, a third kind of run replaces the live run. It has its own engine and worker, loaded when first used.

| File in `src/sim/` | What |
| --- | --- |
| `liveSession.ts` | One ngspice kept in the middle of a transient run: stop at a time, hand over the new samples, resume |
| `liveDeck.ts` | The netlist to run, and what carries over when it starts anew |
| `liveRun.ts` | The run as the app sees it: stretches of samples, edits, memory limits |
| `liveView.ts` | Averages for the drawing, waveforms for the scope, a stretch as a transient result for meters and ratings |
| `running.ts` | The clock, the speed, when to simulate more, and when to publish values |

An edit, and a run whose samples take too much memory, both start a new netlist at time 0 with the old state. Some of it is easy to break:

- **State is carried by current sources that hold nodes at time 0 only**, not by `.ic`. ngspice applies `.ic` again each time a run resumes, which flips latches.
- **After an edit, the voltages of wires are only a hint.** Held firmly, a wire that a new fuse now feeds would draw a short circuit's current for a moment and blow it. Capacitor charge, inductor current and the inner state of parts are held firmly.
- **`delete all` must come before the netlist is read.** It also deletes the list of currents the netlist asks to save.
- **After reading new samples, go back with `setplot $livep`.** `setplot previous` lands on the constants.

`tests/live-run.test.ts` restarts every example halfway and compares it with a run that wasn't interrupted.

### Programs on a board

When someone presses **Run code**, the simulation moves to a worker of its own, so circuits without a board keep the path above.

```text
page                       board worker                  sandboxed frame
running.ts, client.ts <->  host.ts, quickSession.ts <->  worker: pyRuntime.js, machine.py
Code tab, console          LiveRun and ngspice           MicroPython
```

| File in `src/board/` | What |
| --- | --- |
| `client.ts` | The page's side: starts both workers, keeps a copy of the samples, has a watchdog |
| `host.ts` | Keeps program and circuit at the same moment: changes pins, simulates to the time asked for, answers |
| `pins.ts` | The state of each pin, and the `alter` commands for it |
| `protocol.ts` | The messages from the sandbox, and the checks on them |
| `i2c.ts` | The I2C bus, message by message, and the modules on it |
| `quickSession.ts` | An ngspice that is woken by an ordinary call, because the usual wait costs up to 25 ms in Firefox |
| `pyRuntime.js`, `machine.py` | What runs in the sandbox. Neither can import anything: they are sent there as text |
| `micropython.wasm` | MicroPython, built from source with two changes: it can pause anywhere, and frees memory while paused. `scripts/build-micropython.mjs` makes it and `micropython.mjs` |

Python stops whenever it needs time to pass or a voltage. While it stands still, edits and clicks reach the circuit. While it works, simulated time stands still. Some of it is easy to break:

- **The program may be anyone's.** It runs only in `public/python-frame.html`, a frame with no origin and a policy without network access. The site's own policy (`frame-src` in `public/_headers`) keeps that frame from being sent to another site: anything new shown in a frame has to be named there. Everything it sends goes through `parseAsk`. Never build a netlist or a command from its text.
- **A steady pin is a sine with no swing**, not a pulse or a DC value. ngspice ignores the DC value of a source that has pulsed. And it looks for a source's next edge only after the last one it knew of, so a slow pulse makes it step over the edges of the next PWM. `PinBank.corner()` covers the period after a change.
- **Every stop costs ngspice extra steps**, so slices of a slow circuit must not get too short.
- **A run that starts again has other vectors.** Never join samples across `Chunk.index`.
- **The call that pauses Python takes no arguments.** MicroPython's glue writes over decimal arguments, and resuming reads them again.

`tests/board-python.test.ts` runs real programs against the real ngspice, and `e2e/board.spec.ts` does it in three browsers.

### Working with ngspice

These workarounds are easy to break:

- **A first run that fails never answers.** The engine is therefore warmed up with a tiny circuit that can't fail.
- **A failed run can leave the previous results in place.** Every netlist gets a unique title, and a result with the wrong title is treated as a failure.
- **Some input makes it hang**, such as a number it can't read, a name with no value or a circuit with no node 0. These are reported before the engine sees them. As a last resort, a run is stopped after 30 s and the engine restarted.
- **Its default integration method rings** after fast edges, so transient runs use Gear unless the user chooses a method.
- **A transient that stops early** is run once more with looser tolerances.

## State and saving

There is one Zustand store. Circuits are never changed in place: Immer makes a new object for each change. That makes undo a list of earlier circuits, and "has it changed?" a comparison of references.

A board has two identities:

- `cid`, its address `/c/<cid>`, chosen by the browser when the board is made
- `doc`, the saved entry it belongs to, if any: which place, its id and its version

In an account, the two ids are the same.

The three places to save share the `CircuitStore` interface in `src/io/circuitStore.ts`. `src/io/sync.ts` saves account boards 1.5 s after an edit. It stops for a board that meets a limit or a conflict, and leaves the choice to the user.

### Conflicts

Each account circuit's `updated` time is its version. A save sends the version it started from, and the database updates the row only if that still matches. Otherwise the API answers 409 and the app asks what to keep. See [Saving without overwriting](../reference/api.md#saving-without-overwriting).

## Addresses

| Path | Shows |
| --- | --- |
| `/` | Landing page |
| `/app` | The editor, which then switches to the board's own address |
| `/app?example=<id>` | An example, read-only until duplicated |
| `/app?lesson=<id>` | A guided lesson, on a new board. Asks first if there is unsaved work |
| `/c/<id>` | A board: to edit for its owner, read-only for others if shared |
| `/s/<id>` | A snapshot link, read-only |
| `/e/<id>` | The embed view, for either kind of link |
| `/e/link#c=…` | The embed view, with the whole circuit in the address. The blog uses it |
| `#/parts/<type>`, `#/requests` | A dialog over the editor |
| `#c=<data>` | A circuit inside the link, opened read-only |

There is no router library. `src/App.tsx` reads the address once, at start-up.

## Database

```mermaid
erDiagram
  user ||--o{ session : has
  user ||--o{ account : "signs in with"
  user ||--o{ circuits : owns
  user ||--o{ components : owns
  user ||--o{ shares : owns
  user |o--o{ shared_addresses : "keeps, even once deleted"
  user ||--o{ requests : makes
  user ||--o{ request_votes : casts
  user ||--o{ request_posts : "is limited by"
  requests ||--o{ request_votes : receives
  circuits {
    text id PK
    text user_id FK
    text title
    text body "the circuit as JSON"
    integer updated "also the version"
    integer shared
  }
  shares {
    text id PK
    text user_id FK
    text body "a snapshot"
  }
  components {
    text user_id PK
    text id PK
    integer rev
    text body
  }
```

`blog_posts` has the published blog posts and `blog_files` what they were made from; neither belongs to a user. `user`, `session`, `account` and `verification` belong to Better Auth. Deleting a user deletes the rows that belong to them. Preview pictures are in R2, under `circuits/<id>` and `shares/<id>`, and the blog's under `blog/<slug>/<version>/`.

## User components

A component is data, never code: a circuit or a checked SPICE model, plus pins, parameters and symbol settings. The app generates its symbol and a `.subckt` from that.

Its part type is `user:<id>:<version>`. Because the version is in the type, a placed copy never changes until the user updates it. Circuits carry the definitions they use.

## AI assistant

The assistant edits through the tools in `src/ai/tools.ts`, which work on the same circuit object as the editor. `anthropic.ts` and `openai.ts` each implement the small `Conversation` interface, and are loaded only when used. The prompt's parts list is generated from the library.

## Security

| Risk | Protection |
| --- | --- |
| A circuit from a stranger | Everything opened is checked by `parseCircuit`. Scripts and file access are refused in directives and imported models |
| One user reaching another's data | Every query for private data includes the user's id |
| Requests forged by other sites | SameSite cookies, and writes with a foreign `Origin` are refused |
| The editor inside someone else's page | It refuses to run in a frame. Only the embed view does, without an account |
| API keys for AI | Kept in the browser, and never sent to MackDin's own address |
| Google Drive | The `drive.file` permission only. The token stays in memory |
| Sign-in tokens | Encrypted in the database |

A **custom netlist** isn't checked for scripts. It is typed by the user, and is never loaded from a file or link. Keep both true.

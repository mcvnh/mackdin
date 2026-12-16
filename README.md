# OpenCircuit

A free circuit simulator that runs entirely in the browser: a schematic editor, a real SPICE engine (ngspice compiled to WebAssembly), and an interactive waveform viewer. Nothing to install, and no server: simulations run on your machine in a Web Worker.

## Features

- **Schematic editor**: drag parts from the library (or press `/` to search), drag from a pin to draw an auto-routed wire, rotate (`R`), mirror (`M`), multi-select, copy/paste, undo/redo. Wires re-route when you move parts. Press `?` for every shortcut.
- **37 parts**: passives, transformer, switch and potentiometer, lamp and fuse, DC/sine/pulse/PWL sources, diodes, Zener, Schottky, LEDs, BJTs and MOSFETs with real vendor models, ideal and rail-limited op-amps, controlled sources, logic gates, probes and net labels. Every part has a detail page (`#/parts/<type>`).
- **Real SPICE**: DC operating point, DC sweep, AC (Bode magnitude and phase) and transient from the panel; anything else ngspice supports (noise, distortion, `.four`, `.meas`, your own `.model`s) from the netlist editor.
- **Live simulation**: on every edit, node voltages appear on the schematic, wires are coloured by voltage, LEDs and lamps glow, fuses blow when overloaded, and plots refresh. Double-click a switch (or a blown fuse to replace it) or drag a potentiometer's slider and watch the circuit respond.
- **Results**: overlay or stacked plots, two cursors (click / Shift+click) with a readout table, zoom by dragging, per-signal colours, CSV export.
- **Netlist editor**: view the generated netlist or write your own, with SPICE highlighting and autocomplete.
- **Save and share**: autosaves locally; download/open `.json` files; **Share** puts the whole circuit in the link (compressed into the URL fragment, never sent to a server).
- **Dark mode**: follows your system setting by default; the header button (or Shift+T) cycles system, light and dark.

## Development

```bash
pnpm install
pnpm dev          # http://localhost:5173
pnpm test         # model, router, netlist, persistence and ngspice golden tests
pnpm build        # static site in dist/
```

The build is a static site: host `dist/` anywhere. The engine chunk is ~20 MB (served once, then cached) and is loaded in a Web Worker so the editor stays responsive while it starts.

## Layout

| Path | What |
| --- | --- |
| `src/model/` | Circuit types, net extraction (union-find), netlist generation, SPICE number parsing |
| `src/parts/` | Part definitions: symbol, pins, parameters, SPICE emitter; device models |
| `src/editor/` | SVG canvas, hit testing, A* wire router |
| `src/sim/` | ngspice wrapper, worker, client (with timeout and restart), live-simulation runner |
| `src/results/` | uPlot charts, cursors, Bode, CSV |
| `src/netlist/` | CodeMirror SPICE language and autocomplete |
| `src/io/` | Save, open, share links, example circuits |
| `src/ui/` | Panels, modals, keyboard shortcuts |

Adding a part means adding one `PartDef` in `src/parts/library.ts`; the editor, library panel, search, detail page and netlist pick it up automatically, and the "simulates every part type" test checks it runs.

## Licences

OpenCircuit's own code is yours to license. It bundles ngspice (BSD-3-Clause, via the MIT-licensed `eecircuit-engine` package); see `LICENSES/`.

# Third-party software

## ngspice
The simulation engine is ngspice, compiled to WebAssembly.
Licence: BSD 3-Clause ("modified BSD"), with some components under other permissive licences.
Source: https://ngspice.sourceforge.io/

## eecircuit-engine
WebAssembly build of ngspice and its JavaScript wrapper.
Licence: MIT. Copyright (c) Danial Chitnis.
Source: https://github.com/eelab-dev/EEcircuit-engine

## MicroPython
Runs the programs of the ESP32 board. `src/board/micropython.wasm` and `micropython.mjs` are built from its source
(`scripts/build-micropython.mjs`), with a small patch and Binaryen's "asyncify" pass so that a program can pause.
Licence: MIT. Copyright (c) 2013-2026 Damien P. George and others.
Source: https://github.com/micropython/micropython

## KaTeX
Sets the formulas in blog posts. The site serves its styles and fonts.
Licence: MIT. Copyright (c) 2013-2020 Khan Academy and other contributors.
Source: https://github.com/KaTeX/KaTeX

## Other runtime libraries (MIT unless noted)
React, Zustand, Immer, uPlot, lz-string, CodeMirror 6 (MIT), Lezer (MIT).

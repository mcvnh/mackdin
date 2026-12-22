# MackDin documentation

MackDin is a circuit simulator that runs in the browser: a schematic editor, a real SPICE engine (ngspice compiled to WebAssembly) and a waveform viewer.

## Use MackDin

Start with [Getting started](guide/getting-started.md): build and measure a filter in about ten minutes.

| Guide | Covers |
| --- | --- |
| [Drawing circuits](guide/editor.md) | Parts, wires, nets, groups, notes, phones and tablets |
| [Simulating and reading results](guide/simulation.md) | Live simulation, analyses, sweeps, plots, measurements, custom netlists |
| [Your own components](guide/components.md) | Make a part from a circuit, or import a SPICE model |
| [Saving and sharing](guide/saving-and-sharing.md) | Browser, account, Google Drive, files, links and embeds |
| [AI assistant](guide/ai-assistant.md) | Setup, what it can do, where your key and circuit go |
| [Exporting for a PCB](guide/pcb-export.md) | KiCad netlist, footprints and parts list |
| [Troubleshooting](guide/troubleshooting.md) | Error messages, odd results and known limits |

## Look something up

| Reference | Covers |
| --- | --- |
| [Parts](reference/parts.md) | Every built-in part, its pins and parameters |
| [Examples](reference/examples.md) | Every example circuit, how it works and what to try |
| [Shortcuts](reference/shortcuts.md) | Keyboard and mouse |
| [Values and expressions](reference/values.md) | How to write numbers, sweeps and plot expressions |
| [Circuit file format](reference/file-format.md) | The JSON files MackDin saves and opens |
| [HTTP API](reference/api.md) | The Worker's endpoints |

## Work on MackDin

| Page | Covers |
| --- | --- |
| [Contributing](development/contributing.md) | Setup, tests, adding parts, examples and docs |
| [Architecture](development/architecture.md) | How the pieces fit, and why |
| [Configuration](development/configuration.md) | Every setting, binding, limit and storage key |
| [Accounts setup](accounts.md) | Setting up sign-in, the database and Google Drive on Cloudflare |
| [Deploying](../README.md#deploying) | Building and publishing the site |
| [Privacy pages](privacy.md) | What to change before running your own site |
| [Engineering review: open items](ee-review-notes.md) | Simulation features still missing |

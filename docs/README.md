# MackDin documentation

MackDin is a circuit simulator that runs in the browser: a schematic editor, a real SPICE engine (ngspice compiled to WebAssembly) and a waveform viewer.

## Use MackDin

The **[help center](guide/README.md)** is for everyone who uses MackDin, and needs no technical background. It has a tutorial, a guide to each feature, workflows, troubleshooting, an FAQ and a glossary.

New here? Start with [Getting started](guide/getting-started.md).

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
| [Help center: open questions](development/help-center-open-questions.md) | What the user guide still needs answered, and how to retake its pictures |

# Frequently asked questions about MackDin

## The basics

**Is it free?**
Yes, and it's open source. The one thing that can cost money is the [AI assistant](ai-assistant.md), because your AI provider charges for your key.

**Do I need an account?**
No. You can draw, simulate and save without one. An account adds [saving across devices](saving.md#in-your-account), [share links](sharing.md) and feature requests.

**Do I need to install anything?**
No. It runs in your browser.

**Do I need to know SPICE?**
No. SPICE is the method MackDin uses to simulate. You see it only if you open the **Netlist** tab.

**Where do I start?**
With [Getting started](getting-started.md), or by opening an example.

## Features

**Can I simulate an Arduino or another microcontroller?**
An ESP32, yes: MackDin runs MicroPython on a simulated [ESP32 board](code.md). It doesn't run Arduino C++ or programs for other boards. For those you can stand in for one output pin with a **Pulse** source: the **3.3 V logic** and **5 V logic** buttons set suitable levels.

**A part I need isn't in the list. What can I do?**
[Import its SPICE model](components.md#import-a-spice-model), or use a similar built-in part and change its values.

**Why don't I see a wave on the schematic?**
Live mode starts with steady values. Under **Live values**, choose [**Running**](simulation.md#watch-it-run). To go through a stretch of time again and again, run a **Transient** analysis and choose **▶ Play on schematic**.

**Can two people edit the same circuit at once?**
No. Share a link, and the other person can duplicate the circuit.

**Can it show my circuit on a breadboard?**
Yes. Press `B` and choose **Breadboard**. MackDin places the parts and works out the jumper wires. See [Breadboard layout](breadboard.md).

**Can I make a circuit board with it?**
Yes. To solder it by hand, [lay it out on a perfboard](perfboard.md) in MackDin. To have a board made, [export to KiCad](pcb-export.md) and lay it out there.

**How accurate is it?**
Good enough to check a design's logic and values. Real parts vary, and models leave things out. Build and measure before you rely on it.

## Compatibility

**Which browsers work?**
Use a current version of your browser. MackDin is tested in Chromium (which Chrome and Edge are based on), Firefox and WebKit (which Safari is based on). If something looks wrong, try another of these and [tell us](feedback.md#report-a-problem).

**Does it work on a phone or tablet?**
Yes, with a [different layout](interface.md#phones-and-tablets). Drawing is easier on a computer.

**Can I open files from other simulators?**
[LTspice](ltspice.md) (`.asc`) and [KiCad](kicad-import.md) (`.kicad_sch`) schematics, yes. You can also import SPICE **models** as parts. Schematics from other programs can't be opened.

**Can I use my MackDin circuit in another simulator?**
Copy the text from the **Netlist** tab. Most SPICE programs can read it, perhaps with small changes.

## Your data

**Where are my circuits stored?**
In this browser, unless you choose your account, Google Drive or a file. See [Saving circuits](saving.md).

**Can anyone else see them?**
Only if you share a link or send a file.

**What happens if I clear my browser data?**
Circuits saved in this browser are deleted. Use **Export all** first. Circuits in your account or Google Drive stay.

**What are the limits of an account?**

| | Most |
| --- | --- |
| Boards | 3, with up to 20 parts and 32 KB each |
| Components | 20, up to 32 KB each |
| Snapshot links | 10, up to 32 KB each |

There are no such limits in this browser or in Google Drive, apart from storage space.

**Can I pay for a bigger account?**
No, there are no paid plans. Use Google Drive for more.

**Can MackDin read my Google Drive?**
Only the files it made there.

**How do I delete my account?**
See [Delete your account](saving.md#delete-your-account).

**How old must I be?**
Anyone can use MackDin without an account. You must be at least 13, or the minimum age in your country, to create one.

## Related

- [Troubleshooting](troubleshooting.md)
- [Privacy policy](https://mackdin.com/privacy)

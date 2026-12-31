# What is MackDin? A free online circuit simulator

MackDin lets you draw an electronic circuit in your web browser and see how it behaves before you build it. There is nothing to install, and you don't need an account.

## What it helps with

| Problem | How MackDin helps |
| --- | --- |
| "Will this work before I solder it?" | Run the circuit and read every voltage and current |
| "What does this circuit actually do?" | Watch current move, LEDs glow, motors turn and fuses blow |
| "Which value should I choose?" | Compare several values on one plot |
| "How do I show this to someone?" | Send a link, or put a working circuit in a web page |

## Who it's for

- **Students** learning how circuits behave.
- **Hobbyists** checking a design before buying or soldering parts.
- **Teachers and writers** who want circuits that readers can try.
- **Engineers** sketching an idea or checking a value.

## Main features

- **A schematic editor** with 121 built-in parts and wires that route themselves. See [Drawing circuits](editor.md).
- **Live simulation** that updates the drawing after every edit. See [Simulating a circuit](simulation.md).
- **A programmable ESP32 board** that runs your MicroPython while the circuit runs. See [Programming an ESP32 board](code.md).
- **Four analyses:** operating point, DC sweep, frequency response and behavior over time.
- **Plots** with cursors, measurements and playback on the schematic. See [Reading results](results.md).
- **27 example circuits**, from a simple filter to a house's wiring. See [Example circuits](../reference/examples.md).
- **Ten guided lessons** that ask you to predict, try and check. See [Lessons](interface.md#lessons).
- **Your own parts**, from a circuit or a SPICE model. See [Your own components](components.md).
- **Breadboard and perfboard layouts** to build a circuit by hand. See [Breadboard layout](breadboard.md) and [Perfboard layout](perfboard.md).
- **Export to KiCad** to design a circuit board. See [Exporting for a PCB](pcb-export.md).
- **An AI assistant** that uses your own API key. See [AI assistant](ai-assistant.md).

## What you need

- A current web browser. A desktop or laptop is best; [phones and tablets](interface.md#phones-and-tablets) work too.
- An internet connection to open MackDin. The simulator, about 20 MB, downloads on your first visit, and your browser then keeps it.

Simulations run on your own computer, so large circuits run faster on a faster machine.

## What you can do with and without an account

| | No account | Signed in | Opened someone's link | Embedded in a page |
| --- | --- | --- | --- | --- |
| Draw and simulate | Yes | Yes | Simulate only | Simulate, and move parts |
| Save in this browser | Yes | Yes | After **Duplicate to edit** | No |
| Save to an account | No | Up to 3 boards of 20 parts | No | No |
| Make a short share link | No | Yes | No | No |
| Request and vote on features | No | Yes | No | No |
| Use the AI assistant | With your own key | With your own key | After **Duplicate to edit** | No |

You sign in with Google or GitHub. There are no other roles or paid plans.

> Accounts and Google Drive are set up by whoever runs the site. If you use a copy of MackDin without them, you won't see **Sign in**.

## What it doesn't do

- **It isn't proof that a design is safe.** Models are simplified. Check important designs against datasheets and on the bench, above all anything on mains voltage.
- It doesn't lay out circuit boards. It hands the circuit to KiCad.
- Of microcontrollers it runs programs for one board, an ESP32, in MicroPython. It doesn't run Arduino C++, and Wi-Fi and Bluetooth aren't simulated.
- Two people can't edit a circuit together at the same time.

## Next

[Build your first circuit](getting-started.md).

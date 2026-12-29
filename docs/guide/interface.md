# The MackDin editor window: panels, toolbar and controls

This page names every part of the editor and says what it does.

![The editor with its seven areas numbered](images/workspace.png)

| | Area | What it's for |
| --- | --- | --- |
| 1 | **Toolbar** | Files, editing tools, panels, help and **Run** |
| 2 | **Parts list** | Find parts and place them. Your own are at the top |
| 3 | **Board** | Where you draw |
| 4 | **Properties panel** | Settings of whatever is selected. With nothing selected: the circuit's title, notes, image download and component. A circuit with an [ESP32 board](code.md) has a **Code** tab here too |
| 5 | **Simulation panel** | What to simulate, and the **Live** switch |
| 6 | **Hint line** | What you can do with the current tool |
| 7 | **Bottom panel** | The **Results**, **Netlist**, **Log** and **Notes** tabs, and the status of the last run |

Drag the top edge of the bottom panel to resize it, or the left edge of the **Code** tab.

## Toolbar

The toolbar has icons only. Point at one to see its name and shortcut.

![The toolbar with its buttons numbered from 1 to 22](images/toolbar.png)

| | Button | What it does | Shortcut |
| --- | --- | --- | --- |
| 1 | **New** | Starts an empty board | |
| 2 | **Open** | Opens [My circuits](saving.md) | `Ctrl O` |
| 3 | **Save** | Saves the circuit | `Ctrl S` |
| 4 | **Examples** | Opens the example circuits | |
| 5 | **PCB** | [Exports to KiCad](pcb-export.md) | |
| 6 | **Perfboard** | Lays the circuit out on a [perfboard](perfboard.md) or a [breadboard](breadboard.md) | `B` |
| 7 | **Undo** | Takes back the last change | `Ctrl Z` |
| 8 | **Redo** | Puts it back | `Ctrl Shift Z` |
| 9 | **Select** | Selects and moves things | `Esc` |
| 10 | **Wire** | Draws wires click by click | `W` |
| 11 | **Rotate** | Turns the selection | `R` |
| 12 | **Mirror** | Flips the selection | `M` |
| 13 | **Fit** | Shows the whole circuit | `F` |
| 14 | **Parts list** | Hides or shows the parts list | `[` |
| 15 | **Properties panel** | Hides or shows the right side | `]` |
| 16 | **Bottom panel** | Hides or shows the results | `\` |
| 17 | **AI** | Opens the [AI assistant](ai-assistant.md) | |
| 18 | **Request feature** | [Suggests an improvement](feedback.md) | |
| 19 | **Share** | [Makes a link or embed code](sharing.md) | |
| 20 | **Theme** | Switches between system, light and dark | `Shift T` |
| 21 | **Keyboard shortcuts** | Lists every shortcut | `?` |
| 22 | **Run** | Runs the simulation | `Ctrl Enter` |

On a Mac, use `Cmd` in place of `Ctrl`.

- On sites with accounts, **Sign in** is next to **Share**. Once you've signed in, your picture is there instead.
- The logo at the left goes to the home page. The next icon opens MackDin's source code.
- A dot beside them means the circuit has unsaved changes.

## Actions

When a circuit has parts you can operate, the **Actions** panel is at the top right of the board. It lists what you can do to each one now, such as **S1 Close**, with a number. Click a line or press its number. See [Operate parts](editor.md#operate-parts).

The **×**, or `A`, folds the panel to a button. `A` opens it again. The numbers work only while the list shows. Phones don't have it.

## What the board shows

| You see | It means |
| --- | --- |
| A small circle on a pin | The pin isn't connected |
| A filled dot where wires meet | The wires are joined. Wires that cross without a dot aren't |
| Blue numbers | The voltage of that wire |
| Orange dots and numbers | The current and its direction |
| A red dashed outline | The part is over one of its limits. Select it to see which |
| A blue dashed outline | The part is selected |
| Pause, restart and a clock at the top left | The circuit is [running in time](simulation.md#watch-it-run) |
| **Schematic shows DC op (t = 0)** | The numbers are steady values, not the plotted run. See [live simulation](simulation.md#live-simulation) |

Point at a part to see its voltage, current and power.

## Example circuits

Choose **Examples** in the toolbar. Search by name or part, read how the circuit works and choose **Open example**. It replaces the board, and you can undo that.

![The examples window, with a list on the left and an explanation of the chosen circuit on the right](images/examples.png)

## Lessons

Choose **Examples**, then the **Lessons** tab. A lesson puts a circuit on the board and a card beside it. It takes about five minutes and has three kinds of step:

- **Read** what the circuit does.
- **Guess** what will happen. A wrong guess is fine: you get the explanation either way.
- **Your turn.** Change the circuit. The card says **Done** when the simulated values are right, whichever way you got there. **Show a hint** helps if you're stuck.

Keep **Live** on, so that the lesson sees your changes. Finished lessons are ticked, in this browser only. Closing the card, or opening another circuit, ends the lesson.

## Phones and tablets

On a narrow screen the side panels are hidden.

![The editor on a phone](images/phone.png)

| To | Do this |
| --- | --- |
| Open the parts list | Tap the first icon after the GitHub logo |
| Open properties and simulation settings | Tap the sliders icon next to it |
| Reach the other buttons | Swipe the toolbar sideways |
| Place a part | Choose it, tap the board, then tap **Done** |
| Pan and zoom | Drag empty space, and pinch |

A desktop is easier for drawing. A phone is fine for viewing and trying a circuit.

## Related

- [All keyboard and mouse shortcuts](../reference/shortcuts.md)
- [Drawing circuits](editor.md)

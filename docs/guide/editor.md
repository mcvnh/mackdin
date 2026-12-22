# Drawing circuits

All keys are in the [shortcut list](../reference/shortcuts.md), or press `?` in the editor. On macOS, use `Cmd` in place of `Ctrl`.

## Parts

There are three ways to place a part:

- Drag it from the parts list onto the board.
- Click it in the list, then click the board. It stays selected so you can place several; press `Esc` to stop.
- Press `/`, type a name or a model number, and press Enter. `2n3904` places an NPN transistor with that model already chosen.

While placing, `R` rotates and `M` mirrors. Both also work on a selection.

Select a part to edit it in the properties panel on the right. Values take SPICE suffixes, such as `4k7`, `10u` or `1Meg`; see [Values and expressions](../reference/values.md). If you select several parts that share a parameter, you can change it on all of them together.

The **i** next to a part in the list explains it and shows the SPICE it generates. The same details are in the [parts reference](../reference/parts.md).

### Operating parts

| Part | How |
| --- | --- |
| Switch, breaker, RCD | Double-click to flip or reset it |
| Push button | Hold the mouse down on it. For a press during a transient run, set its hold time instead |
| Blown fuse | Double-click to replace it |
| Potentiometer, LDR, thermistor | Select it and drag its slider |

## Wires

Drag from a pin to another pin or to a wire. The route avoids parts, and a wire that ends on another wire joins it with a dot. Wires that only cross are not connected.

For more control, press `W`: click to start, click to add each bend, and finish on a pin or a wire.

When you move a part, its wires follow.

## Ground and nets

Every circuit needs a **ground** (`G`) that is wired to it. All voltages are measured from it.

A **net** is a set of pins joined by wires. To name one, select a wire and type a **net name**, such as `Vout`. The name then appears in plots.

Two **net labels** (`L`) with the same name are connected, even with no wire between them. Use them to keep long supply lines off the drawing. `GND` and `0` can't be used as net names; use the ground symbol.

## Selecting, copying and grouping

- Drag a box on the empty board, or `Shift`-click, to select several things.
- `Ctrl C`, `Ctrl X` and `Ctrl V` use the system clipboard, so you can paste into another tab. `Ctrl D` duplicates.
- `Ctrl G` groups the selection, so it moves, copies and deletes as one. You can give the group a name in the properties panel. `Alt`-click or double-click picks one part inside it. `Ctrl Shift G` ungroups.

Undo goes back 200 steps. Opening another circuit is one of those steps, so you can undo that too.

## Notes

- A **Note** (in *Probes & wiring*) is text on the board. Double-click it to edit.
- The **Notes** tab in the bottom panel holds a longer description of the circuit, up to 5,000 characters. It is saved and shared with the circuit, and its first paragraph is the default description of a shared link.

## Moving around

| To | Do this |
| --- | --- |
| Pan | Scroll, drag with the middle button, or hold `Space` and drag |
| Zoom | `Ctrl` + scroll, pinch, or `+` and `−` |
| See the whole circuit | `F` |
| Hide or show panels | `[` parts, `]` properties, `\` results |

## Phones and tablets

The parts list and the properties panel open from buttons in the toolbar. Drag empty space to pan and pinch to zoom. After choosing a part, tap the board to place it, then tap **Done**.

## Pictures of the schematic

With nothing selected, the properties panel shows the circuit's title and **Download image**, as PNG or SVG. The picture includes the live values.

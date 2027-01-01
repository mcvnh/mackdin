# How to draw a circuit: parts, wires, nets and notes

A circuit is made of parts joined by wires. This page covers placing them, connecting them and keeping the drawing tidy.

On a Mac, use `Cmd` in place of `Ctrl`. All keys are in the [shortcut list](../reference/shortcuts.md).

## Place parts

There are three ways:

- **Drag** a part from the parts list to the board.
- **Click** it in the list, then click the board. You can keep clicking to place more. Press `Esc` to stop.
- **Search:** press `/`, type a name or a model number, and press `Enter`. For example, `2n3904` gives an NPN transistor with that model already chosen.

While placing, press `R` to rotate and `M` to mirror.

The **i** next to a part in the list explains what it does and lists its settings. The same information is in the [parts reference](../reference/parts.md).

## Set values

Click a part. Its settings appear in the properties panel on the right. Type a value and press `Enter`.

- Short forms work: `4k7` or `4.7k` for 4,700, `10u` for 10 millionths, `1Meg` for a million. See [Values and expressions](../reference/values.md).
- Use a point for decimals, not a comma.
- To change several parts at once, select them all. Settings they share appear together.

![An LED selected on the board, with its color, current limits, live readings and a warning in the properties panel](images/part-properties.png)

## Change a part into another one

Select a part and pick another under **Change into** in its properties. The new part takes its place, and the wires stay as they are. So you can try a MOSFET where a transistor was, or see what an LM358 does in place of an ideal op-amp.

The list shows the parts whose pins are in the same places: any part with two pins, the transistors, the gates with as many inputs, and the three-pin regulators. Values that mean the same for both are kept. Select several parts of one type to change them together.

An op-amp that gets supply pins this way still needs a supply on them.

## Operate parts

Some parts can be used while the circuit is live:

| Part | How |
| --- | --- |
| Switch, rotary switch, breaker, RCD, logic input | Double-click |
| Push button | Hold the mouse button down on it |
| Keypad | Hold the mouse button down on one of its keys |
| Rotary encoder | Select it and drag its slider. Hold the mouse button down on it to press the knob |
| Joystick | Select it and drag its two sliders. Hold the mouse button down on it to press the stick |
| Motion detector (PIR) | Hold the mouse button down on it to move in front of it |
| Blown fuse | Double-click to replace it |
| Potentiometer, light sensor (LDR), thermistor | Select it and drag its slider |

The **Actions** panel at the top right of the board lists them all. Click one, or press the number beside it: `1` to `9`, `0`, then `Shift 1` and so on. Hold the number down for a push button. For a slider, press its number and then the arrow keys.

## Find something on the board

Press `Ctrl F` and type a name (`R3`), a value (`10k`, and `4k7` finds `4.7k` too), a kind of part (`lamp`) or the name of a net (`Vout`). `Enter` selects it and brings it into view. With nothing typed, the list shows every part.

## Line parts up

Select two or more parts. The **Arrange** buttons on the right put them in a row or a column, on the line most of them are on already. With three or more, you can also space them evenly.

Wires, grounds and labels follow. If a connection would change, nothing moves and a message says so: move the parts apart first. A group moves as one.

## Connect with wires

**Drag from a pin** to another pin or to a wire. The wire finds its own way around parts. A wire that ends on another wire joins it, shown by a dot. It never runs over a pin or the end of a wire it isn't meant to join: if there is no other way, no wire is added and a message says so. Move the parts apart and try again.

To choose the path yourself, press `W`. Click to start, click at each bend, and finish on a pin or wire.

### Moving a wired part

Wires follow when you move, rotate or mirror a part, and find a new way if they would touch another pin or wire. The connections stay the same, unless you drop a pin on another pin or wire, which joins them. If that connects two nets that were both in use, a message names the pins.

- A label, ground symbol or probe on a part's pin goes along with the part.
- When two parts touch pin to pin, moving one adds a wire between them. To separate them, delete that wire.
- Moving a probe never changes the circuit. Drag it to any wire or pin to measure there.
- If there is no room for a wire, a connection is left open and a message says so.

Deleting a part keeps the wires that still reach another part, so you can put a new part in its place. Wires left attached to nothing are deleted with it.

## Add ground

Every circuit needs a **ground** symbol (`G`), wired in. It is the 0 V point that all other voltages are measured from. You can place several; they are all connected.

## Name a net

A **net** is everything joined by wires, so it is all at one voltage. Naming the important ones makes plots easier to read.

1. Click a wire.
2. Type a **Name** on the right, such as `Vout`.

Two **net labels** (`L`) with the same name are connected, even with no wire between them. Use them for supply lines that would clutter the drawing.

`GND` and `0` can't be used as names. Use the ground symbol instead.

## Select, copy and group

| To | Do this |
| --- | --- |
| Select several things | Drag a box around them, or `Shift`-click each one |
| Copy, cut, paste | `Ctrl C`, `Ctrl X`, `Ctrl V`. This also works between tabs |
| Duplicate | `Ctrl D` |
| Group | `Ctrl G`. The group moves and copies as one, and you can name it |
| Pick one part inside a group | Double-click it, or `Alt`-click |
| Ungroup | `Ctrl Shift G` |
| Undo, redo | `Ctrl Z`, `Ctrl Shift Z`, up to 200 steps |

A copy is placed where it touches nothing, so it is never joined to the original by accident. Only net labels with the same name, and grounds, still connect them.

Opening another circuit is also an undo step, so you can go back to the one before.

## Write notes

| | Note on the board | Notes tab |
| --- | --- | --- |
| Use it for | A short label beside some parts | A longer explanation of the circuit |
| Where | **Note**, under *Probes & wiring* in the parts list | **Notes** in the bottom panel |
| Edit | Double-click it | Type in the box |
| Limit | 2,000 characters | 5,000 characters |

Both are saved and shared with the circuit.

To color a note on the board, select it. Under **Background color** and **Text color** on the right, choose a color, or the last box for any other. **Auto** goes back to the usual one. With several notes selected, the color applies to all of them.

## Move around

| To | Do this |
| --- | --- |
| Pan | Scroll, or hold `Space` and drag |
| Zoom | `Ctrl` + scroll, pinch, or `+` and `−` |
| See the whole circuit | `F` |

## Save a picture

Click an empty part of the board. Under **Download image** on the right, choose **PNG** for documents and chat, or **SVG** for a picture that stays sharp at any size. The picture includes the live values.

## Good to know

- Parts snap to a grid.
- Two parts can't share a name. If they do, the simulation reports it.
- The red outline on an overloaded part is a warning. Only fuses, breakers and RCDs actually open.

## Related

- [Simulating a circuit](simulation.md)
- [Your own components](components.md)

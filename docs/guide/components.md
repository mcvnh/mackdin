# How to make your own components and import SPICE models

You can turn a circuit into a reusable part, or import a manufacturer's model. Both appear under **My components** at the top of the parts list.

| You want to | Use |
| --- | --- |
| Reuse a block you drew, such as a filter | [Make a component](#make-a-component-from-a-circuit) |
| Use a part that MackDin doesn't have | [Import a SPICE model](#import-a-spice-model) |

## Make a component from a circuit

**Example:** an RC filter whose resistor you can set on each copy.

1. Open the example **RC low-pass filter**.
2. Delete the source **V1** and the probes **in** and **out**.
3. In the Simulation panel, open **Extra SPICE directives** and type `.param R=1k`. This gives the setting a value while you work.
4. Click the resistor and set **Resistance** to `{R}`. The braces make it a setting.
5. In the parts list, choose **Component pin** (under *Probes & wiring*) and click the free end of the wire on the left. Press `Esc`, click the pin, and set **Pin name** to `in`.
6. Do the same on the right for `out`.
7. Click the empty board and choose **Make component…** on the right.
8. Set the **Name** to `RC filter`, and choose **Make component**.

![The Make component window with pins in and out, the symbol options and the setting R with its default of 1k](images/make-component.png)

**Result:** *RC filter* is at the top of the parts list. Place it like any other part. Each copy has its own **R** setting.

Ground inside a component is the same as ground outside, so it doesn't need a pin. Components can contain other components.

## Use a .model line

A diode or transistor is often published as one `.model` line. You can use it without making a component:

1. Paste the line under [**Extra SPICE directives**](simulation.md#extra-spice-directives) in the Simulation panel.
2. Select the diode or transistor on the board.
3. Under **Model**, choose its name. It is marked *your .model*.

The model belongs to this circuit. To use it in others, [import it](#import-a-spice-model) instead. MackDin doesn't know the ratings of your own models, so it checks only their heat.

## Import a SPICE model

Many manufacturers publish SPICE models on their product pages, often as `.lib` files.

1. Choose **+ Import a SPICE model…** at the top of the parts list.
2. Paste the model, or choose **Load file…**.
3. If the file has several, pick one under **Subcircuit**.
4. Check the pin names against the datasheet, and the side each one is on.
5. Choose **Import**.

| Works | Doesn't work |
| --- | --- |
| `.subckt` blocks | Encrypted models |
| A `.model` line of a transistor, MOSFET, JFET or diode | Models that load other files |
| Up to 200 KB | Models written for another simulator's own features |

## Change the symbol

Select a placed copy and choose **Edit symbol**. You can set:

- the order of the pins, and the side each is on
- the **Shape**: a box, a triangle, or a MOSFET if the pins are D, G and S
- the size, the **Label** in the middle, and whether **Pin names** show

## Change a component later

1. Choose ✎ next to it in the parts list, or **Edit inside** on a placed copy. For an imported model, choose **Edit model**.
2. Make your changes.
3. Click the empty board and choose **Update component…**, then **Save version 2**. For an imported model, choose **Save version 2** in the same window.

Copies you already placed **keep their old version**, so finished circuits don't change. To update one, select it and choose **Update to version 2**.

## Where components are kept

| Place | Limit |
| --- | --- |
| This browser | Browser storage |
| Your account, when signed in | 20 components of 32 KB each |
| Google Drive, if connected | Your Drive space |

- A circuit carries copies of the components it uses, so it opens anywhere.
- To keep a component from someone else's circuit, select it and choose **Add to My components**.
- On a shared browser, components from one account stay in the list after signing out, but are never sent to the next person's account.
- Deleting a component from the list doesn't affect circuits that use it.

## Problems

| Message | What to do |
| --- | --- |
| Add at least one Component pin to the circuit | Place a **Component pin** at each outside connection |
| Pin … is connected to ground | Remove that pin. Ground is already shared |
| Pins … and … are connected together | Keep only one of them |
| Several pins are named … | Select one of those Component pins on the board and change its **Pin name** |
| Give parameter … a default value | Fill in its box under **Settings** |
| No model found | Paste from `.subckt` to `.ends`, or a whole `.model` line |

## Related

- [Exporting for a PCB](pcb-export.md): your components are exported as the parts inside them
- [Values and expressions](../reference/values.md#names-and-formulas)

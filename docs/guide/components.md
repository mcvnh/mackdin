# Your own components

You can turn a circuit into a part, or import a manufacturer's SPICE model. Both appear under **My components** at the top of the parts list.

## Make a component from a circuit

1. Draw the circuit. Place a **Component pin** (in *Probes & wiring*) at each outside connection and name it, for example `in`, `out` or `vcc`.
2. To make a value adjustable, write it as a name in braces, such as `{R}`. Define a test value first, by adding `.param R=1k` under **Extra SPICE directives**.
3. Click the empty board and choose **Make component…** in the properties panel.
4. Set the name, the default of each adjustable value and the symbol, then choose **Make component**.

Ground inside a component is the same ground as outside. Components can contain other components.

## Import a SPICE model

1. Choose **+ Import a SPICE model…** under *My components*.
2. Paste the model, or load the `.lib` file. If it holds several subcircuits, pick one.
3. Check the pin names and sides, then save.

A `.subckt` block works, and so does the bare `.model` line of a transistor, MOSFET, JFET or diode. The model's parameters become settings of the part.

Only `.subckt`, `.ends`, `.model`, `.param` and `.func` are accepted, up to 200 KB. Encrypted models, and models that include other files, can't be imported.

## Change the symbol

**Edit symbol** on a placed copy, and the dialogs above, let you set:

- which side each pin is on, and the order
- a box or a triangle, or a MOSFET symbol when the pins are D, G and S
- extra width and height
- the text in the middle, and whether pin names show

## Change a component later

Use ✎ in the parts list, or **Edit inside** on a placed copy. Make your changes, then choose **Update component…**. For an imported model, use **Edit model**.

This saves a new version. Copies already placed keep their version, so finished circuits don't change. To move one on, select it and choose **Update to version N**. Wires follow pins that moved; where a wire can't, a pair of net labels makes the connection.

## Where components are kept

- In this browser, always.
- In your account when you're signed in, up to 20 components of 32 KB each.
- In Google Drive if you connect it, with no limit.

The newest version of each one wins when they sync.

Circuits, files and links carry copies of the components they use, so they open anywhere. If someone sends you a circuit with a component you'd like to keep, select it and choose **Add to My components**. Deleting a component from the list doesn't affect circuits that use it.

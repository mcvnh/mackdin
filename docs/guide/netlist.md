# How to run your own SPICE netlist

A *netlist* is a text description of a circuit. MackDin writes one from your drawing each time you run. You never need to look at it, but if you know SPICE you can edit it, for example to run a distortion analysis, which the Simulation panel doesn't offer.

## See the generated netlist

Open the **Netlist** tab at the bottom. **From schematic** shows the text for the current drawing. You can't edit it there.

## Run your own

1. In the **Netlist** tab, choose **Custom netlist**. It starts as a copy of the generated text.
2. Edit it. Press `Ctrl Space` for suggestions.
3. Choose **Run ▶**, or press `Ctrl Enter`.
4. Open the **Results** tab to see the plot.

**Example.** The noise of an RC filter:

```spice
* RC filter noise
V1 in 0 DC 0 AC 1
R1 in out 1k
C1 out 0 1u
.noise v(out) V1 dec 10 1 1Meg
.end
```

![The custom netlist for the noise example in the Netlist tab](images/netlist-custom.png)

The plot shows about 4 nV/√Hz at low frequencies, falling above the filter's corner.

To go back to your drawing, choose **From schematic**. **Reset from schematic** drops your text for a fresh copy; `Ctrl Z` on the drawing brings it back.

## Important

- **Your text is saved with the circuit**, and goes along in files and share links. Up to 200,000 characters.
- A circuit always opens on **From schematic**. Choose **Custom netlist** to run your text. If you got the circuit from someone else, read its netlist before you run it.
- Until you change the text, it follows the drawing.
- Once you have changed the text, changes to the drawing have no effect on it or on its results.
- The first line is always a title, never a part.
- `M` means *milli* here. Write `Meg` for a million. Forms like `4k7` don't work in a netlist.

## Related

- [Extra SPICE directives](simulation.md#extra-spice-directives), to add a line or two to the drawing's own netlist
- [Values and expressions](../reference/values.md)

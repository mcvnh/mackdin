# Tips and best practices for simulating circuits

## Work faster

- **Press `/` to find any part.** Model numbers work too: `lm358`, `irlz44n`.
- **Learn five keys:** `G` ground, `P` probe, `F` fit, `R` rotate, `Ctrl Enter` run.
- **Hide panels** with `[`, `]` and `\` when you need room. If the results cover the circuit, press `F`.
- **Change many parts at once.** Select them all and edit the setting they share.
- **Start from an example** that is close to what you want, and change it.
- **Paste between tabs.** Copy part of one circuit into another.

## Get results you can trust

- **Name your probes and nets.** `out` is easier to follow than `V(R1.1)`.
- **Build in stages.** Get one part of the circuit working before adding the next.
- **Check the status.** *Done* is fine. *Done · check convergence* and *Out of date* are not.
- **Pick a small enough step.** If a curve looks jagged, divide **Max step** by 10. If it changes shape, the first one was wrong.
- **Measure after start-up** with **Measure once settled**.
- **Do a rough sum by hand.** If the simulation is far from it, find out why.
- **Check tolerances** with a [sweep](sweeps.md) before you buy parts.

## Keep your work safe

- Without an account, use **Export all** now and then. Clearing browser data deletes circuits.
- Use **Save as copy** before a big change.
- Copy a [custom netlist](netlist.md) somewhere else. It isn't saved with the circuit.

## Common mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| No ground | Nothing runs | Press `G`, and wire it in |
| Wires that only cross | They aren't connected | End the wire on the other one. Look for the dot |
| Reading live values for an AC circuit | Steady numbers, or 0 after a transformer | Choose **Running** under **Live values**, or run **Transient** |
| `4,7k` with a comma | The value is refused | `4.7k` or `4k7` |
| `1m` for a million | A thousandth instead | `1Meg` |
| An LED with no resistor | Far too much current | Add one in series |
| Forgetting `Esc` after placing | Extra parts appear | Press `Esc`, then `Ctrl Z` |
| An ammeter across a supply | A short circuit | Connect it in line |

## Related

- [All shortcuts](../reference/shortcuts.md)
- [Troubleshooting](troubleshooting.md)

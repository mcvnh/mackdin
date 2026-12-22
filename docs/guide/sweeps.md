# How to compare part values, tolerances and worst cases

**Sweep a value** runs the same analysis several times with a different value each time, and draws all the curves together. Use it to choose a value, or to check that a design still works when parts aren't exact.

## Sweep one value

1. Choose **DC sweep**, **AC** or **Transient** in the Simulation panel.
2. Open **Sweep a value** and turn on **Run once per value**.
3. Choose the **Part**, and the **Value** to change.
4. Type the **Values**, separated by spaces.

With **Live** on, the plot updates by itself. Otherwise press `Ctrl Enter`.

![A rectifier swept over three capacitor values: the settings on the right, three output curves, and the worst-case table under the plot](images/sweep.png)

Each value gets its own curve, from light for the first to dark for the last. MackDin suggests values around the present one.

## Ways to write the values

| Type | You get |
| --- | --- |
| `1k 2.2k 4.7k` | Those three values |
| `lin 1..5 5` | 5 values, evenly spaced |
| `log 1k..100k 5` | 5 values spread evenly by ratio. Good for wide ranges |
| `10k ±5%` | The lowest, normal and highest value of a 5% part. `+-` works for `±` |
| `10k ±5% mc 8` | 8 random values within 5% |

## Sweep several values together

Choose **+ Add a variable** to change a second part as well. MackDin runs every combination.

For example, three supply voltages and three loads make nine runs.

## Sweep the temperature

Choose **Temperature** as the **Part**, at the end of the list. MackDin suggests `-40 27 85`, in °C.

## Read the worst case

The table under the plot shows, for each plotted signal, the **Lowest** and **Highest** value and the **Widest swing**, each with the run it came from. For an AC run it shows the lowest and highest peak gain.

Place both cursors, or choose **Measure once settled**, to look only at that part of the run.

## Limits

| | Most |
| --- | --- |
| Values per variable | 12 |
| Variables | 5 |
| Runs in total | 100. Extra combinations are left out, and a note says so |

- Only the first four plotted curves are measured. Untick the ones you don't need, such as the input.
- Random values are the same each time you run the same settings.
- **DC op** can't be swept. Choose another analysis.

## Related

- [Workflow: check a filter with 5% parts](workflows.md#check-a-design-with-real-part-tolerances)
- [Values and expressions](../reference/values.md#sweep-values)

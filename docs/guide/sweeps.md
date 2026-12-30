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

Values written with `mc` don't multiply. Each run draws one of each at random, like one built board.

## Find the value that gives a result

A sweep shows what each value does. **Find a value** works the other way: say what you want, and MackDin finds the value.

1. Run the analysis once, then open **Find a value** in the Simulation panel.
2. Under **Change**, choose the part, and which of its values may change.
3. Under **So that**, choose the signal, the measurement and the number you want. For example: *out* has a *−3 dB corner* of *1k*.
4. Choose **Find**.

You get the exact value and the standard values on either side of it (E24 for resistors, E12 for capacitors and inductors), each with what it really gives. Choose **Use** to put one in. `Ctrl Z` takes it back.

- The search covers a thousand times up and down from the present value, and takes the nearest answer. For another answer, start from a value closer to it.
- It moves in steps, so it can miss a narrow peak. If it finds nothing, sweep the value to see the whole picture.
- Place the cursors first to measure between them, or at cursor A.
- A battery has values to find only when its **Type** is Custom.

## Vary every part within its tolerance

Real parts are never exactly their value. **Tolerances** varies every resistor, capacitor and inductor at random, all at once, and repeats the run 100 times. It shows how often your design works.

1. Open **Tolerances** in the Simulation panel and turn on **Vary all parts at random**.
2. Set how far each kind of part may be off. **DC sources** (supplies, split supplies and batteries) start at 0: set 5% for a real supply.
3. In the **Results** tab, choose a signal and a measurement, such as **−3 dB corner**.
4. Under **At least** and **At most**, type your limits. **Within limits** is the share of boards that would pass.

The band behind each curve holds every run. **Where the spread comes from** ranks the parts. Buy a better grade of the first one, and leave the rest as they are.

- **Even** makes every value in the range as likely. **Bell curve** puts most parts near their value, with the tolerance at 3 σ.
- Place both cursors to measure only between them. Cursor A alone adds the value at that point.
- The same settings give the same runs, so you can compare a change.
- Potentiometers, AC sources, values inside your own components, and values written as `{R}`, don't vary.
- These settings are saved with the circuit. The results aren't: run it again after opening it.

## Sweep the temperature

Choose **Temperature** as the **Part**, at the end of the list. MackDin suggests `-40 27 85`, in °C.

## Read the worst case

The table under the plot shows, for each plotted signal, the **Lowest** and **Highest** value and the **Widest swing**, each with the run it came from. For an AC run it shows the lowest and highest peak gain.

**+ Add a measurement** adds a column of your choice, such as **RMS**, **Rise time** or **−3 dB corner**: from the lowest to the highest, each with its run. Place both cursors to measure only between them, for example a supply's ripple once it has settled. For a part's power, plot it first as an expression (voltage times current), then add its **Average**. The columns stay for your next sweep. **×** removes one.

Place both cursors, or choose **Measure once settled**, to look only at that part of the run.

## Limits

| | Most |
| --- | --- |
| Values per variable | 12 |
| Variables | 5 |
| Runs in total | 100. Extra combinations are left out, and a note says so |

- Only the first four plotted curves are measured. Untick the ones you don't need, such as the input.
- Random values are the same each time you run the same settings.
- Tolerance runs: up to 1000.
- **DC op** can't be swept, but tolerances work with it.

## Related

- [Workflow: check a filter with 5% parts](workflows.md#check-a-design-with-real-part-tolerances)
- [Values and expressions](../reference/values.md#sweep-values)

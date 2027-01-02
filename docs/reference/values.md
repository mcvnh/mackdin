# Values and expressions

## Numbers

Every value field takes a number, an optional suffix and an optional unit: `4.7k`, `10uF`, `2.2e-3`.

| Suffix | Means | | Suffix | Means |
| --- | --- | --- | --- | --- |
| `T` | 10¹² | | `m` | 10⁻³ |
| `G` | 10⁹ | | `u` or `µ` | 10⁻⁶ |
| `Meg` or `M` | 10⁶ | | `n` | 10⁻⁹ |
| `k` | 10³ | | `p` | 10⁻¹² |
| `mil` | 25.4 × 10⁻⁶ | | `f` | 10⁻¹⁵ |

- Capitals matter only for `M` (mega) and `m` (milli). `Meg` is always safe.
- Schematic notation works: `4k7` is 4.7k, `2R2` is 2.2 and `3V3` is 3.3.
- A ratio works: `12/230`.
- Use a point for decimals. `4,7k` is refused instead of being read as 4.

In **custom netlists** and **extra SPICE directives**, the text goes to ngspice as you typed it. There `M` means milli, and `4k7` isn't understood.

## Names and formulas

A value in braces is a SPICE expression: `{R}` or `{2*R+100}`. Every name in it must be defined, with a line such as `.param R=1k` under **Extra SPICE directives**, or as a parameter of the component you are making.

## Sweep values

For **Sweep a value**, up to 12 values:

| Write | Runs |
| --- | --- |
| `1k 2.2k 4.7k` | Those values. Commas work too |
| `log 1k..100k 5` | 5 values evenly spaced on a log scale |
| `lin 1..5 5` | 5 values evenly spaced |
| `10k ±5%` or `10k +-5%` | Lower limit, nominal, upper limit |
| `10k ±5% mc 8` | 8 random values within the tolerance |

The random values are the same each time for the same settings, so runs can be compared. Every value within the tolerance is equally likely.

## Plot expressions

In the results panel, type an expression to plot it.

| Write | Gives |
| --- | --- |
| `V(out)/V(in)` | Gain. In an AC run, magnitude and phase |
| `V(a)-V(b)` | The voltage between two nets |
| `V(out)*I(R1)` | Power, in watts |
| `db(V(out))` | 20 × log₁₀ of the magnitude |
| `abs(V(out))`, `sqrt(V(out))` | Magnitude, square root |
| `d(V(out))` | Slope: how fast it changes, here in V/s |
| `integ(I(R1))` | Running total from the start of the plot, here the charge in coulombs |

- Use `+ - * /`, brackets and numbers with suffixes.
- `V(…)` takes the name of a net or of a voltage probe. If a net and a probe share a name, you get the net. A net with neither can be named with ✎ in the signal list.
- Names shown in the list as `V(R1.1)` or `I(R1)` work as they are. So do SPICE names, such as `v(n001)`, which you see by pointing at a signal. Case doesn't matter.
- After a sweep, you get one curve per run.
- `d( )` and `integ( )` work along the bottom axis of a transient run or a DC sweep: time, or the swept source. An AC run has neither.
- `integ( )` starts at 0 at the first saved point. If **Start saving at** is above 0, what happened before isn't counted.
- An expression is worked out again after each run.

# Circuit file format

MackDin saves circuits as JSON. The same `circuit` object is used in files, browser storage, Google Drive and the [HTTP API](api.md). The types are in [`src/model/types.ts`](../../src/model/types.ts), and everything that is opened goes through `parseCircuit` in [`src/io/persist.ts`](../../src/io/persist.ts).

## A complete file

A 5 V source into a divider. Save this as `divider.json` and open it with **Import…** in *My circuits*.

```json
{
  "format": "mackdin/1",
  "circuit": {
    "title": "Voltage divider",
    "notes": "Two thirds of 5 V.",
    "parts": [
      { "id": "v", "type": "vdc", "name": "V1", "x": 0, "y": 100, "rot": 0, "mirror": false, "params": { "V": "5" } },
      { "id": "a", "type": "resistor", "name": "R1", "x": 60, "y": 0, "rot": 0, "mirror": false, "params": { "R": "1k" } },
      { "id": "b", "type": "resistor", "name": "R2", "x": 120, "y": 100, "rot": 1, "mirror": false, "params": { "R": "2k" } },
      { "id": "g", "type": "ground", "name": "GND1", "x": 0, "y": 180, "rot": 0, "mirror": false, "params": {} },
      { "id": "l", "type": "label", "name": "LBL1", "x": 120, "y": 0, "rot": 0, "mirror": false, "params": { "net": "out" } }
    ],
    "wires": [
      { "id": "w1", "points": [{ "x": 0, "y": 70 }, { "x": 0, "y": 0 }, { "x": 30, "y": 0 }] },
      { "id": "w2", "points": [{ "x": 90, "y": 0 }, { "x": 120, "y": 0 }, { "x": 120, "y": 70 }] },
      { "id": "w3", "points": [{ "x": 120, "y": 130 }, { "x": 120, "y": 160 }, { "x": 0, "y": 160 }] },
      { "id": "w4", "points": [{ "x": 0, "y": 130 }, { "x": 0, "y": 180 }] }
    ],
    "analysis": { "kind": "op" }
  }
}
```

## Fields

| Field | Contents |
| --- | --- |
| `title` | Text |
| `notes` | Optional text, cut at 5,000 characters |
| `parts` | See [Parts](#parts) |
| `wires` | Each has an `id` and `points`, a path of horizontal and vertical segments |
| `groups` | Optional. Each has an `id`, an optional `name`, and lists of part and wire ids. A part or wire is in one group at most |
| `analysis` | See [Analysis](#analysis) |
| `components` | Optional. The user components the circuit uses, by type |
| `netlist` | Optional. The user's own SPICE netlist, up to 200,000 characters. It runs only when someone chooses **Custom netlist** |
| `makes` | Optional. When the circuit is the inside of a component, that component's id |
| `perfboard`, `breadboard` | Optional. See [Board layouts](#board-layouts) |

### Parts

| Field | Contents |
| --- | --- |
| `id` | Unique in the file |
| `type` | A type from the [parts reference](parts.md), or `user:<id>:<version>` |
| `name` | The reference, such as `R1` |
| `x`, `y` | Position of the part's origin. The grid is 10, and y points down |
| `rot` | Quarter turns clockwise, 0 to 3 |
| `mirror` | Flipped left to right, before rotating |
| `params` | Values by key, always as text |

### Connections

There is no list of connections: position decides. These are joined:

- a wire's end or path, and a pin at the same point
- a wire's end, and any point on another wire
- net labels with the same `net` value

Wires that only cross aren't joined.

### Analysis

| Field | Contents |
| --- | --- |
| `kind` | `op`, `dc`, `ac` or `tran` |
| `tran` | `step`, `stop`, `start` |
| `ac` | `sweep` (`dec`, `oct` or `lin`), `points`, `fstart`, `fstop` |
| `dc` | `source` (a part's name), `start`, `stop`, `step` |
| `extra` | Extra SPICE directives, as text |
| `sweep` | Optional: `on`, `part` (an id), `param` (a key), `values`, and `more`, a list of further variables |
| `noise` | Optional: `on` (with `kind` `ac`), `out` and `source` by name, and `ref`, a second net to measure from in place of ground |
| `tol` | Optional tolerance runs: `on`, `R`, `C`, `L`, `V` (± per cent, as text), `runs`, and `spread` (`uniform` or `normal`) |

Settings left out get their defaults.

### Board layouts

The [perfboard](../guide/perfboard.md) and [breadboard](../guide/breadboard.md) layouts, each there once someone has changed it. Positions are holes, counted from 0 at the top left of the component side.

| Field | Contents |
| --- | --- |
| `kind` | `bread` in `breadboard`; left out in `perfboard` |
| `cols`, `rows` | The size in holes. A breadboard has 30 or 63 columns, and 18 rows: two rails, a gap, j to f, the middle gap (2 rows), e to a, a gap, two rails |
| `places` | By part: `x`, `y` and `rot` of its first lead, and an optional `span`, the holes between the leads of a two-lead part. The key is `/` and the part's `id`; for a part inside a component, the component's id comes first: `/x1/p3` |
| `links` | Each has an `id`, a `kind` (`trace` or `jumper`), `points`, `auto: true` if the router made it, and for a jumper an optional `color`. A breadboard has jumpers only |

Entries that don't make sense are dropped when a file is opened.

## What opening a file does

Files and links can come from anyone, so opening one never runs any code in it. An ESP32 board's program, in its `code` parameter, starts only when you press **Run code**, and then runs [closed off from the site](../guide/code.md).

- Parts of an unknown type are dropped **without a message**.
- Coordinates that aren't numbers become 0, and an invalid `rot` becomes 0.
- Imported SPICE models are checked again. A component that fails is dropped, along with its parts.
- A circuit without `parts` and `wires` lists is refused.

## Library files

**Export all** writes several circuits to one file:

| Field | Contents |
| --- | --- |
| `format` | `mackdin-library/1` |
| `exported` | Date and time, ISO 8601 |
| `circuits` | Entries with `id`, `title`, `created`, `updated` (milliseconds since 1970) and `circuit` |

## Long share links

Sites without accounts share a circuit in the address itself, as `/app#c=<data>`. The data is a compact form of the circuit, compressed with lz-string. `shareUrl` and `fromShareHash` in `persist.ts` write and read it.

## Compatibility

Files and links from when the app was called OpenCircuits (`opencircuit/1` and `opencircuit-library/1`) still open. Keep it that way: these names identify files that people have already saved.

import { createContext, memo, useContext, type ReactNode } from "react";
import type { BoardLink, Perfboard, Pt } from "../model/types";
import { BOARD_PADS, BOARD_PINS } from "../parts/esp32";
import { at, type BoardCheck } from "./check";
import { holeName, isBread, railSign, same, stripOf, WIRE_COLORS } from "./layout";
import type { Placed } from "./parts";
import { rectOnBoard, type Rect } from "./shapes";

/**
 * The board and everything on it, in units of one hole. All colours are written in, so that the same
 * drawing works on screen, in a picture and on paper.
 */

/** From the outermost holes to the board's edge, and room for the letters and numbers around it. */
export const EDGE = 0.9;
export const MARGIN = 1.7;

const LEAD = "#8b929c";
const INK = "#1b2430";

interface Colors {
  board: string;
  edge: string;
  copper: string;
  hole: string;
  solder: string;
  text: string;
}
const SCREEN: Colors = { board: "#e6d2a6", edge: "#b59a62", copper: "#cf9147", hole: "#5a4a2c", solder: "#6b7683", text: "#7b6a45" };
const PAPER: Colors = { board: "#ffffff", edge: "#444444", copper: "#dddddd", hole: "#888888", solder: "#555555", text: "#444444" };

const LED_COLORS: [RegExp, string][] = [
  [/green/i, "#22c55e"],
  [/blue/i, "#3b82f6"],
  [/yellow|amber/i, "#facc15"],
  [/white/i, "#f1f5f9"],
  [/orange/i, "#fb923c"],
];

/**
 * -1 where the drawing is mirrored and text has to be turned back: the solder side on paper, if the
 * user wants it to match the board turned over. On screen a hole stays in place on both sides.
 */
const Flip = createContext(1);

/** Text that reads the right way on either side of the board. */
function Label({ p, size, fill, children, anchor = "middle", halo }: { p: Pt; size: number; fill: string; children: ReactNode; anchor?: "middle" | "start"; halo?: string }) {
  const flip = useContext(Flip);
  return (
    <text
      transform={`translate(${p.x} ${p.y})${flip < 0 ? " scale(-1 1)" : ""}`}
      fontSize={size}
      fill={fill}
      textAnchor={anchor}
      dominantBaseline="central"
      fontFamily="Inter, system-ui, sans-serif"
      fontWeight={600}
      {...(halo ? { stroke: halo, strokeWidth: size * 0.25, paintOrder: "stroke", strokeLinejoin: "round" as const } : {})}
    >
      {children}
    </text>
  );
}

function Body({ p, faint }: { p: Placed; faint: boolean }) {
  const { shape, part } = p;
  const { x1, y1, x2, y2 } = shape.body;
  const [w, h, cx, cy] = [x2 - x1, y2 - y1, (x1 + x2) / 2, (y1 + y2) / 2];
  const line = { stroke: INK, strokeWidth: 0.06 };
  const lead = shape.pads.length === 2 && <path d={`M${shape.pads[0].x} 0H${shape.pads[1].x}`} stroke={LEAD} strokeWidth={0.14} />;
  const pick = (c: string) => (faint ? "none" : c);
  switch (shape.look) {
    case "axial": {
      const diode = /diode|schottky|zener|diac/.test(part.type);
      const fill = diode ? "#2b2f36" : part.type === "inductor" ? "#7fb08a" : part.type === "fuse" ? "#dbe4ea" : "#d9b98c";
      return (
        <>
          {lead}
          <rect x={x1} y={y1} width={w} height={h} rx={h * 0.28} fill={pick(fill)} {...line} />
          {/* the band marks the cathode, pad 1 */}
          {diode && part.type !== "diac" && <rect x={x1 + w * 0.1} y={y1} width={w * 0.13} height={h} fill={faint ? INK : "#e5e7eb"} />}
        </>
      );
    }
    case "radial":
      return (
        <>
          <circle cx={cx} cy={cy} r={w / 2} fill={pick("#3b4a63")} {...line} />
          {/* the stripe marks the minus lead, pad 2 */}
          <path d={`M${cx + w * 0.36} ${cy - w * 0.34}A${w / 2} ${w / 2} 0 0 1 ${cx + w * 0.36} ${cy + w * 0.34}Z`} fill={faint ? "none" : "#cbd5e1"} {...line} />
          <Label p={{ x: shape.pads[0].x - 0.02, y: -0.42 }} size={0.5} fill={faint ? INK : "#fff"}>
            +
          </Label>
        </>
      );
    case "can":
      return (
        <>
          <circle cx={cx} cy={cy} r={w / 2} fill={pick(part.type === "buzzer" ? "#3a3f47" : "#8aa596")} {...line} />
          {part.type === "buzzer" && (
            <Label p={{ x: shape.pads[0].x + 0.1, y: -0.55 }} size={0.5} fill={faint ? INK : "#fff"}>
              +
            </Label>
          )}
        </>
      );
    case "display": {
      // the digit stands on pins 1 to 5, its decimal point at pin 5
      const [bottom, top, left, right] = [x1 + w * 0.22, x2 - w * 0.22, y1 + h * 0.28, y2 - h * 0.28];
      return (
        <>
          <rect x={x1} y={y1} width={w} height={h} fill={pick("#2b2f36")} {...line} />
          <path d={`M${bottom} ${left}H${top}V${right}H${bottom}ZM${cx} ${left}V${right}`} fill="none" stroke={faint ? INK : "#8b929c"} strokeWidth={0.22} strokeLinejoin="round" />
          <circle cx={bottom} cy={right + 0.6} r={0.2} fill={faint ? INK : "#8b929c"} />
        </>
      );
    }
    case "disc":
      return (
        <>
          {lead}
          <ellipse cx={cx} cy={cy} rx={w / 2} ry={h / 2} fill={pick(part.type === "ldr" ? "#e9b9a0" : "#e8a64a")} {...line} />
        </>
      );
    case "led": {
      // flat at the cathode, pad 1
      const r = w / 2;
      const fill = part.type === "rgbled" ? "#f1f5f9" : /^photo/.test(part.type) ? "#475569" : (LED_COLORS.find(([re]) => re.test(part.value))?.[1] ?? "#ef4444");
      return <path d={`M${cx - r * 0.8} ${cy - r * 0.6}A${r} ${r} 0 1 1 ${cx - r * 0.8} ${cy + r * 0.6}Z`} fill={pick(fill)} fillOpacity={0.85} {...line} />;
    }
    case "dip":
      return (
        <>
          <rect x={x1} y={y1} width={w} height={h} rx={0.1} fill={pick(shape.adapter ? "#2f6b57" : "#2b2f36")} {...line} />
          {part.type === "bridge" ? (
            // no notch on these: their case is marked with the pins' signs
            shape.pads.map((q) => (
              <Label key={q.n} p={{ x: q.x + (q.x > cx ? -0.55 : 0.55), y: q.y }} size={0.5} fill={faint ? INK : "#fff"}>
                {part.pins.get(q.n)?.name[0] ?? ""}
              </Label>
            ))
          ) : (
            <>
              <path d={`M${cx - 0.3} ${y1}A0.3 0.3 0 0 0 ${cx + 0.3} ${y1}`} fill={faint ? "none" : "#6b7280"} {...line} />
              <circle cx={x1 + 0.3} cy={y1 + 0.35} r={0.12} fill={faint ? INK : "#e5e7eb"} />
            </>
          )}
        </>
      );
    case "board":
      return (
        <>
          <rect x={x1} y={y1 + 2.4} width={w} height={h - 2.4} rx={0.2} fill={pick("#1f2933")} {...line} />
          <rect x={cx - 3.55} y={y1} width={7.1} height={2.5} fill={pick("#111827")} {...line} />
          <path d={`M${cx - 2.9} ${y1 + 2}V${y1 + 0.6}H${cx - 1.7}V${y1 + 1.6}H${cx - 0.5}V${y1 + 0.6}H${cx + 0.7}V${y1 + 1.6}H${cx + 1.9}V${y1 + 0.6}H${cx + 2.9}`} fill="none" stroke={faint ? INK : "#d6b25e"} strokeWidth={0.18} />
          <rect x={cx - 3.55} y={y1 + 2.5} width={7.1} height={7} rx={0.1} fill={pick("#c3cad3")} {...line} />
          <rect x={cx - 1.5} y={y2 - 2} width={3} height={2.3} fill={pick("#b6bec9")} {...line} />
        </>
      );
    case "to92":
      return <path d={`M${x1 + 0.12} ${y2}H${x2 - 0.12}A${w / 2} ${h * 0.75} 0 1 0 ${x1 + 0.12} ${y2}Z`} fill={pick("#2b2f36")} {...line} />;
    case "to220":
      return (
        <>
          <rect x={x1} y={y1} width={w} height={h} fill={pick("#2b2f36")} {...line} />
          <rect x={x1} y={y1} width={w} height={0.45} fill={pick("#b6bec9")} {...line} />
        </>
      );
    case "header":
      return <rect x={x1} y={y1} width={w} height={h} rx={0.08} fill={pick(shape.adapter ? "#2f6b57" : "#2b2f36")} {...line} />;
    case "terminal":
      return <rect x={x1} y={y1} width={w} height={h} fill={pick("#3f8f5f")} {...line} />;
    case "button":
    case "trimmer":
      return (
        <>
          <rect x={x1} y={y1} width={w} height={h} rx={0.12} fill={pick(shape.look === "button" ? "#9aa3af" : "#3767b5")} {...line} />
          <circle cx={cx} cy={cy} r={Math.min(w, h) * 0.27} fill={pick(shape.look === "button" ? "#2b2f36" : "#e5e7eb")} {...line} />
        </>
      );
    default:
      return <rect x={x1} y={y1} width={w} height={h} rx={0.35} fill={pick("#c3cad3")} {...line} />;
  }
}

/** On the dark bodies a label needs light text. */
const DARK = new Set(["dip", "to92", "to220", "header", "radial", "trimmer", "display", "board"]);

const Part = memo(function Part({ p, faint, halo }: { p: Placed; faint: boolean; halo: string }) {
  const turn = { x: 0, y: 0, rot: p.place.rot };
  const room = rectOnBoard(p.shape.room, turn);
  const body = rectOnBoard(p.shape.body, turn);
  const mid = { x: (body.x1 + body.x2) / 2, y: (body.y1 + body.y2) / 2 };
  // the pins of a header or a button would cover its name: that goes beside it
  const beside = p.shape.look === "header" || p.shape.look === "button";
  const where = !beside ? mid : p.place.rot % 2 ? { x: room.x2 + 0.65, y: mid.y } : { x: mid.x, y: room.y1 - 0.35 };
  const dark = !faint && !beside && (DARK.has(p.shape.look) || p.part.type === "buzzer");
  const tall = Math.min(room.x2 - room.x1, room.y2 - room.y1) > 2.4 && !beside;
  return (
    <g data-part={p.key} opacity={faint ? 0.45 : 1}>
      <g transform={`translate(${p.place.x} ${p.place.y}) rotate(${p.place.rot * 90})`}>
        <Body p={p} faint={faint} />
      </g>
      <g transform={`translate(${p.place.x} ${p.place.y})`} pointerEvents="none">
        <Label p={{ x: where.x, y: where.y - (tall ? 0.3 : 0) }} size={0.62} fill={dark ? "#fff" : INK} halo={dark ? "#2b2f36" : halo}>
          {p.part.ref}
        </Label>
        {tall && (
          <Label p={{ x: where.x, y: where.y + 0.4 }} size={0.45} fill={dark ? "#e5e7eb" : INK}>
            {p.shape.look === "display" ? "7-segment" : p.part.value.slice(0, 12)}
          </Label>
        )}
      </g>
    </g>
  );
});

const Holes = memo(function Holes({ cols, rows, c }: { cols: number; rows: number; c: Colors }) {
  const id = `holes${c === PAPER ? "-paper" : ""}`;
  const step = (n: number) => Array.from({ length: n }, (_, i) => i);
  return (
    <>
      <defs>
        <pattern id={id} width={1} height={1} x={-0.5} y={-0.5} patternUnits="userSpaceOnUse">
          <circle cx={0.5} cy={0.5} r={0.36} fill={c.copper} />
          <circle cx={0.5} cy={0.5} r={0.18} fill={c.hole} />
        </pattern>
      </defs>
      <rect x={-EDGE} y={-EDGE} width={cols - 1 + 2 * EDGE} height={rows - 1 + 2 * EDGE} rx={0.3} fill={c.board} stroke={c.edge} strokeWidth={0.06} />
      <rect x={-0.5} y={-0.5} width={cols} height={rows} fill={`url(#${id})`} />
      <g pointerEvents="none">
        {step(cols).map((x) => (
          <Label key={`c${x}`} p={{ x, y: -EDGE - 0.4 }} size={0.42} fill={c.text}>
            {holeName({ x, y: 0 }).slice(0, -1)}
          </Label>
        ))}
        {step(rows).map((y) => (
          <Label key={`r${y}`} p={{ x: -EDGE - 0.4, y }} size={0.42} fill={c.text}>
            {y + 1}
          </Label>
        ))}
      </g>
    </>
  );
});

/** Drawn as they look: white, the rails' lines in red and blue, and which holes are one strip. */
const BreadHoles = memo(function BreadHoles({ cols, rows, paper }: { cols: number; rows: number; paper: boolean }) {
  const b = { kind: "bread" as const, cols, rows };
  const all = Array.from({ length: cols * rows }, (_, i) => ({ x: i % cols, y: Math.floor(i / cols) })).filter((p) => stripOf(b, p));
  const text = paper ? "#444444" : "#64748b";
  const numbers = Array.from({ length: cols }, (_, x) => x).filter((x) => x === 0 || (x + 1) % 5 === 0);
  return (
    <>
      <rect x={-EDGE} y={-EDGE} width={cols - 1 + 2 * EDGE} height={rows - 1 + 2 * EDGE} rx={0.3} fill={paper ? "#ffffff" : "#f8fafc"} stroke={paper ? "#444444" : "#cbd5e1"} strokeWidth={0.06} />
      {/* the gap that chips sit across */}
      <rect x={-EDGE} y={8.1} width={cols - 1 + 2 * EDGE} height={0.8} fill={paper ? "#eeeeee" : "#dbe2ea"} />
      {[2.7, 9.7].flatMap((y) => Array.from({ length: cols }, (_, x) => <rect key={`${x},${y}`} x={x - 0.3} y={y} width={0.6} height={4.6} rx={0.2} fill={paper ? "#f1f1f1" : "#e8edf3"} />))}
      {([0, 1, 16, 17] as const).map((y) => {
        const plus = railSign(`r${y}`) === "+";
        const line = y === 0 || y === 16 ? y - 0.5 : y + 0.5;
        return (
          <g key={y}>
            <path d={`M0 ${line}H${cols - 1}`} stroke={plus ? "#dc2626" : "#2563eb"} strokeWidth={0.07} />
            <Label p={{ x: -EDGE - 0.4, y }} size={0.6} fill={plus ? "#dc2626" : "#2563eb"}>
              {plus ? "+" : "−"}
            </Label>
          </g>
        );
      })}
      <path d={all.map((p) => `M${p.x - 0.17} ${p.y - 0.17}h0.34v0.34h-0.34Z`).join("")} fill={paper ? "#999999" : "#475569"} />
      <g pointerEvents="none">
        {numbers.flatMap((x) => [2, 15].map((y) => <Label key={`${x},${y}`} p={{ x, y }} size={0.5} fill={text}>{x + 1}</Label>))}
        {Array.from({ length: 12 }, (_, i) => i + 3)
          .filter((y) => stripOf(b, { x: 0, y }))
          .map((y) => (
            <Label key={y} p={{ x: -EDGE - 0.4, y }} size={0.5} fill={text}>
              {holeName({ x: 0, y }, b).slice(0, 1)}
            </Label>
          ))}
      </g>
    </>
  );
});

/** The part of a straight wire that is under a rectangle. */
function inside(a: Pt, b: Pt, r: Rect): [Pt, Pt][] | null {
  let [lo, hi] = [0, 1];
  for (const [p, d, min, max] of [
    [a.x, b.x - a.x, r.x1, r.x2],
    [a.y, b.y - a.y, r.y1, r.y2],
  ]) {
    if (!d) {
      if (p <= min || p >= max) return null;
      continue;
    }
    lo = Math.max(lo, Math.min((min - p) / d, (max - p) / d));
    hi = Math.min(hi, Math.max((min - p) / d, (max - p) / d));
  }
  const on = (t: number) => (t === 0 ? a : t === 1 ? b : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  return lo < hi ? [[on(lo), on(hi)]] : null;
}

/** The names printed beside a programmable board's pins; those in use stand out. */
function PinNames({ p, faint, used }: { p: Placed; faint: boolean; used: Set<string> }) {
  const mid = rectOnBoard(p.shape.body, p.place);
  const upright = p.place.rot % 2 === 0;
  return (
    <g pointerEvents="none">
      {p.pads.map((q, i) => {
        const pin = BOARD_PINS[BOARD_PADS.indexOf(q.n)];
        if (!pin) return null;
        const into = upright ? { x: q.x + 0.62 * Math.sign((mid.x1 + mid.x2) / 2 - q.x), y: q.y } : { x: q.x, y: q.y + 0.52 * Math.sign((mid.y1 + mid.y2) / 2 - q.y) };
        return (
          <Label key={i} p={into} size={0.36} fill={faint ? INK : q.net === undefined || !used.has(q.net) ? "#94a3b8" : "#ffffff"}>
            {pin.kind === "gnd" ? "GND" : pin.name}
          </Label>
        );
      })}
    </g>
  );
}

const path = (pts: Pt[]) => `M${pts.map((p) => `${p.x} ${p.y}`).join("L")}`;

export interface DrawingProps {
  board: Perfboard;
  check: BoardCheck;
  side: "parts" | "solder";
  /** black on white, to print */
  paper?: boolean;
  /** left and right swapped */
  mirror?: boolean;
  /** lit: a net, links and parts to point out */
  net?: string | null;
  selParts?: string[];
  selLinks?: string[];
  /** the connections still to make */
  missing?: boolean;
}

export function BoardDrawing({ board, check, side, paper, mirror, net, selParts = [], selLinks = [], missing }: DrawingProps) {
  const c = paper ? PAPER : SCREEN;
  const bread = isBread(board);
  const solder = side === "solder";
  const lit = "#0ea5e9";
  const traces = board.links.filter((l) => l.kind === "trace");
  const jumpers = board.links.filter((l) => l.kind === "jumper");
  const onNet = (id: string) => !!net && check.linkNets.get(id)?.includes(net);
  const traceLayer = (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={solder ? 1 : 0.55}>
      {traces.map((l) => (
        <g key={l.id} data-link={l.id}>
          {selLinks.includes(l.id) && <path d={path(l.points)} stroke={lit} strokeWidth={0.78} />}
          <path d={path(l.points)} stroke={onNet(l.id) ? lit : c.solder} strokeWidth={solder ? 0.46 : 0.3} strokeDasharray={solder ? undefined : "0.1 0.42"} />
        </g>
      ))}
    </g>
  );
  // a part on tall pins has room for a wire under it: those are drawn first, and dashed where they are hidden
  const roofs = check.placed.filter((p) => p.shape.raised).map((p) => rectOnBoard(p.shape.body, p.place));
  const hidden = new Map(
    solder ? [] : jumpers.flatMap((l) => {
      const parts = roofs.flatMap((r) => inside(l.points[0], l.points[l.points.length - 1], r) ?? []);
      return parts.length ? [[l.id, parts] as const] : [];
    }),
  );
  // the nets that join two pins or more
  const pins = [...check.placed.map((p) => p.part), ...check.waiting].flatMap((p) => [...p.pins.values()].map((q) => q.net));
  const wired = new Set(pins.filter((n, i) => pins.indexOf(n) !== i));
  const color = (l: BoardLink) => (onNet(l.id) ? lit : WIRE_COLORS[check.colors.get(l.id) ?? "white"]);
  const jumperLayer = (which: BoardLink[]) => (
    <g fill="none" strokeLinecap="round" opacity={solder ? 0.4 : 1}>
      {which.map((l) => (
        <g key={l.id} data-link={l.id}>
          {selLinks.includes(l.id) && <path d={path(l.points)} stroke={lit} strokeWidth={0.6} />}
          <path d={path(l.points)} stroke={INK} strokeWidth={0.3} />
          <path d={path(l.points)} stroke={color(l)} strokeWidth={0.2} strokeDasharray={solder ? "0.4 0.35" : undefined} />
          {l.points.map((p) => (
            <circle key={at(p)} cx={p.x} cy={p.y} r={0.2} fill={LEAD} stroke={INK} strokeWidth={0.05} />
          ))}
        </g>
      ))}
    </g>
  );
  const parts = check.placed.map((p) => <Part key={p.key} p={p} faint={solder || !!paper} halo={bread ? "#ffffff" : c.board} />);
  return (
    <Flip value={mirror ? -1 : 1}>
      {bread ? <BreadHoles cols={board.cols} rows={board.rows} paper={!!paper} /> : <Holes cols={board.cols} rows={board.rows} c={c} />}
      {solder && (
        <>
          {parts}
          {jumperLayer(jumpers)}
        </>
      )}
      {traceLayer}
      {!solder && jumperLayer(jumpers.filter((l) => hidden.has(l.id)))}
      {!solder && parts}
      {!solder && (
        <g fill="none" pointerEvents="none" data-testid="under-board">
          {jumpers.map((l) =>
            hidden.get(l.id)?.map(([a, b]) => (
              <g key={`${l.id}.${at(a)}`}>
                {/* a black wire on a dark board needs it */}
                {!paper && <path d={path([a, b])} stroke="#ffffff" strokeOpacity={0.45} strokeWidth={0.24} strokeDasharray="0.3 0.22" />}
                <path d={path([a, b])} stroke={paper ? INK : color(l)} strokeWidth={0.14} strokeDasharray="0.3 0.22" />
                {l.points
                  .filter((q) => same(q, a) || same(q, b))
                  .map((q) => (
                    <circle key={at(q)} cx={q.x} cy={q.y} r={0.2} stroke={paper ? INK : color(l)} strokeWidth={0.09} strokeDasharray="0.16 0.12" />
                  ))}
              </g>
            )),
          )}
        </g>
      )}
      {!solder && check.placed.filter((p) => p.shape.look === "board").map((p) => <PinNames key={p.key} p={p} faint={!!paper} used={wired} />)}
      {check.placed.flatMap((p) =>
        p.pads.map((q, i) => (
          <circle key={`${p.key}.${i}`} cx={q.x} cy={q.y} r={solder ? 0.3 : 0.19} fill={net && q.net === net ? lit : q.n === "1" && p.pads.length > 2 ? "#f59e0b" : solder ? c.solder : LEAD} stroke={INK} strokeWidth={0.05} pointerEvents="none" />
        )),
      )}
      {/* which wire goes to which pin of a connector */}
      {check.placed
        .filter((p) => p.shape.look === "header" || p.shape.look === "terminal")
        .flatMap((p) => p.pads.map((q, i) => q.name && q.name.length < 4 && <Label key={`${p.key}.n${i}`} p={q} size={q.name.length > 1 ? 0.3 : 0.5} fill="#fff" halo={INK}>{q.name}</Label>))}
      {!solder && jumperLayer(jumpers.filter((l) => !hidden.has(l.id)))}
      {check.placed
        .filter((p) => selParts.includes(p.key))
        .map((p) => (
          <rect key={p.key} transform={`translate(${p.place.x} ${p.place.y}) rotate(${p.place.rot * 90})`} x={p.shape.room.x1 - 0.12} y={p.shape.room.y1 - 0.12} width={p.shape.room.x2 - p.shape.room.x1 + 0.24} height={p.shape.room.y2 - p.shape.room.y1 + 0.24} rx={0.15} fill="none" stroke={lit} strokeWidth={0.12} pointerEvents="none" />
        ))}
      {missing && (
        <g pointerEvents="none" strokeLinecap="round">
          {check.missing.map((m) => (
            <path key={`${m.net}${at(m.a)}${at(m.b)}`} d={path([m.a, m.b])} stroke={net === m.net ? lit : "#7c3aed"} strokeWidth={net === m.net ? 0.16 : 0.08} strokeDasharray="0.3 0.18" opacity={net && net !== m.net ? 0.35 : 0.95} />
          ))}
        </g>
      )}
    </Flip>
  );
}

/** The drawing as an SVG by itself. `scale` is the size of a hole step in `unit`. */
export function BoardSvg({ scale, unit = "", ...p }: DrawingProps & { scale: number; unit?: "" | "mm" }) {
  const w = p.board.cols - 1 + 2 * MARGIN;
  const h = p.board.rows - 1 + 2 * MARGIN;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={`${+(w * scale).toFixed(3)}${unit}`} height={`${+(h * scale).toFixed(3)}${unit}`} viewBox={`${-MARGIN} ${-MARGIN} ${w} ${h}`}>
      {!p.paper && <rect x={-MARGIN} y={-MARGIN} width={w} height={h} fill="#ffffff" />}
      <g transform={p.mirror ? `translate(${p.board.cols - 1} 0) scale(-1 1)` : undefined}>
        <BoardDrawing {...p} />
      </g>
    </svg>
  );
}

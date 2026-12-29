import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { BoardLink, Circuit, Perfboard, Pt, WireColor } from "../model/types";
import { parseSpice } from "../model/units";
import type { BoardCheck } from "./check";
import { BoardSvg, MARGIN } from "./Drawing";
import { holeName, holesAlong, isBread, PITCH } from "./layout";
import type { Placed } from "./parts";
import { rectOnBoard } from "./shapes";
import { cutList, stripFor } from "./wires";

function markup(el: ReactElement): string {
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() => root.render(el));
  const out = host.innerHTML;
  root.unmount();
  return out;
}

/** One side of the board as a picture. Its size is in px. */
export function boardSvg(board: Perfboard, check: BoardCheck, side: "parts" | "solder"): { svg: string; w: number; h: number } {
  const scale = 24;
  const size = (n: number) => (n - 1 + 2 * MARGIN) * scale;
  return { svg: markup(<BoardSvg board={board} check={check} side={side} scale={scale} />), w: size(board.cols), h: size(board.rows) };
}

// ---------- the build checklist ----------

export interface Step {
  /** stays the same when the layout is opened again, changes when the step does */
  id: string;
  what: string;
  how: string;
}

const POLAR = /diode|schottky|zener|led|electrolytic/;
const holes = (pts: Pt[], b: Perfboard) => pts.map((p) => holeName(p, b));

/** Where a part's leads go, naming those that must not be swapped. */
function leads(p: Placed, b: Perfboard): string {
  const name = (q: Pt) => holeName(q, b);
  const { shape, part, pads } = p;
  if (part.type === "buzzer" || part.type === "phototransistor") return pads.map((q) => `${{ C: "collector", E: "emitter" }[q.name ?? ""] ?? q.name} in ${name(q)}`).join(", ");
  if (pads.length === 2 && !POLAR.test(part.type) && shape.look !== "header" && shape.look !== "terminal") return `${holes(pads, b).join(" – ")}, either way round`;
  if (pads.length === 2 && part.type === "electrolytic") return `+ in ${name(pads[0])}, − (the stripe) in ${name(pads[1])}`;
  if (pads.length === 2 && POLAR.test(part.type)) {
    const mark = shape.look === "led" ? "short lead, flat side" : "the band";
    return `cathode (${mark}) in ${name(pads[0])}, anode in ${name(pads[1])}`;
  }
  if (shape.look === "dip" && part.type !== "bridge") {
    // pin 1 alone leaves four ways to turn it: the other end of its row and the pin across fix it
    const at = (n: number) => pads.filter((q) => q.n === String(n)).map((q) => `, pin ${n} in ${name(q)}`).join("");
    return `pin 1 (by the notch) in ${name(pads[0])}${at(pads.length / 2)}${at(pads.length)}`;
  }
  // too many pins to list: the ends of its rows fix it
  if (shape.look === "board") return [["1", "3V3"], ["19", "5V"], ["38", "GND"]].map(([n, what]) => `${what} in ${name(pads.find((q) => q.n === n)!)}`).join(", ");
  const seen = new Set<string>();
  const each = pads
    .filter((q) => !seen.has(q.n) && seen.add(q.n))
    .map((q) => `${(part.type === "bridge" ? q.name?.replace(/^~.$/, "~") : q.name) ?? `pin ${q.n}`} in ${name(q)}`)
    .join(", ");
  return part.type === "bridge" ? `${each}: go by the marks on its case` : each;
}

/**
 * Soldering order: wires that lie flat, then the parts from low to high, then the solder side. On a
 * breadboard, where nothing holds the wires down, they come last.
 */
export function buildSteps(board: Perfboard, check: BoardCheck): { title: string; steps: Step[] }[] {
  const bread = isBread(board);
  const name = (q: Pt) => holeName(q, board);
  /** ticks are kept by circuit, for both of its boards */
  const own = bread ? "b:" : "";
  const covers = (l: BoardLink) =>
    check.placed.filter((p) => {
      const r = rectOnBoard(p.shape.body, p.place);
      const [a, b] = l.points;
      return Array.from({ length: 41 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 40, y: a.y + ((b.y - a.y) * i) / 40 })).some((q) => q.x > r.x1 && q.x < r.x2 && q.y > r.y1 && q.y < r.y2);
    });
  const mm = (n: number) => `${Math.round(n * PITCH)} mm`;
  const raised = (l: BoardLink) => covers(l).some((p) => p.shape.raised);
  const wires = board.links.filter((l) => l.kind === "jumper");
  const steps = (ls: BoardLink[]) =>
    ls.map((l): Step => {
      const [a, b] = l.points;
      const under = covers(l).map((p) => p.part.ref);
      return { id: `${own}j${name(a)}${name(b)}`, what: `Wire ${name(a)} – ${name(b)}`, how: `${check.colors.get(l.id)}, insulated, ${mm(Math.hypot(a.x - b.x, a.y - b.y))}${under.length ? `, passes ${bread && !raised(l) ? "over" : "under"} ${under.join(", ")}` : ""}` };
    });
  const parts = [...check.placed]
    .sort((a, b) => a.shape.height - b.shape.height || a.part.ref.localeCompare(b.part.ref, undefined, { numeric: true }))
    .map((p): Step => {
      const extra = [
        !bread && p.shape.look === "dip" && !p.shape.adapter && !/bridge/.test(p.part.type) && "use a socket",
        p.part.type === "capacitor" && parseSpice(p.part.value) >= 1e-6 && "if yours is electrolytic, its − lead goes to the lower voltage",
        p.shape.look === "display" && "the decimal point is at pin 5",
        p.shape.adapter && "on a breakout board",
        p.shape.drill && (bread ? "its pins are too thick for a breadboard: solder thin wires to them" : `drill its holes to ${p.shape.drill} mm`),
        p.shape.raised && "its antenna end is the one with the zigzag. Wires can pass under it: put those in first",
        p.shape.unknown && "no shape is known for its footprint: check it",
      ].filter(Boolean);
      return { id: `${own}p${p.key}@${name(p.pads[0])}.${p.place.rot}.${p.place.span ?? ""}`, what: `${p.part.ref} ${p.part.value}`, how: [leads(p, board), ...extra].join("; ") };
    });
  const traces = board.links
    .filter((l) => l.kind === "trace")
    .map((l): Step => {
      const net = check.linkNets.get(l.id)?.[0];
      return { id: `t${holes(l.points, board).join("")}`, what: holes(l.points, board).join(" → "), how: `${holesAlong(l.points).length} holes${net ? `, net ${net}` : ""}` };
    });
  const groups = bread
    ? [
        { title: "Wires under a board: put these in first", steps: steps(wires.filter(raised)) },
        { title: "Parts, lowest first", steps: parts },
        { title: "Jumper wires", steps: steps(wires.filter((l) => !raised(l))) },
      ]
    : [
        { title: "Wire jumpers, component side", steps: steps(wires) },
        { title: "Parts, lowest first", steps: parts },
        { title: "Traces, solder side", steps: traces },
      ];
  return groups.filter((g) => g.steps.length);
}

const cm = (mm: number) => (mm < 100 ? `${mm} mm` : `${mm / 10} cm`);

/** What wire the board takes, as lines to read. */
export function wireLines(board: Perfboard, check: BoardCheck): { cuts: { color: WireColor; text: string }[]; notes: string[] } {
  const w = cutList(board, check.colors);
  const strip = stripFor(board);
  return {
    cuts: w.cuts.map((c) => ({ color: c.color, text: `${c.count} × ${c.mm} mm, ${c.color}` })),
    notes: [
      ...(w.cuts.length ? [`Take ${strip} mm of insulation off each end: the lengths include it. In all about ${cm(w.total)}, with a little to spare.`] : []),
      ...(w.bare ? [`The traces take about ${cm(w.bare)} of bare wire, if you don't make them of solder alone.`] : []),
    ],
  };
}

/** What everyone who builds from a layout should know. Shown in the panel and on every printed page. */
export const DISCLAIMER = {
  short: "A layout is a drawing aid, not a guarantee. You build at your own risk.",
  full: "Before you connect power, check every connection, each part's pinout, polarity and ratings against its datasheet, and test for short circuits with a meter. Simulated currents and temperatures are estimates. Never use this for mains voltage or where a fault could hurt someone. MackDin is provided as is, without warranty of any kind.",
};

const Disclaimer = () => (
  <p className="print-disclaimer">
    <b>{DISCLAIMER.short}</b> {DISCLAIMER.full}
  </p>
);

// ---------- print ----------

const RULER = 50;

/** The pages to print: both sides at real size, and the checklist. Shown on paper only (styles.css). */
export function PrintPages({ circuit, board, check, mirror }: { circuit: Circuit; board: Perfboard; check: BoardCheck; mirror: boolean }) {
  const bread = isBread(board);
  const page = (side: "parts" | "solder") => (
    <section>
      <h1>
        {circuit.title}: {bread ? "breadboard" : side === "parts" ? "component side" : "solder side"}
      </h1>
      <p>{side === "parts" ? "Seen from above, with the parts facing you." : mirror ? "Mirrored: as you see it with the board turned over." : "Seen through the board: every hole is where it is on the component side. With the board turned over, left and right are swapped, so go by the hole names."}</p>
      <BoardSvg board={board} check={check} side={side} paper mirror={mirror && side === "solder"} scale={PITCH} unit="mm" />
      <div className="print-ruler">
        <svg width={`${RULER + 1}mm`} height="5mm" viewBox={`-0.5 0 ${RULER + 1} 5`}>
          <path d={`M0 3H${RULER}${Array.from({ length: RULER / 5 + 1 }, (_, i) => `M${i * 5} ${i % 2 ? 2 : 1}V3`).join("")}`} fill="none" stroke="#000" strokeWidth={0.2} />
        </svg>
        <span>This line must measure {RULER} mm. If it doesn't, print at 100 % (actual size), not “fit to page”.</span>
      </div>
      <Disclaimer />
    </section>
  );
  const wire = wireLines(board, check);
  return (
    <div className="board-print">
      {page("parts")}
      {!bread && page("solder")}
      <section>
        <h1>{circuit.title}: build checklist</h1>
        {wire.cuts.length + wire.notes.length > 0 && (
          <div>
            <h2>Wire to cut</h2>
            <ul>
              {wire.cuts.map((c) => (
                <li key={c.text}>
                  <span className="print-box" /> {c.text}
                </li>
              ))}
            </ul>
            {wire.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        )}
        {buildSteps(board, check).map((g) => (
          <div key={g.title}>
            <h2>{g.title}</h2>
            <ul>
              {g.steps.map((s, i) => (
                <li key={`${s.id}.${i}`}>
                  <span className="print-box" /> <b>{s.what}</b> {s.how}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <Disclaimer />
      </section>
    </div>
  );
}

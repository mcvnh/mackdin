import type { BoardPlace, Pt } from "../model/types";
import { isSmdFootprint } from "../model/kicad";
import { PITCH } from "./layout";

/**
 * How packages sit in the holes of a perfboard. The pad positions are those of KiCad's own footprints,
 * moved to the nearest hole: leads bend, and boards are drilled every 2.54 mm. Seen from the component
 * side, with y down and pad 1 at the origin (as in KiCad).
 */

export type Look = "axial" | "radial" | "disc" | "led" | "box" | "dip" | "to92" | "to220" | "header" | "terminal" | "button" | "trimmer" | "can" | "display" | "board";

export interface Shape {
  look: Look;
  /** pads with the same number are joined inside the part */
  pads: { n: string; x: number; y: number }[];
  /** the room it takes on the component side, in holes: the body and its leads */
  room: Rect;
  /** the body alone, for the drawing */
  body: Rect;
  /** how far apart the leads can be bent, in holes */
  span?: { min: number; max: number; usual: number };
  /** height above the board in mm: low parts are soldered first */
  height: number;
  /** the holes must be drilled wider for its pins (mm) */
  drill?: number;
  /** sits on a breakout board, since it is only made for surface mounting */
  adapter?: boolean;
  /** stands on its pins, with room for wires under it */
  raised?: boolean;
  /** no shape is known: drawn as a pin header */
  unknown?: boolean;
}

export interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** From a hole's middle to the edge of its pad, in holes. */
const PAD = 0.38;
const mm = (v: number) => v / PITCH;
const holes = (v: number) => Math.max(1, Math.round(v / PITCH));

function withRoom(s: Omit<Shape, "room">): Shape {
  const xs = s.pads.map((p) => p.x);
  const ys = s.pads.map((p) => p.y);
  return {
    ...s,
    room: { x1: Math.min(s.body.x1, Math.min(...xs) - PAD), y1: Math.min(s.body.y1, Math.min(...ys) - PAD), x2: Math.max(s.body.x2, Math.max(...xs) + PAD), y2: Math.max(s.body.y2, Math.max(...ys) + PAD) },
  };
}

/** Two leads in a row, the body in the middle. `len` and `wide` in mm. */
function twoLead(look: Look, usual: number, len: number, wide: number, height: number, o: { min?: number; max?: number; span?: number; drill?: number } = {}): Shape {
  const min = o.min ?? usual;
  const max = o.max ?? usual;
  const at = Math.min(max, Math.max(min, o.span ?? usual));
  return withRoom({
    look,
    pads: [
      { n: "1", x: 0, y: 0 },
      { n: "2", x: at, y: 0 },
    ],
    body: { x1: at / 2 - mm(len) / 2, y1: -mm(wide) / 2, x2: at / 2 + mm(len) / 2, y2: mm(wide) / 2 },
    height,
    drill: o.drill,
    ...(max > min ? { span: { min, max, usual } } : {}),
  });
}

function row(look: Look, n: number, step: number, body: Rect, height: number, more: Partial<Shape> = {}): Shape {
  return withRoom({ look, pads: Array.from({ length: n }, (_, i) => ({ n: String(i + 1), x: i * step, y: 0 })), body, height, ...more });
}

const header = (n: number, more: Partial<Shape> = {}) => row("header", n, 1, { x1: -0.5, y1: -0.5, x2: n - 0.5, y2: 0.5 }, 8.5, more);

/** Two rows, three holes apart: pin 1 top left, down one side and up the other. */
function dip(n: number, more: Partial<Shape> = {}): Shape {
  const half = n / 2;
  return withRoom({
    look: "dip",
    pads: Array.from({ length: n }, (_, i) => ({ n: String(i + 1), x: i < half ? 0 : 3, y: i < half ? i : n - 1 - i })),
    body: { x1: mm(0.635), y1: -0.5, x2: mm(6.985), y2: half - 0.5 },
    height: 8,
    ...more,
  });
}

const num = (fp: string, re: RegExp) => {
  const m = re.exec(fp);
  return m ? Number(m[1]) : NaN;
};

/**
 * The shape of a KiCad footprint. `used` are the pad numbers the part connects, so that a footprint
 * nobody knows still gets a pin for each.
 */
export function shapeOf(fp: string, used: string[] = [], span?: number): Shape {
  const name = fp.split(":").pop()!;
  const P = num(name, /_P(\d+(?:\.\d+)?)mm/);
  const L = num(name, /_L(\d+(?:\.\d+)?)mm/);
  const D = num(name, /_D(\d+(?:\.\d+)?)mm/);
  const W = num(name, /_W(\d+(?:\.\d+)?)mm/);
  const most = Math.max(2, ...used.map((n) => Number(n) || 0));

  if (isSmdFootprint(fp)) {
    // breakout boards for 8 and 14 pin chips have the pins of a DIP, small ones a single row
    const pins = num(name, /^(?:SOIC|MSOP|TSSOP|SOP)-(\d+)/);
    if (pins >= 8 && pins % 2 === 0 && pins <= 40) return dip(pins, { adapter: true });
    return header(Math.max(most, /SOT-23-5/.test(name) ? 5 : 2), { adapter: true });
  }
  if (/^R_Axial_DIN0204.*Vertical/.test(name)) return twoLead("disc", 2, 3.6, 1.6, 6, { span, min: 1, max: 3 }); // an NTC bead
  if (/^(R|L)_Axial/.test(name) && P) {
    const len = L || 6.3;
    const usual = holes(P);
    return twoLead("axial", usual, len, D || W || 2.5, D || W || 2.5, { span, min: Math.min(usual, Math.ceil(mm(len)) + 1), max: usual + 4, drill: L > 9.5 ? 1.2 : undefined });
  }
  if (/^D_/.test(name) && P) {
    const usual = holes(P);
    const [len, wide] = /DO-35|SOD27/.test(name) ? [4, 2] : /DO-201/.test(name) ? [9.5, 5.2] : [5.2, 2.7];
    return twoLead("axial", usual, len, wide, wide, { span, min: Math.min(usual, Math.ceil(mm(len)) + 1), max: usual + 4, drill: /DO-201/.test(name) ? 1.6 : undefined });
  }
  if (/^C_/.test(name) && !/^C_Radial/.test(name) && P) return twoLead("disc", holes(P), L || D || 5, W || 2.5, 6, { span, min: 1, max: holes(P) + 2 });
  if (/^(CP|C|L)_Radial/.test(name) && D) return twoLead(name.startsWith("CP") ? "radial" : "can", holes(P || 5), D, D, D < 7 ? 11 : D < 11 ? 16 : 30, { span, min: holes(P || 5), max: holes(P || 5) + 1, drill: /^L_/.test(name) ? 1.3 : /SnapIn/.test(name) ? 2 : undefined });
  if (/^L_Toroid/.test(name) && P) return twoLead("can", Math.ceil(mm(P)), D || 21.8, D || 21.8, 12, { drill: 1.8 });
  // four leads 1.27 mm apart: they are spread to a hole each
  if (/^LED_D5\.0mm-4_RGB/.test(name)) return row("led", 4, 1, { x1: 1.5 - mm(2.9), y1: -mm(2.9), x2: 1.5 + mm(2.9), y2: mm(2.9) }, 9);
  if (/^LED_D/.test(name)) return twoLead("led", 1, D === 3 ? 3 : 5.8, D === 3 ? 3 : 5.8, 9);
  if (/^RV_Disc/.test(name) && P) return twoLead("disc", holes(P), D, W, D + 3, { span, min: holes(P), max: holes(P) + 1 });
  if (/^R_LDR/.test(name)) return twoLead("disc", 1, 5.1, 4.3, 7, { span, min: 1, max: 2 });
  if (/^Buzzer_12x9\.5/.test(name)) return twoLead("can", 3, 12, 12, 9.5);
  // a digit lying on its left side; its two common pins are one inside
  if (/^7SegmentLED_LTS67[68]0/.test(name))
    return withRoom({
      look: "display",
      pads: Array.from({ length: 10 }, (_, i) => ({ n: i === 7 ? "3" : String(i + 1), x: i < 5 ? 0 : 6, y: i < 5 ? i : 9 - i })),
      body: { x1: mm(-1.905), y1: mm(-1.22), x2: mm(17.145), y2: mm(11.38) },
      height: 8,
    });
  if (/^Crystal_C\d+/.test(name)) return twoLead("can", 1, D, D, L);
  if (/^Crystal_/.test(name)) return twoLead("box", 2, 11.05, 4.65, /HC49-U/.test(name) ? 13.5 : 4.5);
  if (/^Fuseholder/.test(name)) return twoLead("box", 9, 22.5, 9.6, 12, { drill: 1.3 });
  if (/^SW_PUSH_6mm/.test(name))
    return withRoom({
      look: "button",
      pads: [
        { n: "1", x: 0, y: 0 },
        { n: "1", x: 3, y: 0 },
        { n: "2", x: 0, y: 2 },
        { n: "2", x: 3, y: 2 },
      ],
      body: { x1: 1.5 - mm(3), y1: 1 - mm(3), x2: 1.5 + mm(3), y2: 1 + mm(3) },
      height: 5,
    });
  if (/3386P/.test(name))
    return withRoom({
      look: "trimmer",
      pads: [
        { n: "1", x: 0, y: 0 },
        { n: "2", x: 1, y: -1 },
        { n: "3", x: 0, y: -2 },
      ],
      body: { x1: mm(-4.78), y1: mm(-7.305), x2: mm(4.75), y2: mm(2.225) },
      height: 10,
    });
  if (/^Diode_Bridge_DIP-4/.test(name))
    return withRoom({
      look: "dip",
      pads: [
        { n: "1", x: 0, y: 0 },
        { n: "2", x: 0, y: 2 },
        { n: "3", x: 3, y: 2 },
        { n: "4", x: 3, y: 0 },
      ],
      body: { x1: mm(0.635), y1: mm(-1.8), x2: mm(6.985), y2: mm(6.6) },
      height: 4,
    });
  if (/^Diode_Bridge_Vishay_KBL/.test(name)) return row("box", 4, 2, { x1: mm(-2.1), y1: mm(-4.15), x2: mm(17.4), y2: mm(2.35) }, 18, { drill: 1.4 });
  // Espressif's drawing: two rows of 19, 25.4 mm apart, on a board of 27.94 by 48.26 mm, with the antenna beyond it
  if (/^ESP32-DevKitC/.test(name))
    return withRoom({
      look: "board",
      pads: Array.from({ length: 38 }, (_, i) => ({ n: String(i + 1), x: i < 19 ? 0 : 10, y: i < 19 ? i : 37 - i })),
      body: { x1: -0.5, y1: -0.5 - mm(6.04), x2: 10.5, y2: 18.5 },
      height: 12,
      raised: true,
    });
  const dipPins = num(name, /^DIP-(\d+)/);
  if (dipPins >= 4 && dipPins % 2 === 0 && dipPins <= 64) return dip(dipPins, { height: 4 });
  // the three legs of a TO-92 are 1.27 mm apart: they are spread to a hole each. Its flat side faces down
  if (/^TO-92/.test(name)) return row("to92", 3, 1, { x1: mm(-2.4) + 1, y1: mm(-2.5), x2: mm(2.4) + 1, y2: mm(1.75) }, 9);
  // its metal tab faces up
  if (/^TO-220-3/.test(name)) return row("to220", 3, 1, { x1: mm(-2.46), y1: mm(-3.15), x2: mm(7.54), y2: mm(1.25) }, 20);
  const inRow = num(name, /1x(\d+)/);
  if (/^TerminalBlock/.test(name) && inRow <= 12) return row("terminal", inRow, 2, { x1: -1, y1: mm(-5.2), x2: inRow * 2 - 1, y2: mm(4.6) }, 14, { drill: 1.3 });
  if (/^Pin(Header|Socket)/.test(name) && inRow <= 40) return header(inRow);
  return header(Math.min(40, most), { unknown: true });
}

/** A point of a shape on the board: turned clockwise in quarter turns, then moved. */
export function onBoard(p: Pt, at: Pick<BoardPlace, "x" | "y" | "rot">): Pt {
  let { x, y } = p;
  for (let i = 0; i < at.rot; i++) [x, y] = [-y, x];
  return { x: x + at.x + 0, y: y + at.y + 0 };
}

export function rectOnBoard(r: Rect, at: Pick<BoardPlace, "x" | "y" | "rot">): Rect {
  const a = onBoard({ x: r.x1, y: r.y1 }, at);
  const b = onBoard({ x: r.x2, y: r.y2 }, at);
  return { x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) };
}

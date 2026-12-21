/**
 * A note on the board: text only, no pins, never simulated. Its box follows its text, anchored at
 * the top-left corner (the part's x, y); rotating or mirroring it leaves the text upright.
 */

/** Longest note kept, in characters. */
export const NOTE_MAX = 2000;
/** Lines wrap at about this many characters. */
const WRAP = 44;
export const NOTE_FONT = 10;
export const NOTE_LINE = 13;
export const NOTE_PAD = 7;
/** average width of a character at NOTE_FONT */
const CHAR_W = 5;

/** The note's text as drawn: its own lines, long ones wrapped at spaces. */
export function noteLines(text: string): string[] {
  const out: string[] = [];
  for (const line of (text || "").slice(0, NOTE_MAX).split("\n")) {
    let rest = line.trimEnd();
    while (rest.length > WRAP) {
      const cut = rest.lastIndexOf(" ", WRAP);
      const at = cut > WRAP / 2 ? cut : WRAP;
      out.push(rest.slice(0, at));
      rest = rest.slice(at).trimStart();
    }
    out.push(rest);
  }
  return out;
}

/** The note's size on the board, rounded up to the 10 px grid. */
export function noteSize(text: string): { w: number; h: number } {
  const lines = noteLines(text || " ");
  const w = Math.max(60, Math.max(...lines.map((l) => l.length)) * CHAR_W + NOTE_PAD * 2);
  const h = lines.length * NOTE_LINE + NOTE_PAD * 2 - 2;
  return { w: Math.ceil(w / 10) * 10, h: Math.ceil(h / 10) * 10 };
}

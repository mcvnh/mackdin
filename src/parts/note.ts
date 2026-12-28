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

/** Colours offered for a note's card. */
export const NOTE_BACKGROUNDS = [
  { value: "#fecaca", label: "Red" },
  { value: "#fed7aa", label: "Orange" },
  { value: "#bbf7d0", label: "Green" },
  { value: "#bfdbfe", label: "Blue" },
  { value: "#ddd6fe", label: "Purple" },
  { value: "#e5e7eb", label: "Gray" },
  { value: "#1f2937", label: "Dark" },
];
/** Colours offered for a note's text. */
export const NOTE_TEXT_COLORS = [
  { value: "#111827", label: "Black" },
  { value: "#b91c1c", label: "Red" },
  { value: "#c2410c", label: "Orange" },
  { value: "#15803d", label: "Green" },
  { value: "#1d4ed8", label: "Blue" },
  { value: "#7e22ce", label: "Purple" },
  { value: "#ffffff", label: "White" },
];

/** A colour as "#rrggbb", or undefined. Circuits come from files and links, so nothing else reaches the page's styles. */
export const hexColor = (v: string | undefined): string | undefined => (/^#[0-9a-f]{6}$/i.test(v?.trim() ?? "") ? v!.trim().toLowerCase() : undefined);

/** WCAG relative luminance of "#rrggbb": 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The note's own colours; undefined ones follow the theme. On a chosen background, text without a colour
 * of its own is black or white, whichever reads better: the theme's text colour may not show on it.
 */
export function noteColors(params: Record<string, string>): { bg?: string; text?: string } {
  const bg = hexColor(params.bg);
  // 0.179: where black and white text have the same contrast
  return { bg, text: hexColor(params.color) ?? (bg && (luminance(bg) > 0.179 ? "#111827" : "#ffffff")) };
}

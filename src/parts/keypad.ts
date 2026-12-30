/** A 4 × 4 matrix keypad: each key joins one of its four rows to one of its four columns while it is held. */
import type { PartDef, Symbol } from "./types";

export const KEYPAD = "keypad";
const KEYS = ["123A", "456B", "789C", "*0#D"];
const PINS = ["R1", "R2", "R3", "R4", "C1", "C2", "C3", "C4"];
/** Resistance of a pressed key (Ω): a membrane's printed tracks, not a metal contact. */
const R_KEY = 100;
/** Half the size of a key, and where its middle is. */
const HALF = 14;
const at = (r: number, c: number) => ({ x: -36 + 34 * c, y: -51 + 34 * r });
const pinY = (k: number) => -70 + 20 * k;

const square = (r: number, c: number, half = HALF) => {
  const { x, y } = at(r, c);
  return `M${x - half} ${y - half}h${2 * half}v${2 * half}h${-2 * half}Z`;
};

/** The keypad, with the key that is held filled in. */
export function keypadSym(key = ""): Symbol {
  const all = KEYS.flatMap((row, r) => [...row].map((t, c) => ({ t, r, c })));
  const held = all.find((k) => k.t === key);
  return {
    paths: ["M-80 -80H85V80H-80Z", ...PINS.map((_, k) => `M-100 ${pinY(k)}H-80`), ...all.map((k) => square(k.r, k.c)), ...(held ? [square(held.r, held.c, HALF - 3)] : [])],
    texts: [...PINS.map((t, k) => ({ x: -70, y: pinY(k) + 2, t, size: 6 })), ...all.map(({ t, r, c }) => ({ x: at(r, c).x, y: at(r, c).y + 4, t, size: 11 }))],
  };
}

export const keypad: PartDef = {
  type: KEYPAD,
  title: "Keypad (4 × 4)",
  category: "Switches",
  prefix: "R",
  keywords: ["keypad", "keyboard", "matrix", "membrane", "4x4", "keys", "buttons", "code lock", "pin code", "esp32"],
  description:
    "Sixteen keys on eight wires. Each key joins one row to one column while it is held, so a program finds it by scanning: it pulls one row low at a time and looks which column follows. Give the columns a pull-up, from the board with Pin.PULL_UP or with resistors. Press and hold a key on the canvas, or in the Actions panel. One key at a time can be held.",
  pins: PINS.map((name, k) => ({ name, x: -100, y: pinY(k) })),
  box: { x: -100, y: -80, w: 185, h: 160 },
  symbol: keypadSym(),
  params: [{ key: "key", label: "Key held", default: "", kind: "select", options: [{ value: "", label: "None" }, ...KEYS.flatMap((row) => [...row].map((k) => ({ value: k, label: k })))] }],
  summary: () => "",
  sparePins: true,
  keys: KEYS.flatMap((row, r) => [...row].map((label, c) => ({ label, x: at(r, c).x - HALF, y: at(r, c).y - HALF, w: 2 * HALF, h: 2 * HALF, press: { key: label } }))),
  spice: (i, n, c) => {
    const s = c.name("R");
    const r = KEYS.findIndex((row) => i.params.key && row.includes(i.params.key));
    return [
      // a node needs a way to somewhere, also when nothing is pressed
      ...[0, 1, 2, 3].map((k) => `${k ? `${s}_o${k}` : s} ${n[k]} ${n[4 + k]} 1G`),
      ...(r < 0 ? [] : [`${s}_k ${n[r]} ${n[4 + KEYS[r].indexOf(i.params.key)]} ${R_KEY}`]),
      // and one to ground, or keys with nothing on their wires hang in the air
      ...n.map((net, k) => `${s}_g${k} ${net} 0 10G`),
    ];
  },
};

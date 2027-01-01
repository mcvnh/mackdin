/**
 * What the feature video shows and says. To put a new feature in: film it in demo-features-record.mjs, give it a
 * scene here, and take the time from another one (the film is 1,800 frames: 60 seconds at 30 a second).
 *
 * Numbers are never written out here: they come from the app itself (`facts`), in words and on the wall of examples.
 *
 *   frames  whole beats: 15 frames at 120 beats a minute
 *   film    the footage, its first frame, and `cam`: [frame, x, y, zoom], the point of the app's 1280×720 page in
 *           the middle of the window
 *   lines   [frame, what is said, what is shown (the same if left out)]; *stars* mark the words in colour
 */
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = ", , twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
export const inWords = (n) =>
  n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "") : `${n < 200 ? "a" : ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${inWords(n % 100)}` : ""}`;

export const story = (facts) => [
  { id: "hook", frames: 120, kind: "hook", lines: [[8, "What if your whole electronics bench... fit in a browser tab?", "What if your whole *electronics bench* fit in a *browser tab?*"]] },
  {
    id: "draw", frames: 240, enter: "fly", film: "draw", tilt: [-14, 7],
    cam: [[0, 640, 360, 1], [58, 640, 360, 1], [92, 655, 335, 1.5]], ghost: { from: 23, to: 57, what: "resistor" },
    lines: [[14, "Drag in a part.", "Drag in a *part*"], [72, "Wire it, pin to pin.", "Wire it, *pin to pin*"], [150, "And it's already running.", "And it’s already *running*"]],
  },
  { id: "fuse", frames: 120, enter: "left", film: "fuse", tilt: [16, 4], cam: [[0, 520, 345, 1.3], [119, 520, 335, 1.45]], shake: 47, lines: [[4, "Add one lamp too many...", "Add one lamp *too many*"], [56, "and the fuse blows.", "and the fuse *blows*"]] },
  { id: "bode", frames: 180, enter: "up", film: "bode", tilt: [-10, 10], cam: [[0, 640, 360, 1], [38, 640, 360, 1], [72, 595, 500, 1.3]], lines: [[6, "Under the hood is a real SPICE engine.", "Under the hood, a real *SPICE engine*"], [78, "Sweep a value, and compare every curve.", "Sweep a value, compare *every curve*"]] },
  { id: "wipers", frames: 120, enter: "right", film: "wipers", tilt: [-15, 3], cam: [[0, 600, 340, 1.25], [50, 690, 345, 1.75]], lines: [[12, "Then play the run back, right on the schematic.", "Play it back *on the schematic*"]] },
  { id: "code", frames: 150, enter: "zoom", film: "button", tilt: [12, 6], cam: [[0, 640, 360, 1], [40, 640, 360, 1], [66, 520, 290, 1.3]], lines: [[4, "Program an E S P thirty-two in MicroPython.", "Program an *ESP32* in MicroPython"], [106, "No board needed.", "*No board* needed"]] },
  // four quick ones, side by side with their names, then all of them at once
  { id: "neopixel", frames: 45, enter: "left", film: "neopixel", side: true, tilt: [-20, 5], cam: [[0, 700, 300, 1.35], [44, 720, 280, 1.55]], lines: [[5, "Light strips.", "*Light* strips"]] },
  { id: "servo", frames: 45, enter: "left", film: "servo", side: true, tilt: [-20, 5], cam: [[0, 640, 330, 1.4], [44, 660, 330, 1.6]], lines: [[5, "Servos.", "*Servos*"]] },
  { id: "keypad", frames: 45, enter: "left", film: "keypad", side: true, tilt: [-20, 5], cam: [[0, 660, 330, 1.25], [44, 680, 320, 1.4]], lines: [[5, "Keypads.", "*Keypads*"]] },
  { id: "level", frames: 45, enter: "left", film: "level", side: true, tilt: [-20, 5], cam: [[0, 640, 270, 1.35], [44, 620, 250, 1.55]], lines: [[4, "Motion sensors.", "*Motion* sensors"]] },
  { id: "grid", frames: 75, enter: "zoom", kind: "grid", of: ["neopixel", "servo", "keypad", "level"], lines: [[4, `${inWords(facts.parts)} parts, and counting.`, `*${facts.parts} parts* and counting`]] },
  { id: "drop", frames: 120, enter: "up", film: "drop", tilt: [14, 6], cam: [[0, 640, 360, 1], [46, 640, 360, 1], [74, 440, 230, 1.6]], ghost: { from: 0, to: 41, what: "file" }, lines: [[4, "Got a Key Cad or L T spice file? Just drop it in.", "KiCad or LTspice file? *Drop it in*"]] },
  { id: "board", frames: 120, enter: "right", film: "board", tilt: [-14, 8], cam: [[0, 640, 360, 1], [52, 640, 360, 1], [84, 520, 370, 1.25]], lines: [[6, "And when it works, build it.", "When it works, *build it*"], [68, "On perfboard,", "On *perfboard*"]] },
  { id: "bread", frames: 105, enter: "left", film: "bread", tilt: [14, 8], cam: [[0, 640, 360, 1], [52, 640, 360, 1], [84, 510, 370, 1.25]], lines: [[4, "or on a breadboard.", "or a *breadboard*"], [48, "Wired for you, and checked.", "Wired for you, *and checked*"]] },
  { id: "wall", frames: 75, kind: "wall", into: "house-wiring", lines: [[2, `Start from ${inWords(facts.examples.length)} ready-made examples.`, `Start from *${facts.examples.length} examples*`]] },
  { id: "house", frames: 60, enter: "through", film: "house", tilt: [0, 0], cam: [[0, 560, 350, 1.1], [59, 560, 350, 1.3]], lines: [[10, "Even a whole house.", "Even a *whole house*"]] },
  { id: "end", frames: 135, kind: "end", lines: [[8, "MackDin.", ""], [36, "Free, with nothing to install.", "Free, with *nothing to install*"], [96, "Go build something.", ""]] },
];

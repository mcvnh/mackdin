/**
 * Guided lessons: short exercises on a circuit that is already on the board. Each step tells you
 * something, asks for a prediction before you try it, or sets a task that the app recognises as done
 * from the simulated values, however you got there. tests/lessons.test.ts solves every task with
 * the real engine, so the numbers in the text have to be right.
 */
import { CircuitBuilder, EXAMPLES } from "../io/examples";
import type { NetlistResult } from "../model/netlist";
import { extractNets } from "../model/nets";
import type { Circuit } from "../model/types";
import { parseSpice } from "../model/units";
import { magDb, phaseDeg } from "../results/data";
import { acMeasures, loopMeasures } from "../results/measurements";
import type { SimResult } from "../sim/engine";
import type { LiveOp } from "../store/store";

/** What a task is judged by: the board, its live values, and its results when they belong to the board as it is now. */
export interface LessonState {
  circuit: Circuit;
  liveOp: LiveOp | null;
  result: SimResult | null;
  netlist: NetlistResult | null;
}

/** `show` opens the results on reaching the step, for a lesson that keeps them back until you have guessed. */
export type LessonStep = { show?: boolean } & (
  | { kind: "read"; text: string }
  | { kind: "ask"; text: string; options: string[]; answer: number; why: string }
  | { kind: "do"; text: string; hint: string; done(s: LessonState): boolean; after: string }
);

export interface Lesson {
  id: string;
  title: string;
  /** what you will be able to do */
  goal: string;
  minutes: number;
  /** the plot gives away the answer: keep the results panel closed until a step with `show` */
  quiet?: boolean;
  build(): Circuit;
  steps: LessonStep[];
}

const example = (id: string) => () => EXAMPLES.find((e) => e.id === id)!.build();
const part = (s: LessonState, name: string) => s.circuit.parts.find((p) => p.name === name);
/** Live current through a part, without its sign. */
const amps = (s: LessonState, name: string) => {
  const p = part(s, name);
  return p ? Math.abs(s.liveOp?.partI[p.id] ?? NaN) : NaN;
};
/** Live voltage at a voltage probe. */
const volts = (s: LessonState, probe: string) => {
  const p = part(s, probe);
  const net = p && extractNets(s.circuit).pinNets.get(p.id)?.[0];
  return net === undefined ? NaN : s.liveOp?.nodeV[net.toLowerCase()] ?? NaN;
};
/** A part still has the value the lesson gave it. */
const kept = (s: LessonState, name: string, key: string, value: number) => Math.abs(parseSpice(part(s, name)?.params[key] ?? "") / value - 1) < 0.01;
/** A probe's trace in the current results. */
const trace = (s: LessonState, probe: string) => {
  const name = s.netlist?.probes.find((p) => p.label === probe)?.vector;
  return s.result?.vectors.find((v) => v.name === name);
};
/** Highest and lowest value of a probe over the last part of a transient run. */
function range(s: LessonState, probe: string, from = 0): [number, number] | null {
  const v = s.result?.kind === "tran" ? trace(s, probe) : undefined;
  const x = s.result?.x?.re;
  if (!v || !x) return null;
  const ys = v.re.filter((_, i) => x[i] >= from);
  return ys.length ? [ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))] : null;
}
/** The −3 dB corner of a probe's frequency response, in Hz. */
function corner(s: LessonState, probe: string): number {
  const v = s.result?.kind === "ac" ? trace(s, probe) : undefined;
  if (!v || !s.result?.x) return NaN;
  const m = acMeasures(s.result.x.re, magDb(v)).find(([k]) => k === "−3 dB corner")?.[1];
  return m ? parseSpice(m.replace(/\s|Hz/g, "").replace("M", "Meg")) : NaN;
}
function phaseMargin(s: LessonState): number {
  const v = s.result?.kind === "ac" ? s.result.vectors.find((q) => q.name.startsWith("loop(")) : undefined;
  if (!v || !s.result?.x) return NaN;
  return parseFloat(loopMeasures(s.result.x.re, magDb(v), phaseDeg(v)).find(([k]) => k === "Phase margin")?.[1] ?? "");
}

/** A relay driven by a transistor, with the flyback diode left out. */
function relayDriver(): Circuit {
  const b = new CircuitBuilder("Lesson: the missing diode");
  const vcc = b.add("vdc", 80, 200, { params: { V: "12" } });
  const k = b.add("relay_spst", 390, 140, { params: { rcoil: "90", vpull: "7" } });
  const q = b.add("npn", 330, 270);
  const rb = b.add("resistor", 250, 270, { name: "RB", params: { R: "1k" } });
  const v = b.add("vpulse", 170, 310, { params: { v1: "0", v2: "5", delay: "2m", width: "10m", period: "100m" } });
  const la = b.add("lamp", 500, 200, { rot: 1 });
  b.wire([vcc, 0], [k, 0]).wire([k, 1], [q, 0]).wire([v, 0], [rb, 0]).wire([rb, 1], [q, 1]).wire([k, 2], [la, 0]);
  b.wire([vcc, 1], [b.add("ground", 80, 270), 0]).wire([v, 1], [b.add("ground", 170, 370), 0]).wire([q, 2], [b.add("ground", 340, 330), 0]).wire([la, 1], [b.add("ground", 500, 270), 0]);
  const com = b.pin([k, 3]);
  b.add("label", com.x, com.y, { params: { net: "12V" } });
  const sup = b.pin([vcc, 0]);
  b.add("label", sup.x, sup.y, { rot: 2, params: { net: "12V" } });
  const c = b.pin([q, 0]);
  b.add("vprobe", c.x, c.y, { name: "collector" });
  return b.analysis({ kind: "tran", tran: { step: "20u", stop: "25m", start: "0" } }).c;
}

/** Two equal resistors halve 9 V, and a switch connects a load to the middle. */
function divider(): Circuit {
  const b = new CircuitBuilder("Lesson: a divider under load");
  const v = b.add("vdc", 100, 200, { name: "V1", params: { V: "9" } });
  const r1 = b.add("resistor", 240, 140, { rot: 1, name: "R1", params: { R: "10k" } });
  const r2 = b.add("resistor", 240, 260, { rot: 1, name: "R2", params: { R: "10k" } });
  const sw = b.add("switch", 340, 200, { name: "S1", params: { state: "open" } });
  const rl = b.add("resistor", 420, 260, { rot: 1, name: "RL", params: { R: "10k" } });
  b.wire([v, 0], [r1, 0]).wire([r1, 1], [r2, 0]).wire({ x: 240, y: 200 }, [sw, 0]).wire([sw, 1], [rl, 0]);
  b.wire([v, 1], [b.add("ground", 100, 310), 0]).wire([r2, 1], [b.add("ground", 240, 310), 0]).wire([rl, 1], [b.add("ground", 420, 310), 0]);
  b.add("vprobe", 240, 200, { name: "mid" });
  return b.analysis({ kind: "op" }).c;
}

/** A 3.3 V signal switches a 50 mA load with a transistor whose base resistor is far too big. */
function weakSwitch(): Circuit {
  const b = new CircuitBuilder("Lesson: turn a transistor fully on");
  const sig = b.add("vdc", 100, 270, { name: "PIN", params: { V: "3.3" } });
  const rb = b.add("resistor", 200, 220, { name: "RB", params: { R: "47k" } });
  const q = b.add("npn", 310, 220, { name: "Q1" });
  const rl = b.add("resistor", 320, 120, { rot: 1, name: "RL", params: { R: "100" } });
  const v = b.add("vdc", 460, 180, { name: "V1", params: { V: "5" } });
  b.wire([sig, 0], [rb, 0]).wire([rb, 1], [q, 1]).wire([rl, 1], [q, 0]).wire([v, 0], [rl, 0]);
  b.wire([sig, 1], [b.add("ground", 100, 320), 0]).wire([q, 2], [b.add("ground", 320, 320), 0]).wire([v, 1], [b.add("ground", 460, 320), 0]);
  const c = b.pin([q, 0]);
  b.add("vprobe", c.x, c.y, { name: "collector" });
  return b.analysis({ kind: "op" }).c;
}

/** A 7805 that makes 5 V at half an ampere out of 12 V, with no heatsink. */
function hotRegulator(): Circuit {
  const b = new CircuitBuilder("Lesson: heat in a regulator");
  const v = b.add("vdc", 100, 200, { name: "V1", params: { V: "12" } });
  const u = b.add("reg78", 260, 150, { name: "U1", params: { model: "7805" } });
  const rl = b.add("resistor", 400, 200, { rot: 1, name: "RL", params: { R: "10", prated: "5" } });
  b.wire([v, 0], [u, 0]).wire([u, 1], [rl, 0]);
  b.wire([v, 1], [b.add("ground", 100, 270), 0]).wire([u, 2], [b.add("ground", 260, 270), 0]).wire([rl, 1], [b.add("ground", 400, 270), 0]);
  b.add("vprobe", 140, 150, { name: "in" });
  b.add("vprobe", 400, 150, { name: "out" });
  return b.analysis({ kind: "op" }).c;
}

export const LESSONS: Lesson[] = [
  {
    id: "led-resistor",
    title: "Choose an LED's resistor",
    goal: "Work out the resistor that gives an LED the current you want.",
    minutes: 3,
    build() {
      // open, so that the current isn't on show before the question about it
      const c = example("led-switch")();
      c.parts.find((p) => p.type === "switch")!.params.state = "open";
      return c;
    },
    steps: [
      { kind: "read", text: "A 9 V supply can light a red LED through switch S1 and R1, 470 Ω. A red LED keeps about 2 V across itself whatever its current, so the resistor gets the rest and sets the current." },
      { kind: "ask", text: "How much current will flow through the LED when S1 is closed?", options: ["About 19 mA", "About 15 mA", "About 4 mA"], answer: 1, why: "R1 has 9 V − 2 V = 7 V across it, and 7 V ÷ 470 Ω is about 15 mA. Dividing the full 9 V gives 19 mA, which forgets the LED's own 2 V." },
      { kind: "do", text: "Check it: double-click S1 to close it. The numbers beside the wires are the simulated current.", hint: "You can also click S1 and set its state to Closed. Live has to be on, in the Simulation panel.", done: (s) => amps(s, "D1") > 14e-3 && amps(s, "D1") < 16e-3, after: "About 15 mA, as worked out." },
      { kind: "do", text: "Many LEDs are bright enough at 5 mA. Change R1 so that the LED gets between 4.5 and 5.5 mA.", hint: "7 V ÷ 5 mA = 1.4 kΩ. Click R1 and type the value under Resistance: 1.4k, or a value you can buy, such as 1.5k.", done: (s) => amps(s, "D1") >= 4.5e-3 && amps(s, "D1") <= 5.5e-3, after: "That's the design rule: R = (supply − LED voltage) ÷ current." },
      { kind: "ask", text: "You add a second red LED in series and keep the resistor. What happens to the current?", options: ["It halves", "It drops by about 2 V ÷ R1", "It stays the same"], answer: 1, why: "The second LED takes another 2 V, so the resistor is left with 5 V instead of 7 V. The current falls in that proportion, to about 70 %." },
    ],
  },
  {
    id: "divider-load",
    title: "Load a voltage divider",
    goal: "See why a divider's voltage sags, and choose resistors that hold it up.",
    minutes: 4,
    build: divider,
    steps: [
      { kind: "read", text: "R1 and R2 are equal, so they halve the 9 V supply: the probe “mid” reads 4.5 V. Switch S1 connects a load to it, RL, also 10 kΩ." },
      { kind: "ask", text: "What will “mid” read once S1 is closed?", options: ["Still 4.5 V", "3 V", "2.25 V"], answer: 1, why: "RL is in parallel with R2, and together they are 5 kΩ. The divider is then 10 kΩ over 5 kΩ, which leaves a third of 9 V." },
      { kind: "do", text: "Check it: double-click S1 to close it.", hint: "Live has to be on, in the Simulation panel.", done: (s) => part(s, "S1")?.params.state === "closed" && Math.abs(volts(s, "mid") - 3) < 0.1, after: "3 V. The formula with R1 and R2 alone holds only while nothing draws current from the middle." },
      { kind: "do", text: "Bring “mid” back above 4.2 V with the load connected. Keep R1 and R2 equal, and leave V1 and RL as they are.", hint: "Make R1 and R2 much smaller than RL: 1k each.", done: (s) => { const [a, b] = ["R1", "R2"].map((n) => parseSpice(part(s, n)?.params.R ?? "")); return part(s, "S1")?.params.state === "closed" && Math.abs(a / b - 1) < 0.01 && kept(s, "V1", "V", 9) && kept(s, "RL", "R", 1e4) && volts(s, "mid") > 4.2; }, after: "As a rule, let the divider carry ten times the load's current. The price is what it wastes: 1 kΩ and 1 kΩ take 4.5 mA all the time." },
      { kind: "ask", text: "Would a divider be a good way to run a 5 V motor from 12 V?", options: ["Yes, with small enough resistors", "No, use a regulator"], answer: 1, why: "A motor's current changes with its load, and the voltage would follow. Resistors small enough to hold it steady would waste far more than the motor uses. Dividers are for signals and references." },
    ],
  },
  {
    id: "transistor-switch",
    title: "Turn a transistor fully on",
    goal: "Choose the base resistor that makes a transistor a good switch.",
    minutes: 4,
    build: weakSwitch,
    steps: [
      { kind: "read", text: "A 3.3 V signal, PIN, should switch a 5 V load of 100 Ω with Q1, a 2N3904. The load would take 50 mA. But the probe “collector” still reads about 4 V, so the load gets only a fifth of its voltage." },
      { kind: "ask", text: "Why isn't Q1 fully on?", options: ["3.3 V is too little to switch 5 V", "Its base gets too little current", "The load's resistance is too low"], answer: 1, why: "The base sits at about 0.7 V, so RB has 2.6 V across it: 2.6 V ÷ 47 kΩ = 55 µA. Q1 multiplies that by about 150 to 200, and gets nowhere near 50 mA." },
      { kind: "do", text: "Change RB so that “collector” falls below 0.3 V. Don't take more than 10 mA from the signal.", hint: "For a switch, give the base about a tenth of the load's current: 5 mA. 2.6 V ÷ 5 mA is 520 Ω, so try 560 or 470.", done: (s) => kept(s, "RL", "R", 100) && kept(s, "PIN", "V", 3.3) && volts(s, "collector") < 0.3 && amps(s, "RB") < 10e-3, after: "Now Q1 is saturated: it has more base current than it needs, and drops only a fraction of a volt." },
      { kind: "ask", text: "When does Q1 get hottest?", options: ["When it is off", "When it is half on", "When it is fully on"], answer: 1, why: "Heat is voltage times current. Off, there is no current, and fully on, there is hardly any voltage. Half on it has both, which is why a switch should be one or the other." },
    ],
  },
  {
    id: "rc-corner",
    title: "Move a filter's corner",
    goal: "Predict an RC filter's corner frequency and set it where you need it.",
    minutes: 4,
    build: example("rc-lowpass"),
    steps: [
      { kind: "read", text: "R1 and C1 make a low-pass filter: slow signals pass, fast ones are weakened. The corner, where the output is 3 dB down (71 %), is at f = 1 ÷ (2π·R·C). R1 is 1 kΩ and C1 is 1 µF." },
      { kind: "ask", text: "Where is the corner?", options: ["159 Hz", "1 kHz", "1 MHz"], answer: 0, why: "1 ÷ (2π · 1000 Ω · 0.000001 F) = 159 Hz. It is easy to forget the 2π and answer 1 kHz." },
      { kind: "do", text: "See for yourself: choose AC in the Simulation panel to plot the gain against frequency. Look for “−3 dB corner” under the plot.", hint: "The Simulation panel is at the lower right. If Live is off, press Run simulation too.", done: (s) => Math.abs(corner(s, "out") / 159.15 - 1) < 0.03, after: "The measured corner agrees with the formula. Beyond it, the gain falls 20 dB for every tenfold rise in frequency." },
      { kind: "do", text: "Now move the corner to about 1.6 kHz. You can change R1, C1 or both.", hint: "Ten times the frequency needs a tenth of R·C: try C1 = 100n.", done: (s) => corner(s, "out") > 1440 && corner(s, "out") < 1760, after: "Only the product R·C matters to the corner. The resistor also sets how much the filter loads whatever drives it, so in practice you choose R first." },
    ],
  },
  {
    id: "supply-ripple",
    title: "Smooth a rectified supply",
    goal: "Choose the capacitor that keeps a supply's ripple in bounds.",
    minutes: 4,
    quiet: true,
    build: example("rectifier"),
    steps: [
      { kind: "read", text: "D1 lets only the positive half of a 50 Hz sine through. C1 fills up at each peak and feeds R1 until the next one, 20 ms later. The dip in between is called ripple." },
      { kind: "ask", text: "R1 draws about 9 mA. How far does C1, 100 µF, sag before the next peak?", options: ["About 0.02 V", "About 1.5 V", "About 9 V"], answer: 1, why: "The dip is current × time ÷ capacitance: 9 mA × 20 ms ÷ 100 µF = 1.8 V at most. It comes out a little less, since C1 starts to fill again before the full 20 ms are over." },
      { kind: "do", show: true, text: "Now the plot is open: “out” has a ripple of 1.5 V. Reduce it to less than 0.4 V once the supply has settled.", hint: "Four or five times less ripple needs four or five times the capacitance: try C1 = 470u.", done: (s) => { const r = range(s, "out", 0.055); return !!r && r[0] > 5 && r[1] - r[0] < 0.4; }, after: "More capacitance, less ripple. The price is a bigger surge through the diode when the supply is switched on." },
      { kind: "ask", text: "The load now draws twice the current. What happens to the ripple?", options: ["It doubles", "It stays the same", "It halves"], answer: 0, why: "Twice the current empties the capacitor twice as fast. Set R1 to 500 Ω to see it." },
    ],
  },
  {
    id: "regulator-heat",
    title: "Keep a regulator cool",
    goal: "Work out a linear regulator's heat, and choose its input voltage.",
    minutes: 4,
    quiet: true,
    build: hotRegulator,
    steps: [
      { kind: "read", text: "U1, a 7805, makes 5 V from 12 V for a load that takes half an ampere. It has a red outline: something is wrong, although the output is right." },
      { kind: "ask", text: "How much heat does U1 have to get rid of?", options: ["About 2.5 W", "About 3.5 W", "None, it only passes the current on"], answer: 1, why: "The load's 0.5 A flows through U1, which has the other 12 V − 5 V = 7 V across it. 7 V × 0.5 A = 3.5 W. The load itself gets only 2.5 W." },
      { kind: "read", show: true, text: "The results are open now, and their warning says how much U1 can take: without a heatsink, its TO-220 case sheds about 1.4 W before the chip inside gets too hot. You could add a heatsink, or give U1 less to burn." },
      { kind: "do", text: "Lower V1 until U1 has to lose no more than 1.3 W, and “out” still reads 5 V.", hint: "At 0.5 A, 1.3 W is 2.6 V. So the input can be at most 7.6 V. Try 7.5 V.", done: (s) => kept(s, "RL", "R", 10) && (volts(s, "in") - volts(s, "out")) * amps(s, "RL") < 1.31 && Math.abs(volts(s, "out") - 5) < 0.1, after: "The outline is gone. A linear regulator wastes whatever voltage it doesn't need." },
      { kind: "ask", text: "And with 6 V on the input?", options: ["The output stays at 5 V, with even less heat", "The output falls to about 4 V"], answer: 1, why: "A 7805 needs about 2 V more at its input than it gives. Set V1 to 6 and look. From 6 V you would take a low-dropout regulator, such as an AMS1117." },
    ],
  },
  {
    id: "fuse-rating",
    title: "Blow a fuse, then size it",
    goal: "See what a fuse protects against and choose its rating.",
    minutes: 3,
    build: example("lamps-fuse"),
    steps: [
      { kind: "read", text: "Two 12 V, 5 W lamps are on. Fuse F1 is rated for 1 A. Switch S1 adds a third lamp, the same as the others." },
      { kind: "ask", text: "What will happen when you close S1?", options: ["All three lamps light", "The third lamp is dimmer than the others", "The fuse blows and all the lamps go out"], answer: 2, why: "Each lamp draws 5 W ÷ 12 V = 0.42 A. Two take 0.83 A, but three take 1.25 A, more than the fuse's 1 A." },
      { kind: "do", text: "Try it: double-click S1 to close it.", hint: "Live has to be on, in the Simulation panel.", done: (s) => part(s, "S1")?.params.state === "closed" && part(s, "F1")?.params.state === "blown", after: "The fuse opened the circuit. Now fix it without giving up the third lamp." },
      { kind: "do", text: "Get all three lamps to light: choose a fuse rating that carries 1.25 A with a little room, but is still no more than 2 A.", hint: "Click F1, set its rating to 1.6 or 2, then press Replace fuse. A blown fuse stays blown until you replace it.", done: (s) => { const f = part(s, "F1"); return f?.params.state === "intact" && parseSpice(f.params.rating) <= 2 && amps(s, "F1") > 1.1; }, after: "A fuse sits a little above the normal current. Too large a fuse never blows, and then the wiring becomes the fuse." },
    ],
  },
  {
    id: "flyback",
    title: "The missing diode",
    goal: "See why every switched coil needs a flyback diode.",
    minutes: 5,
    quiet: true,
    build: relayDriver,
    steps: [
      { kind: "read", text: "Q1 switches the coil of relay K1 on for 10 ms. The probe “collector” shows the voltage on Q1. The supply is 12 V, and a 2N3904 survives 40 V." },
      { kind: "ask", text: "How high does the collector go when Q1 turns off?", options: ["To 12 V, the supply", "To about 24 V", "To hundreds of volts"], answer: 2, why: "A coil keeps its current flowing. When Q1 turns off, the current has nowhere to go, so the voltage rises until something gives. In real life that is Q1." },
      { kind: "read", show: true, text: "Now the plot is open. Find the spike at 12 ms: it reaches about 700 V. That is what kills transistors in relay and motor drivers." },
      { kind: "do", text: "Give the current a way round: put a diode across the coil, between A1 and A2 of K1. Its cathode, the end with the bar, goes to the 12 V side.", hint: "Press Shift D for a diode, R to rotate it, and click to the left of K1. Then drag a wire from the cathode to A1 and from the anode to A2. The wrong way round, the diode shorts the supply through Q1.", done: (s) => { const r = range(s, "collector"); return !!r && r[1] < 16 && r[0] < 1; }, after: "Now the collector stops a diode drop above 12 V. The current circles through the diode until the coil has used it up." },
      { kind: "ask", text: "What does the diode cost you?", options: ["The relay lets go a little later", "The relay needs more current", "Nothing at all"], answer: 0, why: "The current dies away slowly through the diode, so the contact opens a few milliseconds later. When that matters, a Zener in series with the diode makes it faster." },
    ],
  },
  {
    id: "opamp-gain",
    title: "Set an op-amp's gain",
    goal: "Choose the two resistors of an inverting amplifier.",
    minutes: 4,
    build: example("opamp-inverting"),
    steps: [
      { kind: "read", text: "The op-amp moves its output until its two inputs are equal. The + input is at ground, so the − input stays at 0 V as well. All the current through Rin, 1 kΩ, then goes on through Rf, 10 kΩ." },
      { kind: "ask", text: "The input swings to +0.2 V. Where is the output at that moment?", options: ["At +2 V", "At −2 V", "At −0.2 V"], answer: 1, why: "0.2 V across 1 kΩ is 0.2 mA. The same current through 10 kΩ gives 2 V, and it flows away from the 0 V point, so the output is below zero. The gain is −Rf ÷ Rin = −10." },
      { kind: "do", text: "Make the output swing to 5 V, with the same input.", hint: "That is a gain of 25: set Rf to 25k. With a value you can buy, 24k, it comes to 4.8 V, which counts too.", done: (s) => { const r = range(s, "out"); const i = range(s, "in"); return !!r && !!i && Math.abs(i[1] - 0.2) < 0.01 && r[1] > 4.7 && r[1] < 5.3; }, after: "Only the ratio of the two resistors sets the gain." },
      { kind: "do", text: "The source has to drive Rin. Lighten its load: make Rin at least 10 kΩ, and bring the output back to 2 V.", hint: "A gain of 10 again: with Rin at 10k, Rf has to be 100k.", done: (s) => { const r = range(s, "out"); return parseSpice(part(s, "Rin")?.params.R ?? "") >= 1e4 && !!r && r[1] > 1.9 && r[1] < 2.1; }, after: "The source now gives a tenth of the current. Don't go on to megohms: then noise and the op-amp's own input current start to show." },
      { kind: "ask", text: "This op-amp is ideal. What would a real one on ±5 V do at a gain of 50?", options: ["Swing to 10 V", "Flatten the peaks a little below 5 V", "Switch itself off"], answer: 1, why: "50 × 0.2 V would be 10 V, but no op-amp gives more than its supply. The tops are cut off, which is called clipping." },
    ],
  },
  {
    id: "phase-margin",
    title: "Stop an op-amp from ringing",
    goal: "Read a loop's phase margin and make it safe.",
    minutes: 5,
    build: example("phase-margin"),
    steps: [
      { kind: "read", text: "This TL072 follower drives 10 nF, like a long cable. LP1 is a loop gain probe: an AC run plots the gain once round the feedback loop, and the phase that goes with it." },
      { kind: "ask", text: "Feedback that comes back half a cycle late, at −180°, adds to the signal instead of correcting it. When does the loop oscillate?", options: ["When the loop gain is still above 0 dB at −180°", "Whenever the phase passes −90°", "Whenever the loop gain is above 0 dB"], answer: 0, why: "It needs both: a delay of half a cycle and enough gain to keep itself going. The phase margin says how many degrees are left at the frequency where the loop gain falls to 0 dB." },
      { kind: "do", text: "Find “Phase margin” under the plot. Then raise it to at least 60° by changing RISO.", hint: "Put more resistance between the op-amp and the capacitor: 47 Ω is plenty.", done: (s) => phaseMargin(s) >= 60, after: "At high frequencies the capacitor is a short circuit, and RISO keeps it from dragging the feedback with it." },
      { kind: "do", text: "Check it on a waveform: choose Transient. The output should reach 0.1 V without much overshoot.", hint: "Choose Transient in the Simulation panel. Set RISO back to 1 to compare.", done: (s) => { const r = range(s, "out"); return !!r && r[1] > 0.095 && r[1] < 0.115; }, after: "A margin of 60° or more settles quickly. Below 45° it rings, and at 0° it never stops." },
    ],
  },
];

const KEY = "mackdin:lessons";
/** The lessons finished in this browser. */
export function finishedLessons(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}
export function finishLesson(id: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...finishedLessons().add(id)]));
  } catch {
    /* storage blocked: the tick just doesn't stay */
  }
}

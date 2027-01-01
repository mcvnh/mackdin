/**
 * A running simulation: the chain of runs (liveDeck.ts) behind one continuous stretch of time, and the
 * samples it has made so far. It knows nothing of the screen; running.ts paces it and shows it.
 */
import type { NetlistResult } from "../model/netlist";
import type { Circuit } from "../model/types";
import { isPush, upset } from "./balance";
import { buildDeck, carryOver, deckSignature, runningNetlist, type Moment } from "./liveDeck";
import { LiveEngineLost, type LiveEngine, type Slice } from "./liveSession";

/** Samples of one stretch, in the running simulation's own time. */
export interface Chunk {
  t: Float64Array;
  index: Map<string, number>;
  data: Float64Array[];
  nl: NetlistResult;
  circuit: Circuit;
}

/** The circuit can't run as it is (no ground, an unreadable value): not a failure of the simulator. */
export class NotReady extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join("\n"));
  }
}

/** Looser tolerances for a stretch the simulator can't get through (the ones a failed transient is retried with). */
const LOOSE = ".options reltol=0.003 abstol=1e-10 vntol=1e-5 chgtol=1e-12 itl4=100";

/** Ways to start a stretch, tried in turn: as it should be, then with a lighter hold on its starting point, then with looser tolerances. */
const TRIES: { grip?: number; options?: string }[] = [{}, { grip: 0.03 }, { grip: 0.03, options: LOOSE }, { options: LOOSE }];

/** Values one run may hold in ngspice, and that are kept for the scope: about 32 MB each. */
const BUDGET = 4e6;

export class LiveRun {
  chunks: Chunk[] = [];
  /** time reached (s) */
  end = 0;
  /** true once a stretch needed looser tolerances */
  loosened = false;
  /** stretches the simulator gave up on, and that were taken up again from the last good sample */
  retries = 0;
  /** seconds a stretch costs however short it is */
  fixed = 0;
  private step = 1e-3;
  private origin = 0;
  private length = 0;
  private points = 0;
  private vectors = 0;
  protected nl!: NetlistResult;
  protected circuit!: Circuit;
  private sig = "";
  /** where to carry on from when an edit left nothing on screen to read */
  private last: Moment | null = null;

  constructor(private engine: LiveEngine) {}

  /** changes to a deck before it runs: a board's pins, as its program has set them (src/board/host.ts) */
  dress?: (deck: string, origin: number) => string;

  /** when the present run started: ngspice counts its time from there */
  get startedAt() {
    return this.origin;
  }

  get netlist() {
    return this.nl;
  }

  /** Start from the operating point at time 0. */
  async start(circuit: Circuit, step: number, first: number) {
    this.load(circuit);
    this.step = step;
    this.chunks = [];
    this.end = 0;
    this.last = null;
    this.loosened = false;
    this.retries = 0;
    await this.open(null, first);
    await this.upset(null, first);
  }

  /**
   * An oscillator that only stands still on the point where it is exactly balanced gets a push, and the
   * stretch is run again. Only where a circuit is new or was edited: from then on it keeps going by itself.
   */
  private async upset(from: Moment | null, first: number) {
    const c = this.chunks.at(-1);
    if (!c || c.t.length < 8) return;
    const signals = (q: { index: Map<string, number>; data: Float64Array[] }) => (name: string) => q.data[q.index.get(name) ?? -1];
    const kept = this.chunks.length - 1;
    let pushed = false;
    const u = await upset(this.circuit, this.nl, signals(c), { at: this.origin, step: this.step }, async (push) => {
      pushed = true;
      this.chunks.length = kept;
      try {
        await this.open(from, first, 0, runningNetlist(this.circuit, push));
      } catch (e) {
        if (e instanceof LiveEngineLost) throw e;
        return null;
      }
      const q = this.chunks.at(-1)!;
      return { result: null, x: q.t, at: signals(q) };
    });
    // it was at rest after all: as it was, without the push
    if (pushed && !u) {
      this.chunks.length = kept;
      await this.open(from, first);
    }
  }

  /** True when the circuit would simulate differently from what is running. */
  differs(circuit: Circuit): boolean {
    const nl = runningNetlist(circuit);
    return nl.errors.length > 0 || deckSignature(nl) !== this.sig;
  }

  /** The same circuit, drawn differently (a part moved, a title changed): nothing to simulate again. */
  redraw(circuit: Circuit) {
    const nl = runningNetlist(circuit);
    for (const c of this.chunks) if (c.nl === this.nl) Object.assign(c, { nl, circuit });
    if (this.last?.nl === this.nl) this.last = { ...this.last, nl, circuit };
    this.nl = nl;
    this.circuit = circuit;
  }

  /** Go back to time `at` and carry on from there with an edited circuit, or with another step. */
  async edit(circuit: Circuit, step: number, at: number, first: number) {
    const from = this.momentAt(at) ?? this.last;
    this.load(circuit);
    this.step = step;
    if (!from) return this.start(circuit, step, first);
    this.last = from;
    this.rewind(from.t);
    this.end = from.t;
    // until it has run, this circuit isn't the one running: an edit whose engine got stuck is tried again
    const sig = this.sig;
    this.sig = "";
    await this.open(from, first);
    await this.upset(from, first);
    this.sig = sig;
  }

  /** Simulate `dt` more seconds. */
  async extend(dt: number) {
    const to = this.end - this.origin + dt;
    const full = this.points * Math.max(1, this.vectors) > BUDGET;
    if (full || to > this.length * 0.95) return this.open(this.momentAt(this.end), dt);
    let s: Slice;
    try {
      s = await this.engine.advance(to);
    } catch (e) {
      if (e instanceof LiveEngineLost) throw e;
      // try again from the last good sample, with looser tolerances
      this.retries++;
      return this.open(this.momentAt(this.end), dt, 1);
    }
    this.add(s);
  }

  /** Forget samples before `t`, and the oldest ones when there are too many. */
  trim(t: number) {
    let held = this.chunks.reduce((n, c) => n + c.t.length * c.data.length, 0);
    while (this.chunks.length > 1 && (this.chunks[0].t.at(-1)! < t || held > BUDGET)) {
      const c = this.chunks.shift()!;
      held -= c.t.length * c.data.length;
    }
  }

  /** The chunk that holds time t, and the last sample in it at or before t. */
  find(t: number): { c: Chunk; k: number } | null {
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      if (c.t[0] > t && i > 0) continue;
      let lo = 0;
      let hi = c.t.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (c.t[mid] <= t) lo = mid;
        else hi = mid - 1;
      }
      return { c, k: lo };
    }
    return null;
  }

  /** Everything the solver knew at its last sample at or before t. */
  momentAt(t: number): Moment | null {
    const at = this.find(t);
    if (!at) return null;
    const values = new Map<string, number>();
    for (const [n, i] of at.c.index) values.set(n, at.c.data[i][at.k]);
    return { t: at.c.t[at.k], values, nl: at.c.nl, circuit: at.c.circuit };
  }

  private load(circuit: Circuit) {
    const nl = runningNetlist(circuit);
    if (nl.errors.length) throw new NotReady(nl.errors);
    this.nl = nl;
    this.circuit = circuit;
    this.sig = deckSignature(nl);
  }

  private async open(from: Moment | null, first: number, firstTry = 0, nl = this.nl): Promise<void> {
    const carry = from ? carryOver(from, this.nl, this.circuit) : null;
    // ngspice reserves room for every step of the run before it starts, so a run can't be endless
    const guess = this.vectors || this.nl.text.split("\n").length * 3;
    const steps = Math.min(20000, Math.max(400, Math.floor(BUDGET / 2 / guess)));
    this.length = Math.max(steps * this.step, first * 2);
    this.origin = carry?.t ?? 0;
    let s: Slice | null = null;
    let why: unknown;
    for (let k = firstTry; !s && k < TRIES.length; k++) {
      // without a state to hold, only the tolerances can change
      if (!carry && k > 0 && !TRIES[k].options) continue;
      try {
        const deck = buildDeck(nl, { step: this.step, length: this.length, carry, ...TRIES[k] });
        s = await this.engine.open(this.dress ? this.dress(deck, this.origin) : deck, first);
        if (TRIES[k].options) this.loosened = true;
      } catch (e) {
        if (e instanceof LiveEngineLost) throw e;
        why = e;
      }
    }
    if (!s) throw why;
    this.points = 0;
    this.add(s);
  }

  private add(all: Slice) {
    this.points = all.points;
    this.vectors = all.names.length;
    // the voltage of a push (balance.ts) isn't one of the circuit's signals
    const own = all.names.map((_, i) => i).filter((i) => !isPush(all.names[i]));
    const s = own.length === all.names.length ? all : { ...all, names: own.map((i) => all.names[i]), data: own.map((i) => all.data[i]) };
    const prev = this.chunks.at(-1);
    this.fixed = s.fixed;
    // the names are the same from slice to slice: share one lookup
    const same = prev && prev.nl === this.nl && prev.index.size === s.names.length && s.names.every((n, i) => prev.index.get(n) === i);
    const t = s.t.map((x) => x + this.origin);
    this.chunks.push({ t, index: same ? prev.index : new Map(s.names.map((n, i) => [n, i])), data: s.data, nl: this.nl, circuit: this.circuit });
    this.end = t[t.length - 1];
  }

  private rewind(t: number) {
    while (this.chunks.length && this.chunks.at(-1)!.t[0] > t) this.chunks.pop();
    const c = this.chunks.at(-1);
    if (!c) return;
    let n = c.t.length;
    while (n > 0 && c.t[n - 1] > t) n--;
    if (n < c.t.length) this.chunks[this.chunks.length - 1] = { ...c, t: c.t.slice(0, n), data: c.data.map((d) => d.slice(0, n)) };
  }
}

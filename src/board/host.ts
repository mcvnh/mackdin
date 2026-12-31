/**
 * The simulated board: keeps a circuit and the program on its board at the same moment. The program
 * runs in a sandbox (pyRuntime.js) and stops whenever it needs time to pass or a voltage. The host then
 * changes the pins it set, simulates up to the moment it asked for, and answers. What the program works
 * out in between takes no simulated time.
 *
 * Runs in boardWorker.ts, and directly in Node for tests.
 */
import type { NetlistResult } from "../model/netlist";
import type { Circuit } from "../model/types";
import { EN_OFF, EN_ON, V_BROWNOUT, VDD } from "../parts/esp32";
import { LiveRun, NotReady, type Chunk } from "../sim/liveRun";
import { echoNets } from "../parts/sonar";
import { DhtSensors } from "./dht";
import { OneWireSensors } from "./oneWire";
import { ETIMEDOUT, I2cBus, type Screen } from "./i2c";
import { PixelStrips, type Pixels } from "./pixels";
import { PinBank, wiringOf, type Wiring } from "./pins";
import { parseAsk, type Answer, type Ask, type PinOp } from "./protocol";
import type { QuickSession } from "./quickSession";

/** One end of the channel to the program. */
export interface Port {
  postMessage(m: Answer): void;
  onmessage: ((e: MessageEvent) => void) | null;
  close(): void;
}

export type HostEvent =
  /** the circuit of this edit is the one running. redrawn: it simulates as before, so nothing started again */
  | { type: "took"; epoch: number; loosened: boolean; redrawn: boolean }
  | { type: "chunk"; epoch: number; t: Float64Array; names: string[] | null; data: Float64Array[] }
  | { type: "notready"; errors: string[] }
  | { type: "failed"; message: string }
  | { type: "out"; lines: string[]; dropped: number }
  /** what a display shows now */
  | { type: "screen"; screen: Screen }
  /** the colours of a strip now */
  | { type: "pixels"; pixels: Pixels }
  /** input() waits for a line, after this prompt; null: no more */
  | { type: "asks"; prompt: string | null }
  /** something the reader should know about the program, once */
  | { type: "note"; text: string }
  /** over: the program came to its end, with an error or without */
  | { type: "over"; error: string | null }
  /** the program broke the rules of the channel, or took too much memory: it was cut off */
  | { type: "cut"; why: string }
  /** the board's EN pin or its supply holds the chip in reset; then lets it go */
  | { type: "held"; by: "EN" | "supply" }
  | { type: "released" }
  /** the program has worked without stopping for a while */
  | { type: "stuck"; on: boolean }
  /** a recording has reached its end */
  | { type: "done" }
  | { type: "alive" };

/** Memory at which the program gets a warning, and at which it is stopped (bytes). */
export const MEM_WARN = 64 * 2 ** 20;
export const MEM_STOP = 128 * 2 ** 20;
/** Real seconds the simulation may be ahead of the clock, so that short sleeps don't each wait for a timer. */
const LEAD = 0.005;
/** Real seconds it may fall behind before the clock waits for it. */
const LAG = 0.1;
/** Just after a pin changes the simulation takes a short stretch (s), or the edge smears over a long step. */
const EDGE_STRETCH = 1e-6;
/** The shortest pulse a program is likely to send after a long sleep (s): the simulation is ready for one. */
const BRIEF = 1e-6;
/** Closer than this is there (s). */
const NEAR = 2e-7;
/** After this many short waits in a row, a loop without a sleep moves on with the clock. */
const BUSY = 200;
/** Most changes of watched pins kept for a program that is busy elsewhere. */
const MAX_EDGES = 64;
/** Real seconds without a word from the program before it counts as stuck. */
const STUCK = 2;
const FLUSH = 0.016;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const now = () => performance.now() / 1000;

interface Work {
  base: number;
  ops: PinOp[];
  wait: number;
  read: number | null;
  analog: boolean;
  bus: Ask["bus"];
  pixels: Ask["pixels"];
  dht: Ask["dht"];
  wire: Ask["wire"];
  input: boolean;
  answer: boolean;
}

export class BoardHost {
  readonly run: LiveRun;
  readonly bank = new PinBank();
  private bus = new I2cBus();
  private dhts = new DhtSensors();
  private wires = new OneWireSensors();
  private strips = new PixelStrips();
  private wiring: Wiring | null = null;
  private circuit!: Circuit;
  private epoch = 0;
  private rate = 1;
  private step = 1e-3;
  private port: Port | null = null;
  private work: Work | null = null;
  /** when the program started (s of simulated time) */
  private from = 0;
  private asked = 0;
  private stuck = false;
  private busy = 0;
  private held = false;
  /** a recording waits for its program, at the start and after a reset */
  private due = true;
  /** pins the program has interrupts on, with the level each had last, and their changes it hasn't heard of */
  private watched = new Map<number, 0 | 1>();
  private edges: NonNullable<Answer["edges"]> = [];
  private noted = new Set<string>();
  private paused = false;
  private waiting = false;
  private dead = false;
  private edits: { circuit: Circuit; step: number; rate: number; epoch: number } | null = null;
  /** the clock: at real time wall0 the simulation should be at t0 */
  private t0 = 0;
  private wall0 = 0;
  private slice = 0.01;
  private fresh = false;
  private kept: Chunk[] = [];
  private flushed = 0;
  private told: Map<string, number> | null = null;
  private poke: (() => void) | null = null;
  private nl: NetlistResult | null = null;

  constructor(
    private engine: QuickSession,
    private emit: (e: HostEvent) => void,
    /** how fast to go: with the clock, or as fast as it can (tests) */
    private pace: "clock" | "free" = "clock",
    /** a recording: run to this moment as fast as it goes, program or not, and stop there (s) */
    private until = Infinity,
  ) {
    if (until < Infinity) this.pace = "free";
    this.run = new LiveRun(engine);
    this.run.dress = (deck, origin) => {
      this.rewire();
      if (!this.wiring) return deck;
      return this.strips.dress(this.bank.dress(deck, this.wiring, origin), this.circuit, this.run.netlist);
    };
  }

  /** Start the circuit from time 0, then the loop that runs it. Ends when stop() is called or the simulator gives up. */
  async start(circuit: Circuit, step: number, rate: number, epoch: number): Promise<void> {
    this.circuit = circuit;
    this.epoch = epoch;
    this.rate = rate;
    this.step = step;
    try {
      await this.run.start(circuit, step, EDGE_STRETCH);
    } catch (e) {
      if (!(e instanceof NotReady)) return this.fail(e);
      // wait for an edit that makes it whole
      this.emit({ type: "notready", errors: e.errors });
      this.waiting = true;
    }
    if (!this.waiting) this.took();
    this.reclock();
    return this.loop();
  }

  edit(circuit: Circuit, step: number, rate: number, epoch: number) {
    this.edits = { circuit, step, rate, epoch };
    this.poke?.();
  }

  pause(on: boolean) {
    this.paused = on;
    this.reclock();
    this.poke?.();
  }

  stop() {
    this.dead = true;
    this.detach();
    this.poke?.();
  }

  /** Join a program that is about to start. The pins go back to open inputs, as after a reset. */
  attach(port: Port) {
    this.detach();
    this.resetPins();
    this.port = port;
    this.due = false;
    this.from = this.run.end;
    this.busy = 0;
    this.watched.clear();
    this.typed = [];
    this.edges = [];
    this.noted.clear();
    this.asked = now();
    port.onmessage = (e) => this.port === port && this.hear(e.data);
    this.poke?.();
  }

  /** The program is gone. Its pins stay as it left them, as on a real board that finished its program. */
  detach() {
    if (!this.port) return;
    this.port.onmessage = null;
    this.port.close();
    this.port = null;
    this.work = null;
    this.watched.clear();
    this.asks(null);
    this.unstick();
  }

  /** lines typed for input() that the program hasn't taken yet */
  private typed: string[] = [];
  private prompt: string | null = null;

  /** The user has typed a line for input(). */
  type(line: string) {
    if (this.prompt !== null) this.typed.push(line.replace(/[\r\n]+/g, " ").slice(0, 1000));
  }

  private asks(prompt: string | null) {
    if (prompt === this.prompt) return;
    this.prompt = prompt;
    this.emit({ type: "asks", prompt });
  }

  private hear(raw: unknown) {
    const m = parseAsk(raw);
    // one question at a time
    if (!m || this.work) return this.cut("The program was stopped: it sent the simulator something it doesn't understand.");
    this.asked = now();
    this.unstick();
    if (m.out.length) this.emit({ type: "out", lines: m.out, dropped: 0 });
    if (m.mem > MEM_STOP) return this.cut("The program was stopped: it has used too much memory. Run it again to start fresh.");
    if (m.mem > MEM_WARN) this.note("memory", "This program holds over 64 MB of memory. It can have 128 MB at most, and a real ESP32 has less than 1 MB.");
    if ("end" in m) {
      const last = m.ops.at(-1)?.at ?? 0;
      this.work = m.ops.length ? { base: this.run.end, ops: m.ops, wait: last, read: null, analog: false, bus: null, pixels: null, dht: null, wire: null, input: false, answer: false } : null;
      const port = this.port!;
      port.onmessage = null;
      port.close();
      this.port = null;
      this.watched.clear();
      this.asks(null);
      this.emit({ type: "over", error: m.error });
    } else {
      this.asks(m.input);
      this.watch(m.watch);
      this.work = { base: this.run.end, ops: m.ops, wait: m.wait + this.hurry(m), read: m.read, analog: m.analog, bus: m.bus, pixels: m.pixels, dht: m.dht, wire: m.wire, input: m.input !== null, answer: true };
    }
    this.poke?.();
  }

  /** The nets that carry a distance sensor's ECHO. */
  private echoes = new Set<string>();

  /**
   * A loop that only polls ("while not button.value(): pass") would take a thousand questions for 10 ms.
   * When it goes on and the clock has moved on meanwhile, its polls take longer: half a millisecond at most.
   */
  private hurry(m: Ask): number {
    // one that times a distance sensor's echo would measure longer polls too, and so would the ticks_us() after it
    const echo = m.read !== null && this.echoes.has(this.wiring?.nets.get(m.read) ?? "");
    this.busy = m.wait < 100 && !echo ? this.busy + 1 : 0;
    if (this.busy < BUSY) return 0;
    if (this.until < Infinity) return 200;
    if (this.pace === "free") return 0;
    const lag = this.clock() - this.run.end;
    return lag > 1e-3 * this.rate ? Math.min(lag, 0.5e-3 * this.rate) * 1e6 : 0;
  }

  private cut(why: string) {
    this.detach();
    this.emit({ type: "cut", why });
  }

  private note(key: string, text: string) {
    if (this.noted.has(key)) return;
    this.noted.add(key);
    this.emit({ type: "note", text });
  }

  private unstick() {
    if (this.stuck) this.emit({ type: "stuck", on: false });
    this.stuck = false;
  }

  private rewire() {
    if (this.nl === this.run.netlist) return;
    this.nl = this.run.netlist;
    this.wiring = wiringOf(this.circuit, this.nl);
    this.echoes = echoNets(this.circuit, this.nl);
  }

  private took(redrawn = false) {
    this.rewire();
    this.told = null;
    // the first stretch of a run comes with it
    if (!redrawn && !this.kept.length && this.run.chunks.length) this.kept = this.run.chunks.slice(-1);
    this.emit({ type: "took", epoch: this.epoch, loosened: this.run.loosened, redrawn });
    this.flush();
  }

  private fail(e: unknown) {
    this.detach();
    this.dead = true;
    this.emit({ type: "failed", message: e instanceof Error ? e.message : String(e) });
  }

  private clock = () => this.t0 + (now() - this.wall0) * this.rate;

  private reclock() {
    this.t0 = this.run.end;
    this.wall0 = now();
  }

  private resetPins() {
    this.bank.reset(this.run.end);
    this.change(this.wiring?.nets.keys() ?? []);
  }

  /** Put pins in their new state, from now on. */
  private change(gpios: Iterable<number>) {
    if (!this.wiring || this.waiting) return;
    const alters = this.bank.alters(this.wiring, gpios, this.run.startedAt);
    if (!alters.length) return;
    this.engine.before.push(...alters);
    this.fresh = true;
  }

  /** Wait for something to happen, `ms` at most. */
  private nap(ms: number): Promise<void> {
    return new Promise((done) => {
      const timer = Number.isFinite(ms) ? setTimeout(() => this.poke?.(), ms) : undefined;
      this.poke = () => {
        clearTimeout(timer);
        this.poke = null;
        done();
      };
    });
  }

  private async loop() {
    let alive = now();
    while (!this.dead) {
      // messages get their turn
      await breathe();
      if (this.dead) return;
      if (now() - alive > 1) {
        alive = now();
        this.emit({ type: "alive" });
      }
      try {
        if (this.edits) {
          await this.applyEdit();
          continue;
        }
        if (this.paused || this.waiting) {
          this.flush();
          await this.nap(1000);
          continue;
        }
        if (this.run.end > this.until - NEAR) {
          this.detach();
          this.flush();
          this.dead = true;
          return this.emit({ type: "done" });
        }
        const duties = this.bank.apply(this.run.end + NEAR / 2);
        if (duties.length) this.change(duties);
        const free = this.pace === "free";
        const real = this.clock();
        if (!this.work && this.port) {
          // the program is working: no time passes for it
          if (now() - this.flushed > FLUSH) this.flush();
          if (!this.stuck && now() - this.asked > STUCK) {
            this.stuck = true;
            this.emit({ type: "stuck", on: true });
          }
          if (!this.work && this.port) await this.nap(200);
          continue;
        }
        if (free && !this.work && (this.until === Infinity || this.due)) {
          this.flush();
          await this.nap(200);
          continue;
        }
        const limit = free ? this.until : real + LEAD * this.rate;
        const target = this.work ? this.work.base + (this.work.ops[0]?.at ?? this.work.wait) * 1e-6 : limit;
        if (this.work && (target - this.run.end < NEAR || this.interrupted())) {
          this.arrive();
          continue;
        }
        const goal = Math.min(target, limit, this.bank.due());
        const dt = goal - this.run.end;
        // too close to the clock for a stretch worth its cost
        if (dt < Math.min(1e-3 * this.rate, target - this.run.end, this.bank.due() - this.run.end, this.until - this.run.end)) {
          this.flush();
          await this.nap(Math.min(8, Math.max(1, ((Math.min(target, this.run.end + 1e-3 * this.rate) - limit) / this.rate) * 1000)));
          continue;
        }
        const corner = this.bank.corner(this.run.end + NEAR) - this.run.end;
        if (this.bank.corner(this.run.end - NEAR) - this.run.end < NEAR) this.fresh = true;
        else if (corner < dt) {
          await this.advance(Math.min(corner, this.slice * this.rate));
          continue;
        }
        await this.advance(this.fresh ? Math.min(dt, EDGE_STRETCH) : Math.min(dt, this.slice * this.rate));
        const behind = this.clock() - this.run.end;
        if (behind > LAG * this.rate) this.wall0 += behind / this.rate - LAG;
      } catch (e) {
        return this.fail(e);
      }
    }
  }

  private async advance(dt: number) {
    const t = now();
    this.fresh = false;
    this.engine.guard = this.guards();
    // also when a little is left of the wait after this stretch: too long a step over that rest would be
    // followed by longer ones still, over whatever the program does next
    this.engine.brief = this.work && dt > this.arriving() - this.step ? BRIEF : 0;
    await this.run.extend(dt);
    this.kept.push(this.run.chunks.at(-1)!);
    // samples are the screen's to keep: here only the last one matters
    if (this.run.chunks.length > 1) this.run.chunks = this.run.chunks.slice(-1);
    const took = now() - t;
    // about 15 ms of work at a time, so an edit or an answer never waits long. Not shorter than 2 ms of simulated
    // time at real speed: every stop costs ngspice extra steps, and a slow circuit would get slower still
    if (took > 0.02) this.slice = Math.max(2e-3, this.slice * 0.6);
    else if (took < 0.006) this.slice = Math.min(0.02, this.slice * 1.3);
    this.look();
    this.watchSupply();
    if (now() - this.flushed > FLUSH) this.flush();
  }

  /** How long it is until the program goes on (s). */
  private arriving() {
    const w = this.work!;
    return w.base + (w.ops[0]?.at ?? w.wait) * 1e-6 - this.run.end;
  }

  private watch(gpios: number[]) {
    for (const g of this.watched.keys()) if (!gpios.includes(g)) this.watched.delete(g);
    for (const g of gpios) if (!this.watched.has(g)) this.watched.set(g, this.levelOf(g));
  }

  /** What stops the simulation when a watched pin starts to read the other level. */
  private guards(): string[] {
    const w = this.wiring;
    if (!w) return [];
    const gnd = this.volt(w.gnd);
    return [...this.watched].flatMap(([g, l]) => (w.nets.has(g) ? [`v(${w.nets.get(g)!.toLowerCase()}) ${l ? "<" : ">"} ${this.bank.flips(l) + gnd}`] : []));
  }

  /** Note the watched pins that have changed. */
  private look() {
    for (const [g, was] of this.watched) {
      const l = this.levelOf(g);
      if (l === was) continue;
      this.watched.set(g, l);
      if (this.edges.length < MAX_EDGES) this.edges.push([g, l, Math.round((this.crossed(g, l) - this.from) * 1e6)]);
      else this.note("edges", "Interrupts come faster than the program handles them: some were left out. A real board loses them too.");
    }
  }

  /** When a pin reached its new level, between the last two samples. */
  private crossed(gpio: number, l: 0 | 1): number {
    const c = this.run.chunks.at(-1);
    const net = this.wiring?.nets.get(gpio);
    const v = net === undefined ? undefined : c?.data[c.index.get(`v(${net.toLowerCase()})`) ?? -1];
    const n = (c?.t.length ?? 0) - 1;
    if (!c || !v || n < 1 || v[n] === v[n - 1]) return this.run.end;
    const part = (this.bank.flips(l ? 0 : 1) + this.volt(this.wiring!.gnd) - v[n - 1]) / (v[n] - v[n - 1]);
    return part >= 0 && part <= 1 ? c.t[n - 1] + part * (c.t[n] - c.t[n - 1]) : this.run.end;
  }

  /** A pin with an interrupt has changed, and the program does nothing but wait. */
  private interrupted(): boolean {
    const w = this.work;
    return !!w && w.answer && !w.ops.length && w.read === null && !w.bus && !w.pixels && !w.dht && !w.wire && this.edges.length > 0;
  }

  /** The moment the program asked for: change a pin, or answer. */
  private arrive() {
    const w = this.work!;
    const op = w.ops.shift();
    if (op) {
      const same = [op];
      // changes at the same moment happen together
      while (w.ops[0]?.at === op.at) same.push(w.ops.shift()!);
      this.change(new Set(same.filter((o) => this.bank.set(o, this.run.end)).map((o) => o.gpio)));
      return;
    }
    this.work = null;
    if (!w.answer || !this.port) return;
    this.asked = now();
    const t = Math.round((this.run.end - this.from) * 1e6);
    const edges = this.edges.length ? { edges: this.edges } : {};
    this.edges = [];
    if (w.pixels) {
      const { gpio, data } = w.pixels;
      if (!data.length) this.strips.listen(this.circuit, this.run.netlist, this.volt);
      else if (this.strips.send(gpio, data, this.circuit, this.run.netlist, this.volt, (k, s) => this.note(k, s))) this.relight();
    }
    if (w.dht) {
      if (w.dht.start) this.dhts.call(this.circuit, this.run.netlist, this.volt);
      else {
        const got = this.dhts.answer(this.wiring?.nets.get(w.dht.gpio), this.run.end, this.circuit, this.run.netlist, this.volt, (k, s) => this.note(k, s));
        return this.port.postMessage({ t, ...edges, v: got ? 0 : ETIMEDOUT, data: got ? hex(got) : "" });
      }
    }
    if (w.wire) {
      const got = this.wires.answer(w.wire, this.wiring?.nets.get(w.wire.gpio), this.run.end, this.circuit, this.run.netlist, this.volt, (k, s) => this.note(k, s));
      return this.port.postMessage({ t, ...edges, v: got.v, data: got.data ? hex(got.data) : "" });
    }
    if (w.bus) {
      const { nets } = this.wiring ?? { nets: new Map<number, string>() };
      const got = this.bus.transfer({ ...w.bus, scl: nets.get(w.bus.scl), sda: nets.get(w.bus.sda) }, this.circuit, this.run.netlist, this.wiring?.gnd ?? "0", this.bank.vdd, this.volt, (k, s) => this.note(k, s), this.run.end);
      this.port.postMessage(typeof got === "number" ? { t, v: got, ...edges } : { t, v: 0, ...edges, data: hex(got) });
    } else {
      const line = w.input ? this.typed.shift() : undefined;
      this.port.postMessage({ t, ...edges, v: w.read === null ? 0 : this.sense(w.read, w.analog), ...(line === undefined ? {} : { line }) });
    }
  }

  /** The strips' current follows their colours. */
  private relight() {
    this.engine.before.push(...this.strips.alters(this.circuit, this.run.netlist));
    this.fresh = true;
  }

  private volt = (net: string): number => {
    if (net === "0") return 0;
    const c = this.run.chunks.at(-1);
    const d = c?.data[c.index.get(`v(${net.toLowerCase()})`) ?? -1];
    return d ? d[d.length - 1] : 0;
  };

  private sense(gpio: number, analog: boolean): number {
    if (!this.wiring?.nets.has(gpio) && this.bank.adrift(gpio)) this.note(`open${gpio}`, `GPIO ${gpio} isn't connected to anything, so it reads 0. On a real board an open input picks up noise.`);
    return analog ? this.pinVolt(gpio) : this.levelOf(gpio);
  }

  private pinVolt(gpio: number): number {
    const net = this.wiring?.nets.get(gpio);
    return net === undefined ? this.bank.open(gpio, this.run.end) : this.volt(net) - this.volt(this.wiring!.gnd);
  }

  private levelOf = (gpio: number) => this.bank.level(gpio, this.pinVolt(gpio));

  /** The chip is off while EN is low or its supply is, and starts its program afresh when it comes back. */
  private watchSupply() {
    const w = this.wiring;
    if (!w || (!w.en && !w.vdd && this.bank.vdd === VDD)) return;
    const gnd = this.volt(w.gnd);
    const en = w.en ? this.volt(w.en) - gnd : EN_ON;
    const vdd = w.vdd ? this.volt(w.vdd) - gnd : VDD;
    if (vdd > V_BROWNOUT) this.change(this.bank.supply(vdd, this.run.end));
    if (!this.held && (en < EN_OFF || vdd < V_BROWNOUT)) {
      this.held = true;
      this.detach();
      this.resetPins();
      this.emit({ type: "held", by: vdd < V_BROWNOUT ? "supply" : "EN" });
    } else if (this.held && en >= EN_ON * 0.99 && vdd > V_BROWNOUT + 0.1) {
      this.held = false;
      this.due = true;
      this.emit({ type: "released" });
    }
  }

  private async applyEdit() {
    const { circuit, step, rate, epoch } = this.edits!;
    let redrawn = false;
    this.edits = null;
    this.flush();
    try {
      const fromNothing = !this.run.chunks.length;
      if (!fromNothing && !this.waiting && step === this.step && !this.run.differs(circuit)) {
        this.circuit = circuit;
        this.run.redraw(circuit);
        redrawn = true;
      } else {
        const was = this.circuit;
        this.circuit = circuit;
        try {
          // from the newest moment: the program can't go back
          if (fromNothing) await this.run.start(circuit, step, EDGE_STRETCH);
          else await this.run.edit(circuit, step, this.run.end, EDGE_STRETCH);
        } catch (e) {
          this.circuit = was;
          throw e;
        }
      }
      if (!redrawn) this.fresh = false;
      this.step = step;
      this.waiting = false;
      this.epoch = epoch;
      this.rate = rate;
      this.reclock();
      this.took(redrawn);
      this.look();
    } catch (e) {
      if (!(e instanceof NotReady)) throw e;
      this.waiting = true;
      this.emit({ type: "notready", errors: e.errors });
    }
  }

  /** Send the screen what is new, in as few pieces as can be. */
  private flush() {
    this.flushed = now();
    if (this.run.chunks.length) {
      this.bus.watch(this.circuit, this.run.netlist, this.volt);
      this.wires.watch(this.circuit, this.run.netlist, this.volt);
      if (this.strips.watch(this.circuit, this.run.netlist, this.volt)) this.relight();
    }
    for (const pixels of this.strips.news()) this.emit({ type: "pixels", pixels });
    for (const screen of this.bus.screens()) this.emit({ type: "screen", screen });
    const all = this.kept;
    this.kept = [];
    // a run taken up again has other vectors than the one before it
    for (let from = 0, k = 1; k <= all.length; k++)
      if (k === all.length || all[k].index !== all[from].index) {
        this.send(all.slice(from, k));
        from = k;
      }
  }

  private send(cs: Chunk[]) {
    const n = cs.reduce((s, c) => s + c.t.length, 0);
    const join = (pick: (c: Chunk) => Float64Array) => {
      const out = new Float64Array(n);
      let k = 0;
      for (const c of cs) {
        out.set(pick(c), k);
        k += c.t.length;
      }
      return out;
    };
    const { index } = cs[0];
    const names = this.told === index ? null : [...index.keys()];
    this.told = index;
    this.emit({ type: "chunk", epoch: this.epoch, t: join((c) => c.t), names, data: cs[0].data.map((_, j) => join((c) => c.data[j])) });
  }
}

const channel = typeof MessageChannel === "undefined" ? null : new MessageChannel();
let next: (() => void) | null = null;
if (channel) {
  channel.port1.onmessage = () => {
    const f = next;
    next = null;
    f?.();
  };
  // in Node an open port would keep the process alive
  (channel.port1 as unknown as { unref?(): void }).unref?.();
}
/** Let waiting messages in, without the 4 ms a browser makes a timer wait. */
const breathe = () =>
  new Promise<void>((r) => {
    if (!channel || next) return void setTimeout(r, 0);
    next = r;
    (channel.port1 as unknown as { ref?(): void }).ref?.();
    channel.port2.postMessage(0);
  });

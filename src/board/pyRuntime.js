/**
 * Runs one MicroPython program, inside the sandbox (public/python-frame.html). Plain JavaScript: this text
 * is sent into the sandbox and run there in a worker of its own.
 *
 * micropython.wasm here is MicroPython after Binaryen's "asyncify" pass (scripts/build-micropython.mjs),
 * which can leave in the middle of any call and come back to it later. That is how the program waits
 * for the simulation without holding up its worker: messages get in, and the page can stop it.
 */
// eslint-disable-next-line no-unused-vars
async function pythonRuntime({ load, wasm, machine, code, port, onReady }) {
  const MEMORY = 128 * 2 ** 20;
  // MicroPython's glue doesn't hand out the module's raw exports, which pausing needs
  let ex = null;
  for (const k of ["instantiate", "instantiateStreaming"]) {
    const f = WebAssembly[k].bind(WebAssembly);
    WebAssembly[k] = async (...a) => {
      // Python gets no more memory than this, and then raises a MemoryError
      const env = a[1]?.env;
      if (env?.emscripten_resize_heap) {
        const grow = env.emscripten_resize_heap;
        env.emscripten_resize_heap = (n) => (n >>> 0 > MEMORY ? 0 : grow(n));
      }
      const r = await f(...a);
      const e = (r.instance ?? r).exports;
      if (e?.asyncify_start_unwind && e.mp_js_do_exec) ex = e;
      return r;
    };
  }

  /** µs since the program started: as of the last answer, and what its own calls have taken since */
  let t = 0;
  let since = 0;
  let ops = [];
  let out = [];
  let line = "";
  let wait = 0;
  let read = null;
  let analog = false;
  let answer = 0;
  let bus = null;
  let pixels = null;
  let dht = null;
  let wire = null;
  /** input() waits, after this prompt; then what was typed */
  let input = null;
  let typed = null;
  /** what pin() has put each pin in */
  const pins = new Map();
  let bytes = "";
  let watched = [];
  /** changes of watched pins the program hasn't asked for yet: "gpio,level,time;" */
  let edges = "";
  let error = null;
  let resume = null;
  let collecting = false;
  const noted = new Set();

  const put = (s) => {
    const all = (line + s).split("\n");
    line = all.pop();
    // no line without an end for ever
    while (line.length > 200) {
      all.push(line.slice(0, 200));
      line = line.slice(200);
    }
    for (const l of all) {
      out.push(l.slice(0, 200));
      // the screen shows the last thousand: no use in sending more
      if (out.length > 250) out.shift();
    }
  };
  const mp = await (await load()).loadMicroPython({
    url: wasm,
    heapsize: 1 << 20,
    stdout: (l) => put(l + "\n"),
    stderr: (l) => put(l + "\n"),
  });
  if (!ex) throw new Error("This MicroPython can't pause.");
  const M = mp._module;
  const STACK = 1 << 18;
  const data = M._malloc(STACK);
  let sp = 0;

  mp.registerJsModule("_hw", {
    code: () => code,
    plan(us) {
      wait = us;
      read = null;
    },
    ask(gpio, isAnalog) {
      wait = 10;
      read = gpio;
      analog = isAnalog;
    },
    i2c(scl, sda, addr, write, n, us) {
      wait = us;
      read = null;
      bus = [scl, sda, addr, write, n];
    },
    // data for NeoPixel strips in hex; "" just before it, while the pin is low
    pixels(gpio, hex, us) {
      wait = us;
      read = null;
      pixels = [gpio, hex];
    },
    // a DHT sensor: start says the pin is still low, at the end of the start pulse
    dht(gpio, start, us) {
      wait = us;
      read = null;
      dht = [gpio, start];
    },
    // 1-Wire: op is "low", "reset", "write", "read" or "scan"
    wire(gpio, op, hex, bits, us) {
      wait = us;
      read = null;
      wire = [gpio, op, hex, bits];
    },
    // input(): the prompt is what stands on the line that isn't finished yet
    // It stays asked while interrupts and timers do their work
    listen() {
      input = line;
      typed = null;
    },
    typed() {
      if (typed !== null) input = null;
      return typed;
    },
    // pins whose changes end a wait: "4,18"
    watch(list) {
      watched = list ? list.split(",").map(Number) : [];
    },
    edges() {
      const all = edges;
      edges = "";
      return all;
    },
    now: () => t + since,
    answer: () => answer,
    data: () => bytes,
    // It must take no arguments: on the way back in this call is made again, and MicroPython's glue has
    // written over the memory a decimal argument was in by then
    pause() {
      if (ex.asyncify_get_state() === 2) {
        ex.asyncify_stop_rewind();
        return;
      }
      if (collecting) return;
      sp = ex.emscripten_stack_get_current();
      ex.asyncify_start_unwind(data);
    },
    // false when the pin is like that already: the simulation needn't stop for it
    pin(gpio, drive, pull) {
      const state = `${drive} ${pull ?? 0}`;
      const same = pins.get(gpio) === state;
      if (!same) ops.push([since, "pin", gpio, drive, pull ?? 0]);
      pins.set(gpio, state);
      since += 1;
      return !same;
    },
    pwm(gpio, freq, duty) {
      pins.delete(gpio);
      ops.push([since, "pwm", gpio, freq, duty]);
      since += 1;
    },
    // an analog output: a share of the supply
    dac(gpio, share) {
      pins.delete(gpio);
      ops.push([since, "dac", gpio, share]);
      since += 1;
    },
    // let time pass before the next pin change, without stopping
    skip(us) {
      since += us;
    },
    text(s) {
      put(s);
      since += s.length * 87;
    },
    note(s) {
      if (noted.has(s)) return;
      noted.add(s);
      put(`${line ? "\n" : ""}Note: ${s}\n`);
    },
    ticks: (div) => Math.floor((t + since) / div) % 2 ** 30,
    seconds: () => (t + since) / 1e6,
    failed(s) {
      // the end says what went wrong
      error = s.length > 3000 ? `${s.slice(0, 1000)}\n  …\n${s.slice(s.indexOf("\n", s.length - 1000) + 1)}` : s;
    },
  });
  mp.runPython(machine);

  const mem = () => ex.memory.buffer.byteLength;
  const batch = () => {
    const b = { ops, out, mem: mem() };
    ops = [];
    out = [];
    return b;
  };
  port.onmessage = (e) => {
    const f = resume;
    resume = null;
    f?.(e.data);
  };
  onReady?.();

  const src = "_go()";
  const buf = M._malloc(16);
  const val = M._malloc(16);
  M.stringToUTF8(src, buf, 16);
  const v = () => new Int32Array(ex.memory.buffer);
  v()[data >> 2] = data + 8;
  v()[(data >> 2) + 1] = data + STACK;
  const bottom = ex.emscripten_stack_get_current();
  try {
    ex.mp_js_do_exec(buf, src.length, val);
    await steps();
  } catch (e) {
    // from outside Python, so no "except" in the program sees it: too deep a recursion, or a crash
    error = `The program was stopped: ${e instanceof RangeError ? "it calls itself too many times, one inside the other" : String(e).slice(0, 300).replace(/\.$/, "")}.`;
  }
  ex._emscripten_stack_restore(bottom);
  if (line) put("\n");
  port.postMessage({ ...batch(), end: true, error });

  async function steps() {
    while (ex.asyncify_get_state() === 1) {
      ex.asyncify_stop_unwind();
      const got = await new Promise((r) => {
        resume = r;
        port.postMessage({ ...batch(), wait: Math.max(since + Math.max(0, wait), 1), read, analog: read !== null && analog, bus, pixels, dht, wire, input, watch: watched });
        bus = null;
        pixels = null;
        dht = null;
        wire = null;
      });
      t = got.t;
      since = 0;
      answer = got.v;
      bytes = got.data ?? "";
      typed = got.line ?? typed;
      for (const e of got.edges ?? []) edges += `${e.join(",")};`;
      ex._emscripten_stack_restore(sp);
      // Everything the program holds is in memory while it is paused, so now it can lose what it doesn't.
      // A "__del__" that wants to pause can't: it would write over the pause it is in.
      collecting = true;
      ex.mp_js_collect_paused(data + 8, v()[data >> 2], sp);
      collecting = false;
      ex.asyncify_start_rewind(data);
      ex.mp_js_do_exec(buf, src.length, val);
    }
  }
}

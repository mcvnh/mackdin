import { useEffect, useMemo, useRef, useState, type ReactEventHandler, type RefObject } from "react";
import { Canvas } from "../editor/Canvas";
import { CircuitPreview } from "../editor/CircuitPreview";
import { BottomPanel } from "../results/Results";
import { DEFAULT_FLOW, useStore } from "../store/store";
import { initSimulation, runMain } from "../sim/runner";
import { EXAMPLES, type Example } from "../io/examples";
import { EXAMPLE_GROUPS, EXAMPLE_INFO } from "../io/exampleInfo";
import { loadAutosave } from "../io/persist";
import { applyTheme, LABEL, NEXT, onSystemThemeChange, type ThemePref } from "./theme";
import { fitWithLabels } from "./shortcuts";
import { Icon, type IconName } from "./Icon";

const REPO_URL = "https://github.com/mcvnh/mackdin";
const EDITOR_URL = "/app";
const HELP_URL = "/help/";
const BLOG_URL = "/blog/";
/** Opens the editor with this example on a new board; the board that was open stays one undo away. */
export const exampleUrl = (id: string) => `${EDITOR_URL}?example=${encodeURIComponent(id)}`;
/** The landing demo's store marker: read-only like a share link, nothing saved. */
const DEMO = "landing";

/** The live demo's tabs: circuits that answer at once when you poke them. The rest run from the gallery. */
const DEMOS: { id: string; label: string; hint: string }[] = [
  { id: "led-switch", label: "LED and switch", hint: "Double-click the switch to turn the LED on and off." },
  { id: "lamps-fuse", label: "Blow a fuse", hint: "Double-click the switch to add a third lamp. Too much current, and the fuse blows." },
  { id: "button-relay", label: "Relay", hint: "Press and hold the push button: the relay pulls in and the other lamp lights." },
];

const byId = (id: string) => EXAMPLES.find((e) => e.id === id);
const analysisOf = (ex: Example) => ex.build().analysis.kind;

/** What the simulator does, set out like a part's datasheet. */
const SPECS: { name: string; value: string; note: string }[] = [
  { name: "Engine", value: "ngspice, on your own machine", note: "Compiled to WebAssembly, so results match a desktop simulator with nothing to install." },
  { name: "Live view", value: "Updates as you edit", note: "Voltages, glowing LEDs and lamps, spinning motors, and dots of current. Conventional or electron flow." },
  { name: "Analyses", value: "Operating point, DC sweep, AC, transient", note: "Sweep any part's value, or edit the netlist for anything else ngspice can do." },
  { name: "Parts", value: "Over 100, with vendor models", note: "Transistors, op-amps, a 555, an ESP32, regulators, logic, relays, breakers and RCDs. Import a SPICE model or make your own." },
  { name: "Assistant", value: "Describe a circuit and it builds, runs and checks it", note: "Bring your own key: Claude, OpenAI, Gemini, Ollama and more." },
  { name: "Saving", value: "Your browser, an account or Google Drive", note: "No account needed. Circuits stay in your browser unless you choose otherwise." },
  { name: "Building", value: "Breadboard, perfboard or PCB", note: "Automatic layouts to plug or solder together, a wire cutting list and a checklist, or a KiCad netlist and parts list." },
  { name: "Sharing", value: "A link anyone can open", note: "Or embed a working circuit in your own page. Making a link takes a free account; opening one does not." },
];

/** Where to start in the help center (built from docs/guide by scripts/help-site.ts). */
const GUIDES: { href: string; title: string; text: string }[] = [
  { href: "/help/getting-started", title: "Getting started", text: "Blow a fuse in two minutes, then build, measure and save a filter in ten." },
  { href: "/help/interface", title: "The editor window", text: "Every panel, button and icon, with numbered pictures." },
  { href: "/help/workflows", title: "Common workflows", text: "An LED resistor, supply ripple, part tolerances, a PCB." },
  { href: "/help/breadboard", title: "Breadboard layout", text: "From schematic to jumper wires, and which holes are joined." },
  { href: "/help/perfboard", title: "Perfboard layout", text: "Place, route, print at real size, and solder." },
  { href: "/help/simulation", title: "Simulating a circuit", text: "Live mode, the analyses, and which one answers your question." },
  { href: "/help/troubleshooting", title: "Troubleshooting", text: "What each message means and how to fix it." },
  { href: "/help/faq", title: "Questions and answers", text: "Accounts, limits, browsers, and where your circuits are kept." },
];

/** The page's sections, in the top bar and in the phone menu. */
const SECTIONS: { href: string; label: string }[] = [
  { href: "#program", label: "ESP32" },
  { href: "#videos", label: "Videos" },
  { href: "#build", label: "Boards" },
  { href: "#features", label: "Features" },
  { href: "#examples", label: "Examples" },
  { href: HELP_URL, label: "Help" },
  { href: BLOG_URL, label: "Blog" },
  { href: REPO_URL, label: "GitHub" },
];

/** Examples shown before "Show all". */
const GALLERY_FIRST = 8;

/** On a touch screen the hints say what a finger does. */
const TOUCH = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const forPointer = (hint: string) => (TOUCH ? hint.replace(/double-click/g, "double-tap").replace(/Double-click/g, "Double-tap") : hint);

/** Short recordings of the editor (made by scripts/demo-house.mjs and scripts/demo-wipers.mjs). */
interface Video {
  id: string;
  src: string;
  poster: string;
  title: string;
  text: string;
}
const VIDEOS: Video[] = [
  {
    id: "house-wiring",
    src: "/videos/house-wiring.mp4",
    poster: "/videos/house-wiring.jpg",
    title: "Wire a house",
    text: "A supply, an RCD and one breaker per room, with a note on each room. Go live and the lights glow; plug in the kettle, microwave and toaster and the kitchen breaker trips.",
  },
  {
    id: "wipers",
    src: "/videos/wipers.mp4",
    poster: "/videos/wipers.jpg",
    title: "Run a car's windscreen wipers",
    text: "A stalk, a relay, a 555 interval timer and a washer. An 8-second transient presses the wash button, then plays back on the schematic: the blades sweep and park.",
  },
];

/**
 * The narrated tour at the top of the page: the 60-second feature video, made smaller for the web with
 * ffmpeg -i <video> -vf scale=1280:-2 -c:v libx264 -preset veryslow -crf 27 -c:a aac -b:a 112k -movflags +faststart
 */
const TOUR_VIDEO = { src: "/videos/mackdin.mp4", poster: "/videos/mackdin.jpg" };
/** The board layouts (scripts/demo-boards.mjs). index.html describes this recording to search engines. */
/** Made by scripts/demo-esp32.mjs. */
const ESP32_VIDEO = { src: "/videos/esp32.mp4", poster: "/videos/esp32.jpg" };
const PROGRAMS: { name: string; text: string }[] = [
  { name: "Your code meets a real circuit", text: "Press a button on the schematic and the program reads it. Set a pin and the LED, the MOSFET and the motor behind it follow, simulated by ngspice." },
  { name: "Sensors, servos, displays and LED strips", text: "Read humidity or distance, turn a servo, light a NeoPixel strip, or show a temperature on an OLED display. Mistakes come back with the line they are on." },
  { name: "Then plug in the real one", text: "The same MicroPython runs on an ESP32 DevKitC. MackDin warns about what would damage it, and lays the circuit out on a breadboard." },
];
const BOARDS_VIDEO = { src: "/videos/boards.mp4", poster: "/videos/boards.jpg" };
const BOARDS: { name: string; text: string; href: string; link: string }[] = [
  {
    name: "Breadboard",
    text: "No soldering. Parts go where the strips already connect them, and MackDin works out the jumper wires that are left, on a 400 or 830 point board.",
    href: "/help/breadboard",
    link: "How to lay out a breadboard",
  },
  {
    name: "Perfboard",
    text: "Solder it for good. MackDin routes the traces and jumpers, and prints both sides at real size, so you can lay your parts on the paper first.",
    href: "/help/perfboard",
    link: "How to lay out a perfboard",
  },
];

const THEME_ICON: Record<ThemePref, IconName> = { light: "sun", dark: "moon", system: "monitor" };

/** The landing page's boot: the simulator and the theme, nothing else (no account, no autosave). */
let booted = false;
function bootLanding() {
  if (booted) return;
  booted = true;
  const st = useStore.getState();
  // the demo shows the default current flow, whatever this browser chose in the editor (nothing is saved)
  useStore.setState({ theme: applyTheme(st.themePref), bottomOpen: false, bottomH: 256, flow: DEFAULT_FLOW });
  onSystemThemeChange(() => {
    if (useStore.getState().themePref === "system") useStore.setState({ theme: applyTheme("system", true) });
  });
  // the engine is large: start fetching it once the page has painted
  const start = () => initSimulation();
  if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 1500 });
  else setTimeout(start, 300);
}

function Brand() {
  return (
    <a className="lp-brand" href="/" aria-label="MackDin home">
      <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden>
        <rect width="32" height="32" rx="7" fill="var(--accent)" />
        <path d="M4 16h6l2-6 4 12 4-12 2 6h6" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <span>MackDin</span>
    </a>
  );
}

function Nav() {
  const themePref = useStore((s) => s.themePref);
  const setTheme = useStore((s) => s.setTheme);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenu(false);
      menuButton.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);
  return (
    <nav className="lp-nav" aria-label="Site">
      <Brand />
      <div id="lp-menu" className={`lp-nav-links${menu ? " open" : ""}`}>
        {SECTIONS.map((l) => (
          <a key={l.href} href={l.href} onClick={() => setMenu(false)} {...(l.href === REPO_URL ? { target: "_blank", rel: "noreferrer" } : {})}>
            {l.label}
          </a>
        ))}
      </div>
      <button className="tbtn icon" title={`Theme: ${LABEL[themePref]}`} aria-label={`Theme: ${LABEL[themePref]}. Switch to ${LABEL[NEXT[themePref]]}`} onClick={() => setTheme(NEXT[themePref])}>
        <Icon name={THEME_ICON[themePref]} />
      </button>
      <button ref={menuButton} className="tbtn icon lp-menu-btn" aria-label="Menu" aria-expanded={menu} aria-controls="lp-menu" onClick={() => setMenu((m) => !m)}>
        <Icon name={menu ? "close" : "menu"} />
      </button>
      <a className="btn primary" href={EDITOR_URL}>
        <span>
          Open <span className="lp-wide">the </span>editor
        </span>
      </a>
    </nav>
  );
}

export function Landing() {
  useEffect(bootLanding, []);
  // someone who has been here before goes back to their own board
  const last = useMemo(() => loadAutosave(), []);
  const lastTitle = last && last.circuit.parts.length ? last.circuit.title || "your circuit" : null;
  const [demo, setDemo] = useState(DEMOS[0].id);
  const demoRef = useRef<HTMLElement>(null);

  const tryHere = (id: string) => {
    setDemo(id);
    // the page's own scroll-behavior decides whether this glides (not with reduced motion)
    demoRef.current?.focus({ preventScroll: true });
    demoRef.current?.scrollIntoView({ block: "start" });
  };

  return (
    <div className="landing">
      <Nav />
      <main>
        <div className="lp-hero">
          <header className="lp-intro">
            <h1>
              Build a circuit. <span>Watch it come alive.</span>
            </h1>
            <p className="lp-lead">A schematic editor with a real SPICE engine, in your browser. Free, with no install and no account.</p>
            <div className="lp-cta">
              {/* the editor reopens the last board, so a returning visitor is offered that by name */}
              <a className="btn primary lp-big" href={EDITOR_URL}>
                {lastTitle ? <span className="lp-clip">Continue “{lastTitle}”</span> : "Start building"}
              </a>
              <a className="btn lp-big" href="#examples">
                Browse examples
              </a>
            </div>
          </header>
          <Tour />
        </div>

        <section id="demo" className="lp-section lp-band lp-demo-wrap" ref={demoRef} tabIndex={-1} aria-label="Live demo">
          <div className="lp-head">
            <h2>Try it right here</h2>
            <p>A live circuit, simulated in this page. Pick one here, or any example from the gallery below.</p>
          </div>
          <Demo id={demo} onPick={setDemo} />
          <p className="lp-demo-foot">
            <span className="lp-flow-key" aria-hidden /> The moving dots are current, flowing from + to −.
          </p>
        </section>

        <section id="program" className="lp-section">
          <div className="lp-head">
            <h2>Program an ESP32, no board needed</h2>
            <p>Put the board in your circuit, write MicroPython and press Run code. The program and the circuit run together, in your browser.</p>
          </div>
          <div className="lp-build">
            <Recording {...ESP32_VIDEO} label="An ESP32 reads a button, shows a temperature on a display and drives a motor: a 15-second recording of the editor" />
            <div>
              {PROGRAMS.map((b) => (
                <div key={b.name} className="lp-board">
                  <h3>{b.name}</h3>
                  <p>{b.text}</p>
                </div>
              ))}
              <p className="lp-board-more">
                Wi-Fi, Bluetooth and Arduino C++ aren't simulated.{" "}
                <a className="lp-link" href="/help/code">
                  What works, and how to start
                </a>
              </p>
              <a className="btn primary" href={exampleUrl("esp32-button")}>
                Try it with a button and an LED
              </a>
            </div>
          </div>
        </section>

        <section id="videos" className="lp-section lp-band">
          <div className="lp-head">
            <h2>From an empty sheet to a working circuit</h2>
            <p>Two ten-second recordings of the editor: drawn from scratch, then simulated.</p>
          </div>
          <Videos />
        </section>

        <section id="build" className="lp-section">
          <div className="lp-head">
            <h2>From schematic to breadboard or perfboard</h2>
            <p>When the circuit works on screen, build it. MackDin arranges the parts, routes the rest, and checks every connection against your schematic.</p>
          </div>
          <div className="lp-build">
            <Recording {...BOARDS_VIDEO} label="From schematic to perfboard and breadboard: a 15-second recording of the editor" />
            <div>
              {BOARDS.map((b) => (
                <div key={b.name} className="lp-board">
                  <h3>{b.name}</h3>
                  <p>{b.text}</p>
                  <a className="lp-link" href={b.href}>
                    {b.link}
                  </a>
                </div>
              ))}
              <p className="lp-board-more">Both come with coloured wires, a cutting list, a step-by-step checklist, and warnings for parts and wires that would get too hot. Check your wiring before you power it, and keep mains voltage off these boards.</p>
              <a className="btn primary" href={exampleUrl("555-blinker")}>
                Try it with the 555 blinker
              </a>
            </div>
          </div>
        </section>

        <section id="features" className="lp-section lp-split lp-band">
          <div className="lp-head">
            <h2>Everything a bench has, in a tab</h2>
            <p>For students learning Ohm's law, hobbyists checking a build before soldering, and engineers sketching an idea.</p>
          </div>
          <dl className="lp-specs">
            {SPECS.map((f) => (
              <div key={f.name} className="lp-spec">
                <dt>{f.name}</dt>
                <dd>
                  <strong>{f.value}</strong>
                  <span>{f.note}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="examples" className="lp-section">
          <div className="lp-head">
            <h2>{EXAMPLES.length} working examples to start from</h2>
            <p>From a first RC filter to a car's windscreen wipers. Run one in the demo above, or open it in the editor to change it.</p>
          </div>
          <Gallery onTry={tryHere} />
        </section>

        <section id="help" className="lp-section lp-split lp-band">
          <div className="lp-head">
            <h2>Learn it step by step</h2>
            <p>No SPICE knowledge needed.</p>
            <a className="btn" href={HELP_URL}>
              Browse all help articles
            </a>
          </div>
          <ul className="lp-guides">
            {GUIDES.map((g) => (
              <li key={g.href}>
                <a href={g.href}>
                  <strong>{g.title}</strong>
                  <span>{g.text}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <Finale />
      </main>

      <footer className="lp-footer">
        <Brand />
        <span className="muted">MIT licensed · simulation by ngspice · built with help from Claude</span>
        <span className="lp-footer-links">
          <a href={HELP_URL}>Help</a>
          <a href={BLOG_URL}>Blog</a>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
        </span>
      </footer>
    </div>
  );
}

/** The live demo: the editor's own canvas and results, on a read-only circuit that can be operated. */
function Demo({ id, onPick }: { id: string; onPick: (id: string) => void }) {
  const engineReady = useStore((s) => s.engineReady);
  const status = useStore((s) => s.status);
  const bottomOpen = useStore((s) => s.bottomOpen);
  const bottomH = useStore((s) => s.bottomH);
  const toast = useStore((s) => s.toast);
  const ex = byId(id) ?? EXAMPLES[0];
  const tab = DEMOS.find((d) => d.id === id);
  const kind = useMemo(() => analysisOf(ex), [ex]);
  // anything but an operating point ends in a plot
  const plotted = kind !== "op";
  // most of an example's own suggestions are edits, which this read-only demo can't make
  const operate = EXAMPLE_INFO[id]?.tryIt.find((t) => /^(Double-click|Press and hold) /.test(t));
  const hint = forPointer(
    tab?.hint ?? (kind === "tran" ? "Press Play on schematic to watch the run on the circuit." : plotted ? "Drag across the plot to zoom in." : (operate ?? "Open it in the editor to change its parts.")),
  );

  // load the circuit (and again for Reset)
  const [gen, setGen] = useState(0);
  useEffect(() => {
    useStore.getState().loadCircuit(ex.build(), { viewing: DEMO });
    useStore.setState({ traces: {}, bottomOpen: plotted, bottomTab: "plot" });
    requestAnimationFrame(fitWithLabels);
  }, [ex, plotted, gen]);

  // an example with a plot shows it as soon as the engine can run it
  useEffect(() => {
    if (engineReady && plotted) void runMain();
  }, [engineReady, plotted, ex, gen]);

  useEffect(() => {
    const refit = () => fitWithLabels();
    window.addEventListener("resize", refit);
    return () => window.removeEventListener("resize", refit);
  }, []);

  const tabs = tab ? DEMOS : [...DEMOS, { id: ex.id, label: ex.title, hint }];
  const tabList = useRef<HTMLDivElement>(null);
  // the tab in use is always in sight when the row is wider than the screen
  useEffect(() => {
    const row = tabList.current;
    const on = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row && on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [id]);
  const onTabKey = (e: React.KeyboardEvent) => {
    const at = tabs.findIndex((t) => t.id === id);
    const to = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onPick(tabs[to].id);
    tabList.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  return (
    <div className={`lp-demo-frame${plotted ? " with-results" : ""}${bottomOpen ? "" : " bottom-collapsed"}`} style={{ ["--bottom-h" as string]: `${Math.min(bottomH, 260)}px` }}>
      <div className="lp-demo-tabs" role="tablist" aria-label="Demo circuits" ref={tabList} onKeyDown={onTabKey}>
        {tabs.map((d) => (
          <button key={d.id} id={`lp-tab-${d.id}`} role="tab" aria-selected={d.id === id} aria-controls="lp-demo-panel" tabIndex={d.id === id ? 0 : -1} className="lp-tab" onClick={() => onPick(d.id)}>
            {d.label}
          </button>
        ))}
      </div>
      <div className="stage" id="lp-demo-panel" role="tabpanel" aria-labelledby={`lp-tab-${id}`}>
        <Canvas pageScroll />
      </div>
      {plotted && <BottomPanel />}
      <div className="lp-demo-bar">
        <span className="lp-hint">{hint}</span>
        <span className={`lp-engine${engineReady ? " ready" : ""}`} role="status">
          {engineReady ? "Simulator ready" : status === "error" ? "Simulator failed to load" : "Loading simulator…"}
        </span>
        <button className="tbtn" title="Put the circuit back as it was" onClick={() => setGen((g) => g + 1)}>
          Reset
        </button>
        <a className="tbtn" href={exampleUrl(ex.id)}>
          Open in editor
        </a>
      </div>
      {toast && (
        <div className="toast lp-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

/** The closing section: a circuit draws itself on the sheet, its switch closes, and the LED lights. */
function Finale() {
  const ref = useRef<HTMLElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) return setDrawn(true);
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        setDrawn(true);
        io.disconnect();
      },
      { threshold: 0.45 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <section ref={ref} className={`lp-final${drawn ? " drawn" : ""}`}>
      <div className="lp-final-text">
        <h2>Now draw one of your own</h2>
        <p>Drag parts in, then drag from pin to pin. Wires route themselves, and the circuit runs as you draw.</p>
        <a className="btn lp-big" href={EDITOR_URL}>
          Open the editor
        </a>
      </div>
      <svg className="lp-sketch" viewBox="0 0 460 270" aria-hidden>
        <defs>
          <radialGradient id="lp-glow">
            <stop offset="0" stopColor="#fbbf24" stopOpacity="0.85" />
            <stop offset="1" stopColor="#fbbf24" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle className="lp-sk-glow" cx="390" cy="135" r="72" fill="url(#lp-glow)" />
        {/* in drawing order; each path's --i is its turn */}
        {[
          "M36 122H84 M46 142H74",
          "M60 122V50H130",
          "M130 50l7-14 14 28 14-28 14 28 14-28 14 28 7-14H262",
          "M314 50H390V114",
          "M368 114H412L390 152Z M368 152H412",
          "M390 152V226H60V142",
          "M420 122L440 108M431 108H440V117 M424 142L444 128M435 128H444V137",
        ].map((d, i) => (
          <path key={d} className="lp-sk-line" style={{ ["--i" as string]: i }} pathLength={1} d={d} />
        ))}
        <path className="lp-sk-flow" d="M60 122V50H130l7-14 14 28 14-28 14 28 14-28 14 28 7-14H390V226H60V142" />
        <path className="lp-sk-arm" d="M262 50H314" />
        <circle className="lp-sk-pin" cx="262" cy="50" r="5" />
        <circle className="lp-sk-pin" cx="314" cy="50" r="5" />
      </svg>
    </section>
  );
}

/** The feature video: it plays silently by itself, and from the start with its narration when asked. */
function Tour() {
  const ref = useRef<HTMLVideoElement>(null);
  const [sound, setSound] = useState(false);
  const listen = () => {
    const v = ref.current;
    if (!v) return;
    v.muted = false;
    v.loop = false;
    v.currentTime = 0;
    void v.play().catch(() => {});
  };
  return (
    <div className="lp-tour">
      <Recording ref={ref} {...TOUR_VIDEO} onVolumeChange={(e) => setSound(!e.currentTarget.muted)} label="MackDin in 60 seconds: a narrated tour of the editor, from a first circuit to an ESP32 program and a finished board" />
      <button className="btn" onClick={listen}>
        {sound ? "Play from the start" : "Watch with sound (1 min)"}
      </button>
    </div>
  );
}

/** A recording, playing (muted, looping) while it is on screen, unless the visitor prefers reduced motion. */
function Recording({ src, poster, label, ref: given, onVolumeChange }: { src: string; poster: string; label: string; ref?: RefObject<HTMLVideoElement | null>; onVolumeChange?: ReactEventHandler<HTMLVideoElement> }) {
  const own = useRef<HTMLVideoElement>(null);
  const ref = given ?? own;
  useEffect(() => {
    const v = ref.current;
    if (!v || !("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // one that the visitor paused, or heard to its end, doesn't start again by itself
    let started = false;
    let resume = true;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) {
          if (started) resume = !v.paused;
          v.pause();
        } else if (resume) {
          started = true;
          void v.play().catch(() => {});
        }
      },
      { threshold: 0.5 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, []);
  return <video ref={ref} src={src} poster={poster} width={1920} height={1080} muted loop playsInline controls preload="none" aria-label={label} onVolumeChange={onVolumeChange} />;
}

function Videos() {
  return (
    <div className="lp-videos">
      {VIDEOS.map((v) => (
        <article key={v.id} className="lp-video">
          <Recording src={v.src} poster={v.poster} label={`${v.title}: a 10-second recording of the editor`} />
          <div className="lp-video-body">
            <h3>{v.title}</h3>
            <p>{v.text}</p>
            <a className="lp-link" href={exampleUrl(v.id)}>
              Open this circuit in the editor
            </a>
          </div>
        </article>
      ))}
    </div>
  );
}

function Gallery({ onTry }: { onTry: (id: string) => void }) {
  const [group, setGroup] = useState<string>("All");
  const [all, setAll] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  // the drawings are built once; they don't change
  const items = useMemo(() => EXAMPLES.map((ex) => ({ ex, circuit: ex.build(), group: EXAMPLE_INFO[ex.id]?.group ?? "Basics" })), []);
  const groups = ["All", ...EXAMPLE_GROUPS.filter((g) => items.some((i) => i.group === g))];
  const matching = group === "All" ? items : items.filter((i) => i.group === group);
  const shown = all ? matching : matching.slice(0, GALLERY_FIRST);
  const showAll = () => {
    setAll(true);
    // the button goes away: keyboard focus moves on to the first example it revealed
    requestAnimationFrame(() => grid.current?.querySelectorAll<HTMLElement>(".lp-card-preview")[GALLERY_FIRST]?.focus({ preventScroll: true }));
  };
  return (
    <>
      <div className="lp-chips" role="group" aria-label="Example groups">
        {groups.map((g) => (
          <button key={g} aria-pressed={g === group} className={`lp-chip${g === group ? " active" : ""}`} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      <div className="lp-gallery" ref={grid}>
        {shown.map(({ ex, circuit }) => (
          <article key={ex.id} className="lp-card">
            <button className="lp-card-preview" onClick={() => onTry(ex.id)} aria-label={`Try ${ex.title} in the demo`}>
              <CircuitPreview circuit={circuit} />
            </button>
            <div className="lp-card-body">
              <h3>{ex.title}</h3>
              <p>{ex.blurb}</p>
              <div className="lp-card-actions">
                <button className="lp-link" onClick={() => onTry(ex.id)} aria-label={`Run ${ex.title} in the demo`}>
                  Run in demo
                </button>
                <a className="lp-link" href={exampleUrl(ex.id)} aria-label={`Open in editor: ${ex.title}`}>
                  Open in editor
                </a>
              </div>
            </div>
          </article>
        ))}
      </div>
      {shown.length < matching.length && (
        <button className="btn lp-big lp-all" onClick={showAll}>
          Show all {matching.length} examples
        </button>
      )}
    </>
  );
}

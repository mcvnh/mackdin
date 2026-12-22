import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "../editor/Canvas";
import { CircuitPreview } from "../editor/CircuitPreview";
import { BottomPanel } from "../results/Results";
import { DEFAULT_FLOW, useStore } from "../store/store";
import { initSimulation, runMain } from "../sim/runner";
import { EXAMPLES, type Example } from "../io/examples";
import { EXAMPLE_GROUPS, EXAMPLE_INFO } from "../io/exampleInfo";
import { loadAutosave } from "../io/persist";
import { applyTheme, LABEL, NEXT, onSystemThemeChange, type ThemePref } from "./theme";
import { fitView } from "./shortcuts";
import { Icon, type IconName } from "./Icon";

const REPO_URL = "https://github.com/mcvnh/open-circuits";
const EDITOR_URL = "/app";
const HELP_URL = "/help/";
/** Opens the editor with this example on a new board; the board that was open stays one undo away. */
export const exampleUrl = (id: string) => `${EDITOR_URL}?example=${encodeURIComponent(id)}`;
/** The landing demo's store marker: read-only like a share link, nothing saved. */
const DEMO = "landing";

/** The live demo's tabs: circuits that do something when you poke them. */
const DEMOS: { id: string; label: string; hint: string }[] = [
  { id: "led-switch", label: "LED and switch", hint: "Double-click the switch to turn the LED on and off." },
  { id: "lamps-fuse", label: "Blow a fuse", hint: "Double-click the switch to add a third lamp. Too much current, and the fuse blows." },
  { id: "button-relay", label: "Relay", hint: "Press and hold the push button: the relay pulls in and the other lamp lights." },
  { id: "555-blinker", label: "555 blinker", hint: "A 2-second transient run. Press Play on schematic in the results to watch the LED blink." },
  { id: "rc-lowpass", label: "RC filter", hint: "A 1 kHz sine through a 159 Hz low-pass filter. Drag on the plot to zoom in." },
];

const byId = (id: string) => EXAMPLES.find((e) => e.id === id);
const isTran = (ex: Example) => ex.build().analysis.kind === "tran";

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: "run", title: "A real SPICE engine", text: "ngspice, compiled to WebAssembly, runs on your own machine. The results are the ones a desktop simulator gives, with nothing to install." },
  { icon: "sparkle", title: "Live as you edit", text: "Voltages, glowing LEDs and lamps, spinning motors and dots of current flowing from + to − update as you change the circuit. Prefer electron flow? One click." },
  { icon: "sliders", title: "Every analysis you need", text: "Operating point, DC sweep, AC (Bode) and transient runs, sweeps of any part's value, and a netlist editor for anything ngspice can do." },
  { icon: "parts", title: "Real parts", text: "About 70 parts: vendor models of transistors, op-amps and diodes, a 555, regulators, logic, relays, breakers and RCDs. Import a SPICE model or make your own components." },
  { icon: "idea", title: "An AI assistant", text: "Describe a circuit and the assistant builds it, runs it and checks the result. Bring your own key: Claude, OpenAI, Gemini, Ollama and more." },
  { icon: "share", title: "Save, share, embed", text: "Keep circuits in your browser, your account or Google Drive. Share a link anyone can open, or embed a working circuit in your own page." },
];

const STEPS = [
  { title: "Draw", text: "Drag parts in and drag from pin to pin. Wires route themselves." },
  { title: "Simulate", text: "It runs as you draw. Press Run for a transient, AC or sweep." },
  { title: "Understand", text: "Read the plots, or play the run back on the schematic." },
];

/** Where to start in the help center (built from docs/guide by scripts/help-site.ts). */
const GUIDES: { icon: IconName; href: string; title: string; text: string }[] = [
  { icon: "run", href: "/help/getting-started", title: "Getting started", text: "Blow a fuse in two minutes, then build, measure and save a filter in ten." },
  { icon: "parts", href: "/help/interface", title: "The editor window", text: "Every panel, button and icon, with numbered pictures." },
  { icon: "sliders", href: "/help/workflows", title: "Common workflows", text: "Real tasks, step by step: an LED resistor, supply ripple, part tolerances, a PCB." },
  { icon: "sparkle", href: "/help/simulation", title: "Simulating a circuit", text: "Live mode, the four analyses, and which one answers your question." },
  { icon: "help", href: "/help/troubleshooting", title: "Troubleshooting", text: "What each message means and how to fix it." },
  { icon: "idea", href: "/help/faq", title: "Questions and answers", text: "Accounts, limits, browsers, and where your circuits are kept." },
];

/** Short recordings of the editor (made by scripts/demo-house.mjs and scripts/demo-wipers.mjs). */
const VIDEOS: { id: string; src: string; poster: string; title: string; text: string }[] = [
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

const THEME_ICON: Record<ThemePref, IconName> = { light: "sun", dark: "moon", system: "monitor" };

/** The landing page's boot: the simulator and the theme, nothing else (no account, no autosave). */
let booted = false;
function bootLanding() {
  if (booted) return;
  booted = true;
  const st = useStore.getState();
  // the demo shows the default current flow, whatever this browser chose in the editor (nothing is saved)
  useStore.setState({ theme: applyTheme(st.themePref), bottomOpen: false, bottomH: 220, flow: DEFAULT_FLOW });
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

export function Landing() {
  useEffect(bootLanding, []);
  const themePref = useStore((s) => s.themePref);
  const setTheme = useStore((s) => s.setTheme);
  // someone who has been here before goes back to their own board
  const last = useMemo(() => loadAutosave(), []);
  const lastTitle = last && last.circuit.parts.length ? last.circuit.title || "your circuit" : null;
  const [demo, setDemo] = useState(DEMOS[0].id);
  const demoRef = useRef<HTMLElement>(null);

  const tryHere = (id: string) => {
    setDemo(id);
    demoRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="landing">
      <nav className="lp-nav">
        <Brand />
        <div className="lp-nav-links">
          <a href="#demo">Demo</a>
          <a href="#videos">Videos</a>
          <a href="#features">Features</a>
          <a href="#examples">Examples</a>
          <a href={HELP_URL}>Help</a>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
        <button className="tbtn icon" title={`Theme: ${LABEL[themePref]}`} aria-label={`Theme: ${LABEL[themePref]}. Switch to ${LABEL[NEXT[themePref]]}`} onClick={() => setTheme(NEXT[themePref])}>
          <Icon name={THEME_ICON[themePref]} />
        </button>
        <a className="btn primary" href={EDITOR_URL}>
          Open the editor
        </a>
      </nav>

      <header className="lp-hero">
        <p className="lp-eyebrow">Free · open source · runs in your browser</p>
        <h1>
          Build a circuit.
          <br />
          <span>Watch it come alive.</span>
        </h1>
        <p className="lp-lead">
          MackDin is a schematic editor with a real SPICE engine. Draw a circuit, flip a switch, and see current flow, LEDs glow and waveforms appear, all without an install or an
          account.
        </p>
        <div className="lp-cta">
          <a className="btn primary lp-big" href={EDITOR_URL}>
            Start building
          </a>
          {lastTitle ? (
            <a className="btn lp-big" href={EDITOR_URL}>
              Continue “{lastTitle}”
            </a>
          ) : (
            <a className="btn lp-big" href="#demo">
              Try it below ↓
            </a>
          )}
        </div>
      </header>

      <section id="demo" className="lp-demo-wrap" ref={demoRef} aria-label="Live demo">
        <Demo id={demo} onPick={setDemo} />
      </section>

      <section className="lp-steps" aria-label="How it works">
        {STEPS.map((s, i) => (
          <div key={s.title} className="lp-step">
            <span className="lp-step-n">{i + 1}</span>
            <div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          </div>
        ))}
      </section>

      <section id="videos" className="lp-section">
        <h2>See it in action</h2>
        <p className="lp-sub">Ten seconds each, recorded in the editor: a circuit drawn from scratch, a note on each part of it, then a real simulation.</p>
        <Videos />
      </section>

      <section id="features" className="lp-section">
        <h2>Everything a bench has, in a tab</h2>
        <p className="lp-sub">For students learning Ohm's law, hobbyists checking a build before soldering, and engineers sketching an idea.</p>
        <div className="lp-features">
          {FEATURES.map((f) => (
            <article key={f.title} className="lp-feature">
              <span className="lp-feature-icon">
                <Icon name={f.icon} size={20} />
              </span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="examples" className="lp-section">
        <h2>{EXAMPLES.length} working examples to start from</h2>
        <p className="lp-sub">From a first RC filter to a car's windscreen wipers and a house's wiring. Try any of them here, or open it in the editor to change it.</p>
        <Gallery onTry={tryHere} />
      </section>

      <section id="help" className="lp-section">
        <h2>Learn it step by step</h2>
        <p className="lp-sub">A tutorial, a guide to every feature, and answers when something doesn't work. No SPICE knowledge needed.</p>
        <div className="lp-features">
          {GUIDES.map((g) => (
            <a key={g.href} className="lp-feature lp-guide" href={g.href}>
              <span className="lp-feature-icon">
                <Icon name={g.icon} size={20} />
              </span>
              <h3>{g.title}</h3>
              <p>{g.text}</p>
            </a>
          ))}
        </div>
        <p className="lp-more">
          <a className="btn" href={HELP_URL}>
            Browse all help articles
          </a>
        </p>
      </section>

      <section className="lp-final">
        <h2>Your next circuit is one click away</h2>
        <p>No sign-up. Your circuits stay in your browser unless you choose to save them to an account.</p>
        <a className="btn primary lp-big" href={EDITOR_URL}>
          Open the editor
        </a>
      </section>

      <footer className="lp-footer">
        <Brand />
        <span className="muted">MIT licensed · simulation by ngspice · built with help from Claude</span>
        <span className="lp-footer-links">
          <a href={HELP_URL}>Help</a>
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
  const hint = tab?.hint ?? EXAMPLE_INFO[id]?.tryIt[0] ?? ex.blurb;
  const tran = useMemo(() => isTran(ex), [ex]);

  // load the circuit (and again for Reset)
  const [gen, setGen] = useState(0);
  useEffect(() => {
    useStore.getState().loadCircuit(ex.build(), { viewing: DEMO });
    useStore.setState({ traces: {}, bottomOpen: tran, bottomTab: "plot" });
    requestAnimationFrame(fitView);
  }, [ex, tran, gen]);

  // a transient example shows its plot as soon as the engine can run it
  useEffect(() => {
    if (engineReady && tran) void runMain();
  }, [engineReady, tran, ex, gen]);

  useEffect(() => {
    const refit = () => fitView();
    window.addEventListener("resize", refit);
    return () => window.removeEventListener("resize", refit);
  }, []);

  return (
    <div className="lp-demo">
      <div className="lp-demo-tabs" role="tablist" aria-label="Demo circuits">
        {DEMOS.map((d) => (
          <button key={d.id} role="tab" aria-selected={d.id === id} className={`lp-tab${d.id === id ? " active" : ""}`} onClick={() => onPick(d.id)}>
            {d.label}
          </button>
        ))}
        {!tab && (
          <button role="tab" aria-selected className="lp-tab active">
            {ex.title}
          </button>
        )}
      </div>
      <div className={`lp-demo-frame${bottomOpen ? "" : " bottom-collapsed"}`} style={{ ["--bottom-h" as string]: `${Math.min(bottomH, 260)}px` }}>
        <div className="lp-demo-bar">
          <span className="lp-hint">
            <Icon name="help" size={15} /> {hint}
          </span>
          <span className={`lp-engine${engineReady ? " ready" : ""}`}>{engineReady ? "Simulator ready" : status === "error" ? "Simulator failed to load" : "Loading simulator…"}</span>
          <button className="tbtn icon" title="Fit to view" aria-label="Fit to view" onClick={fitView}>
            <Icon name="fit" />
          </button>
          <button className="tbtn labeled" title="Put the circuit back as it was" onClick={() => setGen((g) => g + 1)}>
            Reset
          </button>
          <a className="tbtn labeled" href={exampleUrl(ex.id)}>
            Open in editor ↗
          </a>
          <button className="btn primary" disabled={!engineReady} onClick={() => runMain()}>
            <Icon name="run" size={14} filled />
            Run
          </button>
        </div>
        <main className="stage">
          <Canvas pageScroll />
        </main>
        <BottomPanel />
        {toast && (
          <div className="toast lp-toast" role="status">
            {toast}
          </div>
        )}
      </div>
      <p className="lp-demo-foot muted">
        <span className="lp-flow-key" aria-hidden /> Moving dots show conventional current, from + to −. This is the real editor, read-only: drag to pan, Ctrl/⌘ + scroll to zoom, click
        a part to see its values.
      </p>
    </div>
  );
}

/** The recordings, each playing (muted, looping) while it is on screen, unless the visitor prefers reduced motion. */
function Videos() {
  const refs = useRef<(HTMLVideoElement | null)[]>([]);
  useEffect(() => {
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const v = e.target as HTMLVideoElement;
          if (e.isIntersecting) void v.play().catch(() => {});
          else v.pause();
        }
      },
      { threshold: 0.5 },
    );
    for (const v of refs.current) if (v) io.observe(v);
    return () => io.disconnect();
  }, []);
  return (
    <div className="lp-videos">
      {VIDEOS.map((v, i) => (
        <article key={v.id} className="lp-video">
          <video
            ref={(el) => {
              refs.current[i] = el;
            }}
            src={v.src}
            poster={v.poster}
            width={1920}
            height={1080}
            muted
            loop
            playsInline
            controls
            preload="none"
            aria-label={`${v.title}: a 10-second recording of the editor`}
          />
          <div className="lp-video-body">
            <h3>{v.title}</h3>
            <p>{v.text}</p>
            <a className="btn small" href={exampleUrl(v.id)}>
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
  // the drawings are built once; they don't change
  const items = useMemo(() => EXAMPLES.map((ex) => ({ ex, circuit: ex.build(), group: EXAMPLE_INFO[ex.id]?.group ?? "Basics" })), []);
  const groups = ["All", ...EXAMPLE_GROUPS.filter((g) => items.some((i) => i.group === g))];
  const shown = group === "All" ? items : items.filter((i) => i.group === group);
  return (
    <>
      <div className="lp-chips" role="tablist" aria-label="Example groups">
        {groups.map((g) => (
          <button key={g} role="tab" aria-selected={g === group} className={`lp-chip${g === group ? " active" : ""}`} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      <div className="lp-gallery">
        {shown.map(({ ex, circuit, group: g }) => (
          <article key={ex.id} className="lp-card">
            <button className="lp-card-preview" onClick={() => onTry(ex.id)} aria-label={`Try ${ex.title} in the demo`}>
              <CircuitPreview circuit={circuit} />
            </button>
            <div className="lp-card-body">
              <span className="lp-card-group">{g}</span>
              <h3>{ex.title}</h3>
              <p>{ex.blurb}</p>
              <div className="lp-card-actions">
                <button className="link" onClick={() => onTry(ex.id)}>
                  Try it here
                </button>
                <a href={exampleUrl(ex.id)}>Open in editor ↗</a>
              </div>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}

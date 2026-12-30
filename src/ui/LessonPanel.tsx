import { useEffect, useMemo, useState } from "react";
import { useStore } from "../store/store";
import { runMain, runSignature } from "../sim/runner";
import { finishLesson, finishedLessons, LESSONS, type LessonState, type LessonStep } from "../lessons/lessons";
import { fitView } from "./shortcuts";
import { mayReplace } from "./duplicate";

/** Put a lesson's circuit on the board (undo brings back what was there) and start it. */
export function startLesson(id: string) {
  const l = LESSONS.find((x) => x.id === id);
  if (!l) return;
  const st = useStore.getState();
  st.loadCircuit(l.build(), { keepHistory: true });
  // the tasks are judged by live values, so live has to be on; results open for the plots
  st.set({ modal: null, traces: {}, live: true, netlistMode: "schematic", bottomTab: "plot", bottomOpen: !l.quiet, drawer: null, playT: null, playing: false });
  st.set({ lesson: { id, step: 0, cid: useStore.getState().cid } });
  // once the card and the panel are in place, so that the circuit fits in what they leave free
  requestAnimationFrame(() => requestAnimationFrame(fitView));
  // (with Live on, the results also come by themselves)
  if (!l.quiet && st.engineReady) void runMain();
}

/** From a button: asks first if that would replace unsaved work. */
export async function chooseLesson(id: string) {
  const l = LESSONS.find((x) => x.id === id);
  if (l && (await mayReplace(`Start the lesson “${l.title}”?`, "Save & start"))) startLesson(id);
}

const LESSON_KEY = "mackdin:lesson";
/** The lesson goes on after a reload, on the same board. */
export function keepLesson() {
  try {
    const v = JSON.parse(localStorage.getItem(LESSON_KEY) ?? "null");
    const l = LESSONS.find((x) => x.id === v?.id);
    const { cid, viewing } = useStore.getState();
    if (l && !viewing && v.cid === cid && Number.isInteger(v.step) && v.step >= 0 && v.step < l.steps.length) useStore.setState({ lesson: { id: l.id, step: v.step, cid } });
  } catch {
    /* storage blocked or damaged: no lesson to go on with */
  }
  useStore.subscribe((s, p) => {
    // a link on top of the board doesn't end it
    if (s.lesson === p.lesson || s.viewing) return;
    try {
      if (s.lesson) localStorage.setItem(LESSON_KEY, JSON.stringify(s.lesson));
      else localStorage.removeItem(LESSON_KEY);
    } catch {
      /* storage blocked */
    }
  });
}

/** The lesson in progress, on a card over the board. It ends when another circuit is opened. */
export function LessonPanel() {
  const lesson = useStore((s) => s.lesson);
  const cid = useStore((s) => s.cid);
  const set = useStore((s) => s.set);
  useEffect(() => {
    if (lesson && lesson.cid !== cid) set({ lesson: null });
  }, [lesson, cid, set]);
  const l = LESSONS.find((x) => x.id === lesson?.id);
  if (!lesson || !l || lesson.cid !== cid) return null;
  return <Card key={l.id} lessonId={l.id} step={lesson.step} />;
}

function Card({ lessonId, step }: { lessonId: string; step: number }) {
  const l = LESSONS.find((x) => x.id === lessonId)!;
  const set = useStore((s) => s.set);
  const [folded, setFolded] = useState(false);
  /** how far the reader has got: going back never undoes a step */
  const [passed, setPassed] = useState<ReadonlySet<number>>(new Set());
  const pass = () => setPassed((p) => (p.has(step) ? p : new Set(p).add(step)));
  const go = (k: number) => {
    const st = useStore.getState();
    set({ lesson: { ...st.lesson!, step: k } });
    if (l.steps[k]?.show && !st.bottomOpen) {
      set({ bottomOpen: true, bottomTab: "plot" });
      if (!st.result && st.engineReady) void runMain();
      requestAnimationFrame(() => requestAnimationFrame(fitView));
    }
  };
  const over = step >= l.steps.length;
  useEffect(() => {
    if (over) finishLesson(l.id);
  }, [over, l.id]);
  const s = l.steps[step];
  const ready = over || s.kind === "read" || passed.has(step);
  const next = LESSONS.find((x) => x.id !== l.id && !finishedLessons().has(x.id));
  return (
    <section className={`lesson${folded ? " folded" : ""}`} aria-label={`Lesson: ${l.title}`}>
      <header>
        <button className="lesson-title" aria-expanded={!folded} onClick={() => setFolded(!folded)} title={folded ? "Show the lesson" : "Fold the lesson away"}>
          <span aria-hidden>{folded ? "▸" : "▾"}</span> {l.title}
        </button>
        <span className="muted small">{over ? "Done" : `${step + 1} of ${l.steps.length}`}</span>
        <button className="icon-btn" aria-label="End the lesson" title="End the lesson (the circuit stays)" onClick={() => set({ lesson: null })}>
          ✕
        </button>
      </header>
      {!folded && (
        <div className="lesson-body">
          {over ? (
            <p>
              <b>Lesson finished.</b> You can now {l.goal[0].toLowerCase() + l.goal.slice(1)} The circuit is yours to keep changing.
            </p>
          ) : (
            <Step key={step} step={s} passed={passed.has(step)} onPass={pass} />
          )}
          <footer>
            {step > 0 && (
              <button className="btn small" onClick={() => go(step - 1)}>
                Back
              </button>
            )}
            {!over && (
              <button className="btn small primary" disabled={!ready} onClick={() => go(step + 1)}>
                {step === l.steps.length - 1 ? "Finish" : "Next"}
              </button>
            )}
            {over && (
              <button className="btn small primary" onClick={() => (next ? void chooseLesson(next.id) : set({ modal: { kind: "examples", tab: "lessons" } }))}>
                {next ? `Next lesson: ${next.title}` : "All lessons"}
              </button>
            )}
          </footer>
        </div>
      )}
    </section>
  );
}

function Step({ step, passed, onPass }: { step: LessonStep; passed: boolean; onPass(): void }) {
  if (step.kind === "read") return <p>{step.text}</p>;
  if (step.kind === "ask") return <Ask step={step} passed={passed} onPass={onPass} />;
  return <Task step={step} passed={passed} onPass={onPass} />;
}

function Ask({ step, passed, onPass }: { step: LessonStep & { kind: "ask" }; passed: boolean; onPass(): void }) {
  const [picked, setPicked] = useState<number | null>(passed ? step.answer : null);
  const right = picked === step.answer;
  return (
    <>
      <p id="lesson-q">{step.text}</p>
      <div className="lesson-options" role="group" aria-labelledby="lesson-q">
        {step.options.map((o, k) => (
          <button
            key={o}
            className={`lesson-option${picked === k ? (right ? " right" : " wrong") : ""}`}
            aria-pressed={picked === k}
            onClick={() => {
              setPicked(k);
              // a wrong guess is part of the exercise: the explanation follows either way
              onPass();
            }}
          >
            {picked === k && <span aria-hidden>{right ? "✓ " : "✗ "}</span>}
            {o}
          </button>
        ))}
      </div>
      <p className="lesson-why" role="status">
        {picked !== null && (
          <>
            <b>{right ? "Right." : `Not quite: ${step.options[step.answer].replace(/^[A-Z](?=[a-z ])/, (c) => c.toLowerCase())}.`}</b> {step.why}
          </>
        )}
      </p>
    </>
  );
}

function Task({ step, passed, onPass }: { step: LessonStep & { kind: "do" }; passed: boolean; onPass(): void }) {
  const [hint, setHint] = useState(false);
  const circuit = useStore((s) => s.circuit);
  const liveOp = useStore((s) => s.liveOp);
  const result = useStore((s) => s.result);
  const sig = useStore((s) => s.resultSig);
  const netlist = useStore((s) => s.resultNetlist);
  const mode = useStore((s) => s.netlistMode);
  const done = useMemo(() => {
    if (passed) return true;
    // results from before the last edit prove nothing about the circuit as it is now
    const fresh = result && mode === "schematic" && runSignature(circuit, mode) === sig;
    const state: LessonState = { circuit, liveOp: liveOp?.circuit === circuit ? liveOp : null, result: fresh ? result : null, netlist: fresh ? netlist : null };
    return step.done(state);
  }, [passed, step, circuit, liveOp, result, sig, netlist, mode]);
  useEffect(() => {
    if (done && !passed) onPass();
  }, [done, passed]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <p>
        <b>Your turn.</b> {step.text}
      </p>
      {!done && (hint ? <p className="muted">{step.hint}</p> : <button className="link" onClick={() => setHint(true)}>Show a hint</button>)}
      <p className="lesson-why" role="status">
        {done && (
          <>
            <b className="lesson-ok">✓ Done.</b> {step.after}
          </>
        )}
      </p>
    </>
  );
}

/** The Lessons tab of the Examples dialog. */
export function LessonList() {
  const finished = useMemo(finishedLessons, []);
  return (
    <div className="lesson-list">
      <p className="muted">Short exercises on a real circuit: guess, try it, and see whether you were right. A lesson replaces the board; you can undo that.</p>
      <ul>
        {LESSONS.map((l) => (
          <li key={l.id}>
            <div>
              <b>{l.title}</b>
              {finished.has(l.id) && <span className="chip">✓ Finished</span>}
              <p className="muted">
                {l.goal} About {l.minutes} minutes.
              </p>
            </div>
            <button className="btn" aria-label={`Start the lesson ${l.title}`} onClick={() => void chooseLesson(l.id)}>
              {finished.has(l.id) ? "Again" : "Start"}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

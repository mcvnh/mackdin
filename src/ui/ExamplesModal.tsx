import { mayReplace } from "./duplicate";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../store/store";
import { EXAMPLES, type Example } from "../io/examples";
import { EXAMPLE_GROUPS, EXAMPLE_INFO } from "../io/exampleInfo";
import { getDef } from "../parts/library";
import { PartIcon } from "../editor/PartSymbol";
import { CircuitPreview } from "../editor/CircuitPreview";
import { runMain } from "../sim/runner";
import { fitView } from "./shortcuts";
import { Modal } from "./Modals";
import { LessonList } from "./LessonPanel";
import type { AnalysisKind, Circuit } from "../model/types";

const ANALYSIS: Record<AnalysisKind, string> = { op: "DC operating point", dc: "DC sweep", ac: "AC sweep", tran: "Transient" };
/** parts that every circuit has, not worth listing */
const PLUMBING = new Set(["ground", "label", "port", "note", "vprobe"]);

interface Entry {
  ex: Example;
  circuit: Circuit;
  group: string;
  parts: string[];
  /** lower-case text searched: title, descriptions, part names and models */
  text: string;
}

function entries(): Entry[] {
  return EXAMPLES.map((ex) => {
    const circuit = ex.build();
    const info = EXAMPLE_INFO[ex.id];
    const parts = [...new Set(circuit.parts.map((p) => p.type).filter((t) => !PLUMBING.has(t)))];
    const models = circuit.parts.flatMap((p) => Object.values(p.params)).filter((v) => /[a-z]/i.test(v) && v.length > 2);
    const text = [ex.title, ex.blurb, info?.group, ...(info?.details ?? []), ...(info?.tryIt ?? []), ...parts.map((t) => `${getDef(t).title} ${t} ${(getDef(t).keywords ?? []).join(" ")}`), ...models]
      .join(" ")
      .toLowerCase();
    return { ex, circuit, group: info?.group ?? "More", parts, text };
  });
}

/** Every word must appear somewhere; title matches rank first. */
function search(list: Entry[], q: string): Entry[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const hits = list.filter((e) => words.every((w) => e.text.includes(w)));
  const inTitle = (e: Entry) => words.filter((w) => e.ex.title.toLowerCase().includes(w)).length;
  return hits.sort((a, b) => inTitle(b) - inTitle(a));
}

/** Examples to open and lessons to work through, on two tabs. */
export function ExamplesModal({ tab: first = "examples" }: { tab?: "examples" | "lessons" }) {
  const [tab, setTab] = useState(first);
  return (
    <Modal title={tab === "examples" ? "Example circuits" : "Guided lessons"} className="examples-modal">
      <div className="seg ex-tabs" role="tablist" aria-label="Examples or lessons">
        {(["examples", "lessons"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {t === "examples" ? "Examples" : "Lessons"}
          </button>
        ))}
      </div>
      {tab === "examples" ? <ExampleList /> : <LessonList />}
    </Modal>
  );
}

function ExampleList() {
  const load = useStore((s) => s.loadCircuit);
  const set = useStore((s) => s.set);
  const current = useStore((s) => s.circuit.title);
  const all = useMemo(entries, []);
  const [q, setQ] = useState("");
  const results = useMemo(() => search(all, q), [all, q]);
  const [sel, setSel] = useState(() => all.find((e) => e.ex.title === current)?.ex.id ?? all[0].ex.id);
  // on a phone the list and the details take turns
  const [detail, setDetail] = useState(false);
  const chosen = results.find((e) => e.ex.id === sel) ?? results[0];
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [chosen?.ex.id]);

  const open = async (e: Entry) => {
    if (!(await mayReplace(`Open “${e.ex.title}”?`, "Save & open"))) return;
    load(e.ex.build(), { keepHistory: true });
    set({ modal: null, traces: {} });
    requestAnimationFrame(() => {
      fitView();
      runMain();
    });
  };
  const move = (d: number) => {
    if (!results.length) return;
    const i = Math.max(0, results.findIndex((e) => e.ex.id === chosen?.ex.id));
    setSel(results[(i + d + results.length) % results.length].ex.id);
  };

  // without a search, list by group; with one, by relevance
  const sections = q.trim() ? [{ group: "", items: results }] : [...EXAMPLE_GROUPS, "More"].map((g) => ({ group: g, items: results.filter((e) => e.group === g) })).filter((s) => s.items.length);

  return (
      <div className={`ex-layout${detail ? " show-detail" : ""}`}>
        <div className="ex-list-pane">
          <input
            autoFocus
            className="input"
            type="search"
            placeholder="Search examples: relay, filter, 555…"
            aria-label="Search examples"
            aria-controls="ex-list"
            aria-activedescendant={chosen ? `ex-${chosen.ex.id}` : undefined}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), move(1));
              if (e.key === "ArrowUp") (e.preventDefault(), move(-1));
              if (e.key === "Enter" && chosen) open(chosen);
              if (e.key === "Escape") (e.stopPropagation(), q ? setQ("") : set({ modal: null }));
            }}
          />
          <p className="muted small ex-count" aria-live="polite">
            {q.trim() ? `${results.length} of ${all.length} examples` : `${all.length} examples`}
          </p>
          <ul className="ex-list" id="ex-list" role="listbox" aria-label="Examples" ref={listRef}>
            {sections.map((s) => (
              <li key={s.group || "results"} role="presentation">
                {s.group && <h3 className="ex-group">{s.group}</h3>}
                <ul role="presentation">
                  {s.items.map((e) => (
                    <li
                      key={e.ex.id}
                      id={`ex-${e.ex.id}`}
                      role="option"
                      aria-selected={e.ex.id === chosen?.ex.id}
                      className="ex-item"
                      onClick={() => {
                        setSel(e.ex.id);
                        setDetail(true);
                      }}
                      onDoubleClick={() => open(e)}
                    >
                      <b>{e.ex.title}</b>
                      <span>{e.ex.blurb}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          {!results.length && (
            <p className="ex-empty muted">
              No example matches “{q.trim()}”.{" "}
              <button className="link" onClick={() => setQ("")}>
                Clear the search
              </button>
            </p>
          )}
        </div>
        {chosen && <ExampleDetail e={chosen} onOpen={() => open(chosen)} onBack={() => setDetail(false)} />}
      </div>
  );
}

function ExampleDetail({ e, onOpen, onBack }: { e: Entry; onOpen(): void; onBack(): void }) {
  const info = EXAMPLE_INFO[e.ex.id];
  return (
    <section className="ex-detail" aria-label={`About ${e.ex.title}`}>
      <button className="link ex-back" onClick={onBack}>
        ← All examples
      </button>
      <div className="ex-preview">
        <CircuitPreview circuit={e.circuit} />
      </div>
      <div className="ex-body">
        <h3>{e.ex.title}</h3>
        <div className="ex-meta">
          <span className="chip">{e.group}</span>
          <span className="chip neutral">{ANALYSIS[e.circuit.analysis.kind]}</span>
          <span className="muted small">
            {e.circuit.parts.length} parts · {e.circuit.wires.length} wires
          </span>
        </div>
        {info ? info.details.map((d) => <p key={d}>{d}</p>) : <p>{e.ex.blurb}</p>}
        {!!info?.tryIt.length && (
          <>
            <h4>Things to try</h4>
            <ul className="ex-try">
              {info.tryIt.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </>
        )}
        <h4>Parts used</h4>
        <ul className="ex-parts">
          {e.parts.map((t) => (
            <li key={t}>
              <PartIcon type={t} size={22} />
              {getDef(t).title}
            </li>
          ))}
        </ul>
      </div>
      <footer className="ex-actions">
        <span className="muted small">Replaces the board. You can undo it.</span>
        <button className="btn primary" onClick={onOpen}>
          Open example
        </button>
      </footer>
    </section>
  );
}

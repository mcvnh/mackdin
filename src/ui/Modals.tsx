import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { askConfirm } from "./ConfirmDialog";
import { useStore } from "../store/store";
import { SHORTCUTS, showPart } from "./shortcuts";
import { findOnBoard, type Found } from "../model/find";
import { getDef, searchParts, defaultParams, PART_MAP, matchModel, searchParams } from "../parts/library";
import type { PartDef } from "../parts/types";
import { PartIcon } from "../editor/PartSymbol";
import { generateNetlist } from "../model/netlist";
import { CircuitBuilder } from "../io/examples";
import { LibraryModal } from "./LibraryModal";
import { ExamplesModal } from "./ExamplesModal";
import { AccountModal, PRIVACY_URL, TERMS_URL } from "./AccountModal";
import { MakeComponentModal } from "./ComponentDialog";
import { ShareModal } from "./ShareModal";
import { RequestsModal } from "./RequestsModal";
import { ImportSpiceModal } from "./SpiceImport";
import { EditSymbolModal } from "./SymbolEditor";
import { MeasuredModal } from "./MeasuredModal";
import { KicadModal } from "./KicadModal";
import { lazyPart } from "./lazyPart";
import { getComponent } from "../io/components";
import { componentId, componentOf } from "../parts/user";

const LtspiceModal = lazyPart(() => import("./LtspiceModal").then((m) => ({ default: m.LtspiceModal })));
const DesignModal = lazyPart(() => import("./DesignModal").then((m) => ({ default: m.DesignModal })));

/** The last control used outside a dialog, which is the one that opened it, and whether the keyboard was used last. */
let opener: HTMLElement | null = null;
let lastInput: "key" | "pointer" = "pointer";
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("keydown", () => (lastInput = "key"), true);
  window.addEventListener("pointerdown", () => (lastInput = "pointer"), true);
  // noted as it happens: a dialog's search field takes the focus before the dialog's own code runs.
  // One dialog can lead to another (Share → Sign in), and the button that opened the first one counts
  window.addEventListener(
    "focusin",
    (e) => {
      const t = e.target;
      if (t instanceof HTMLElement && t !== document.body && !document.querySelector("[role=dialog], [role=alertdialog]")) opener = t;
    },
    true,
  );
}

export function Modal({ title, children, wide, className, keepTyped }: { title: string; children: ReactNode; wide?: boolean; className?: string; /** ask before Escape throws away what was typed */ keepTyped?: boolean }) {
  const set = useStore((s) => s.set);
  const ref = useRef<HTMLDivElement>(null);
  /** something was typed in it that closing would lose (a search doesn't count) */
  const typed = useRef(false);
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    // back to that button, for people using the keyboard. After a click it would only be in the way:
    // Space, held to pan the canvas, would press it again
    return () => void (lastInput === "key" && setTimeout(() => document.querySelector("[role=dialog]") || opener?.focus()));
  }, []);
  const onKeyDown = async (e: KeyboardEvent<HTMLDivElement>) => {
    // a code editor inside used the key itself (Escape closes its suggestions, Tab indents)
    if (e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      if (keepTyped && typed.current && !(await askConfirm({ title: "Close without finishing?", message: "What you typed here will be lost.", ok: "Close", danger: true }))) return;
      set({ modal: null });
    }
    if (e.key === "Tab") {
      const all = [...e.currentTarget.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex='0']")].filter((x) => x.getClientRects().length);
      const [first, last] = [all[0], all[all.length - 1]];
      const at = document.activeElement;
      if (!first) e.preventDefault();
      else if (e.shiftKey ? at === first || at === e.currentTarget : at === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else {
        // Safari's Tab passes over buttons, so it can leave from the last text field
        const [box, target] = [e.currentTarget, e.shiftKey ? last : first];
        setTimeout(() => box.isConnected && !document.activeElement?.closest("[role=dialog], [role=alertdialog]") && target.focus());
      }
    }
  };
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className={`modal${wide ? " wide" : ""}${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} onKeyDown={onKeyDown} onInput={(e) => /^(text|url|email|number)$/.test((e.target as HTMLInputElement).type) || (e.target as HTMLElement).tagName === "TEXTAREA" ? (typed.current = true) : undefined}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={() => set({ modal: null })}>
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Modals() {
  const modal = useStore((s) => s.modal);
  if (!modal) return null;
  if (modal.kind === "shortcuts") return <ShortcutsModal />;
  if (modal.kind === "part") return PART_MAP[modal.type] ? <PartModal type={modal.type} /> : null;
  if (modal.kind === "examples") return <ExamplesModal tab={modal.tab} />;
  if (modal.kind === "search") return <SearchPalette />;
  if (modal.kind === "find") return <FindPalette />;
  if (modal.kind === "library") return <LibraryModal />;
  if (modal.kind === "account") return <AccountModal />;
  if (modal.kind === "share") return <ShareModal />;
  if (modal.kind === "requests") return <RequestsModal id={modal.id} />;
  if (modal.kind === "measured") return <MeasuredModal {...modal} />;
  if (modal.kind === "spice") return <ImportSpiceModal edit={modal.id ? (getComponent(modal.id) ?? undefined) : undefined} />;
  if (modal.kind === "symbol") {
    // the library's newest version when it has one, otherwise the placed copy's own
    const def = getComponent(componentId(modal.type) ?? "") ?? componentOf(modal.type);
    return def ? <EditSymbolModal def={def} /> : null;
  }
  if (modal.kind === "component") return <MakeComponentModal />;
  if (modal.kind === "kicad") return <KicadModal />;
  if (modal.kind === "ltspice") return <LtspiceModal />;
  if (modal.kind === "design") return <DesignModal />;
  return null;
}

function ShortcutsModal() {
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <Modal title="Keyboard shortcuts" wide>
      <div className="shortcut-grid">
        {groups.map((g) => (
          <section key={g}>
            <h3>{g}</h3>
            <dl>
              {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                <div key={s.keys} className="sc-row">
                  <dt>
                    {s.keys.split("  or  ").map((k, i) => (
                      <span key={k}>
                        {i > 0 && " or "}
                        {k.split(/ (?=[A-Z/+−\d]|Enter|Esc|Delete|Space|scroll|drag|pinch|Ctrl|Shift)/).map((x, j) => (
                          <kbd key={j}>{x}</kbd>
                        ))}
                      </span>
                    ))}
                  </dt>
                  <dd>{s.what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="muted small legal-links">
        <a href={TERMS_URL} target="_blank" rel="noopener">
          Terms of Service
        </a>{" "}
        ·{" "}
        <a href={PRIVACY_URL} target="_blank" rel="noopener">
          Privacy Policy
        </a>
      </p>
    </Modal>
  );
}

function PartModal({ type }: { type: string }) {
  const def = getDef(type);
  const set = useStore((s) => s.set);
  const example = useMemo(() => {
    if (!def.spice) return null;
    const b = new CircuitBuilder("example");
    b.add(type, 0, 0);
    return generateNetlist(b.c, { analysis: "none" })
      .text.split("\n")
      .filter((l) => l && !l.startsWith("* ") && l !== ".end" && !l.startsWith(".options"))
      .join("\n");
  }, [type, def]);
  useEffect(() => {
    const prev = location.hash;
    history.replaceState(null, "", `#/parts/${type}`);
    return () => history.replaceState(null, "", prev.startsWith("#/parts/") ? " " : prev || " ");
  }, [type]);
  return (
    <Modal title={def.title} wide>
      <div className="part-detail">
        <div className="pd-symbol">
          <PartIcon type={type} size={160} params={defaultParams(def)} />
          <span className="chip">{def.category}</span>
        </div>
        <div className="pd-info">
          <p>{def.description}</p>
          <h3>Pins</h3>
          <p>{def.pins.map((p) => p.name).join(" · ")}</p>
          {def.params.length > 0 && (
            <>
              <h3>Parameters</h3>
              <table className="op-table">
                <thead>
                  <tr>
                    <th>Parameter</th>
                    <th>Default</th>
                  </tr>
                </thead>
                <tbody>
                  {def.params.map((p) => (
                    <tr key={p.key}>
                      <td>{p.label}</td>
                      <td className="num">
                        {p.kind === "select" ? p.options?.find((o) => o.value === p.default)?.label : p.kind === "code" ? "A blink program" : p.default || "—"} {p.kind !== "select" ? p.unit : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {example && (
            <>
              <h3>SPICE</h3>
              <pre className="code">{example}</pre>
            </>
          )}
          <button className="btn primary" onClick={() => set({ modal: null, tool: { kind: "place", type, rot: 0, mirror: false } })}>
            Place on canvas
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** A search field over a list: the arrow keys move, Enter picks, Esc closes. */
function Palette<T>({ label, placeholder, search, pick, keyOf, row }: { label: string; placeholder: string; search: (q: string) => T[]; pick: (item: T, q: string) => void; keyOf: (item: T) => string; row: (item: T, q: string) => ReactNode }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const set = useStore((s) => s.set);
  const list = useRef<HTMLUListElement>(null);
  const results = search(q);
  const go = (to: number) => {
    setI(to);
    list.current?.children[to]?.scrollIntoView({ block: "nearest" });
  };
  return (
    <div className="modal-backdrop top" onPointerDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="palette" role="dialog" aria-label={label}>
        <input
          autoFocus
          className="input big"
          aria-label={label}
          placeholder={placeholder}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setI(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), go(Math.max(0, Math.min(results.length - 1, i + 1))));
            if (e.key === "ArrowUp") (e.preventDefault(), go(Math.max(0, i - 1)));
            if (e.key === "Enter" && results[i]) pick(results[i], q);
            if (e.key === "Escape") set({ modal: null });
          }}
        />
        <ul ref={list}>
          {results.map((d, k) => (
            <li key={keyOf(d)}>
              <button className={`pal-item${k === i ? " on" : ""}`} onMouseMove={() => setI(k)} onClick={() => pick(d, q)}>
                {row(d, q)}
              </button>
            </li>
          ))}
          {!results.length && <li className="muted pad">No match.</li>}
        </ul>
      </div>
    </div>
  );
}

function FindPalette() {
  const set = useStore((s) => s.set);
  const circuit = useStore((s) => s.circuit);
  return (
    <Palette<Found>
      label="Find on the board"
      placeholder="Find on the board: R3, 10k, lamp, Vout…"
      search={(q) => findOnBoard(circuit, q).slice(0, 50)}
      keyOf={(f) => f.key}
      pick={(f) => {
        set({ modal: null });
        showPart(...f.ids);
      }}
      row={(f) => (
        <>
          <PartIcon type={f.type} size={28} params={f.params} />
          <span>
            {f.name} <span className="muted">{f.value}</span>
          </span>
          <span className="muted small">{f.kind}</span>
        </>
      )}
    />
  );
}

function SearchPalette() {
  const set = useStore((s) => s.set);
  return (
    <Palette<PartDef>
      label="Find a part"
      placeholder="Find a part: resistor, 2N3904, op-amp…"
      search={(q) => searchParts(q).slice(0, 12)}
      keyOf={(d) => d.type}
      pick={(d, q) => set({ modal: null, tool: { kind: "place", type: d.type, rot: 0, mirror: false, params: searchParams(d, q) }, selParts: [], selWires: [] })}
      row={(d, q) => (
        <>
          <PartIcon type={d.type} size={28} />
          <span>
            {matchModel(d, q) ? (
              <>
                {matchModel(d, q)!.label} <span className="muted">{d.title}</span>
              </>
            ) : (
              d.title
            )}
          </span>
          <span className="muted small">{d.category}</span>
        </>
      )}
    />
  );
}

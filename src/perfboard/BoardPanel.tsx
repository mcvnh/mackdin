import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { savePicture } from "../io/image";
import type { Circuit, Perfboard, WireColor } from "../model/types";
import { download } from "../results/data";
import { useStore } from "../store/store";
import { askConfirm } from "../ui/ConfirmDialog";
import { Icon } from "../ui/Icon";
import { useDraft } from "../ui/useDraft";
import { readOnly, useBoardCheck } from "./BoardView";
import { arrangeAgain, cleanSize, clearAuto, placeWaiting, removeSelection, resize, rotateParts, routeAll, setColor, setSpan } from "./edit";
import { BOARD_SIZES, BREAD_SIZES, holeName, isBread, PITCH, WIRE_COLORS } from "./layout";
import { boardSvg, buildSteps, DISCLAIMER, PrintPages, wireLines } from "./output";
import { boardBom, type Placed } from "./parts";
import { boardHeat } from "./stress";
import { useStress } from "../sim/useStress";
import { useBoard } from "./state";

const fileBase = (c: Circuit, bread: boolean) => `${c.title.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "circuit"}-${bread ? "breadboard" : "perfboard"}`;

function SizeField({ label, value, onCommit }: { label: string; value: number; onCommit(n: number): void }) {
  const { v, setV, commit } = useDraft(String(value), (s) => onCommit(cleanSize(Number(s) || value)));
  return (
    <label className="afield">
      {label}
      <input className="input" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
    </label>
  );
}

function Selected({ p, board, viewing }: { p: Placed; board: Perfboard; viewing: boolean }) {
  const net = useBoard((s) => s.net);
  const { span } = p.shape;
  const at = p.place.span ?? span?.usual ?? 0;
  return (
    <section className="board-sec" aria-label="Selected part">
      <h2 className="panel-title">
        {p.part.ref} <span className="muted">{p.part.value}</span>
      </h2>
      <table className="board-pins">
        <tbody>
          {p.pads.map((q, i) => (
            <tr key={i} className={q.net && q.net === net ? "on" : ""}>
              <td>{q.name ?? `pin ${q.n}`}</td>
              <td className="num">{holeName(q, board)}</td>
              <td>
                {q.net ? (
                  <button className="link" title="Point out this net" onClick={() => useBoard.setState({ net: q.net === net ? null : q.net! })}>
                    {q.net}
                  </button>
                ) : (
                  <span className="muted">unused</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {span && (
        <div className="range-row">
          <span className="lbl">Leads {at} holes apart</span>
          <button className="btn" aria-label="Bend the leads closer together" disabled={viewing || at <= span.min} onClick={() => setSpan(p, at - 1)}>
            −
          </button>
          <button className="btn" aria-label="Bend the leads further apart" disabled={viewing || at >= span.max} onClick={() => setSpan(p, at + 1)}>
            +
          </button>
        </div>
      )}
      {!viewing && (
        <div className="btn-row">
          <button className="btn" onClick={rotateParts}>
            Rotate
          </button>
          <button className="btn" onClick={removeSelection}>
            Take off the board
          </button>
        </div>
      )}
    </section>
  );
}

const MIRROR_KEY = "mackdin:boardMirror";
/** Mirrored unless turned off: that page matches the board as it lies when you solder it. */
const readMirror = () => {
  try {
    return localStorage.getItem(MIRROR_KEY) !== "off";
  } catch {
    return true;
  }
};

/** The colours a jumper can have. The name is said too: not everyone tells them apart. */
function Colors({ now, chosen }: { now: WireColor | null; chosen: boolean }) {
  return (
    <div className="board-colors" role="radiogroup" aria-label="Wire colour">
      {(Object.keys(WIRE_COLORS) as WireColor[]).map((c) => (
        <button key={c} role="radio" aria-checked={now === c} aria-label={c} title={c} className={now === c ? "on" : ""} style={{ background: WIRE_COLORS[c] }} onClick={() => setColor(c)} />
      ))}
      <span className="muted">{now ?? "mixed"}</span>
      {chosen && (
        <button className="link" title="Black for ground, red for the supply, another colour for each other net" onClick={() => setColor(null)}>
          Go by net
        </button>
      )}
    </div>
  );
}

const DONE_KEY = "mackdin:boardDone";
/** Boards whose ticks are remembered in this browser. */
const DONE_BOARDS = 20;
type Done = Record<string, string[]>;
const readDone = (): Done => {
  try {
    const d = JSON.parse(localStorage.getItem(DONE_KEY) ?? "{}");
    return d && typeof d === "object" && !Array.isArray(d) ? d : {};
  } catch {
    return {};
  }
};

/** Steps to solder, ticked off as they are done. The ticks belong to this browser, not to the circuit. */
function Checklist({ groups }: { groups: ReturnType<typeof buildSteps> }) {
  const cid = useStore((s) => s.cid);
  const [done, setDone] = useState<string[]>([]);
  useEffect(() => {
    const d = readDone()[cid];
    setDone(Array.isArray(d) ? d.map(String) : []);
  }, [cid]);
  const toggle = (id: string) => {
    const next = done.includes(id) ? done.filter((x) => x !== id) : [...done, id];
    setDone(next);
    const { [cid]: _, ...rest } = readDone();
    try {
      localStorage.setItem(DONE_KEY, JSON.stringify(Object.fromEntries([...Object.entries(rest).slice(1 - DONE_BOARDS), [cid, next]])));
    } catch {
      /* storage blocked or full: the ticks last until the page is closed */
    }
  };
  const all = groups.flatMap((g) => g.steps);
  return (
    <details className="board-sec board-list">
      <summary>
        Build checklist{" "}
        <span className="muted">
          {all.filter((s) => done.includes(s.id)).length} of {all.length} done
        </span>
      </summary>
      {groups.map((g) => (
        <fieldset key={g.title}>
          <legend>{g.title}</legend>
          {g.steps.map((s, i) => (
            <label key={`${s.id}.${i}`}>
              <input type="checkbox" checked={done.includes(s.id)} onChange={() => toggle(s.id)} />
              <span>
                <b>{s.what}</b> <span className="muted">{s.how}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ))}
    </details>
  );
}

export default function BoardPanel() {
  const { circuit, board, nl, check } = useBoardCheck();
  const viewing = useStore(readOnly);
  const { parts, links, net } = useBoard();
  const [printing, setPrinting] = useState(false);
  const [mirror, setMirror] = useState(readMirror);
  const chooseMirror = (on: boolean) => {
    setMirror(on);
    try {
      localStorage.setItem(MIRROR_KEY, on ? "on" : "off");
    } catch {
      /* storage blocked or full: the choice lasts until the page is closed */
    }
  };
  const groups = useMemo(() => buildSteps(board, check), [board, check]);
  const one = parts.length === 1 && !links.length ? check.placed.find((p) => p.key === parts[0]) : undefined;
  const jumpers = board.links.filter((l) => l.kind === "jumper" && links.includes(l.id));
  const jumperCount = board.links.filter((l) => l.kind === "jumper").length;
  const colors = new Set(jumpers.map((l) => check.colors.get(l.id)!));
  const stress = useStress();
  const heat = useMemo(() => boardHeat(circuit, nl, board, check, stress), [circuit, nl, board, check, stress]);
  const wire = useMemo(() => wireLines(board, check), [board, check]);
  const bread = isBread(board);
  const size = BOARD_SIZES.findIndex((s) => s.cols === board.cols && s.rows === board.rows);
  // said first: it is why those parts are not on the board, and "Place them all" leaves them off
  const mains = check.problems.find((p) => p.kind === "mains");
  const safe = check.waiting.filter((p) => ![...p.pins.values()].some((q) => q.net !== "GND" && nl.mains.has(q.net)));
  const open = new Map<string, number>();
  for (const m of check.missing) open.set(m.net, (open.get(m.net) ?? 0) + 1);

  useEffect(() => {
    if (!printing) return;
    const over = () => setPrinting(false);
    window.addEventListener("afterprint", over);
    window.print();
    return () => window.removeEventListener("afterprint", over);
  }, [printing]);

  const picture = async (format: "svg" | "png") => {
    const { side } = useBoard.getState();
    const img = boardSvg(board, check, side);
    try {
      await savePicture({ ...img, name: `${fileBase(circuit, bread)}${bread ? "" : side === "parts" ? "-top" : "-bottom"}` }, format);
    } catch (e) {
      useStore.getState().showToast(`Image export failed: ${(e as Error).message}`);
    }
  };

  const drill = check.placed.filter((p) => p.shape.drill).map((p) => p.part.ref);
  const adapters = check.placed.filter((p) => p.shape.adapter).map((p) => p.part.ref);
  const unknown = check.placed.filter((p) => p.shape.unknown).map((p) => p.part.ref);
  const notes = [
    adapters.length && `Only made for surface mounting, so drawn on a breakout board. Check the pin order printed on yours: ${adapters.join(", ")}.`,
    bread && drill.length && `Pins too thick for a breadboard's holes. Solder thin wires to them: ${drill.join(", ")}.`,
    bread && board.cols > 60 && "On many full size boards the rails are cut in the middle, where their lines have a gap. Join the halves with a jumper.",
    bread && "On some boards the rails' holes are half a step off, or + and − are swapped. The strips work the same: go by the lines on yours.",
    !bread && drill.length && `Thicker pins than the holes: drill those to about 1.3 mm or more: ${drill.join(", ")}.`,
    unknown.length && `No shape is known for the footprint, so it is drawn as a pin header: ${unknown.join(", ")}.`,
    // what to do in KiCad doesn't matter here
    ...nl.warnings.filter((w) => !/KiCad|breakout|^Mains|surface-mount/.test(w)),
    nl.omitted.length && `Meters and probes are left out: ${nl.omitted.join(", ")}.`,
    !bread && (board.cols * PITCH > 190 || board.rows * PITCH > 270) && "This board is bigger than an A4 page, so it won't print at its real size on one.",
  ].filter((n): n is string => !!n);

  return (
    <div className="board-panel">
      {mains && (
        <section className="board-sec" aria-label="Mains voltage">
          <p className="board-problem mains">{mains.text}</p>
        </section>
      )}
      {check.waiting.length > 0 && (
        <section className="board-sec" aria-label="Parts not on the board">
          <h2 className="panel-title">Not on the board yet</h2>
          <div className="board-tray">
            {check.waiting.map((p) => (
              <button key={p.key} className="btn" disabled={viewing} title={`Put ${p.ref} on the board`} onClick={() => placeWaiting([p])}>
                {p.ref} <span className="muted">{p.value}</span>
              </button>
            ))}
          </div>
          {!viewing && safe.length > 1 && (
            <button className="btn" onClick={() => placeWaiting(safe)}>
              Place them all
            </button>
          )}
        </section>
      )}
      {one && <Selected p={one} board={board} viewing={viewing} />}
      {!one && !viewing && parts.length + links.length > 0 && (
        <section className="board-sec" aria-label="Selection">
          <h2 className="panel-title">
            {links.length === 1 && !parts.length ? (board.links.find((l) => l.id === links[0])?.kind === "jumper" ? "Wire jumper" : "Solder trace") : `${parts.length + links.length} selected`}
            {links.length === 1 && !parts.length && net ? <span className="muted"> {net}</span> : null}
          </h2>
          {jumpers.length > 0 && <Colors now={colors.size === 1 ? [...colors][0] : null} chosen={jumpers.some((l) => l.color)} />}
          <div className="btn-row">
            {parts.length > 0 && (
              <button className="btn" onClick={rotateParts}>
                Rotate
              </button>
            )}
            <button className="btn" onClick={removeSelection}>
              {parts.length ? "Take off the board" : "Delete"}
            </button>
          </div>
        </section>
      )}
      <section className="board-sec" aria-label="Wiring">
        <h2 className="panel-title">Wiring</h2>
        {check.problems.filter((p) => p !== mains).map((p, i) => (
          <p key={i} className="board-problem">
            {p.text}
          </p>
        ))}
        {open.size > 0 ? (
          <>
            <p className="small muted">
              {check.missing.length} connection{check.missing.length === 1 ? "" : "s"} to make, by net:
            </p>
            <div className="board-tray">
              {[...open].map(([n, k]) => (
                <button key={n} className={`btn${net === n ? " on" : ""}`} aria-pressed={net === n} title="Point out this net" onClick={() => useBoard.setState({ net: net === n ? null : n })}>
                  {n} <span className="muted">{k}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          !check.waiting.length && check.placed.length > 0 && !check.problems.length && <p className="small">Everything is connected as in the schematic.</p>
        )}
        {!check.placed.length && !check.waiting.length && <p className="small muted">This circuit has no parts for a board yet. Draw it in the schematic first.</p>}
        {!viewing && check.placed.length > 0 && (
          <div className="btn-row">
            <button className="btn primary" disabled={!check.missing.length} onClick={routeAll}>
              Route the rest
            </button>
            <button className="btn" disabled={!board.links.some((l) => l.auto)} onClick={clearAuto} title="Remove the wiring that Route the rest made. What you drew stays">
              Clear automatic
            </button>
          </div>
        )}
      </section>
      {check.placed.length > 0 && (
        <section className="board-sec" aria-label="Power and current">
          <h2 className="panel-title">Power and current</h2>
          {heat.warnings.map((h) => (
            <p key={h.text} className="board-heat">
              {h.text}
            </p>
          ))}
          <p className="small muted">
            {stress.from
              ? `${heat.warnings.length ? "Going by" : "No problem found, going by"} ${stress.from}.${heat.unknown ? ` The current in ${heat.unknown} of ${board.links.length} wires isn't known: a chip or a transistor is at both ends.` : ""}`
              : "Run a simulation to check the power and current on this board."}
          </p>
        </section>
      )}
      <section className="board-sec" aria-label="Board">
        <h2 className="panel-title">Board</h2>
        {bread ? (
          <select className="input" aria-label="Board size" disabled={viewing} value={board.cols} onChange={(e) => resize(Number(e.target.value), board.rows)}>
            {BREAD_SIZES.map((s) => (
              <option key={s.cols} value={s.cols}>
                {s.label}
              </option>
            ))}
          </select>
        ) : (
        <fieldset className="side-fields" disabled={viewing}>
          <select className="input" aria-label="Board size" value={size} onChange={(e) => Number(e.target.value) >= 0 && resize(BOARD_SIZES[Number(e.target.value)].cols, BOARD_SIZES[Number(e.target.value)].rows)}>
            <option value={-1}>Other size</option>
            {BOARD_SIZES.map((s, i) => (
              <option key={s.label} value={i}>
                {s.label} ({s.cols} × {s.rows} holes)
              </option>
            ))}
          </select>
          <div className="afields">
            <SizeField label="Holes across" value={board.cols} onCommit={(n) => resize(n, board.rows)} />
            <SizeField label="Holes down" value={board.rows} onCommit={(n) => resize(board.cols, n)} />
          </div>
        </fieldset>
        )}
        {!bread && <p className="small muted">Hole counts differ a little between makers: count yours.</p>}
        {!viewing && check.placed.length + check.waiting.length > 0 && (
          <button
            className="btn"
            onClick={async () => {
              if (!(bread ? circuit.breadboard : circuit.perfboard) || (await askConfirm({ title: "Arrange the parts again?", message: "This replaces the layout and all its wiring with a new automatic one. You can undo it.", ok: "Arrange again" }))) arrangeAgain();
            }}
          >
            Arrange again
          </button>
        )}
      </section>
      {notes.length > 0 && (
        <details className="board-sec board-list">
          <summary>
            Before you build <span className="muted">{notes.length}</span>
          </summary>
          {notes.map((n) => (
            <p key={n} className="note">
              {n}
            </p>
          ))}
        </details>
      )}
      {check.placed.length > 0 && (
        <>
          {wire.cuts.length + wire.notes.length > 0 && (
            <details className="board-sec board-list">
              <summary>
                Wire to cut <span className="muted">{jumperCount} jumper{jumperCount === 1 ? "" : "s"}</span>
              </summary>
              <ul className="board-cuts">
                {wire.cuts.map((c) => (
                  <li key={c.text}>
                    <i style={{ background: WIRE_COLORS[c.color] }} /> {c.text}
                  </li>
                ))}
              </ul>
              {wire.notes.map((n) => (
                <p key={n} className="small muted">
                  {n}
                </p>
              ))}
            </details>
          )}
          <Checklist groups={groups} />
          <section className="board-sec" aria-label="Take it with you">
            <h2 className="panel-title">Print and download</h2>
            {!bread && <label className="board-mirror" title="On: it matches the board turned over, as when you solder. Off: every hole is where it is on the component side">
              <input type="checkbox" checked={mirror} onChange={(e) => chooseMirror(e.target.checked)} />
              Mirror the solder side in print
            </label>}
            <div className="btn-row">
              <button className="btn" title={`${bread ? "The board" : "Both sides"} at real size, and the checklist`} onClick={() => setPrinting(true)}>
                Print 1:1
              </button>
              <button className="btn" title={bread ? "The board as you see it" : "The side you are looking at"} onClick={() => void picture("png")}>
                <Icon name="download" size={14} /> PNG
              </button>
              <button className="btn" title={bread ? "The board as you see it" : "The side you are looking at"} onClick={() => void picture("svg")}>
                <Icon name="download" size={14} /> SVG
              </button>
              <button className="btn" title="What to buy, as a table" onClick={() => download(`${fileBase(circuit, bread)}-bom.csv`, boardBom(circuit), "text/csv")}>
                <Icon name="download" size={14} /> BOM
              </button>
            </div>
          </section>
        </>
      )}
      <section className="board-sec board-disclaimer" role="note" aria-label="Disclaimer">
        <p>
          <b>{DISCLAIMER.short}</b> {DISCLAIMER.full}
        </p>
      </section>
      {printing && createPortal(<PrintPages circuit={circuit} board={board} check={check} mirror={mirror} />, document.body)}
    </div>
  );
}

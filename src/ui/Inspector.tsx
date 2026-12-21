import { useEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "../store/store";
import { getDef } from "../parts/library";
import type { ParamDef } from "../parts/types";
import { eng, parseSpice } from "../model/units";
import { extractNets } from "../model/nets";
import { groupOf } from "../model/groups";
import { NOTE_MAX } from "../parts/note";
import { PartIcon } from "../editor/PartSymbol";
import { togglePlotVector } from "../sim/runner";
import { overloadOf, partPower, partVoltage } from "../model/power";
import { ComponentSection, UserPartActions } from "./ComponentDialog";
import { exportImage } from "../io/image";

/** On a read-only share link the fields can be read, not changed. */
function ReadOnlyLock({ children }: { children: ReactNode }) {
  const viewing = useStore((s) => !!s.viewing);
  return (
    <fieldset className="side-fields" disabled={viewing}>
      {children}
    </fieldset>
  );
}

/**
 * Text area that commits on blur or Ctrl Enter (one undo step per edit); Esc puts back what was
 * there. It also commits when it goes away mid-edit (a click on the canvas clears the selection
 * before the browser sends blur), so typed text is never lost.
 */
function CommitTextarea({ value, onCommit, label }: { value: string; onCommit(v: string): void; label: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const latest = useRef({ v, value, onCommit });
  latest.current = { v, value, onCommit };
  useEffect(
    () => () => {
      const l = latest.current;
      if (l.v !== l.value) l.onCommit(l.v);
    },
    [],
  );
  return (
    <textarea
      className="input note-input"
      aria-label={label}
      data-note-text
      rows={Math.min(12, Math.max(3, v.split("\n").length + 1))}
      maxLength={NOTE_MAX}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onCommit(v)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) (e.target as HTMLTextAreaElement).blur();
        if (e.key === "Escape") {
          setV(value);
          // the new value lands after this event; blur then sees nothing changed
          setTimeout(() => (e.target as HTMLTextAreaElement).blur());
        }
      }}
    />
  );
}

/** Text field that commits on blur/Enter (one undo step per edit). */
function CommitInput({
  value,
  onCommit,
  label,
  unit,
  invalid,
  placeholder,
}: {
  value: string;
  onCommit(v: string): void;
  label: string;
  unit?: string;
  invalid?: (v: string) => boolean;
  placeholder?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const bad = invalid?.(v);
  return (
    <div className={`field${bad ? " bad" : ""}`}>
      <input
        className="input"
        aria-label={label}
        placeholder={placeholder}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== value && onCommit(v)}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setV(value);
        }}
        spellCheck={false}
      />
      {unit && <span className="unit">{unit}</span>}
    </div>
  );
}

const numeric = (u?: string) => !!u && u !== "°";

export function Inspector() {
  const selParts = useStore((s) => s.selParts);
  const selWires = useStore((s) => s.selWires);
  const circuit = useStore((s) => s.circuit);
  const st = useStore();

  if (selParts.length === 1) {
    const part = circuit.parts.find((p) => p.id === selParts[0]);
    if (part) return <PartInspector partId={part.id} />;
  }
  if (selParts.length + selWires.length > 1) {
    const groups = new Set([...selParts, ...selWires].map((id) => groupOf(circuit, id)?.id).filter(Boolean));
    // the selection is exactly one group: offer to break it up; otherwise to make one
    const oneGroup = groups.size === 1 && !selParts.some((id) => !groupOf(circuit, id)) && !selWires.some((id) => !groupOf(circuit, id));
    return (
      <ReadOnlyLock>
        <section className="inspector">
          <h2 className="panel-title">{oneGroup ? `Group of ${selParts.length + selWires.length} items` : `${selParts.length + selWires.length} items selected`}</h2>
          {oneGroup && <GroupNameField groupId={[...groups][0]!} />}
          <div className="btn-row">
            {oneGroup ? (
              <button className="btn" onClick={st.ungroupSelection}>
                Ungroup (Ctrl Shift G)
              </button>
            ) : (
              <button className="btn" onClick={st.groupSelection}>
                Group (Ctrl G)
              </button>
            )}
            <button className="btn" onClick={st.rotateSelection}>
              Rotate (R)
            </button>
            <button className="btn" onClick={st.mirrorSelection}>
              Mirror (M)
            </button>
            <button className="btn danger" onClick={st.deleteSelection}>
              Delete
            </button>
          </div>
        </section>
      </ReadOnlyLock>
    );
  }
  if (selWires.length === 1) {
    const net = extractNets(circuit).wireNets.get(selWires[0]);
    const v = net && net !== "0" ? st.liveOp?.nodeV[net.toLowerCase()] : net === "0" ? 0 : undefined;
    return (
      <ReadOnlyLock>
        <section className="inspector">
          <h2 className="panel-title">Wire</h2>
          <dl className="kv">
            <dt>Net</dt>
            <dd>{net === "0" ? "0 (ground)" : net}</dd>
            {v !== undefined && st.live && (
              <>
                <dt>Voltage</dt>
                <dd>{eng(v, "V", 5)}</dd>
              </>
            )}
          </dl>
          {net && net !== "0" && <NetNameField wireId={selWires[0]} net={net} />}
          {net && net !== "0" && <PlotNetButton net={net} />}
          <button className="btn danger" onClick={st.deleteSelection}>
            Delete wire
          </button>
        </section>
      </ReadOnlyLock>
    );
  }
  return <CircuitInfo />;
}

/** A group's name, shown on the board above it. */
function GroupNameField({ groupId }: { groupId: string }) {
  const name = useStore((s) => s.circuit.groups?.find((g) => g.id === groupId)?.name ?? "");
  const renameGroup = useStore((s) => s.renameGroup);
  return (
    <>
      <label className="lbl">Name</label>
      <CommitInput label="Group name" value={name} placeholder="e.g. Power supply" onCommit={(v) => renameGroup(groupId, v)} />
    </>
  );
}

/** Name the selected wire's net (renames its labels, or adds one on the wire). */
function NetNameField({ wireId, net }: { wireId: string; net: string }) {
  const nameNet = useStore((s) => s.nameNet);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setErr(null), [wireId, net]);
  // auto-generated names (N001…) are shown as a placeholder, so typing starts from empty
  const auto = /^N\d{3,}$/.test(net);
  return (
    <div>
      <label className="lbl" htmlFor="net-name">
        Name
      </label>
      <CommitInput label="Net name" value={auto ? "" : net} placeholder={auto ? `${net} (type a name, e.g. Vout)` : undefined} onCommit={(v) => setErr(v.trim() ? nameNet(wireId, v) : null)} />
      {err && (
        <p className="field-err small" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

/** Add the selected wire's net voltage to the results plot (or take it off). */
function PlotNetButton({ net }: { net: string }) {
  const vec = `v(${net.toLowerCase()})`;
  const kind = useStore((s) => s.circuit.analysis.kind);
  const custom = useStore((s) => s.netlistMode === "custom");
  const shown = useStore((s) => !!s.traces[vec]?.visible && !!s.result && s.result.kind !== "op" && s.result.vectors.some((v) => v.name === vec));
  if (custom) return null;
  if (kind === "op") return <p className="muted small">Choose DC sweep, AC or Transient to plot this net.</p>;
  return (
    <button className="btn" onClick={() => togglePlotVector(vec)} aria-pressed={shown}>
      {shown ? "Hide from plot" : "Plot this net"}
    </button>
  );
}

/** A pointer to the circuit's notes, which live in the bottom panel where they have room. */
function NotesLink() {
  const notes = useStore((s) => s.circuit.notes ?? "");
  const viewing = useStore((s) => !!s.viewing);
  const set = useStore((s) => s.set);
  if (viewing && !notes.trim()) return null;
  const words = notes.trim() ? notes.trim().split(/\s+/).length : 0;
  return (
    <p className="notes-link small">
      <button className="link" onClick={() => set({ bottomTab: "notes", bottomOpen: true })}>
        {words ? "Read the notes" : "Add notes"}
      </button>
      {words > 0 && <span className="muted"> · {words.toLocaleString()} words</span>}
    </p>
  );
}

function CircuitInfo() {
  const circuit = useStore((s) => s.circuit);
  const commit = useStore((s) => s.commit);
  return (
    <section className="inspector">
      <h2 className="panel-title">Circuit</h2>
      <ReadOnlyLock>
        <label className="lbl">Title</label>
        <CommitInput
          label="Circuit title"
          value={circuit.title}
          onCommit={(v) =>
            commit((d) => {
              d.title = v;
            })
          }
        />
      </ReadOnlyLock>
      <NotesLink />
      <p className="muted small">
        {circuit.parts.length} parts · {circuit.wires.length} wires. Select a part to edit its values.
      </p>
      <div className="lbl">Download image</div>
      <div className="btn-row image-row">
        <button className="btn" title="Picture of the schematic, for documents and chat" onClick={() => void exportImage("png")}>
          PNG
        </button>
        <button className="btn" title="Vector image of the schematic, sharp at any size" onClick={() => void exportImage("svg")}>
          SVG
        </button>
      </div>
      <ReadOnlyLock>
        <ComponentSection />
      </ReadOnlyLock>
    </section>
  );
}

function PartInspector({ partId }: { partId: string }) {
  const part = useStore((s) => s.circuit.parts.find((p) => p.id === partId))!;
  const st = useStore();
  const def = getDef(part.type);
  const i = st.liveOp?.partI[part.id];
  const pinNets = extractNets(st.circuit).pinNets.get(part.id);
  const power = st.live ? partPower(pinNets, st.liveOp?.nodeV, i) : undefined;
  const over = st.live ? overloadOf(part, power, i, partVoltage(pinNets, st.liveOp?.nodeV)) : null;

  const field = (q: ParamDef) => {
    const val = part.params[q.key] ?? q.default;
    if (q.kind === "select")
      return (
        <select className="input" aria-label={q.label} value={val} onChange={(e) => st.setParam(part.id, q.key, e.target.value)}>
          {q.options!.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    if (q.kind === "multiline") return <CommitTextarea key={part.id} label={q.label} value={val} onCommit={(v) => st.setParam(part.id, q.key, v.slice(0, NOTE_MAX))} />;
    if (q.kind === "range")
      return (
        <div className="range-row">
          <input
            type="range"
            aria-label={q.label}
            min={q.min ?? 0}
            max={q.max ?? 100}
            value={parseFloat(val) || 0}
            onPointerDown={() => st.beginGesture()}
            onPointerUp={() => st.endGesture()}
            onChange={(e) => st.setParam(part.id, q.key, e.target.value, !!useStore.getState().gestureBase)}
          />
          <span className="num">
            {val}
            {q.unit}
          </span>
        </div>
      );
    return (
      <CommitInput
        label={q.label}
        value={val}
        unit={q.unit}
        onCommit={(v) => st.setParam(part.id, q.key, v)}
        invalid={(v) => numeric(q.unit) && v.trim() !== "" && Number.isNaN(parseSpice(v)) && !v.trim().startsWith("{")}
      />
    );
  };

  return (
    <section className="inspector">
      <div className="insp-head">
        <PartIcon type={part.type} size={36} params={part.params} />
        <div>
          <h2 className="panel-title">{def.title}</h2>
          {!part.type.startsWith("user:") && (
            <button className="link small" onClick={() => st.set({ modal: { kind: "part", type: part.type } })}>
              Part details
            </button>
          )}
        </div>
      </div>
      <ReadOnlyLock>
        {part.type !== "ground" && part.type !== "label" && part.type !== "port" && part.type !== "note" && (
          <>
            <label className="lbl">Name</label>
            <CommitInput label="Name" value={part.name} onCommit={(v) => st.rename(part.id, v)} />
          </>
        )}
        {def.params.map((q) => (
          <div key={q.key}>
            <label className="lbl" title={q.help}>
              {q.label}
              {q.help && <span className="muted"> · {q.help}</span>}
            </label>
            {field(q)}
          </div>
        ))}
        <UserPartActions type={part.type} />
      </ReadOnlyLock>
      {/* operating the part (not editing it) works on a read-only share link too */}
      {part.type === "fuse" && part.params.state === "blown" && (
        <button className="btn" onClick={() => st.toggleSwitch(part.id)}>
          Replace fuse
        </button>
      )}
      {(part.type === "breaker" || part.type === "rcd") && (
        <button className="btn" onClick={() => st.toggleSwitch(part.id)}>
          {part.params.state === "tripped" ? "Reset" : part.params.state === "on" ? "Switch off" : "Switch on"}
        </button>
      )}
      {part.type === "switch" && (
        <button className="btn" onClick={() => st.toggleSwitch(part.id)}>
          Toggle switch
        </button>
      )}
      {st.live && i !== undefined && (
        <dl className="kv live-vals">
          <dt>Current</dt>
          <dd>{eng(i, "A", 4)}</dd>
          {power !== undefined && (
            <>
              <dt>Power</dt>
              <dd>{eng(power, "W", 3)}</dd>
            </>
          )}
        </dl>
      )}
      {over && (
        <p className="overload-msg" role="alert">
          {over.message}
        </p>
      )}
      {!st.viewing && (
        <div className="btn-row">
          <button className="btn" onClick={st.rotateSelection} title="Rotate (R)">
            ⟳ Rotate
          </button>
          <button className="btn" onClick={st.mirrorSelection} title="Mirror (M)">
            ⇋ Mirror
          </button>
          <button className="btn danger" onClick={st.deleteSelection} title="Delete">
            Delete
          </button>
        </div>
      )}
    </section>
  );
}

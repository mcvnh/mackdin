import { openCode } from "./SideTabs";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { canSwap, useStore } from "../store/store";
import { isUserType, getDef, transformerModel, varistorModel } from "../parts/library";
import { ESP32 } from "../parts/esp32";
import { modelOptions } from "../parts/ownModels";
import type { ParamDef } from "../parts/types";
import { eng, liveEng, parseSpice } from "../model/units";
import { extractNets } from "../model/nets";
import { groupOf } from "../model/groups";
import { hexColor, NOTE_MAX } from "../parts/note";
import { itemsOf, type Arrangement } from "../store/arrange";
import { otherTypes } from "../store/changeType";
import { Icon, type IconName } from "./Icon";
import { useDraft } from "./useDraft";
import { PartIcon } from "../editor/PartSymbol";
import { togglePlotVector } from "../sim/runner";
import { dissipation, isRegulator, boardOverload, mergeOverloads, overloadOf, packageOf, partVoltage, ratedByAverage, ratingOf, stressesOf, stressOverload, stressValues, T_AIR, T_JUNCTION, THETA_JA, type StressRange } from "../model/power";
import { ComponentSection, UserPartActions } from "./ComponentDialog";
import { exportImage } from "../io/image";
import { hasTransistorState, transistorState } from "../model/transistor";
import { PCB_FP, PCB_MPN, footprintOf, heatsinkFor, presetsFor } from "../model/kicad";
import type { Circuit, PartInstance } from "../model/types";
import { usePlayback } from "../sim/playback";
import { useTranStats } from "../sim/useTranStats";
import { tranOverloads, windowText } from "../sim/tranStats";

/** On a read-only share link the fields can be read, not changed. */
function ReadOnlyLock({ children }: { children: ReactNode }) {
  const viewing = useStore((s) => !!s.viewing);
  return (
    <fieldset className="side-fields" disabled={viewing}>
      {children}
    </fieldset>
  );
}

const ARRANGE: [Arrangement, IconName, string, number][] = [
  ["row", "alignRow", "Line up in a row", 2],
  ["column", "alignColumn", "Line up in a column", 2],
  ["across", "spaceAcross", "Space evenly across", 3],
  ["down", "spaceDown", "Space evenly down", 3],
];

function ArrangeButtons({ count }: { count: number }) {
  const arrangeSelection = useStore((s) => s.arrangeSelection);
  if (count < 2) return null;
  return (
    <div className="arrange" role="group" aria-label="Arrange">
      <span className="muted small">Arrange</span>
      {ARRANGE.map(([how, icon, label, least]) => (
        <button key={how} className="icon-btn" disabled={count < least} aria-label={label} title={count < least ? `${label}: select ${least} or more parts` : label} onClick={() => arrangeSelection(how)}>
          <Icon name={icon} />
        </button>
      ))}
    </div>
  );
}

/**
 * Text area that commits on blur or Ctrl Enter (one undo step per edit); Esc puts back what was
 * there. It also commits when it goes away mid-edit (a click on the canvas clears the selection
 * before the browser sends blur), so typed text is never lost.
 */
function CommitTextarea({ value, onCommit, label }: { value: string; onCommit(v: string): void; label: string }) {
  const { v, setV, commit, reset } = useDraft(value, onCommit);
  return (
    <textarea
      className="input note-input"
      aria-label={label}
      data-note-text
      rows={Math.min(12, Math.max(3, v.split("\n").length + 1))}
      maxLength={NOTE_MAX}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) (e.target as HTMLTextAreaElement).blur();
        if (e.key === "Escape") {
          reset();
          // the new value lands after this event; blur then sees nothing changed
          setTimeout(() => (e.target as HTMLTextAreaElement).blur());
        }
      }}
    />
  );
}

/** Text field that commits on blur/Enter (one undo step per edit), or when it goes away mid-edit (useDraft). */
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
  const { v, setV, commit, reset } = useDraft(value, onCommit);
  const bad = invalid?.(v);
  return (
    <div className={`field${bad ? " bad" : ""}`}>
      <input
        className="input"
        aria-label={label}
        placeholder={placeholder}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") reset();
        }}
        spellCheck={false}
      />
      {unit && <span className="unit">{unit}</span>}
    </div>
  );
}

/** Pick a colour: the usual one, a swatch, or any other. `value` null: the selected parts differ. */
function ColorField({ q, value, onPick }: { q: ParamDef; value: string | null; onPick(v: string): void }) {
  const beginGesture = useStore((s) => s.beginGesture);
  const endGesture = useStore((s) => s.endGesture);
  const own = hexColor(value ?? undefined);
  const custom = !!own && !q.swatches?.some((o) => o.value === own);
  const input = useRef<HTMLInputElement>(null);
  const picking = useRef(false);
  // the picker sends a value for every move in it: one undo step, ended when it closes ("change")
  useEffect(() => {
    const el = input.current;
    const done = () => {
      if (picking.current) endGesture();
      picking.current = false;
    };
    el?.addEventListener("change", done);
    return () => {
      el?.removeEventListener("change", done);
      done();
    };
  }, [endGesture]);
  return (
    <div className="color-row" role="group" aria-label={q.label}>
      <button type="button" className={`color-chip auto${value !== null && !own ? " on" : ""}`} aria-pressed={value !== null && !own} title="The usual color" onClick={() => onPick("")}>
        Auto
      </button>
      {q.swatches?.map((o) => (
        <button key={o.value} type="button" className={`color-chip${own === o.value ? " on" : ""}`} aria-pressed={own === o.value} title={o.label} aria-label={o.label} style={{ background: o.value }} onClick={() => onPick(o.value)} />
      ))}
      <input
        ref={input}
        type="color"
        className={`color-chip custom${custom ? " on" : ""}`}
        title="Any other color"
        aria-label={`Custom ${q.label.toLowerCase()}`}
        value={own ?? "#ffffff"}
        onChange={(e) => {
          if (!picking.current) beginGesture();
          picking.current = true;
          onPick(e.target.value);
        }}
      />
    </div>
  );
}

/** A parameter typed as a number: one with a unit, or an explicit empty unit (a ratio, a factor). */
const numeric = (u?: string) => u !== undefined && u !== "°";

/**
 * Frequency and duty cycle for a pulse source, which SPICE describes by width and period, plus
 * logic-level presets: "a 1 kHz, 50 % GPIO signal" is how a designer thinks of it.
 */
function PulseHelper({ part }: { part: PartInstance }) {
  const commit = useStore((s) => s.commit);
  const per = parseSpice(part.params.period ?? "");
  const pw = parseSpice(part.params.width ?? "");
  const ok = per > 0 && pw >= 0;
  const freq = ok ? eng(1 / per, "", 4).replace(" ", "").replace("µ", "u") : "";
  const duty = ok ? String(+((100 * pw) / per).toPrecision(4)) : "";
  const set = (fn: (p: Record<string, string>) => void) =>
    commit((d) => {
      const p = d.parts.find((x) => x.id === part.id);
      if (p) fn(p.params);
    });
  const fmt = (v: number) => eng(v, "", 4).replace(" ", "").replace("µ", "u");
  const voltage = part.type === "vpulse";
  return (
    <div className="pulse-helper">
      <div className="pulse-row">
        <div>
          <label className="lbl">Frequency</label>
          <CommitInput
            label="Frequency"
            value={freq}
            unit="Hz"
            invalid={(v) => !(parseSpice(v) > 0)}
            onCommit={(v) => {
              const f = parseSpice(v);
              if (!(f > 0) || !ok) return;
              const d = pw / per;
              set((p) => {
                p.period = fmt(1 / f);
                p.width = fmt(d / f);
              });
            }}
          />
        </div>
        <div>
          <label className="lbl">Duty cycle</label>
          <CommitInput
            label="Duty cycle"
            value={duty}
            unit="%"
            invalid={(v) => !(parseFloat(v) >= 0 && parseFloat(v) <= 100)}
            onCommit={(v) => {
              const d = parseFloat(v);
              if (!(d >= 0 && d <= 100) || !ok) return;
              set((p) => void (p.width = fmt((per * d) / 100)));
            }}
          />
        </div>
      </div>
      {voltage && (
        <div className="btn-row presets" aria-label="Logic-level presets">
          {[3.3, 5].map((vh) => (
            <button
              key={vh}
              className="btn small"
              title={`0 → ${vh} V with 10 ns edges, like a microcontroller pin`}
              onClick={() =>
                set((p) => {
                  p.v1 = "0";
                  p.v2 = String(vh);
                  p.rise = "10n";
                  p.fall = "10n";
                })
              }
            >
              {vh} V logic
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The part on a board: its footprint (a preset, or any KiCad footprint name) and a part number for the BOM. */
function PcbSection({ part }: { part: PartInstance }) {
  const setParam = useStore((s) => s.setParam);
  const auto = footprintOf({ ...part, params: { ...part.params, [PCB_FP]: "" } });
  if (!auto) return null;
  const presets = presetsFor(part);
  const own = part.params[PCB_FP] ?? "";
  const listId = `fp-${part.id}`;
  return (
    <details className="extra pcb-section">
      <summary>PCB · {(own || auto.fp).split(":").pop()}</summary>
      <label className="lbl">Footprint</label>
      <CommitInput label="PCB footprint" value={own} placeholder={auto.fp.split(":").pop()} onCommit={(v) => setParam(part.id, PCB_FP, expandFp(v.trim(), presets))} />
      {presets.length > 0 && (
        <div className="fp-presets" aria-label="Footprint presets" id={listId}>
          {presets.map((fp) => (
            <button key={fp} className={`fp-chip${own === fp ? " on" : ""}`} onClick={() => setParam(part.id, PCB_FP, own === fp ? "" : fp)} title={fp}>
              {shortFp(fp)}
            </button>
          ))}
        </div>
      )}
      <label className="lbl">Part number (MPN)</label>
      <CommitInput label="Manufacturer part number" value={part.params[PCB_MPN] ?? ""} placeholder="e.g. RC0805FR-0710KL" onCommit={(v) => setParam(part.id, PCB_MPN, v.trim())} />
      <p className="muted small">Used by Export for PCB and its BOM. Empty: the export's THT/SMD default.</p>
    </details>
  );
}

/** "R_0805_2012Metric" -> "0805", "SOT-23" stays, "TO-92_Inline" -> "TO-92". */
const shortFp = (fp: string) => {
  const n = fp.split(":").pop()!;
  return /_(\d{4})_\d{4}Metric$/.exec(n)?.[1] ?? n.replace(/^(R|C|L|D|LED|CP)_/, "").replace(/_(Inline|Vertical|Horizontal).*$/, "").replace(/_W7\.62mm$|_3\.9x[48]\.[79]mm_P1\.27mm$|_3x3mm_P0\.65mm$/, "");
};
/** A short name typed in ("0603", "SOT-23") becomes its preset's full KiCad name. */
const expandFp = (v: string, presets: string[]) => (v && !v.includes(":") ? (presets.find((p) => shortFp(p).toLowerCase() === v.toLowerCase()) ?? v) : v);

/** A transistor's currents, junction voltages and region at the live operating point. */
function TransistorReadout({ part, pinNets }: { part: PartInstance; pinNets: string[] | undefined }) {
  const liveValues = useStore((s) => s.liveOp);
  const play = usePlayback();
  const liveOp = play?.op ?? liveValues;
  const pinI = liveOp?.pinI?.[part.id];
  if (!liveOp || !pinNets || !pinI) return null;
  const v = pinNets.map((n) => (n === "0" ? 0 : (liveOp.nodeV[n.toLowerCase()] ?? NaN)));
  const s = transistorState(part.type, v, pinI);
  if (!s) return null;
  return (
    <dl className="kv live-vals transistor">
      <dt>Region</dt>
      <dd>
        <b>{s.region}</b>
      </dd>
      {s.rows.map(([k, val]) => (
        <Fragment key={k}>
          <dt>{k}</dt>
          <dd>{val}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/**
 * Edit a value all the selected parts have at once: select every 10 kΩ resistor and make them 1%
 * 4.7 kΩ in one go. Offers the parameters every selected part shares (same key and unit); a value
 * that differs between them shows as "mixed" until typed.
 */
function SharedParams({ partIds }: { partIds: string[] }) {
  const parts = useStore((s) => s.circuit.parts);
  const commit = useStore((s) => s.commit);
  const mutate = useStore((s) => s.mutate);
  const extra = useStore((s) => s.circuit.analysis.extra);
  const sel = parts.filter((p) => partIds.includes(p.id) && getDef(p.type).params.length);
  if (sel.length < 2) return null;
  const defs = sel.map((p) => getDef(p.type).params);
  const shared = defs[0].filter((q) => q.kind !== "range" && q.kind !== "code" && defs.every((ps) => ps.some((o) => o.key === q.key && (o.unit ?? "") === (q.unit ?? "") && o.kind === q.kind)));
  if (!shared.length) return null;
  const types = new Set(sel.map((p) => p.type));
  return (
    <div className="shared-params">
      <p className="muted small">
        Set for all {sel.length} {types.size === 1 ? getDef(sel[0].type).title.toLowerCase() + "s" : "parts"}:
      </p>
      {shared.map((q) => {
        const vals = new Set(sel.map((p) => p.params[q.key] ?? q.default));
        const same = vals.size === 1 ? [...vals][0] : null;
        const setAll = (v: string) => (d: Circuit) => {
          for (const p of d.parts) if (partIds.includes(p.id) && getDef(p.type).params.some((o) => o.key === q.key)) p.params[q.key] = v;
        };
        if (q.kind === "color")
          return (
            <div key={q.key} className="afield">
              <span>{q.label}</span>
              <ColorField q={q} value={same} onPick={(v) => (useStore.getState().gestureBase ? mutate(setAll(v)) : commit(setAll(v)))} />
            </div>
          );
        return (
          <SharedField
            key={`${q.key}:${[...vals].join("|")}`}
            label={q.label}
            unit={q.unit}
            options={q.kind === "select" ? modelOptions(types.size === 1 ? sel[0].type : "", q.key, q.options!, extra) : undefined}
            value={same}
            onCommit={(v) => commit(setAll(v))}
          />
        );
      })}
    </div>
  );
}

function SharedField({ label, unit, options, value, onCommit }: { label: string; unit?: string; options?: { value: string; label: string }[]; value: string | null; onCommit(v: string): void }) {
  const [v, setV] = useState(value ?? "");
  const bad = !options && !!unit && v.trim() !== "" && !Number.isFinite(parseSpice(v));
  const done = () => {
    if (v.trim() !== "" && v !== value && !bad) onCommit(v.trim());
  };
  return (
    <label className="afield">
      <span>
        {label}
        {unit ? ` (${unit})` : ""}
      </span>
      {options ? (
        <select className="input" value={value ?? ""} onChange={(e) => onCommit(e.target.value)}>
          {value === null && <option value="">mixed</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={`input${bad ? " invalid" : ""}`}
          value={v}
          placeholder={value === null ? "mixed" : ""}
          onChange={(e) => setV(e.target.value)}
          onBlur={done}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          spellCheck={false}
        />
      )}
    </label>
  );
}

export function Inspector() {
  const selParts = useStore((s) => s.selParts);
  const selWires = useStore((s) => s.selWires);
  const circuit = useStore((s) => s.circuit);
  const st = useStore();
  const play = usePlayback();

  if (selParts.length === 1) {
    const part = circuit.parts.find((p) => p.id === selParts[0]);
    // keyed: switching parts mid-edit saves the edit to the part it was typed for (useDraft)
    if (part) return <PartInspector key={`${part.id} ${part.type}`} partId={part.id} />;
  }
  if (selParts.length + selWires.length > 1) {
    const groups = new Set([...selParts, ...selWires].map((id) => groupOf(circuit, id)?.id).filter(Boolean));
    // the selection is exactly one group: offer to break it up; otherwise to make one
    const oneGroup = groups.size === 1 && !selParts.some((id) => !groupOf(circuit, id)) && !selWires.some((id) => !groupOf(circuit, id));
    const types = new Set(circuit.parts.filter((p) => selParts.includes(p.id)).map((p) => p.type));
    const oneType = types.size === 1 && selParts.length > 1 ? [...types][0] : null;
    return (
      <ReadOnlyLock>
        <section className="inspector">
          <h2 className="panel-title">{oneGroup ? `Group of ${selParts.length + selWires.length} items` : `${selParts.length + selWires.length} items selected`}</h2>
          {oneGroup && <GroupNameField key={[...groups][0]!} groupId={[...groups][0]!} />}
          <SharedParams partIds={selParts} />
          {oneType && <ChangeType ids={selParts} type={oneType} />}
          <ArrangeButtons count={oneGroup ? 0 : itemsOf(circuit, selParts).length} />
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
    const v = net && net !== "0" ? (play?.op ?? st.liveOp)?.nodeV[net.toLowerCase()] : net === "0" ? 0 : undefined;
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
                <dd>{liveEng(v, "V", 5)}</dd>
              </>
            )}
          </dl>
          {net && net !== "0" && <NetNameField key={selWires[0]} wireId={selWires[0]} net={net} />}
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

/**
 * A linear regulator on a rectified supply: how much the input ripples, and how close it comes to
 * dropping out (the lowest IN − OUT against what the part needs).
 */
/**
 * How hot the part's junction runs in 40 °C air with no heatsink, and the heatsink it needs to stay
 * under 125 °C: Tj = Ta + P·θja, and θsa = ΔT/P − θjc − θcs with one.
 */
function JunctionReadout({ pkg, p, thetaJa }: { pkg: string; p: number; thetaJa?: number }) {
  const theta = thetaJa ?? THETA_JA[pkg];
  if (!theta || !(p > 0.01)) return null;
  const tj = T_AIR + p * theta;
  const hs = heatsinkFor(pkg, p);
  return (
    <>
      <dt>Junction</dt>
      <dd className={tj > T_JUNCTION ? "bad" : undefined}>
        ≈ {tj.toFixed(0)} °C with no heatsink
        {hs && <span className="muted"> · {hs.thetaSa > 0 ? `needs a heatsink of ${hs.thetaSa.toFixed(1)} °C/W or better` : "too much for this package even on a big heatsink"}</span>}
      </dd>
    </>
  );
}

function RegulatorReadout({ part, stress }: { part: PartInstance; stress: StressRange[] }) {
  const ss = stressesOf(part);
  const range = (k: number) => (k >= 0 ? stress[k] : undefined);
  const head = ss.findIndex((x) => x.role === "headroom");
  const output = ss.findIndex((x) => x.role === "output");
  const h = range(head);
  const o = range(output);
  const i = part.type === "lm317" ? undefined : range(0);
  return (
    <>
      {i && Number.isFinite(i.max) && (
        <>
          <dt>Input</dt>
          <dd>
            {liveEng(i.min, "V", 3)} – {liveEng(i.max, "V", 3)} <span className="muted">({liveEng(i.max - i.min, "V", 3)} ripple)</span>
          </dd>
        </>
      )}
      {h && Number.isFinite(h.min) && (
        <>
          <dt>Headroom</dt>
          <dd>
            {liveEng(h.min, "V", 3)} at its lowest <span className="muted">(needs {eng(ss[head].need!, "V")})</span>
          </dd>
        </>
      )}
      {o && Number.isFinite(o.min) && (
        <>
          <dt>{part.type === "lm317" ? "OUT − ADJ" : "Output"}</dt>
          <dd className={o.min < ss[output].min! ? "bad" : undefined}>{liveEng(o.min, "V", 4)} at its lowest</dd>
        </>
      )}
    </>
  );
}

/** Pick another type for these parts, which are all of one: they stay where they are, and so do their wires. */
function ChangeType({ ids, type }: { ids: string[]; type: string }) {
  const changeType = useStore((s) => s.changeType);
  const others = useMemo(() => otherTypes(type), [type]);
  if (!others.length) return null;
  const groups = [...new Set(others.map((d) => d.category))];
  return (
    <div>
      <label className="lbl">
        Change into<span className="muted"> · the wires stay</span>
      </label>
      <select className="input" aria-label="Change into another part" value="" onChange={(e) => changeType(ids, e.target.value)}>
        <option value="" disabled>
          Choose a part…
        </option>
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {others
              .filter((d) => d.category === g)
              .map((d) => (
                <option key={d.type} value={d.type}>
                  {d.title}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

function PartInspector({ partId }: { partId: string }) {
  const part = useStore((s) => s.circuit.parts.find((p) => p.id === partId))!;
  const st = useStore();
  const def = getDef(part.type);
  // during playback the values are the run's at the moment shown, as on the schematic
  const play = usePlayback();
  const op = play?.op ?? st.liveOp;
  const shown = st.live || !!play;
  const i = op?.partI[part.id];
  const pinNets = extractNets(st.circuit).pinNets.get(part.id);
  const power = shown ? dissipation(pinNets, op?.nodeV, i, op?.pinI?.[part.id]) : undefined;
  const pkg = packageOf(part);
  const stats = useTranStats();
  const ps = stats?.parts.get(part.id);
  // the run's verdict (average power once settled) outranks one instant or the t = 0 operating point
  const tranOver = stats ? (tranOverloads(st.circuit, stats).get(part.id) ?? null) : null;
  const over = tranOver ?? (st.live && !play ? mergeOverloads(mergeOverloads(overloadOf(part, power, i, partVoltage(pinNets, op?.nodeV)), stressOverload(part, stressValues(part, pinNets, op?.nodeV))), boardOverload(part, op?.pinI?.[part.id])) : null);

  const field = (q: ParamDef) => {
    const val = part.params[q.key] ?? q.default;
    if (q.kind === "select")
      return (
        <select className="input" aria-label={q.label} value={val} onChange={(e) => st.setParam(part.id, q.key, e.target.value)}>
          {modelOptions(part.type, q.key, q.options!, st.circuit.analysis.extra, val).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    if (q.kind === "color") return <ColorField q={q} value={val} onPick={(v) => st.setParam(part.id, q.key, v, !!useStore.getState().gestureBase)} />;
    if (q.kind === "code")
      return (
        <button className="btn small" onClick={openCode}>
          Open the code
        </button>
      );
    if (q.kind === "multiline") return <CommitTextarea label={q.label} value={val} onCommit={(v) => st.setParam(part.id, q.key, v.slice(0, NOTE_MAX))} />;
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
              {q.help && q.kind !== "color" && <span className="muted"> · {q.help}</span>}
            </label>
            {field(q)}
          </div>
        ))}
        {(part.type === "vpulse" || part.type === "ipulse") && <PulseHelper part={part} />}
        <UserPartActions type={part.type} />
        <PcbSection part={part} />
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
      {shown && hasTransistorState(part.type) && <TransistorReadout part={part} pinNets={pinNets} />}
      {shown && (i !== undefined || power !== undefined) && (
        <dl className="kv live-vals">
          <dt className="kv-head">{play ? `At t = ${eng(play.t, "s", 4)}` : "Operating point"}</dt>
          <dd />
          {/* a transistor's one "current" is ambiguous: its readout above names Ic/Ib/Id */}
          {i !== undefined && !hasTransistorState(part.type) && (
            <>
              <dt>Current</dt>
              <dd>{liveEng(i, "A", 4)}</dd>
            </>
          )}
          {power !== undefined && (
            <>
              <dt>Power</dt>
              <dd title={pkg ? `A ${pkg.pkg} sheds about ${eng(pkg.max, "W", 3)} with no heatsink (${T_JUNCTION} °C junction in ${T_AIR} °C air)` : undefined}>
                {liveEng(power, "W", 3)}
                {pkg && <span className="muted"> of ~{eng(pkg.max, "W", 3)} ({pkg.pkg})</span>}
              </dd>
            </>
          )}
        </dl>
      )}
      {ps && ((ps.pAvg !== undefined && part.type !== ESP32) || ps.iRms !== undefined) && stats && (
        <dl className="kv live-vals tran-vals" aria-label={stats.basis === "running" ? "Over the last stretch of the running simulation" : "Over the transient run"}>
          <dt className="kv-head" title="Plot cursors A and B set the window; without them, the whole periods in the second half of the run, or its last whole period">
            {stats.basis === "running" ? "Running" : "Transient"}, {windowText(stats)}
          </dt>
          <dd />
          {ps.pAvg !== undefined && part.type !== ESP32 && (
            <>
              <dt>Power avg</dt>
              <dd>
                {liveEng(ps.pAvg, "W", 3)}
                {pkg && <span className="muted"> of ~{eng(pkg.max, "W", 3)} ({pkg.pkg})</span>}
              </dd>
              <dt>Power peak</dt>
              <dd>{liveEng(ps.pPeak ?? 0, "W", 3)}</dd>
            </>
          )}
          {ps.iRms !== undefined && !hasTransistorState(part.type) && (
            <>
              <dt>Current RMS</dt>
              <dd>{liveEng(ps.iRms, "A", 4)}</dd>
              <dt>Current peak</dt>
              <dd>{liveEng(ps.iPeak ?? 0, "A", 4)}</dd>
            </>
          )}
          {isUserType(part.type) && ps.pins && ps.pins.length > 2 &&
            ps.pins.map((q, k) => (
              <Fragment key={k}>
                <dt>I({def.pins[k].name})</dt>
                <dd>
                  {liveEng(q.rms, "A", 3)} RMS, {liveEng(q.peak, "A", 3)} peak
                </dd>
              </Fragment>
            ))}
          {isUserType(part.type) && ps.pins?.length === 2 && (
            <>
              <dt>Current RMS</dt>
              <dd>{liveEng(ps.pins[0].rms, "A", 4)}</dd>
              <dt>Current peak</dt>
              <dd>{liveEng(ps.pins[0].peak, "A", 4)}</dd>
            </>
          )}
          {ratedByAverage(part) && ps.iAvg !== undefined && (
            <>
              <dt>Current avg</dt>
              <dd>
                {liveEng(ps.iAvg, "A", 4)}
                {ratingOf(part) && <span className="muted"> of {eng(ratingOf(part)!.max, "A")} rated</span>}
              </dd>
            </>
          )}
          {part.type === "transformer" && ps.vSecRms !== undefined && ps.iRms !== undefined && (
            <>
              <dt>Secondary</dt>
              <dd>
                {liveEng(ps.vSecRms, "V", 3)} RMS × {liveEng(ps.iRms, "A", 3)} RMS = {liveEng(ps.vSecRms * ps.iRms, "VA", 3)}
                {transformerModel(part.params).isRated && <span className="muted"> of {eng(transformerModel(part.params).va, "VA")} rated</span>}
              </dd>
            </>
          )}
          {isRegulator(part) && ps.stress && (
            <RegulatorReadout part={part} stress={ps.stress} />
          )}
          {ps.surge && (
            <>
              <dt>Worst surge</dt>
              <dd>
                {liveEng(ps.surge.v, "V", 3)}, {liveEng(ps.surge.i, "A", 3)}
              </dd>
              <dt>Energy taken in</dt>
              <dd>
                {liveEng(ps.surge.joules, "J", 3)} <span className="muted">of {eng(varistorModel(part.params).energy, "J")} for one surge</span>
              </dd>
            </>
          )}
          {ps.efficiency !== undefined && (
            <>
              <dt>Efficiency</dt>
              <dd>
                {(ps.efficiency * 100).toFixed(0)} % <span className="muted">(output power over input power)</span>
              </dd>
            </>
          )}
          {pkg && ps.pAvg !== undefined && <JunctionReadout pkg={pkg.pkg} p={ps.pAvg} thetaJa={pkg.thetaJa} />}
          {ps.vMax !== undefined && (part.type === "electrolytic" || part.type === "capacitor" || part.type === "diode" || part.type === "zener" || part.type === "schottky") && (
            <>
              <dt>Voltage max / min</dt>
              <dd>
                {liveEng(ps.vMax, "V", 4)} / {liveEng(ps.vMin ?? 0, "V", 4)}
              </dd>
            </>
          )}
        </dl>
      )}
      {over && (
        <p className="overload-msg" role="alert">
          {over.message}
        </p>
      )}
      {!st.viewing && <ChangeType ids={[part.id]} type={part.type} />}
      {!st.viewing && (
        <div className="btn-row">
          <button className="btn" onClick={st.rotateSelection} title="Rotate (R)">
            ⟳ Rotate
          </button>
          <button className="btn" onClick={st.mirrorSelection} title="Mirror (M)">
            ⇋ Mirror
          </button>
          {canSwap(part.type) && (
            <button className="btn" onClick={() => st.swapPins(part.id)} title="Turn it around between its wires, which stay where they are">
              Swap connections
            </button>
          )}
          <button className="btn danger" onClick={st.deleteSelection} title="Delete">
            Delete
          </button>
        </div>
      )}
    </section>
  );
}

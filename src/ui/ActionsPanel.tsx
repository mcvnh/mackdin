import { useEffect, useRef, useState } from "react";
import { produce } from "immer";
import type { Circuit } from "../model/types";
import { getDef } from "../parts/library";
import { actionIndex, actionKey, partActions, type PartAction } from "../parts/actions";
import { useStore } from "../store/store";
import { confirmOpen } from "./ConfirmDialog";
import { Icon } from "./Icon";

/** Whether the panel was folded away (localStorage). */
const FOLDED_KEY = "mackdin:actionsFolded";
const readFolded = () => {
  try {
    return localStorage.getItem(FOLDED_KEY) === "1";
  } catch {
    return false; // storage blocked
  }
};

/** Not a key for the board: typed in a field, or a dialog is open. A slider has no use for letters and digits. */
const elsewhere = (e: KeyboardEvent) =>
  !!(e.target as HTMLElement).closest?.("input:not([type=range]), textarea, select, .cm-editor, [contenteditable=true]") || !!useStore.getState().modal || confirmOpen();

/** Hold a push button down; returns what lets it go. Not an edit: as on the board, no undo step. */
function hold(partId: string): () => void {
  const base = useStore.getState().circuit;
  const part = base.parts.find((p) => p.id === partId);
  const press = part && getDef(part.type).press;
  if (!press) return () => {};
  const patch = (c: Circuit, v: Record<string, string>) => produce(c, (d) => void Object.assign(d.parts.find((p) => p.id === partId)?.params ?? {}, v));
  const pressed = patch(base, press);
  useStore.setState({ circuit: pressed });
  return () => {
    const { circuit } = useStore.getState();
    // something else changed meanwhile (a fuse blew): keep that, and only let the button go
    const before = Object.fromEntries(Object.keys(press).map((k) => [k, part.params[k] ?? "no"]));
    useStore.setState({ circuit: circuit === pressed ? base : patch(circuit, before) });
  };
}

/**
 * At the top right of the board: what can be done to the parts on it, each with a key, so a circuit can be
 * worked without aiming at its switches. Only there when some part has an action. The keys work while the
 * list shows, since it is what says which is which. Phones have no keyboard and little room, so not there.
 *
 * `embed`: in a circuit inside another page. A frame is small whatever the screen, so there it shows at any
 * width, but starts folded, and how it was left isn't stored (an embed stores nothing).
 */
export function ActionsPanel({ embed = false }: { embed?: boolean } = {}) {
  const circuit = useStore((s) => s.circuit);
  const viewing = useStore((s) => !!s.viewing);
  /** placing or wiring: the panel lets the board under it be clicked */
  const drawing = useStore((s) => s.tool.kind !== "select");
  const [folded, setFolded] = useState(() => embed || readFolded());
  const actions = partActions(circuit);
  const list = useRef<HTMLDivElement>(null);
  /** the button being held, and the key holding it (null: the pointer) */
  const held = useRef<{ id: string; code: string | null; release(): void } | null>(null);

  const release = () => {
    held.current?.release();
    held.current = null;
  };
  const press = (id: string, code: string | null) => {
    release();
    held.current = { id, code, release: hold(id) };
  };
  const now = useRef(actions);
  now.current = actions;

  const fold = (v: boolean) => {
    setFolded(v);
    if (embed) return;
    try {
      localStorage.setItem(FOLDED_KEY, v ? "1" : "0");
    } catch {
      /* storage blocked: it is back after a reload */
    }
  };

  // A folds it away and brings it back
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "a" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || elsewhere(e)) return;
      // not there: no part has an action, or the window is phone-sized
      if (!document.querySelector(".actions-panel")?.getClientRects().length) return;
      fold(!folded);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [folded]);

  useEffect(() => {
    if (folded) return;
    const onDown = (e: KeyboardEvent) => {
      const i = actionIndex(e);
      const a = now.current[i];
      if (i < 0 || !a || e.ctrlKey || e.metaKey || e.altKey) return;
      if (elsewhere(e)) return;
      // on a phone-sized window the panel isn't there
      if (!list.current?.getClientRects().length) return;
      e.preventDefault();
      if (e.repeat) return;
      if (a.kind === "toggle") useStore.getState().toggleSwitch(a.part.id);
      else if (a.kind === "press") press(a.part.id, e.code);
      // then the arrow keys set it
      else list.current.querySelectorAll<HTMLElement>(".act-row")[i]?.querySelector("input")?.focus();
    };
    const onUp = (e: KeyboardEvent) => held.current?.code === e.code && release();
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    // the key or button may come up in another window
    window.addEventListener("blur", release);
    function onPointerUp() {
      if (held.current?.code === null) release();
    }
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("blur", release);
      release();
    };
  }, [folded]);

  if (!actions.length) return null;
  const where = `${embed ? "" : " desktop-only"}${drawing ? " aside" : ""}`;
  if (folded)
    return (
      <div className={`actions-panel${where}`}>
        <button className="act-open" title="Actions (A)" aria-label="Actions" aria-expanded={false} onClick={() => fold(false)}>
          <Icon name="actions" />
        </button>
      </div>
    );
  return (
    <section className={`actions-panel open${where}`} aria-label="Actions">
      <header>
        <h2>Actions</h2>
        <button className="icon-btn" title="Fold away (A)" aria-label="Fold the actions away" aria-expanded onClick={() => fold(true)}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="act-list" ref={list}>
        {actions.map((a, i) => (
          <ActionRow key={`${a.part.id}:${a.param?.key ?? a.kind}`} action={a} shortcut={actionKey(i)} readOnly={viewing} onPress={() => press(a.part.id, null)} />
        ))}
      </div>
    </section>
  );
}

function ActionRow({ action: a, shortcut, readOnly, onPress }: { action: PartAction; shortcut?: string; readOnly: boolean; onPress(): void }) {
  const { toggleSwitch, setParam, beginGesture, endGesture } = useStore.getState();
  const { part, param } = a;
  const keys = shortcut && (
    <span className="act-keys">
      {shortcut.split(" ").map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
    </span>
  );
  if (param) {
    const val = part.params[param.key] ?? param.default;
    return (
      <label className="act-row slide">
        <b>{part.name}</b>
        <span>
          {a.what}: {`${val}\u00a0${param.unit ?? ""}`}
        </span>
        {keys}
        <input
          type="range"
          aria-label={`${part.name} ${a.what.toLowerCase()}`}
          min={param.min ?? 0}
          max={param.max ?? 100}
          value={parseFloat(val) || 0}
          disabled={readOnly}
          onPointerDown={beginGesture}
          onPointerUp={endGesture}
          onPointerCancel={endGesture}
          onChange={(e) => setParam(part.id, param.key, e.target.value, !!useStore.getState().gestureBase)}
        />
      </label>
    );
  }
  const pressed = a.kind === "press" && part.params.pressed === "yes";
  return (
    <button
      className={`act-row${pressed ? " on" : ""}`}
      disabled={a.idle}
      aria-pressed={a.kind === "press" ? pressed : undefined}
      onPointerDown={(e) => a.kind === "press" && e.button === 0 && onPress()}
      onClick={(e) => {
        // after a mouse click the keys go back to the board: Space, held to pan, would press it again
        if (e.detail) e.currentTarget.blur();
        if (a.kind === "toggle") toggleSwitch(part.id);
      }}
    >
      <b>{part.name}</b>
      <span>{a.what}</span>
      {keys}
    </button>
  );
}

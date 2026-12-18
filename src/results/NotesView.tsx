import { useEffect, useState } from "react";
import { useStore } from "../store/store";
import { NOTES_MAX } from "../model/types";

/**
 * The circuit's notes, in the bottom panel where a long write-up has room. Edits commit when the
 * box loses focus (one undo step per edit); Esc puts back what was there. On a shared, read-only
 * circuit the notes read as text.
 */
export function NotesView() {
  const notes = useStore((s) => s.circuit.notes ?? "");
  const viewing = useStore((s) => !!s.viewing);
  const commit = useStore((s) => s.commit);
  const [v, setV] = useState(notes);
  useEffect(() => setV(notes), [notes]);

  if (viewing)
    return <div className="notes-view">{notes.trim() ? <div className="notes-text">{notes}</div> : <p className="muted">This circuit has no notes.</p>}</div>;

  return (
    <div className="notes-view">
      <textarea
        className="input notes-edit"
        aria-label="Circuit notes"
        maxLength={NOTES_MAX}
        placeholder={"Notes about this circuit: what it does, how it works, what to try…\nThey are saved and shared with it."}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          if (v === notes) return;
          commit((d) => {
            if (v.trim()) d.notes = v;
            else delete d.notes;
          });
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setV(notes);
        }}
      />
      <span className="notes-count muted small">
        {v.length.toLocaleString()} / {NOTES_MAX.toLocaleString()}
      </span>
    </div>
  );
}

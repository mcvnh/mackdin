import { useEffect, useRef, useState } from "react";

/**
 * The text being typed into a field that saves on blur. An edit is never lost: if the field goes
 * away mid-edit (a click on the canvas clears the selection before the browser sends blur) or
 * switches to another value (another part selected), the edit is saved where it was made, with the
 * onCommit it was typed for.
 */
export function useDraft(value: string, onCommit: (v: string) => void) {
  const [v, setV] = useState(value);
  // what the field showed at its last render, and where an edit of it belongs
  const shown = useRef({ v, value, onCommit });
  useEffect(() => {
    shown.current = { v, value, onCommit };
  });
  useEffect(() => {
    setV(value);
    // runs before the field moves to a new value, and when it goes away
    return () => {
      const s = shown.current;
      if (s.v === s.value) return;
      s.value = s.v;
      s.onCommit(s.v);
    };
  }, [value]);
  return {
    v,
    setV,
    /** save the edit, if there is one (on blur) */
    commit() {
      if (v === value) return;
      shown.current.value = v; // saved: nothing left for the clean-up to save again
      onCommit(v);
    },
    /** put back what was there (Esc) */
    reset: () => setV(value),
  };
}

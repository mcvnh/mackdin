import { useEffect, useRef } from "react";
import { create } from "zustand";

interface Ask {
  title: string;
  message: string;
  ok: string;
  danger?: boolean;
  resolve(yes: boolean): void;
}

const useConfirm = create<{ ask: Ask | null }>(() => ({ ask: null }));

export const confirmOpen = () => !!useConfirm.getState().ask;

/** An in-app replacement for window.confirm: resolves true when the user picks `ok`. */
export function askConfirm(o: { title: string; message: string; ok: string; danger?: boolean }): Promise<boolean> {
  useConfirm.getState().ask?.resolve(false);
  return new Promise((resolve) => useConfirm.setState({ ask: { ...o, resolve } }));
}

export function ConfirmDialog() {
  const ask = useConfirm((s) => s.ask);
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!ask) return;
    const before = document.activeElement as HTMLElement | null;
    okRef.current?.focus();
    return () => before?.focus?.();
  }, [ask]);
  if (!ask) return null;
  const done = (yes: boolean) => {
    useConfirm.setState({ ask: null });
    ask.resolve(yes);
  };
  return (
    <div className="modal-backdrop confirm-backdrop" onPointerDown={(e) => e.target === e.currentTarget && done(false)}>
      <div
        className="modal confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-msg"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") done(false);
          if (e.key === "Tab") {
            // keep focus on the two buttons
            const bs = [...e.currentTarget.querySelectorAll("button")];
            const i = bs.indexOf(document.activeElement as HTMLButtonElement);
            e.preventDefault();
            bs[(i + (e.shiftKey ? bs.length - 1 : 1)) % bs.length]?.focus();
          }
        }}
      >
        <h2 id="confirm-title">{ask.title}</h2>
        <p id="confirm-msg">{ask.message}</p>
        <div className="confirm-actions">
          <button className="btn" onClick={() => done(false)}>
            Cancel
          </button>
          <button ref={okRef} className={`btn ${ask.danger ? "danger" : "primary"}`} onClick={() => done(true)}>
            {ask.ok}
          </button>
        </div>
      </div>
    </div>
  );
}

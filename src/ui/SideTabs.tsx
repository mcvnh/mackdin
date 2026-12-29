import { useProgram } from "../board/program";
import { useStore } from "../store/store";
import { lazyPart } from "./lazyPart";

// the editor for Python, loaded for circuits with a board
const Code = lazyPart(() => import("../board/CodePanel"));
export const CodePanel = () => <Code className="code-panel" fallback={<div className="code-panel" />} />;

/** Shows the program of the circuit's board: in the right panel, or below an embedded circuit, which has no right panel. */
export function openCode() {
  const st = useStore.getState();
  if (st.embed) return st.set({ bottomTab: "code", bottomOpen: true });
  // a drawer over the canvas on a phone
  if (window.matchMedia("(max-width: 900px)").matches) st.set({ sideTab: "code", drawer: "side" });
  else st.set({ sideTab: "code", hideSide: false });
}

/** The right panel's tabs, for a circuit with a programmable board. */
export function SideTabs({ first }: { first: string }) {
  const tab = useStore((s) => s.sideTab);
  const set = useStore((s) => s.set);
  const codeError = useProgram((s) => s.phase === "error");
  return (
    <div className="tabs" role="tablist" aria-label="Right panel">
      {(["props", "code"] as const).map((t) => (
        <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? " active" : ""}`} onClick={() => set({ sideTab: t })}>
          {t === "code" ? "Code" : first}
          {t === "code" && codeError && <span className="dot-err" aria-label="has errors" />}
        </button>
      ))}
    </div>
  );
}

/** The left edge of the right panel, to drag while it shows the code. */
export function SideResize() {
  const set = useStore((s) => s.set);
  return (
    <div
      className="side-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize code panel"
      onPointerDown={(e) => {
        e.preventDefault();
        const startX = e.clientX;
        // as wide as it is shown: the page may have had less room than was asked for
        const startW = e.currentTarget.parentElement!.offsetWidth;
        const move = (ev: PointerEvent) => set({ codeW: Math.round(Math.min(window.innerWidth * 0.7, Math.max(300, startW + startX - ev.clientX))) });
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          localStorage.setItem("mackdin:codeW", String(useStore.getState().codeW));
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    />
  );
}

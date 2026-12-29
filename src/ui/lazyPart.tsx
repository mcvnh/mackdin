import { useEffect, useState, type ComponentType, type ReactNode } from "react";

/** How long to wait before looking again for a file that didn't load. */
const AGAIN = 1500;

let loading = 0;
/** Is one of these parts being fetched? They say themselves when it fails (src/main.tsx has a message for the rest). */
export const partLoading = () => loading > 0;

/**
 * A part of the page that is fetched when it's first shown. For a moment at each release its file can be
 * missing, as it is for a page left open over one. React's own lazy() would take the whole editor down for
 * that, so this looks a second time, and then says so in the part's own place: the board stays as it is.
 */
export function lazyPart(load: () => Promise<{ default: ComponentType }>) {
  let ready: ComponentType | null = null;
  const fetchPart = async () => {
    loading++;
    try {
      ready = (await load()).default;
    } finally {
      loading--;
    }
  };
  return function Part({ fallback = null, className = "" }: { fallback?: ReactNode; className?: string }) {
    const [state, setState] = useState<"loading" | "ready" | "failed">(ready ? "ready" : "loading");
    useEffect(() => {
      if (ready) return setState("ready");
      let gone = false;
      let timer = 0;
      const done = (s: "ready" | "failed") => !gone && setState(s);
      fetchPart().then(
        () => done("ready"),
        () => {
          if (gone) return;
          timer = window.setTimeout(() => void fetchPart().then(() => done("ready"), () => done("failed")), AGAIN);
        },
      );
      return () => {
        gone = true;
        clearTimeout(timer);
      };
    }, []);
    if (state === "ready" && ready) {
      const Ready = ready;
      return <Ready />;
    }
    if (state === "failed")
      return (
        <div className={`part-missing ${className}`} role="alert">
          <p>This part of MackDin didn't load. There may be a new version, or your connection dropped. Your circuit hasn't changed.</p>
          <button className="btn primary" onClick={() => location.reload()}>
            Reload the page
          </button>
        </div>
      );
    return fallback;
  };
}

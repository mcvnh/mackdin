// first: moves data saved under the old name before anything reads storage
import "./io/migrate";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { useStore } from "./store/store";
import "./styles.css";

// A page left open over a release asks for a part of the app that the new build has under another name.
// Reloading is up to the user: they may be in the middle of something.
window.addEventListener("vite:preloadError", () => useStore.getState().showToast("MackDin was updated while this page was open. Reload the page to use this."));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

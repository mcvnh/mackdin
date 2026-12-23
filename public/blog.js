/* The blog's circuits (worker/blogPages.ts): "Run it here" swaps a circuit's picture for the live simulator, which is
   too large to load for everyone who opens the page. Without this file, "Open in the editor" still works. */
for (const button of document.querySelectorAll("[data-run]")) {
  button.hidden = false;
  button.addEventListener("click", () => {
    const frame = button.closest("[data-embed]");
    const live = document.createElement("iframe");
    live.src = frame.dataset.embed;
    live.title = `${frame.dataset.title}: live circuit`;
    live.tabIndex = 0;
    frame.classList.add("live");
    frame.replaceChildren(live);
    live.focus();
  });
}

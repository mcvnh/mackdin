/* Shared by the help center, the blog and the legal pages: the theme button, dialogs that close, and larger pictures.
   Pages work without this file; the theme button starts hidden. */
(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

  /* ---------- theme: the same setting and order as the editor (src/ui/theme.ts) ---------- */
  const KEY = "mackdin:theme";
  const NEXT = { system: "light", light: "dark", dark: "system" };
  const LABEL = { system: "System theme", light: "Light theme", dark: "Dark theme" };
  const darkMedia = matchMedia("(prefers-color-scheme: dark)");
  const themeButton = $("[data-theme-button]");
  themeButton.hidden = false;
  let pref = "system";
  try {
    const saved = localStorage.getItem(KEY) || localStorage.getItem("opencircuit:theme");
    if (saved === "light" || saved === "dark") pref = saved;
  } catch {}
  const showTheme = () => {
    document.documentElement.dataset.theme = pref === "system" ? (darkMedia.matches ? "dark" : "light") : pref;
    themeButton.dataset.pref = pref;
    themeButton.title = `${LABEL[pref]}. Switch to ${LABEL[NEXT[pref]]}`;
    themeButton.setAttribute("aria-label", `Theme: ${themeButton.title}`);
  };
  themeButton.addEventListener("click", () => {
    pref = NEXT[pref];
    try {
      localStorage.removeItem("opencircuit:theme");
      if (pref === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, pref);
    } catch {}
    showTheme();
  });
  darkMedia.addEventListener("change", showTheme);
  showTheme();

  /* ---------- dialogs ---------- */
  for (const d of $$("dialog"))
    d.addEventListener("click", (e) => {
      // a click on the dialog itself is a click on its backdrop
      if (e.target === d || e.target.closest("[data-close]")) d.close();
    });

  /* ---------- pictures: open larger, on the page ---------- */
  const viewer = $("#viewer");
  document.addEventListener("click", (e) => {
    const shot = e.target.closest?.("a.shot");
    if (!shot || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const small = $("img", shot);
    const big = $("img", viewer);
    big.src = shot.href;
    big.alt = small.alt;
    big.width = small.getAttribute("width");
    big.height = small.getAttribute("height");
    viewer.showModal();
  });
})();

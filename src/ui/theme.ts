export type ThemePref = "system" | "light" | "dark";
export type Theme = "light" | "dark";

const KEY = "opencircuit:theme";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

export function loadPref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "dark" ? v : "system";
}

export const resolveTheme = (pref: ThemePref): Theme => (pref === "system" ? (media().matches ? "dark" : "light") : pref);

/** Set data-theme on <html>; animate only for user-initiated switches. */
export function applyTheme(pref: ThemePref, animate = false): Theme {
  const theme = resolveTheme(pref);
  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-anim");
    setTimeout(() => root.classList.remove("theme-anim"), 250);
  }
  root.dataset.theme = theme;
  if (pref === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, pref);
  return theme;
}

/** Call back when the OS theme changes (only matters while following the system). */
export function onSystemThemeChange(cb: () => void) {
  media().addEventListener("change", cb);
}

export const NEXT: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };
export const LABEL: Record<ThemePref, string> = { system: "System theme", light: "Light theme", dark: "Dark theme" };

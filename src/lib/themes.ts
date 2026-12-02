/**
 * Color themes. Each one recolors the background washes and the accent; the
 * values live in globals.css under html[data-theme="<id>"]. The choice is kept
 * per device in localStorage and applied before first paint (see layout.tsx).
 */
export const THEMES = [
  { id: "lavender", label: "Lavender", swatch: ["#7eb3ad", "#a796dc"] },
  { id: "ocean", label: "Ocean", swatch: ["#4fb3b0", "#6f8fd8"] },
  { id: "sunset", label: "Sunset", swatch: ["#e3c27a", "#d77f9a"] },
  { id: "rose", label: "Rose", swatch: ["#e6a7b0", "#c785c9"] },
  { id: "forest", label: "Forest", swatch: ["#8fb07a", "#6fa8a0"] },
  { id: "midnight", label: "Midnight", swatch: ["#3f6472", "#5b4a86"] },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const THEME_KEY = "dechat-theme";

/** Runs inline in <head> so the saved theme is on <html> before anything paints. */
export const THEME_BOOT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t&&${JSON.stringify(
  THEMES.map((t) => t.id),
)}.indexOf(t)>-1)document.documentElement.dataset.theme=t}catch(e){}`;

export function currentTheme(): ThemeId {
  if (typeof document === "undefined") return "lavender";
  const t = document.documentElement.dataset.theme;
  return THEMES.some((x) => x.id === t) ? (t as ThemeId) : "lavender";
}

const listeners = new Set<() => void>();

/** For useSyncExternalStore: re-render when the theme changes. */
export function subscribeTheme(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function setTheme(id: ThemeId) {
  document.documentElement.dataset.theme = id;
  try {
    localStorage.setItem(THEME_KEY, id);
  } catch {}
  listeners.forEach((fn) => fn());
}

/**
 * Appearance: the overall look, on <html data-mode>. "auto" follows the phone's
 * light/dark setting. The color theme still picks the accent (and the washes in Colorful).
 */
export const APPEARANCES = [
  { id: "colorful", label: "Colorful" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  { id: "auto", label: "Auto" },
] as const;

export type AppearanceId = (typeof APPEARANCES)[number]["id"];

export const APPEARANCE_KEY = "dechat-appearance";

/** Runs inline in <head>: sets data-mode before paint, follows the system while on Auto, and tints the browser bar. */
export const APPEARANCE_BOOT = `(function(){var K=${JSON.stringify(APPEARANCE_KEY)};var q=matchMedia("(prefers-color-scheme: light)");
function apply(){var p="colorful";try{p=localStorage.getItem(K)||"colorful"}catch(e){}
var m=p==="auto"?(q.matches?"light":"dark"):(p==="dark"||p==="light"?p:"colorful");var d=document.documentElement;d.dataset.mode=m;
var t=document.querySelector('meta[name="theme-color"]');if(t)t.setAttribute("content",m==="light"?"#f2f2f5":"#000000")}
window.__dechatAppearance=apply;apply();q.addEventListener("change",apply);document.addEventListener("DOMContentLoaded",apply)})()`;

export function currentAppearance(): AppearanceId {
  try {
    const p = localStorage.getItem(APPEARANCE_KEY);
    if (APPEARANCES.some((a) => a.id === p)) return p as AppearanceId;
  } catch {}
  return "colorful";
}

export function setAppearance(id: AppearanceId) {
  try {
    localStorage.setItem(APPEARANCE_KEY, id);
  } catch {}
  (window as unknown as { __dechatAppearance?: () => void }).__dechatAppearance?.();
  listeners.forEach((fn) => fn());
}

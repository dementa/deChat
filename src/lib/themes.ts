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

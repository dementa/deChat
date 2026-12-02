"use client";

import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Image as ImageIcon, Lock, Moon, Settings, Sun } from "lucide-react";
import { APPEARANCES, THEMES, currentAppearance, currentTheme, setAppearance, setTheme, subscribeTheme, type AppearanceId, type ThemeId } from "@/lib/themes";
import { EncryptionSheet } from "./secure-gate";
import { useHome } from "./stores";
import { WallpaperSheet } from "./wallpaper";

/** What's on screen right now: light, or one of the dark looks. */
function isLight(a: AppearanceId) {
  if (a === "light") return true;
  if (a === "auto") return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches;
  return false;
}

const useAppearance = () => useSyncExternalStore(subscribeTheme, currentAppearance, () => "colorful" as AppearanceId);

const round =
  "grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full bg-black/20 text-white ring-1 ring-white/25 backdrop-blur-md transition active:scale-95";

/** Sun / moon button next to the search bar: one tap between light and dark. */
export function ThemeToggle() {
  const a = useAppearance();
  const light = isLight(a);
  return (
    <button onClick={() => setAppearance(light ? "dark" : "light")} aria-label={light ? "Switch to dark" : "Switch to light"} className={round}>
      {light ? <Moon className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden /> : <Sun className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />}
    </button>
  );
}

/** Settings button next to the search bar: the settings people change most, one tap away. */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label="Settings" className={round}>
        <Settings className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
      </button>
      {open && <QuickSettings onClose={() => setOpen(false)} />}
    </>
  );
}

function QuickSettings({ onClose }: { onClose: () => void }) {
  const appearance = useAppearance();
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => "lavender" as ThemeId);
  const [sub, setSub] = useState<"wallpaper" | "encryption" | null>(null);
  const openTab = useHome((s) => s.openTab);
  const row = "flex w-full items-center gap-3 border-b border-white/[0.07] px-4 py-3.5 text-left text-[15px] last:border-b-0";

  if (sub === "wallpaper") return <WallpaperSheet chatId="" onClose={() => setSub(null)} />;
  if (sub === "encryption") return <EncryptionSheet onClose={() => setSub(null)} />;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Quick settings"
        onClick={(e) => e.stopPropagation()}
        className="w-full rounded-t-[28px] bg-ui-base px-4 pb-[max(env(safe-area-inset-bottom),20px)] pt-5 text-white ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:max-w-md sm:rounded-[28px]"
      >
        <div className="mb-4 flex items-center justify-between px-1">
          <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Settings</h2>
          <button onClick={onClose} className="h-9 rounded-full bg-white/10 px-4 text-[14px] font-medium">
            Done
          </button>
        </div>

        <p className="mb-2 px-1 text-[13px] font-semibold text-white/55">Appearance</p>
        <div className="grid grid-cols-4 gap-1 rounded-full bg-black/30 p-1 ring-1 ring-white/10" role="radiogroup" aria-label="Appearance">
          {APPEARANCES.map((a) => (
            <button
              key={a.id}
              role="radio"
              aria-checked={appearance === a.id}
              onClick={() => setAppearance(a.id)}
              className={`h-9 rounded-full text-[13px] font-medium transition ${appearance === a.id ? "bg-white text-black" : "text-white/70"}`}
            >
              {a.label}
            </button>
          ))}
        </div>

        <p className="mb-2 mt-5 px-1 text-[13px] font-semibold text-white/55">{appearance === "colorful" ? "Colors" : "Accent color"}</p>
        <div className="flex flex-wrap gap-3 px-1">
          {THEMES.map((t) => (
            <button
              key={t.id}
              onClick={() => setTheme(t.id)}
              aria-label={`${t.label} colors`}
              aria-pressed={theme === t.id}
              className={`h-10 w-10 rounded-full transition active:scale-90 ${theme === t.id ? "ring-2 ring-white ring-offset-2 ring-offset-ui-base" : "ring-1 ring-white/15"}`}
              style={{ background: `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[1]})` }}
            />
          ))}
        </div>

        <div className="mt-5 overflow-hidden rounded-[20px] bg-ui-raised">
          <button className={row} onClick={() => setSub("wallpaper")}>
            <ImageIcon className="h-5 w-5 text-white/80" strokeWidth={1.8} aria-hidden />
            <span className="flex-1">Chat wallpaper</span>
            <ChevronRight className="h-4 w-4 text-white/35" aria-hidden />
          </button>
          <button className={row} onClick={() => setSub("encryption")}>
            <Lock className="h-5 w-5 text-white/80" strokeWidth={1.8} aria-hidden />
            <span className="flex-1">Encryption & PIN</span>
            <ChevronRight className="h-4 w-4 text-white/35" aria-hidden />
          </button>
          <button
            className={row}
            onClick={() => {
              onClose();
              openTab("me");
            }}
          >
            <Settings className="h-5 w-5 text-white/80" strokeWidth={1.8} aria-hidden />
            <span className="flex-1">All settings</span>
            <span className="text-[12.5px] text-white/45">Profile, notifications, login…</span>
            <ChevronRight className="h-4 w-4 text-white/35" aria-hidden />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

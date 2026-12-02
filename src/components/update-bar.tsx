"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useCall } from "./call";

const MINE = process.env.NEXT_PUBLIC_BUILD ?? "dev";

/** Is a newer version of deChat live? (An installed app can stay open on old code for days.) */
async function behind() {
  if (MINE === "dev") return false;
  try {
    const { build } = (await (await fetch("/api/version", { cache: "no-store" })).json()) as { build: string };
    return !!build && build !== MINE;
  } catch {
    return false;
  }
}

/** Safe to reload now: not on a call, not halfway through typing something. */
function canReload() {
  const call = useCall.getState().status;
  if (call !== "idle" && call !== "ended") return false;
  const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  return !(el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT") && el.value.trim());
}

/**
 * Keeps the app on the latest version: checks when it comes back to the screen (and every
 * 15 min). Reloads by itself if that's safe, otherwise shows a bar to tap.
 */
export function UpdateBar() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    let hiddenAt = 0;
    const check = async (fromBackground: boolean) => {
      if (!(await behind())) return;
      if (fromBackground && canReload()) return window.location.reload();
      setStale(true);
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else void check(hiddenAt > 0 && Date.now() - hiddenAt > 10_000);
    };
    document.addEventListener("visibilitychange", onVis);
    const t = window.setInterval(() => void check(false), 15 * 60_000);
    void check(true);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(t);
    };
  }, []);
  if (!stale) return null;
  return (
    <button
      onClick={() => window.location.reload()}
      className="fixed left-1/2 top-[max(env(safe-area-inset-top),10px)] z-[96] -translate-x-1/2 rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-black shadow-lg ring-1 ring-black/10"
    >
      <Sparkles className="mr-1.5 inline h-4 w-4 -translate-y-px" />New version of deChat · Tap to update
    </button>
  );
}

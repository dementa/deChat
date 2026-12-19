"use client";

import { Check, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { CloseIcon } from "./icons";

/** Chrome/Edge/Android's install event (not in the TS DOM lib). */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

type Platform = "ios-safari" | "ios-other" | "ios-inapp" | "android" | "desktop";

const DISMISS_KEY = "dechat:install-dismissed";
const DISMISS_DAYS = 3;
export const OPEN_INSTALL_EVENT = "dechat:install";
/** Android has a real native app — send Android users there, not to the PWA. */
const ANDROID_APP_URL = "/apps";

function detect(): Platform {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) {
    if (/FBAN|FBAV|Instagram|Line\/|Snapchat|TikTok|musical_ly|LinkedInApp|Twitter/i.test(ua)) return "ios-inapp";
    if (/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)) return "ios-other";
    return "ios-safari";
  }
  return /Android/i.test(ua) ? "android" : "desktop";
}

const isInstalled = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

function recentlyDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    return Date.now() - at < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

/** True while a must-see sheet (welcome, attach Gmail) is up: the install banner waits. */
export const useInstallHold = create<{ held: boolean }>(() => ({ held: false }));

/** Opens the install sheet from anywhere (e.g. the account menu). */
export const openInstall = () => window.dispatchEvent(new Event(OPEN_INSTALL_EVENT));

/** Can this device still install the app? (false once it's running installed) */
export function useCanInstall() {
  const [can, setCan] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setCan(!isInstalled()), 0);
    return () => window.clearTimeout(t);
  }, []);
  return can;
}

/**
 * Install banner + how-to sheet.
 * Android / desktop Chrome & Edge: one-tap native install.
 * iPhone / iPad: Apple has no install API, so we show the Share → Add to Home Screen steps.
 */
export function InstallPrompt() {
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [deferred, setDeferred] = useState<InstallEvent | null>(null);
  const [banner, setBanner] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [installed, setInstalled] = useState(false);
  const held = useInstallHold((s) => s.held);

  useEffect(() => {
    if (isInstalled()) return;
    const p = detect();

    const onPrompt = (e: Event) => {
      e.preventDefault(); // we show our own button instead of Chrome's mini-bar
      setDeferred(e as InstallEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setBanner(false);
      setSheet(false);
    };
    const onOpen = () => setSheet(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    window.addEventListener(OPEN_INSTALL_EVENT, onOpen);

    // Give the page a moment to settle before asking.
    const t = window.setTimeout(() => {
      setPlatform(p);
      if (!recentlyDismissed() && p !== "desktop") setBanner(true);
    }, 2500);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      window.removeEventListener(OPEN_INSTALL_EVENT, onOpen);
    };
  }, []);

  // Desktop: only offer when the browser can actually install.
  const showBanner = !installed && !held && (banner || (platform === "desktop" && !!deferred && !recentlyDismissed()));

  const dismiss = () => {
    setBanner(false);
    setSheet(false);
    setDeferred((d) => (platform === "desktop" ? null : d));
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
  };

  const install = async () => {
    // Android: we ship a real native app, so send people to the download page
    // instead of installing the web PWA.
    if (platform === "android") {
      window.location.href = ANDROID_APP_URL;
      return;
    }
    if (deferred) {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      setDeferred(null);
      if (outcome === "accepted") {
        setBanner(false);
        return;
      }
    }
    setSheet(true); // iOS, or a browser without the install API: show the steps
  };

  const android = platform === "android";

  if (installed || (!showBanner && !sheet)) return null;

  return createPortal(
    <>
      {showBanner && !sheet && (
        <div className="fixed inset-x-3 bottom-[max(env(safe-area-inset-bottom),12px)] z-[60] mx-auto max-w-md animate-[sheet-up_260ms_ease-out] lg:bottom-auto lg:left-auto lg:right-6 lg:top-6 lg:mx-0 lg:w-[380px] lg:animate-[fade-in_200ms_ease-out]">
          <div className="flex items-center gap-3 rounded-[22px] bg-ui-raised/95 p-3 pr-2 shadow-2xl ring-1 ring-white/12 backdrop-blur-xl">
            {/* eslint-disable-next-line @next/next/no-img-element -- static app icon */}
            <img src="/icons/icon-192.png" alt="" className="h-12 w-12 shrink-0 rounded-[13px]" />
            <div className="min-w-0 flex-1">
              <p className="text-[14.5px] font-semibold">{android ? "Get the deChat app" : "Install deChat"}</p>
              <p className="text-[12px] leading-snug text-white/55">
                {android ? "The real Android app — faster, with notifications." : "Full screen, home-screen icon, opens instantly."}
              </p>
            </div>
            <button
              onClick={install}
              className="h-9 shrink-0 rounded-full bg-white px-4 text-[13px] font-semibold text-black transition active:scale-95"
            >
              {android ? "Get app" : deferred ? "Install" : "How?"}
            </button>
            <button onClick={dismiss} aria-label="Not now" className="grid h-9 w-8 shrink-0 place-items-center text-white/45 hover:text-white/80">
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {sheet && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/65 backdrop-blur-sm sm:items-stretch sm:justify-end sm:p-0" onClick={() => setSheet(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install deChat"
            onClick={(e) => e.stopPropagation()}
            className="side-sheet w-full max-w-md rounded-t-[28px] bg-ui-field px-6 pb-[max(env(safe-area-inset-bottom),24px)] pt-6 ring-1 ring-white/10 animate-[sheet-up_240ms_ease-out] sm:rounded-[28px] sm:pb-6"
          >
            <div className="flex items-start gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- static app icon */}
              <img src="/icons/icon-192.png" alt="" className="h-14 w-14 rounded-[15px]" />
              <div className="min-w-0 flex-1">
                <h2 className="text-[19px] font-semibold tracking-[-0.02em]">{android ? "Get the deChat app" : "Install deChat"}</h2>
                <p className="mt-0.5 text-[13px] text-white/55">
                  {android
                    ? "The native Android app — download and install in seconds."
                    : "Get the app on your home screen. It\u2019s free and takes 10 seconds."}
                </p>
              </div>
              <button onClick={() => setSheet(false)} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full bg-white/10">
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>
            <Steps platform={platform ?? "desktop"} canPrompt={!!deferred} onInstall={install} />
            <button onClick={dismiss} className="mt-5 w-full py-2 text-center text-[13px] text-white/45 hover:text-white/70">
              Not now
            </button>
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}

function Steps({ platform, canPrompt, onInstall }: { platform: Platform; canPrompt: boolean; onInstall: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
    } catch {}
  };

  // Android ships a real native app — download it instead of the web PWA.
  // (Checked before canPrompt so Chrome's PWA install is never offered here.)
  if (platform === "android") {
    return (
      <>
        <button onClick={onInstall} className="mt-6 h-12 w-full rounded-full bg-white text-[15px] font-semibold text-black active:scale-[0.98]">
          Download the Android app
        </button>
        <p className="mt-3 text-center text-[12.5px] text-white/55">Opens the download page. You may need to allow installing from your browser.</p>
      </>
    );
  }

  if (canPrompt) {
    return (
      <button onClick={onInstall} className="mt-6 h-12 w-full rounded-full bg-white text-[15px] font-semibold text-black active:scale-[0.98]">
        Install app
      </button>
    );
  }

  if (platform === "ios-inapp") {
    return (
      <ol className="mt-6 space-y-4">
        <Step n={1}>
          This app browser can&apos;t install apps. Tap <b>⋯</b> or the menu, then <b>Open in Safari</b>.
        </Step>
        <Step n={2}>Or copy the link and paste it into Safari:</Step>
        <button onClick={copy} className="h-11 w-full rounded-full bg-white/10 text-[14px] font-semibold ring-1 ring-white/15">
          {copied ? <>Link copied<Check className="mx-1 inline h-4 w-4 -translate-y-px" />Now open Safari</> : "Copy link"}
        </button>
      </ol>
    );
  }

  if (platform === "ios-safari" || platform === "ios-other") {
    const where = platform === "ios-safari" ? "at the bottom of Safari (or top on iPad)" : "in the address bar";
    return (
      <ol className="mt-6 space-y-4">
        <Step n={1}>
          Tap the <b>Share</b> button <ShareGlyph /> {where}. On newer iPhones, tap <b>⋯</b> first, then <b>Share</b>.
        </Step>
        <Step n={2}>
          Scroll down and tap <b>Add to Home Screen</b> <AddGlyph />.
        </Step>
        <Step n={3}>
          Tap <b>Add</b> in the top-right corner. deChat appears on your home screen.
        </Step>
        {platform === "ios-other" && (
          <p className="rounded-2xl bg-white/[0.05] px-4 py-3 text-[12.5px] text-white/60">
            Don&apos;t see it? Open this page in <b className="text-white/80">Safari</b> and try again.
          </p>
        )}
      </ol>
    );
  }

  return (
    <ol className="mt-6 space-y-4">
      <Step n={1}>
        In Chrome or Edge, click the <b>install icon</b> at the right end of the address bar.
      </Step>
      <Step n={2}>
        In Safari on Mac: <b>File <ChevronRight className="inline h-3.5 w-3.5 -translate-y-px" /> Add to Dock</b>.
      </Step>
    </ol>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3.5">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--accent-strong)] text-[13px] font-bold text-black">{n}</span>
      <p className="pt-0.5 text-[14.5px] leading-relaxed text-white/85">{children}</p>
    </li>
  );
}

/** iOS share icon (square with an up arrow). */
const ShareGlyph = () => (
  <span className="mx-0.5 inline-grid h-7 w-7 translate-y-1.5 place-items-center rounded-lg bg-white/12 text-[#4da3ff]">
    <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-label="Share">
      <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" />
      <path d="M8 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5H16" />
    </svg>
  </span>
);

/** iOS "Add to Home Screen" icon (plus in a rounded square). */
const AddGlyph = () => (
  <span className="mx-0.5 inline-grid h-7 w-7 translate-y-1.5 place-items-center rounded-lg bg-white/12">
    <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-label="Add">
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8.5v7M8.5 12h7" />
    </svg>
  </span>
);

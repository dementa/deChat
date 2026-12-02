"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "./icons";

const DISMISS_KEY = "dechat:notify-dismissed";
const INSTALL_DISMISS_KEY = "dechat:install-dismissed";
const DISMISS_DAYS = 3;
const OFF_KEY = "dechat:push-off"; // the person switched notifications off on this device

const setOff = (off: boolean) => {
  try {
    if (off) localStorage.setItem(OFF_KEY, "1");
    else localStorage.removeItem(OFF_KEY);
  } catch {}
};
const isOff = () => {
  try {
    return localStorage.getItem(OFF_KEY) === "1";
  } catch {
    return false;
  }
};

export type PushState = "unsupported" | "default" | "granted" | "denied";

export const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const isInstalled = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function urlBase64ToBytes(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await fetch("/api/push").then((r) => r.json());
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(publicKey) });
  await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });
}

/** Close this chat's notifications on this device (it was just read, here or elsewhere). */
export function clearNotifications(conversationId: string) {
  if (!pushSupported()) return;
  navigator.serviceWorker
    .getRegistration()
    .then((reg) => reg?.getNotifications({ tag: `chat-${conversationId}` }))
    .then((list) => list?.forEach((n) => n.close()))
    .catch(() => {});
}

/** Ask permission (must run from a tap) and register this device. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "default";
  await subscribe();
  setOff(false);
  return "granted";
}

/** Turn notifications off on this device from the menu. */
export async function turnOffPush() {
  setOff(true);
  await disablePush();
}

/** Stop pushes to this device (used on log out, so the next person doesn't get your messages). */
export async function disablePush() {
  if (!pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {});
    await sub.unsubscribe();
  } catch {}
}

/** Current permission, kept in sync. */
export function usePushState() {
  const [state, setState] = useState<PushState>("unsupported");
  const refresh = useCallback(() => {
    if (!pushSupported()) return setState("unsupported");
    const permission = Notification.permission as PushState;
    setState(permission === "granted" && isOff() ? "default" : permission);
  }, []);
  useEffect(() => {
    const t = window.setTimeout(refresh, 0);
    return () => window.clearTimeout(t);
  }, [refresh]);
  return [state, setState, refresh] as const;
}

const dismissedRecently = (key: string) => {
  try {
    return Date.now() - Number(localStorage.getItem(key) ?? 0) < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
};

/**
 * Signed-in only. Keeps this device's subscription fresh, follows notification taps,
 * and asks to turn notifications on — right after install (iPhone needs the app installed first).
 */
export function NotificationPrompt() {
  const router = useRouter();
  const [state, setState] = usePushState();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pushSupported()) return;
    // Already allowed: make sure this device is registered for the signed-in user. Again whenever
    // the app comes back to the front (an installed app is resumed, not reloaded), because the
    // browser can drop or rotate a subscription while it sleeps.
    let lastSync = 0;
    const sync = () => {
      if (Notification.permission !== "granted" || isOff() || document.visibilityState !== "visible") return;
      if (Date.now() - lastSync < 10 * 60_000) return;
      lastSync = Date.now();
      subscribe().catch((e) => {
        lastSync = 0;
        console.warn("[push] re-register failed:", e);
      });
    };
    sync();
    document.addEventListener("visibilitychange", sync);

    // A notification was tapped while the app was open in the background.
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "open" && typeof e.data.url === "string") router.push(new URL(e.data.url).pathname);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);

    const t = window.setTimeout(() => {
      if (Notification.permission !== "default" || dismissedRecently(DISMISS_KEY)) return;
      // Installed app: ask now. In a browser tab: ask once the install offer is out of the way.
      // iPhone only supports push inside the installed app.
      if (isInstalled() || (!isIOS() && dismissedRecently(INSTALL_DISMISS_KEY))) setShow(true);
    }, 3000);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", sync);
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, [router]);

  const turnOn = async () => {
    setBusy(true);
    try {
      setState(await enablePush());
    } catch {
      setState(pushSupported() ? (Notification.permission as PushState) : "unsupported");
    } finally {
      setBusy(false);
      setShow(false);
    }
  };

  const dismiss = () => {
    setShow(false);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
  };

  if (!show || state !== "default") return null;

  return createPortal(
    <div className="fixed inset-x-3 bottom-[max(env(safe-area-inset-bottom),12px)] z-[60] mx-auto max-w-md animate-[sheet-up_260ms_ease-out] lg:bottom-auto lg:left-auto lg:right-6 lg:top-6 lg:mx-0 lg:w-[380px] lg:animate-[fade-in_200ms_ease-out]">
      <div className="rounded-[22px] bg-ui-raised/95 p-4 shadow-2xl ring-1 ring-white/12 backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[13px] bg-[var(--accent-strong)] text-black">
            <BellIcon className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[14.5px] font-semibold">Turn on notifications</p>
            <p className="mt-0.5 text-[12.5px] leading-snug text-white/55">
              Know right away when someone messages you or asks to join your circle.
            </p>
          </div>
          <button onClick={dismiss} aria-label="Not now" className="grid h-8 w-8 shrink-0 place-items-center text-white/45 hover:text-white/80">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3.5 flex gap-2">
          <button onClick={dismiss} className="h-10 flex-1 rounded-full bg-white/[0.08] text-[13.5px] font-semibold ring-1 ring-white/10">
            Not now
          </button>
          <button
            onClick={turnOn}
            disabled={busy}
            className="h-10 flex-1 rounded-full bg-white text-[13.5px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60"
          >
            {busy ? "Turning on…" : "Turn on"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export const BellIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <path d="M6 9a6 6 0 1 1 12 0c0 4.5 1.5 6.5 2.5 7.5h-17C4.5 15.5 6 13.5 6 9z" />
    <path d="M10 19.5a2.2 2.2 0 0 0 4 0" />
  </svg>
);

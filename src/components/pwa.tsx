"use client";

import { useEffect } from "react";

/** Registers the service worker and keeps the app feeling native (no pinch/double-tap zoom). */
export function Pwa() {
  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }

    // iOS Safari ignores user-scalable=no; block its pinch gestures directly.
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", stop);
    document.addEventListener("gesturechange", stop);
    // Block double-tap zoom without delaying single taps.
    let lastTouch = 0;
    const onTouchEnd = (e: TouchEvent) => {
      const now = Date.now();
      if (now - lastTouch < 300 && !(e.target as HTMLElement).closest("input, textarea")) e.preventDefault();
      lastTouch = now;
    };
    document.addEventListener("touchend", onTouchEnd, { passive: false });
    return () => {
      document.removeEventListener("gesturestart", stop);
      document.removeEventListener("gesturechange", stop);
      document.removeEventListener("touchend", onTouchEnd);
    };
  }, []);
  return null;
}

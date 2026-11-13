"use client";

import { useSyncExternalStore } from "react";

/**
 * True while the on-screen keyboard is up (phones). The keyboard covers the home-indicator
 * area, so the bottom safe-area padding should be dropped then; otherwise iOS shows a black
 * gap between the input and the keyboard.
 */
function subscribe(cb: () => void) {
  const vv = window.visualViewport;
  vv?.addEventListener("resize", cb);
  window.addEventListener("resize", cb);
  document.addEventListener("focusin", cb);
  document.addEventListener("focusout", cb);
  return () => {
    vv?.removeEventListener("resize", cb);
    window.removeEventListener("resize", cb);
    document.removeEventListener("focusin", cb);
    document.removeEventListener("focusout", cb);
  };
}

function snapshot() {
  const vv = window.visualViewport;
  if (vv && window.innerHeight - vv.height > 120) return true; // iOS: visual viewport shrinks
  // Android / fallback: a text field is focused on a touch screen.
  const el = document.activeElement;
  const typing = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["range", "checkbox", "radio", "file", "button"].includes(el.type));
  return typing && window.matchMedia("(pointer: coarse)").matches;
}

export function useKeyboardOpen() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

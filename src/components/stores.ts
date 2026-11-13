"use client";

import { create } from "zustand";

/* Home screen UI: which tab is showing, the Circle tab's search, the + menu. */

export type HomeTab = "chats" | "circle" | "duets" | "games" | "me";

type HomeState = {
  tab: HomeTab;
  /** Circle tab: what to search for when opened; `key` bumps to remount it fresh. */
  circle: { query: string; focus: boolean; key: number };
  actionsOpen: boolean;
  editingProfile: boolean;
  /** Someone challenged me to a game I haven't looked at yet (the dot on the Games tab). */
  gamesDot: boolean;
  setGamesDot: (on: boolean) => void;
  openTab: (tab: HomeTab, opts?: { focus?: boolean; query?: string }) => void;
  setActionsOpen: (open: boolean) => void;
  setEditingProfile: (open: boolean) => void;
};

export const useHome = create<HomeState>((set, get) => ({
  tab: "chats",
  circle: { query: "", focus: false, key: 0 },
  actionsOpen: false,
  editingProfile: false,
  gamesDot: false,
  setGamesDot: (gamesDot) => set({ gamesDot }),
  openTab: (tab, opts = {}) => {
    const { circle, tab: current } = get();
    const fresh = tab === "circle" && (opts.focus || opts.query !== undefined || current !== "circle");
    set({
      tab,
      actionsOpen: false,
      ...(tab === "games" ? { gamesDot: false } : {}),
      ...(fresh ? { circle: { query: opts.query ?? "", focus: !!opts.focus, key: circle.key + 1 } } : {}),
    });
  },
  setActionsOpen: (actionsOpen) => set({ actionsOpen }),
  setEditingProfile: (editingProfile) => set({ editingProfile }),
}));

/* Duet player: fast-changing playback state. Components subscribe to just the
   slice they show, so the once-a-second clock only re-renders the clocks. */

type DuetPlayerState = {
  /** Chat whose Duet this device is listening to. */
  joined: string | null;
  time: number;
  duration: number;
  /** The phone paused us (call, other app, autoplay rule): a tap resumes. */
  needsTap: boolean;
  /** Why the current video can't play (YouTube refused it), if so. */
  error: string | null;
};

export const useDuetPlayer = create<DuetPlayerState>(() => ({
  joined: null,
  time: 0,
  duration: 0,
  needsTap: false,
  error: null,
}));

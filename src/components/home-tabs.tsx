"use client";

import { Check, ChevronRight, Image as ImageIcon, LayoutDashboard, Lock, Pause, Phone, Play, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Avatar } from "./avatar";
import { useChat } from "./chat-store";
import { useDuet } from "./duet";
import { AccountSheet, useAccount } from "./account-sheet";
import {
  ChatPlusIcon,
  DownloadIcon,
  GamepadIcon,
  HeadphonesIcon,
  HomeIcon,
  LogoutIcon,
  PlusIcon,
  SearchIcon,
  ShareIcon,
  UserIcon,
  UsersIcon,
  TvIcon,
  StoryIcon,
  SparkleIcon,
} from "./icons";
import { openInstall, useCanInstall } from "./install-prompt";
import { shareInvite } from "./new-chat";
import { BellIcon, enablePush, turnOffPush, usePushState } from "./notifications";
import { EditProfile } from "./profile-editor";
import { NewRoomSheet } from "./room-sheets";
import { useHome, type HomeTab } from "./stores";
import { useKeyboardOpen } from "./use-keyboard";
import { openComposer, useStories } from "./stories";
import { APPEARANCES, THEMES, currentAppearance, currentTheme, setAppearance, setTheme, subscribeTheme, type AppearanceId, type ThemeId } from "@/lib/themes";
import { WallpaperSheet } from "./wallpaper";
import { EncryptionSheet } from "./secure-gate";
import { useSecure } from "./secure";
import { openAiPanel, useAiNotes } from "./ai-trainer";


/** Space to leave under scrolling lists so the floating bar never covers the last row. */
export const TAB_BAR_SPACE = "pb-[calc(max(env(safe-area-inset-bottom),14px)+96px)]";

/** Notifications on/off, shared by the Me tab and the + grid. */
function usePushToggle() {
  const [push, setPush] = usePushState();
  const toggle = async () => {
    if (push === "granted") {
      await turnOffPush();
      setPush("default");
    } else {
      setPush(await enablePush().catch(() => "default" as const));
    }
  };
  return { push, toggle };
}

/** Is someone playing a Duet I haven't joined? (the dot on the Duets tab) */
export function useDuetWaiting() {
  const { me, duets } = useChat();
  const { joined } = useDuet();
  return Object.entries(duets).some(([id, d]) => d && d.startedBy !== me.id && joined !== id);
}

/* ------------------------------------------------------------------ */
/* Floating tab bar + action button                                    */
/* ------------------------------------------------------------------ */

type Action = { label: string; Icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactNode; run: () => void; hidden?: boolean };

const spring = { type: "spring", stiffness: 520, damping: 34, mass: 0.8 } as const;

export function TabBar({ onSearch }: { onSearch: () => void }) {
  const { me, circle } = useChat();
  const tab = useHome((s) => s.tab);
  const openTab = useHome((s) => s.openTab);
  const open = useHome((s) => s.actionsOpen);
  const setOpen = useHome((s) => s.setActionsOpen);
  const duetWaiting = useDuetWaiting();
  const keyboard = useKeyboardOpen();
  const canInstall = useCanInstall();
  const { push, toggle: togglePush } = usePushToggle();
  const [toast, setToast] = useState("");
  const [newGroup, setNewGroup] = useState(false);
  const editing = useHome((s) => s.editingProfile);
  const gamesDot = useHome((s) => s.gamesDot);
  const setEditing = useHome((s) => s.setEditingProfile);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const tabs: { id: HomeTab; label: string; Icon: Action["Icon"]; dot?: boolean }[] = [
    { id: "chats", label: "Chats", Icon: HomeIcon },
    { id: "circle", label: "Circle", Icon: UsersIcon, dot: circle.incoming.length > 0 },
    { id: "duets", label: "Duets", Icon: HeadphonesIcon, dot: duetWaiting },
    { id: "games", label: "Games", Icon: GamepadIcon, dot: gamesDot },
    { id: "me", label: "Me", Icon: UserIcon },
  ];

  const [aiUnread] = useAiNotes();
  const isAdmin = useStories((s) => s.admin);
  const actions: Action[] = [
    { label: "Status", Icon: StoryIcon, run: openComposer },
    { label: "New chat", Icon: ChatPlusIcon, run: () => openTab("circle", { focus: true }) },
    { label: "New group", Icon: UsersIcon, run: () => setNewGroup(true) },
    { label: "Search", Icon: SearchIcon, run: onSearch },
    { label: "Duet", Icon: HeadphonesIcon, run: () => openTab("duets") },
    { label: "Games", Icon: GamepadIcon, run: () => openTab("games") },
    { label: "Movies", Icon: TvIcon, run: () => router.push("/movie") },
    ...(aiUnread !== null ? [{ label: "Your AI", Icon: SparkleIcon, run: openAiPanel }] : []),
    {
      label: "Invite",
      Icon: ShareIcon,
      run: () => void shareInvite(me.username).then((copied) => copied && setToast("Invite link copied")),
    },
    {
      label: push === "granted" ? "Alerts on" : "Alerts off",
      Icon: BellIcon,
      run: () => void togglePush(),
      hidden: push === "unsupported" || push === "denied",
    },
    { label: "Install", Icon: DownloadIcon, run: openInstall, hidden: !canInstall },
    { label: "Edit profile", Icon: UserIcon, run: () => useHome.getState().setEditingProfile(true) },
    { label: "Dashboard", Icon: SparkleIcon, run: () => router.push("/admin"), hidden: !isAdmin },
  ].filter((a) => !a.hidden);

  return (
    <>
      <AnimatePresence>{editing && <EditProfile key="edit" onClose={() => setEditing(false)} />}</AnimatePresence>
      <AnimatePresence>
        {open && (
          <motion.div
            key="scrim"
            className="absolute inset-0 z-30 bg-black/45 backdrop-blur-[2px]"
            onClick={() => setOpen(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            aria-hidden
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {toast && (
          <motion.div
            key="toast"
            initial={{ opacity: 0, y: 8, x: "-50%" }}
            animate={{ opacity: 1, y: 0, x: "-50%" }}
            exit={{ opacity: 0, y: 8, x: "-50%" }}
            className="absolute bottom-[calc(max(env(safe-area-inset-bottom),14px)+76px)] left-1/2 z-40 rounded-full bg-ui-raised px-4 py-2 text-xs ring-1 ring-white/10"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {/* Out of the way while typing (search), so it never floats over the keyboard. */}
        {!(keyboard && !open) && (
          <motion.nav
            key="bar"
            aria-label="Home"
            initial={{ y: 90, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 90, opacity: 0 }}
            transition={spring}
            className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex items-end gap-3 px-4 pb-[max(env(safe-area-inset-bottom),14px)]"
          >
            <div className="pointer-events-auto relative min-w-0 flex-1">
              <AnimatePresence mode="popLayout" initial={false}>
                {open ? (
                  <motion.div
                    key="grid"
                    role="menu"
                    aria-label="Quick actions"
                    initial={{ opacity: 0, scale: 0.85, y: 24 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.9, y: 16, transition: { duration: 0.14 } }}
                    transition={spring}
                    style={{ originX: 1, originY: 1 }}
                    className="grid grid-cols-4 gap-x-1.5 gap-y-3 rounded-[28px] bg-ui-raised/95 p-3 pb-3.5 shadow-2xl shadow-black/60 ring-1 ring-white/10 backdrop-blur-xl"
                  >
                    {actions.map(({ label, Icon, run }, i) => (
                      <motion.button
                        key={label}
                        role="menuitem"
                        initial={{ opacity: 0, y: 10, scale: 0.9 }}
                        animate={{ opacity: 1, y: 0, scale: 1, transition: { ...spring, delay: 0.025 * i } }}
                        whileTap={{ scale: 0.92 }}
                        onClick={() => {
                          setOpen(false);
                          run();
                        }}
                        className="group flex flex-col items-center gap-1.5"
                      >
                        <span className="grid aspect-square w-full max-w-[64px] place-items-center rounded-[18px] bg-white/[0.07] transition-colors group-hover:bg-white/[0.11]">
                          <Icon className="h-[22px] w-[22px]" />
                        </span>
                        <span className="text-[11px] font-medium text-white/80">{label}</span>
                      </motion.button>
                    ))}
                  </motion.div>
                ) : (
                  <motion.div
                    key="tabs"
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.1 } }}
                    transition={spring}
                    className="flex h-[60px] items-center rounded-full bg-ui-raised/90 px-1.5 shadow-2xl shadow-black/50 ring-1 ring-white/10 backdrop-blur-xl"
                  >
                    {tabs.map(({ id, label, Icon, dot }) => {
                      const active = tab === id;
                      return (
                        <motion.button
                          key={id}
                          onClick={() => openTab(id)}
                          aria-label={label}
                          aria-current={active ? "page" : undefined}
                          whileTap={{ scale: 0.9 }}
                          className={`relative grid h-12 flex-1 place-items-center rounded-full transition-colors ${
                            active ? "text-white" : "text-white/55 hover:text-white/80"
                          }`}
                        >
                          {active && (
                            // Slides from tab to tab.
                            <motion.span layoutId="tab-highlight" transition={spring} className="absolute inset-0 rounded-full bg-white/[0.1]" />
                          )}
                          <span className="relative">
                            <Icon className="h-[22px] w-[22px]" />
                            <AnimatePresence>
                              {dot && (
                                <motion.span
                                  initial={{ scale: 0 }}
                                  animate={{ scale: 1 }}
                                  exit={{ scale: 0 }}
                                  transition={spring}
                                  className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-[#ff5a7a] ring-2 ring-ui-raised"
                                />
                              )}
                            </AnimatePresence>
                          </span>
                        </motion.button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <motion.button
              onClick={() => setOpen(!open)}
              aria-label={open ? "Close actions" : "Actions"}
              aria-expanded={open}
              whileTap={{ scale: 0.9 }}
              animate={{ backgroundColor: open ? "#161618" : "#ffffff", color: open ? "#ffffff" : "#000000" }}
              transition={{ duration: 0.18 }}
              className="pointer-events-auto grid h-[60px] w-[60px] shrink-0 place-items-center rounded-full shadow-2xl shadow-black/50 ring-1 ring-white/15"
            >
              <motion.span animate={{ rotate: open ? 135 : 0 }} transition={spring} className="grid place-items-center">
                <PlusIcon className="h-6 w-6" />
              </motion.span>
            </motion.button>
          </motion.nav>
        )}
      </AnimatePresence>
      {newGroup && <NewRoomSheet onClose={() => setNewGroup(false)} />}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Duets tab: music across all your chats                              */
/* ------------------------------------------------------------------ */

export function DuetsTab() {
  const { me, conversations, circleIds, duets, loadDuet, online, rooms } = useChat();
  const { joined, join } = useDuet();
  const router = useRouter();
  const [newRoom, setNewRoom] = useState(false);
  const chats = useMemo(() => conversations.filter((c) => circleIds.has(c.other.id)), [conversations, circleIds]);

  // Live Duets arrive as they start; fetch the current state once for every chat.
  const ids = chats.map((c) => c.id).join(",");
  useEffect(() => {
    ids.split(",").filter(Boolean).forEach((id) => loadDuet(id).catch(() => {}));
  }, [ids, loadDuet]);

  const live = chats.filter((c) => duets[c.id]);
  const rest = chats.filter((c) => !duets[c.id]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="gradient-home shrink-0 rounded-b-[30px] px-5 pb-6 pt-[max(env(safe-area-inset-top),20px)] lg:mx-3 lg:mt-3 lg:rounded-[28px] lg:pt-5">
        <h1 className="mt-4 flex items-center gap-2.5 text-[34px] font-semibold leading-none tracking-[-0.03em]">
          <HeadphonesIcon className="h-8 w-8" /> Duets
        </h1>
        <p className="mt-2 text-[12.5px] text-white/75">Listen or watch together, in sync, while you chat.</p>
      </header>
      <div className={`no-scrollbar flex-1 overflow-y-auto px-4 pt-4 ${TAB_BAR_SPACE}`}>
        <button
          type="button"
          onClick={() => router.push("/movie")}
          className="mb-4 flex w-full items-center gap-3 rounded-[22px] bg-white/[0.06] p-3.5 text-left active:bg-white/[0.1]"
        >
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--accent-strong)] text-black">
            <TvIcon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15.5px] font-semibold">Movies</span>
            <span className="block truncate text-[12.5px] text-white/55">Movies and series on deChat</span>
          </span>
          <span className="text-[20px] text-white/35">›</span>
        </button>
        {live.length > 0 && (
          <section>
            <h2 className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Playing now</h2>
            <ul className="space-y-2">
              {live.map((c) => {
                const d = duets[c.id]!;
                const mine = joined === c.id;
                return (
                  <li key={c.id}>
                    <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3 ring-1 ring-white/10">
                      <button onClick={() => router.push(`/c/${c.id}/duet`)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                        <span className="relative">
                          <Avatar user={c.other} size={44} online={online.has(c.other.id)} ring="border-ui-raised" />
                          <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-white text-black ring-2 ring-ui-raised">
                            {d.kind !== "audio" ? (
                              <TvIcon className={`h-3 w-3 ${d.playing ? "animate-pulse" : ""}`} />
                            ) : (
                              <HeadphonesIcon className={`h-3 w-3 ${d.playing ? "animate-pulse" : ""}`} />
                            )}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14.5px] font-semibold">{d.title}</span>
                          <span className="block truncate text-[12px] text-white/55">
                            with {c.other.name.split(" ")[0]} · {d.startedBy === me.id ? "you picked" : "they picked"}
                            {d.queue.length ? ` · ${d.queue.length} up next` : ""}
                          </span>
                        </span>
                      </button>
                      {mine ? (
                        <span className="shrink-0 text-[12px] font-medium text-[var(--accent)]">
                          {d.playing ? (d.kind !== "audio" ? "Watching" : "Listening") : "Paused"}
                        </span>
                      ) : (
                        <button
                          onClick={() => (d.kind !== "audio" ? router.push(`/c/${c.id}/duet`) : join(c.id))}
                          className="h-8 shrink-0 rounded-full bg-white px-3.5 text-[12.5px] font-semibold text-black transition active:scale-95"
                        >
                          {d.kind !== "audio" ? "Watch" : "Listen"}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className={live.length ? "mt-6" : ""}>
          <div className="flex items-center justify-between px-1 pb-1.5">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Groups</h2>
            <button
              onClick={() => setNewRoom(true)}
              className="flex h-7 items-center gap-1 rounded-full bg-white px-3 text-[12px] font-semibold text-black transition active:scale-95"
            >
              <PlusIcon className="h-3.5 w-3.5" /> New group
            </button>
          </div>
          {rooms.length === 0 ? (
            <button
              onClick={() => setNewRoom(true)}
              className="w-full rounded-2xl border border-dashed border-white/15 px-4 py-4 text-left text-[13px] text-white/55 hover:bg-white/[0.03]"
            >
              Listen, watch and chat with several friends at once. Start a group and add people from your circle.
            </button>
          ) : (
            <ul className="space-y-2">
              {rooms.map((r) => {
                const d = duets[r.id];
                const others = r.members.filter((u) => u.id !== me.id);
                const listening = d ? d.listeners.length : 0;
                return (
                  <li key={r.id}>
                    <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3 ring-1 ring-white/10">
                      <button onClick={() => router.push(`/c/${r.id}/duet`)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                        <span className="flex shrink-0 -space-x-3">
                          {others.slice(0, 3).map((u) => (
                            <Avatar key={u.id} user={u} size={34} className="rounded-full ring-2 ring-ui-raised" />
                          ))}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14.5px] font-semibold">{r.name}</span>
                          <span className="block truncate text-[12px] text-white/55">
                            {d ? (<>{d.playing ? <Play className="mr-1 inline h-3 w-3 -translate-y-px" /> : <Pause className="mr-1 inline h-3 w-3 -translate-y-px" />}{d.title}{listening ? ` · ${listening} in` : ""}</>) : `${r.members.length} people · nothing playing`}
                          </span>
                        </span>
                      </button>
                      {d && joined !== r.id && (
                        <button
                          onClick={() => (d.kind !== "audio" ? router.push(`/c/${r.id}/duet`) : join(r.id))}
                          className="h-8 shrink-0 rounded-full bg-white px-3.5 text-[12.5px] font-semibold text-black transition active:scale-95"
                        >
                          {d.kind !== "audio" ? "Watch" : "Listen"}
                        </button>
                      )}
                      {d && joined === r.id && <span className="shrink-0 text-[12px] font-medium text-[var(--accent)]">In</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className={`mt-6 ${live.length && !rest.length ? "hidden" : ""}`}>
          <h2 className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Start a Duet</h2>
          {rest.length === 0 && live.length === 0 ? (
            <p className="px-1 py-6 text-[13px] text-white/50">Add someone to your circle and start a chat first. Then you can play songs and videos together.</p>
          ) : (
            <ul>
              {rest.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => router.push(`/c/${c.id}/duet`)}
                    className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-3 rounded-2xl px-1 py-2.5 text-left transition hover:bg-white/[0.04]"
                  >
                    <Avatar user={c.other} size={40} online={online.has(c.other.id)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-semibold">{c.other.name}</span>
                      <span className="block text-[12px] text-white/45">Pick songs to play together</span>
                    </span>
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10">
                      <PlusIcon className="h-4 w-4" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {newRoom && <NewRoomSheet openDuet onClose={() => setNewRoom(false)} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Me tab: profile and settings                                        */
/* ------------------------------------------------------------------ */

export function MeTab() {
  const { me, circle, logout } = useChat();
  const router = useRouter();
  const isAdmin = useStories((s) => s.admin);
  const [account, setAccount] = useAccount();
  const [accountOpen, setAccountOpen] = useState(false);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const [encryptionOpen, setEncryptionOpen] = useState(false);
  const secure = useSecure((s) => s.status);
  const editProfile = () => useHome.getState().setEditingProfile(true);
  const canInstall = useCanInstall();
  const { push, toggle: togglePush } = usePushToggle();
  const [copied, setCopied] = useState(false);
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => "lavender" as ThemeId);
  const appearance = useSyncExternalStore(subscribeTheme, currentAppearance, () => "colorful" as AppearanceId);

  const row = "flex w-full items-center gap-3 px-4 py-3.5 text-left text-[14.5px] transition hover:bg-white/[0.04] disabled:opacity-60";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="gradient-home shrink-0 rounded-b-[30px] px-5 pb-7 pt-[max(env(safe-area-inset-top),20px)] lg:mx-3 lg:mt-3 lg:rounded-[28px] lg:pt-5">
        <div className="mt-6 flex flex-col items-center text-center">
          <motion.button whileTap={{ scale: 0.94 }} onClick={editProfile} aria-label="Edit profile" className="rounded-full">
            <Avatar user={me} size={84} className="rounded-full ring-4 ring-white/40" />
          </motion.button>
          <p className="mt-3 text-[24px] font-semibold tracking-[-0.02em]">{me.name}</p>
          <p className="text-[13px] text-white/75">@{me.username}</p>
          <p className="mt-2 text-[12px] text-white/70">
            {circle.circle.length} in your circle
          </p>
        </div>
      </header>
      <div className={`no-scrollbar flex-1 overflow-y-auto px-4 pt-4 ${TAB_BAR_SPACE}`}>
        {isAdmin && (
          <button
            onClick={() => router.push("/admin")}
            className="mb-4 flex w-full items-center gap-3 rounded-2xl bg-white/[0.08] px-4 py-3.5 text-left ring-1 ring-white/15 transition hover:bg-white/[0.12] active:scale-[0.99]"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-black">
              <LayoutDashboard className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-semibold">Admin dashboard</span>
              <span className="block text-[12px] text-white/50">Growth, usage, movies, errors and the server</span>
            </span>
            <ChevronRight className="h-4 w-4 text-white/40" />
          </button>
        )}
        <div className="overflow-hidden rounded-2xl bg-white/[0.05] ring-1 ring-white/10">
          <button onClick={editProfile} className={`${row} border-b border-white/[0.06]`}>
            <UserIcon className="h-5 w-5 text-white/70" />
            <span className="flex-1">Edit profile</span>
            <span className="text-[12px] text-white/45">Photo, name, username</span>
          </button>
          <button onClick={() => setAccountOpen(true)} className={`${row} border-b border-white/[0.06]`}>
            <Phone className="h-5 w-5 text-white/70" />
            <span className="flex-1">Login, phone & email</span>
            <span className={`text-[12px] ${account && !account.phone ? "font-medium text-[var(--accent-soft)]" : "text-white/45"}`}>
              {!account ? "" : account.phone ? <>Verified<Check className="ml-1 inline h-3.5 w-3.5 -translate-y-px" /></> : "Add phone"}
            </span>
          </button>
          <button
            onClick={() =>
              void shareInvite(me.username).then((c) => {
                if (!c) return;
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2000);
              })
            }
            className={row}
          >
            <ShareIcon className="h-5 w-5 text-white/70" />
            <span className="flex-1">Invite friends</span>
            <span className="text-[12px] text-white/45">{copied ? <>Link copied<Check className="ml-1 inline h-3.5 w-3.5 -translate-y-px" /></> : "Share link"}</span>
          </button>
          {push !== "unsupported" && (
            <button onClick={togglePush} disabled={push === "denied"} className={`${row} border-t border-white/[0.06]`}>
              <BellIcon className="h-5 w-5 text-white/70" />
              <span className="flex-1">Notifications</span>
              <span className={`text-[12px] ${push === "granted" ? "text-[var(--accent)]" : "text-white/45"}`}>
                {push === "granted" ? "On" : push === "denied" ? "Blocked in settings" : "Off"}
              </span>
            </button>
          )}
          {canInstall && (
            <button onClick={openInstall} className={`${row} border-t border-white/[0.06]`}>
              <DownloadIcon className="h-5 w-5 text-white/70" />
              <span className="flex-1">Install app</span>
            </button>
          )}
        </div>
        <section className="mt-4 rounded-2xl bg-white/[0.05] px-4 py-3.5 ring-1 ring-white/10" aria-label="Appearance">
          <div className="flex items-center justify-between">
            <span className="text-[14.5px]">Appearance</span>
            <span className="text-[12px] text-white/45">{appearance === "auto" ? "Follows your phone" : ""}</span>
          </div>
          <div className="mt-3 grid grid-cols-4 gap-1 rounded-full bg-black/30 p-1 ring-1 ring-white/10" role="radiogroup" aria-label="Appearance">
            {APPEARANCES.map((a) => (
              <button
                key={a.id}
                role="radio"
                aria-checked={appearance === a.id}
                onClick={() => setAppearance(a.id)}
                className={`h-9 rounded-full text-[13px] font-medium transition ${
                  appearance === a.id ? "bg-white text-black" : "text-white/70 hover:text-white"
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>
        </section>
        <section className="mt-4 rounded-2xl bg-white/[0.05] px-4 py-3.5 ring-1 ring-white/10" aria-label="Colors">
          <div className="flex items-center justify-between">
            <span className="text-[14.5px]">{appearance === "colorful" ? "Colors" : "Accent color"}</span>
            <span className="text-[12px] text-white/45">{THEMES.find((t) => t.id === theme)?.label}</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-3">
            {THEMES.map((t) => (
              <button
                key={t.id}
                onClick={() => setTheme(t.id)}
                aria-label={`${t.label} colors`}
                aria-pressed={theme === t.id}
                className={`h-10 w-10 rounded-full transition active:scale-90 ${
                  theme === t.id ? "ring-2 ring-white ring-offset-2 ring-offset-ui-base" : "ring-1 ring-white/15"
                }`}
                style={{ background: `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[1]})` }}
              />
            ))}
          </div>
        </section>
        <StandinSwitch />
        <button
          onClick={() => setEncryptionOpen(true)}
          className="mt-4 flex h-12 w-full items-center justify-between rounded-2xl bg-white/[0.05] px-4 text-[14.5px] ring-1 ring-white/10"
        >
          <span className="flex items-center gap-2"><Lock className="h-4 w-4 text-white/70" /> Encryption</span>
          <span className={`text-[12px] ${secure === "ready" ? "text-[var(--accent)]" : "text-white/45"}`}>{secure === "ready" ? "On" : "Not set up"}</span>
        </button>
        <button
          onClick={() => setWallpaperOpen(true)}
          className="mt-4 flex h-12 w-full items-center justify-between rounded-2xl bg-white/[0.05] px-4 text-[14.5px] ring-1 ring-white/10"
        >
          <span className="flex items-center gap-2"><ImageIcon className="h-4 w-4 text-white/70" /> Chat wallpaper</span>
          <span className="text-[12px] text-white/45">For all chats</span>
        </button>
        <div className="mt-4 overflow-hidden rounded-2xl bg-white/[0.05] ring-1 ring-white/10">
          <button onClick={logout} className={`${row} text-red-300`}>
            <LogoutIcon className="h-5 w-5" />
            <span className="flex-1">Log out</span>
          </button>
        </div>
      </div>
      {wallpaperOpen && <WallpaperSheet chatId="" onClose={() => setWallpaperOpen(false)} />}
      {encryptionOpen && <EncryptionSheet onClose={() => setEncryptionOpen(false)} />}
      {accountOpen && <AccountSheet account={account} onChange={setAccount} onClose={() => setAccountOpen(false)} />}
    </div>
  );
}

/** Me → ✨ Your AI: opens the stand-in page (switch, notes, training). Only for the account that has it. */
function StandinSwitch() {
  const [unread] = useAiNotes();
  if (unread === null) return null;
  return (
    <button onClick={openAiPanel} className="mt-4 flex w-full items-center gap-3 rounded-2xl bg-white/[0.05] px-4 py-3 text-left ring-1 ring-white/10">
      <Sparkles className="h-5 w-5 text-white/80" />
      <span className="min-w-0 flex-1">
        <span className="block text-[14.5px]">Your AI</span>
        <span className="block text-[12px] text-white/45">Stand-in, what you missed, train it</span>
      </span>
      {unread > 0 && (
        <span className="grid h-6 min-w-6 place-items-center rounded-full bg-[var(--accent-strong)] px-1.5 text-[12px] font-bold text-black">{unread}</span>
      )}
      <span className="text-white/35">›</span>
    </button>
  );
}

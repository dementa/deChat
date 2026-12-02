"use client";

import { Hand } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar, GroupAvatar } from "./avatar";
import { useShallow } from "zustand/react/shallow";
import { isTyping, useChatStore, useNow } from "./chat-store";
import { AnimatePresence, motion } from "motion/react";
import { DuetsTab, MeTab, TAB_BAR_SPACE, TabBar } from "./home-tabs";
import { DuetChatLine } from "./duet";
import { useHome } from "./stores";
import { ArrowLeft, SearchIcon } from "./icons";
import { useSideScroll } from "./use-side-scroll";
import { NewChat } from "./new-chat";
import { GamesTab } from "./games-tab";
import { formatListTime, previewText } from "@/lib/format";
import { IconText } from "./preview-icon";
import { StatusRow, StoriesLayer, useStoriesLive } from "./stories";
import { Ticks } from "./ticks";
import { AiButton } from "./ai-trainer";
import { SettingsButton, ThemeToggle } from "./quick-settings";
import { useWallpapersLive } from "./wallpaper";

export function Sidebar() {
  // The list needs everything except message threads and Duets, so typing in a chat doesn't redraw it.
  const { me, conversations, loaded, online, typing, connected, circle, openChatWith, duets } = useChatStore(
    useShallow((s) => ({
      me: s.me,
      conversations: s.conversations,
      loaded: s.loaded,
      online: s.online,
      typing: s.typing,
      connected: s.connected,
      circle: s.circle,
      openChatWith: s.openChatWith,
      duets: s.duets,
    })),
  )
  const router = useRouter();
  const requests = circle.incoming.length;
  const pathname = usePathname();
  const now = useNow();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const tab = useHome((s) => s.tab);
  const circleOpen = useHome((s) => s.circle);
  const openTab = useHome((s) => s.openTab);
  const searchRef = useRef<HTMLInputElement>(null);

  const setNewChat = ({ query }: { query: string }) => openTab("circle", { query, focus: !!query });
  const focusSearch = () => {
    openTab("chats");
    setCollapsed(false);
    window.setTimeout(() => searchRef.current?.focus(), 50);
  };

  // Fold the big header away while scrolling the list; bring it back at the top.
  const onListScroll = (e: React.UIEvent<HTMLUListElement>) => {
    const el = e.currentTarget;
    const roomToScroll = el.scrollHeight - el.clientHeight;
    if (!collapsed && el.scrollTop > 40 && roomToScroll > 260)
      setCollapsed(true);
    else if (collapsed && el.scrollTop < 8) setCollapsed(false);
  };
  // Opened from someone's invite link (/?add=username): show them in the Circle sheet.
  useEffect(() => {
    const url = new URL(window.location.href);
    const add = url.searchParams.get("add");
    if (!add) return;
    url.searchParams.delete("add");
    window.history.replaceState(null, "", url.pathname + url.search);
    useHome.getState().openTab("circle", { query: `@${add}` });
  }, []);

  const q = query.trim().toLowerCase();
  const rows = useMemo(
    () =>
      conversations.filter(
        (c) =>
          !q ||
          c.other.name.toLowerCase().includes(q) ||
          c.other.username.toLowerCase().includes(q) ||
          previewText(c.lastMessage ?? { text: "" }).toLowerCase().includes(q),
      ),
    [conversations, q],
  );

  // Status row: me, then statuses + online first (see StatusRow).
  useStoriesLive();
  useWallpapersLive();
  const { ref: rowRef, edges, page: pageRow, remeasure } = useSideScroll<HTMLDivElement>();
  useEffect(remeasure, [circle.circle, remeasure]);
  const openWith = (userId: string) => {
    const existing = conversations.find((c) => c.other.id === userId);
    if (existing) router.push(`/c/${existing.id}`);
    else openChatWith(userId).then((id) => router.push(`/c/${id}`), () => {});
  };


  // Chats tab: the big header (search, title, circle row) and the chat list.
  const chats = (
    <>
      <header
        className={`gradient-home relative z-10 shrink-0 rounded-b-[30px] px-4 pt-[max(env(safe-area-inset-top),16px)] transition-[padding] duration-300 lg:mx-3 lg:mt-3 lg:rounded-[28px] lg:pt-5 ${
          collapsed ? "pb-3 lg:pb-3" : "pb-5"
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <label className="flex h-9 min-w-0 w-[150px] shrink items-center gap-2 rounded-full bg-black/15 px-3 text-white/80 ring-1 ring-white/15 backdrop-blur-md transition-all focus-within:w-[220px] focus-within:bg-black/25">
            <SearchIcon className="h-4 w-4 shrink-0" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search..."
              aria-label="Search chats"
              className="w-full bg-transparent text-[13px] text-white placeholder:text-white/70 focus:outline-none"
            />
          </label>
          <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle />
          <SettingsButton />
          <AiButton />
          <button
            onClick={() => openTab("me")}
            aria-label="Me"
            // Fixed square box: as an inline button it grew taller than wide and the ring became an oval.
            className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full ring-2 ring-white/40 transition active:scale-95"
          >
            <Avatar user={me} size={34} className="block" />
          </button>
          </div>
        </div>

        {/* Collapsible: title + stories */}
        <div
          className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
            collapsed
              ? "grid-rows-[0fr] opacity-0"
              : "grid-rows-[1fr] opacity-100"
          }`}
          aria-hidden={collapsed}
          inert={collapsed}
        >
          {/* Clip only vertically (for the collapse); clipping the sides cut the first circle's ring. */}
          <div className="min-h-0 min-w-0 overflow-x-visible overflow-y-clip">
            <h1 className="mt-9 text-[38px] font-semibold leading-[1.02] tracking-[-0.035em] lg:mt-7">
              Let&apos;s Stay
              <br />
              Connected
            </h1>

            {/* A sideways-scrolling row also clips vertically: the padding keeps the rings and
                request badge (drawn just outside each circle) from being cut off. */}
            <div className="group/row relative -mx-4 mt-[18px]">
            <div
              ref={rowRef}
              className="no-scrollbar flex cursor-grab select-none items-start gap-3.5 overflow-x-auto overscroll-x-contain px-4 pb-1.5 pt-1.5 active:cursor-grabbing"
              style={{
                // Fade the edge where there's more to scroll to.
                maskImage: `linear-gradient(to right, ${edges.left ? "transparent 0, #000 36px" : "#000 0"}, ${
                  edges.right ? "#000 calc(100% - 36px), transparent 100%" : "#000 100%"
                })`,
              }}
            >
              <StatusRow me={me} circle={circle.circle} online={online} openChat={openWith} />
            </div>
            {/* Arrows for mouse users; touch screens just swipe. */}
            {edges.left && (
              <button
                onClick={() => pageRow(-1)}
                aria-label="Scroll circle left"
                className="absolute left-1 top-[22px] hidden h-8 w-8 place-items-center rounded-full bg-black/45 text-white opacity-0 ring-1 ring-white/20 backdrop-blur transition group-hover/row:opacity-100 [@media(hover:hover)]:grid"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            {edges.right && (
              <button
                onClick={() => pageRow(1)}
                aria-label="Scroll circle right"
                className="absolute right-1 top-[22px] hidden h-8 w-8 place-items-center rounded-full bg-black/45 text-white opacity-0 ring-1 ring-white/20 backdrop-blur transition group-hover/row:opacity-100 [@media(hover:hover)]:grid"
              >
                <ArrowLeft className="h-4 w-4 rotate-180" />
              </button>
            )}
            </div>
          </div>
        </div>
      </header>

      {!connected && loaded && (
        <p className="mx-4 mt-3 rounded-full bg-white/[0.06] px-3 py-1.5 text-center text-[11.5px] text-white/60">
          Reconnecting…
        </p>
      )}

      <ul
        onScroll={onListScroll}
        className={`no-scrollbar flex-1 overflow-y-auto px-4 pt-3 ${TAB_BAR_SPACE}`}
      >
        {!loaded &&
          Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="flex items-center gap-3.5 py-2.5">
              <span className="h-[42px] w-[42px] animate-pulse rounded-full bg-white/[0.07]" />
              <span className="flex-1 space-y-2">
                <span className="block h-3 w-1/3 animate-pulse rounded bg-white/[0.07]" />
                <span className="block h-2.5 w-2/3 animate-pulse rounded bg-white/[0.05]" />
              </span>
            </li>
          ))}

        {requests > 0 && !q && (
          <li>
            <button
              onClick={() => setNewChat({ query: "" })}
              className="-mx-2 mb-1 flex w-[calc(100%+1rem)] items-center gap-3.5 rounded-2xl bg-white/[0.05] px-3 py-3 text-left ring-1 ring-white/10 transition hover:bg-white/[0.08]"
            >
              <span className="grid h-[38px] w-[38px] place-items-center rounded-full bg-[var(--accent-strong)] text-[15px] font-bold text-black">
                {requests}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-semibold">
                  {requests === 1 ? "Circle request" : "Circle requests"}
                </span>
                <span className="block truncate text-[12px] text-white/55">
                  {circle.incoming.map((u) => u.name.split(" ")[0]).join(", ")} want{requests === 1 ? "s" : ""} to join your circle
                </span>
              </span>
              <span className="text-[12.5px] font-semibold text-[var(--accent)]">Review</span>
            </button>
          </li>
        )}

        {rows.map((c) => {
          const active = pathname === `/c/${c.id}`;
          const typingNow = isTyping(typing, c.id);
          return (
            <li key={c.id}>
              <Link
                href={`/c/${c.id}`}
                className={`-mx-2 flex items-center gap-3.5 rounded-2xl px-2 py-2.5 transition hover:bg-white/[0.04] active:bg-white/[0.06] ${
                  active ? "bg-white/[0.07] hover:bg-white/[0.07]" : ""
                }`}
              >
                {c.members ? (
                  <GroupAvatar members={c.members} meId={me.id} size={42} />
                ) : (
                  // Tap the photo: their profile (tap anywhere else: the chat).
                  <span
                    role="button"
                    tabIndex={-1}
                    aria-label={`${c.other.name}'s profile`}
                    className="shrink-0 rounded-full"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      router.push(`/c/${c.id}?profile=1`);
                    }}
                  >
                    <Avatar user={c.other} size={42} online={online.has(c.other.id)} />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[15px] font-semibold tracking-[-0.01em]">
                      {c.other.name}
                    </span>
                    <span
                      className={`shrink-0 text-[10.5px] ${c.unread ? "text-[var(--accent)]" : "text-white/45"}`}
                    >
                      {formatListTime(
                        c.lastMessage?.createdAt ?? c.lastMessageAt,
                        now,
                      )}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2">
                    {duets[c.id] && !typingNow ? (
                      <DuetChatLine conversationId={c.id} other={c.other} group={!!c.members} />
                    ) : (
                    <p
                      className={`min-w-0 flex-1 truncate text-[12.5px] ${c.unread ? "font-medium text-white/85" : "text-white/50"}`}
                    >
                      {typingNow ? (
                        <span className="text-[var(--accent)]">typing…</span>
                      ) : c.lastMessage ? (
                        <>
                          {c.lastMessage.senderId === me.id && !c.lastMessage.text.startsWith("📞") && (
                            <Ticks
                              className="-mt-0.5 mr-1 align-middle"
                              tick={
                                c.lastMessage.status === "sending"
                                  ? "sending"
                                  : c.lastMessage.createdAt <= c.otherLastReadAt
                                    ? "read"
                                    : c.lastMessage.createdAt <= Math.max(c.otherDeliveredAt ?? 0, c.otherLastReadAt)
                                      ? "delivered"
                                      : "sent"
                              }
                            />
                          )}
                          {c.lastMessage.senderId === me.id
                            ? "You: "
                            : c.members
                              ? `${c.members.find((u) => u.id === c.lastMessage!.senderId)?.name.split(" ")[0] ?? "Someone"}: `
                              : ""}
                          <IconText text={previewText(c.lastMessage)} />
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 italic">Say hi <Hand className="h-3.5 w-3.5" /></span>
                      )}
                    </p>
                    )}
                    {c.unread > 0 && (
                      <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[var(--accent-strong)] px-1.5 text-[10px] font-semibold text-black">
                        {c.unread > 99 ? "99+" : c.unread}
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            </li>
          );
        })}

        {loaded && rows.length === 0 && (
          <li className="px-4 py-12 text-center">
            {q ? (
              <>
                <p className="text-sm text-white/45">
                  No chats match “{query.trim()}”
                </p>
                <button
                  onClick={() => setNewChat({ query: query.trim() })}
                  className="mt-3 text-sm font-medium text-[var(--accent)] hover:underline"
                >
                  Search people instead
                </button>
              </>
            ) : (
              <>
                <p className="text-[15px] font-medium text-white/80">
                  No chats yet
                </p>
                <p className="mt-1 text-sm text-white/45">
                  Add friends to your circle by username, then say hi.
                </p>
                <button
                  onClick={() => setNewChat({ query: "" })}
                  className="mt-5 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-white/90"
                >
                  Open my circle
                </button>
              </>
            )}
          </li>
        )}
      </ul>
    </>
  );

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-black text-white">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={tab}
          className="flex min-h-0 flex-1 flex-col"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.16, ease: "easeOut" }}
        >
          {tab === "circle" ? (
            <NewChat
              key={circleOpen.key}
              inline
              initialQuery={circleOpen.query}
              autoFocus={circleOpen.focus}
              onClose={() => openTab("chats")}
            />
          ) : tab === "duets" ? (
            <DuetsTab />
          ) : tab === "games" ? (
            <GamesTab />
          ) : tab === "me" ? (
            <MeTab />
          ) : (
            chats
          )}
        </motion.div>
      </AnimatePresence>
      <TabBar onSearch={focusSearch} />
      <StoriesLayer />
    </div>
  );
}

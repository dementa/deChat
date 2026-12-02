"use client";

import { Check, Image as ImageIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "./avatar";
import { useChat } from "./chat-store";
import { CloseIcon } from "./icons";
import { useHome } from "./stores";
import type { DuetRoom, User } from "@/lib/types";

export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-stretch sm:justify-end sm:p-0" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        className="side-sheet no-scrollbar flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-ui-base text-white ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:max-w-md sm:rounded-[28px]"
      >
        <div className="flex shrink-0 items-center justify-between px-5 pb-2 pt-5">
          <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{label}</h2>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.08]">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Tick people from my circle. */
export function PeoplePicker({ exclude, picked, toggle }: { exclude: Set<string>; picked: Set<string>; toggle: (id: string) => void }) {
  const { circle, online } = useChat();
  const [q, setQ] = useState("");
  const people = useMemo(() => {
    const term = q.trim().toLowerCase().replace(/^@/, "");
    return circle.circle
      .filter((u) => !exclude.has(u.id))
      .filter((u) => !term || u.name.toLowerCase().includes(term) || u.username.toLowerCase().includes(term))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [circle.circle, exclude, q]);

  if (!circle.circle.filter((u) => !exclude.has(u.id)).length) {
    return <p className="px-5 py-6 text-center text-[13px] text-white/50">Everyone in your circle is already here. Add more people to your circle first.</p>;
  }
  return (
    <>
      <div className="px-5 pb-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search your circle"
          aria-label="Search your circle"
          className="h-10 w-full rounded-full bg-white/[0.06] px-4 text-[13.5px] ring-1 ring-white/10 placeholder:text-white/35 focus:outline-none focus:ring-white/30"
        />
      </div>
      <ul className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        {people.map((u) => {
          const on = picked.has(u.id);
          return (
            <li key={u.id}>
              <button onClick={() => toggle(u.id)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-white/[0.05]">
                <Avatar user={u} size={40} online={online.has(u.id)} ring="border-ui-base" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-medium">{u.name}</span>
                  <span className="block truncate text-[12px] text-white/45">@{u.username}</span>
                </span>
                <span
                  className={`grid h-6 w-6 place-items-center rounded-full text-[12px] font-bold ring-1 ${
                    on ? "bg-white text-black ring-white" : "ring-white/30"
                  }`}
                >
                  {on ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const usePicked = () => {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return [picked, toggle] as const;
};

/** Name a new group and pick people from your circle. Opens its chat (or its Duet player). */
export function NewRoomSheet({ onClose, openDuet = false }: { onClose: () => void; openDuet?: boolean }) {
  const { createRoom } = useChat();
  const router = useRouter();
  const [name, setName] = useState("");
  const [picked, toggle] = usePicked();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const none = useMemo(() => new Set<string>(), []);

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const room = await createRoom(name.trim(), [...picked]);
      onClose();
      router.push(openDuet ? `/c/${room.id}/duet` : `/c/${room.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create the group");
      setBusy(false);
    }
  };

  return (
    <Sheet label="New group" onClose={onClose}>
      <div className="px-5 pb-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          placeholder="Group name, e.g. Friday Vibes"
          aria-label="Group name"
          autoFocus
          className="h-12 w-full rounded-full bg-ui-field px-5 text-[15px] ring-1 ring-white/15 placeholder:text-white/35 focus:outline-none focus:ring-white/35"
        />
        <p className="mt-3 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Who&apos;s in · {picked.size} picked</p>
      </div>
      <PeoplePicker exclude={none} picked={picked} toggle={toggle} />
      <div className="shrink-0 border-t border-white/[0.06] px-5 pb-[max(env(safe-area-inset-bottom),16px)] pt-3">
        {error && <p className="pb-2 text-center text-[13px] text-red-300">{error}</p>}
        <button
          onClick={create}
          disabled={busy || !name.trim() || picked.size === 0}
          className="h-12 w-full rounded-full bg-white text-[15px] font-semibold text-black disabled:opacity-40"
        >
          {busy ? "Creating…" : `Create group${picked.size ? ` with ${picked.size + 1} people` : ""}`}
        </button>
      </div>
    </Sheet>
  );
}

/** Who's in a group, plus invite, rename and leave. */
export function RoomSheet({ room, onClose, onWallpaper }: { room: DuetRoom; onClose: () => void; onWallpaper?: () => void }) {
  const { me, online, addToRoom, renameRoom, leaveRoom } = useChat();
  const router = useRouter();
  const [mode, setMode] = useState<"people" | "invite">("people");
  const [name, setName] = useState(room.name);
  const [picked, toggle] = usePicked();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inRoom = useMemo(() => new Set(room.members.map((u) => u.id)), [room.members]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const invite = () =>
    run(async () => {
      await addToRoom(room.id, [...picked]);
      setMode("people");
    });
  const leave = () =>
    run(async () => {
      await leaveRoom(room.id);
      onClose();
      useHome.getState().openTab("chats");
      router.push("/");
    });

  if (mode === "invite") {
    return (
      <Sheet label="Add people" onClose={onClose}>
        <PeoplePicker exclude={inRoom} picked={picked} toggle={toggle} />
        <div className="flex shrink-0 gap-2 border-t border-white/[0.06] px-5 pb-[max(env(safe-area-inset-bottom),16px)] pt-3">
          <button onClick={() => setMode("people")} className="h-12 flex-1 rounded-full bg-white/10 text-[14px] font-semibold">
            Back
          </button>
          <button onClick={invite} disabled={busy || !picked.size} className="h-12 flex-[2] rounded-full bg-white text-[15px] font-semibold text-black disabled:opacity-40">
            {busy ? "Adding…" : `Add ${picked.size || ""}`.trim()}
          </button>
        </div>
        {error && <p className="pb-3 text-center text-[13px] text-red-300">{error}</p>}
      </Sheet>
    );
  }

  return (
    <Sheet label="Group" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && name.trim() !== room.name) void run(() => renameRoom(room.id, name.trim()));
        }}
        className="flex gap-2 px-5 pb-3"
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          aria-label="Group name"
          className="h-11 min-w-0 flex-1 rounded-full bg-ui-field px-4 text-[14.5px] ring-1 ring-white/15 focus:outline-none focus:ring-white/35"
        />
        <button disabled={busy || !name.trim() || name.trim() === room.name} className="h-11 rounded-full bg-white px-4 text-[13px] font-semibold text-black disabled:opacity-40">
          Rename
        </button>
      </form>
      {onWallpaper && (
        <button onClick={onWallpaper} className="mx-5 mb-3 flex h-11 items-center justify-between rounded-2xl bg-white/[0.05] px-4 text-[14px] ring-1 ring-white/10">
          <span className="flex items-center gap-2"><ImageIcon className="h-4 w-4 text-white/70" /> Wallpaper</span>
          <span className="text-[12px] text-white/45">Only you see it</span>
        </button>
      )}
      <p className="px-6 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">{room.members.length} people</p>
      <ul className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3">
        <li>
          <button onClick={() => setMode("invite")} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-white/[0.05]">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-[20px] font-semibold text-black">+</span>
            <span className="text-[14.5px] font-medium">Add people</span>
          </button>
        </li>
        {room.members.map((u: User) => (
          <li key={u.id} className="flex items-center gap-3 px-2 py-2">
            <Avatar user={u} size={40} online={online.has(u.id)} ring="border-ui-base" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14.5px] font-medium">{u.id === me.id ? "You" : u.name}</span>
              <span className="block truncate text-[12px] text-white/45">
                @{u.username}
                {u.id === room.createdBy ? " · started the group" : ""}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className="shrink-0 border-t border-white/[0.06] px-5 pb-[max(env(safe-area-inset-bottom),16px)] pt-3">
        {error && <p className="pb-2 text-center text-[13px] text-red-300">{error}</p>}
        <button onClick={leave} disabled={busy} className="h-11 w-full rounded-full text-[14px] font-semibold text-red-300 ring-1 ring-red-400/30 hover:bg-red-500/10">
          Leave group
        </button>
      </div>
    </Sheet>
  );
}

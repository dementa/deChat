"use client";

import { useState } from "react";
import type { User } from "@/lib/types";

// Tones pulled from the design's teal → lavender gradient.
const TONES = [
  ["#7eb3ad", "#5d8f8a"],
  ["#a796dc", "#7c6bb8"],
  ["#93a9c4", "#6c84a3"],
  ["#c49bc8", "#9a6fa0"],
  ["#8fb89a", "#648f70"],
  ["#d0a58e", "#a7795f"],
  ["#9c9bcb", "#706fa6"],
];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** "Retisha 🦋 Nakiyemba" → "RN". Emoji and symbols are skipped; "🦋🦋" alone → "🦋". */
export function initials(name: string) {
  const words = name.trim().split(/\s+/);
  const letters = words.map((w) => w.match(/[\p{L}\p{N}]/u)?.[0]).filter((c): c is string => !!c);
  if (letters.length) return (letters[0] + (letters.length > 1 ? letters[letters.length - 1] : "")).toUpperCase();
  // Only emoji: show the first whole one (not half of it).
  const first = [...new Intl.Segmenter().segment(name.trim())][0]?.segment;
  return first || "?";
}

export function Avatar({
  user,
  size,
  online,
  ring = "border-black",
  className = "",
}: {
  user: Pick<User, "id" | "name" | "avatar">;
  size: number;
  /** Show the green presence dot when true. */
  online?: boolean;
  /** Border colour of the presence dot, to match the background. */
  ring?: string;
  className?: string;
}) {
  const [from, to] = TONES[hash(user.id) % TONES.length];
  // Remember which photo failed to load, so a new upload is tried again.
  const [broken, setBroken] = useState<number | null>(null);
  const photo = user.avatar && broken !== user.avatar ? `/api/avatars/${user.id}?v=${user.avatar}` : null;
  return (
    <span className={`relative inline-block shrink-0 ${className}`} style={{ width: size, height: size }}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- small authed image, already sized
        <img
          src={photo}
          alt=""
          width={size}
          height={size}
          draggable={false}
          onError={() => setBroken(user.avatar ?? null)}
          className="h-full w-full select-none rounded-full object-cover"
          style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}
        />
      ) : (
        <span
          className="grid h-full w-full select-none place-items-center rounded-full font-semibold text-white"
          style={{ background: `linear-gradient(135deg, ${from}, ${to})`, fontSize: size * 0.36 }}
          aria-hidden
        >
          {initials(user.name)}
        </span>
      )}
      {online && (
        <span
          className={`absolute bottom-0 left-0 rounded-full border-2 bg-[#3ddc68] ${ring}`}
          style={{ width: Math.max(10, size * 0.24), height: Math.max(10, size * 0.24) }}
          aria-label="Online"
        />
      )}
    </span>
  );
}

/** A group: two members' photos overlapping (or the group's initials if it has nobody else). */
export function GroupAvatar({ members, meId, size, className = "" }: { members: User[]; meId: string; size: number; className?: string }) {
  const others = members.filter((u) => u.id !== meId);
  const [a, b] = others.length >= 2 ? others : [others[0] ?? members[0], members.find((u) => u.id === meId)];
  if (!a) return null;
  if (!b) return <Avatar user={a} size={size} className={className} />;
  const small = Math.round(size * 0.68);
  return (
    <span className={`relative inline-block shrink-0 ${className}`} style={{ width: size, height: size }}>
      <Avatar user={a} size={small} className="absolute left-0 top-0" />
      <Avatar user={b} size={small} className="absolute bottom-0 right-0 rounded-full ring-2 ring-black" />
    </span>
  );
}

export function formatClock(at: number) {
  return new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/ /g, " ");
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** Chat-list label: Just Now · 3:24 pm · Yesterday · Sep 12 */
export function formatListTime(at: number, now: number) {
  if (now - at < 60_000) return "Just Now";
  const d = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(d, today)) return formatClock(at).toLowerCase();
  if (sameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Separator label inside a conversation. */
export function formatDayLabel(at: number, now: number) {
  const d = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(d, today)) return "Today";
  if (sameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== today.getFullYear() && { year: "numeric" }),
  });
}

/** UUID v4 that also works on plain-http LAN addresses (no secure context). */
export function uuid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** One-line description of a message for the chat list. */
/** 75 → "1:15" */
export const clock = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

export function previewText(m: {
  text: string;
  viewOnce?: boolean;
  deletedAt?: number | null;
  file?: { name: string; type: string; duration?: number | null; waveform?: number[] | null } | null;
  sticker?: { kind: "sticker" | "gif" } | null;
}) {
  if (m.deletedAt) return "🚫 This message was deleted";
  if (m.sticker) return m.sticker.kind === "gif" ? "🎞️ GIF" : "💗 Sticker";
  if (!m.file) return m.text;
  if (m.viewOnce) return m.file.type.startsWith("video/") ? "① Video" : "① Photo";
  const kind = m.file.type.startsWith("image/")
    ? "📷 Photo"
    : m.file.type.startsWith("video/")
      ? "🎥 Video"
      : m.file.type.startsWith("audio/")
        ? m.file.waveform
          ? `🎤 Voice message${m.file.duration ? ` (${clock(m.file.duration)})` : ""}`
          : "🎵 Audio"
        : `📎 ${m.file.name}`;
  return m.text ? `${kind} · ${m.text}` : kind;
}

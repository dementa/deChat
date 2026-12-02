import { Ban, Camera, Film, Lock, Mic, Music, Paperclip, Phone, Sparkles, Sticker, Timer, Video, type LucideIcon } from "lucide-react";

/**
 * Message previews are plain strings (they also go into push notifications), starting with a
 * marker like "📷 Photo". On screen the marker becomes a Lucide icon instead of an emoji.
 */
const MARKERS: [string, LucideIcon][] = [
  ["🚫 ", Ban],
  ["🎞️ ", Film],
  ["💗 ", Sticker],
  ["📷 ", Camera],
  ["🎥 ", Video],
  ["🎤 ", Mic],
  ["🎵 ", Music],
  ["📎 ", Paperclip],
  ["📄 ", Paperclip],
  ["📞 ", Phone],
  ["⏱️ ", Timer],
  ["🔒 ", Lock],
  ["✨ ", Sparkles],
];

export function IconText({ text, className = "mr-1 inline h-3.5 w-3.5 -translate-y-px" }: { text: string; className?: string }) {
  for (const [marker, Icon] of MARKERS) {
    if (text.startsWith(marker))
      return (
        <>
          <Icon className={className} aria-hidden />
          {text.slice(marker.length)}
        </>
      );
  }
  return <>{text}</>;
}

import { Flame, Frown, Heart, Laugh, PartyPopper, ThumbsUp, Zap, type LucideIcon } from "lucide-react";

/**
 * Reactions travel as their emoji (that's what the other person's app and the server know);
 * on screen each one is a Lucide icon in its own colour.
 */
const ICONS: Record<string, { Icon: LucideIcon; color: string; label: string; fill?: boolean }> = {
  "❤️": { Icon: Heart, color: "#ff4d6d", label: "Love", fill: true },
  "🔥": { Icon: Flame, color: "#ff8a1f", label: "Fire", fill: true },
  "😂": { Icon: Laugh, color: "#ffc83d", label: "Haha" },
  "😭": { Icon: Frown, color: "#6cb4ff", label: "Sad" },
  "😢": { Icon: Frown, color: "#6cb4ff", label: "Sad" },
  "😮": { Icon: Zap, color: "#ffd84d", label: "Wow", fill: true },
  "🕺": { Icon: PartyPopper, color: "#c38bff", label: "Dance" },
  "👏": { Icon: ThumbsUp, color: "#5fd38d", label: "Applause" },
};

export const reactionLabel = (emoji: string) => ICONS[emoji]?.label ?? emoji;

export function ReactionIcon({ emoji, className = "h-5 w-5" }: { emoji: string; className?: string }) {
  const r = ICONS[emoji];
  if (!r) return <span className={className}>{emoji}</span>;
  return <r.Icon className={className} color={r.color} fill={r.fill ? r.color : "none"} strokeWidth={2} aria-hidden />;
}

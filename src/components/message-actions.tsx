"use client";

import { Pencil, Trash2 } from "lucide-react";
import { IconText } from "./preview-icon";
import { useEffect, useRef, useState } from "react";
import { CloseIcon } from "./icons";
import type { Message, ReplyQuote } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Reply / edit / copy on a message:                                    */
/*  - swipe right (touch) to reply                                      */
/*  - press and hold (touch) or right-click (mouse) for the menu        */
/*  - hover (mouse) shows a small reply button                          */
/* ------------------------------------------------------------------ */

const SWIPE_REPLY = 56; // px
const HOLD_MS = 450;

const ReplyIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
);

export function MessageShell({
  mine,
  onReply,
  onEdit,
  onDelete,
  text,
  children,
}: {
  mine: boolean;
  /** None: no swipe-to-reply and no Reply (e.g. a deleted message). */
  onReply?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  /** Text for "Copy" (none: no Copy). */
  text: string;
  children: React.ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  const [dx, setDx] = useState(0);
  const press = useRef<{ x: number; y: number; timer: number; swiping: boolean } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  // Close the menu on any tap elsewhere.
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menu]);

  const reset = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
    setDx(0);
  };

  const act = (fn: () => void) => () => {
    setMenu(false);
    fn();
  };

  return (
    <div ref={root} className={`flex max-w-full flex-col ${mine ? "items-end" : "items-start"}`}>
      <div className={`group relative flex max-w-full items-center gap-1.5 ${mine ? "flex-row-reverse" : ""}`}>
        {/* Swipe hint: the reply arrow fades in as you drag. */}
        {dx > 0 && (
          <span
            aria-hidden
            className="absolute top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full bg-black/30 text-white"
            style={{ left: mine ? undefined : -4, right: mine ? -4 : undefined, opacity: Math.min(1, dx / SWIPE_REPLY), transform: `translateY(-50%) scale(${0.6 + Math.min(1, dx / SWIPE_REPLY) * 0.4})` }}
          >
            <ReplyIcon className="h-3.5 w-3.5" />
          </span>
        )}
        <div
          className="min-w-0 touch-pan-y [-webkit-touch-callout:none] [@media(pointer:coarse)]:select-none"
          style={{ transform: dx ? `translateX(${mine ? -dx : dx}px)` : undefined, transition: dx ? "none" : "transform 180ms ease-out" }}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu(true);
          }}
          onPointerDown={(e) => {
            if (e.pointerType === "mouse") return; // mouse: right-click / hover button
            const timer = window.setTimeout(() => {
              press.current = null;
              setMenu(true);
              navigator.vibrate?.(8);
            }, HOLD_MS);
            press.current = { x: e.clientX, y: e.clientY, timer, swiping: false };
          }}
          onPointerMove={(e) => {
            const p = press.current;
            if (!p) return;
            const ddx = (e.clientX - p.x) * (mine ? -1 : 1); // toward the middle of the screen
            const ddy = e.clientY - p.y;
            if (!p.swiping && (Math.abs(ddy) > 10 || Math.abs(e.clientX - p.x) > 10)) window.clearTimeout(p.timer);
            if (!p.swiping && Math.abs(ddy) > 12) return reset(); // scrolling
            if (!p.swiping && onReply && ddx > 12 && ddx > Math.abs(ddy) * 1.5) p.swiping = true;
            if (p.swiping) setDx(Math.max(0, Math.min(ddx - 12, 84)));
          }}
          onPointerUp={() => {
            const go = press.current?.swiping && dx >= SWIPE_REPLY;
            reset();
            if (go && onReply) {
              navigator.vibrate?.(8);
              onReply();
            }
          }}
          onPointerCancel={reset}
        >
          {children}
        </div>
        {/* Mouse: a reply button on hover. */}
        {onReply && <button
          type="button"
          onClick={onReply}
          aria-label="Reply"
          className="hidden h-7 w-7 shrink-0 place-items-center rounded-full text-white/70 opacity-0 transition hover:bg-black/25 hover:text-white group-hover:opacity-100 [@media(hover:hover)]:grid"
        >
          <ReplyIcon className="h-3.5 w-3.5" />
        </button>}
      </div>
      {menu && (
        <div
          role="menu"
          className="z-10 mt-1 flex overflow-hidden rounded-full bg-ui-raised/95 text-[12.5px] font-medium shadow-lg shadow-black/40 ring-1 ring-white/15 backdrop-blur-md animate-[pop-in_140ms_ease-out]"
        >
          {onReply && (
            <button role="menuitem" onClick={act(onReply)} className="flex items-center gap-1.5 px-3.5 py-2 hover:bg-white/10">
              <ReplyIcon className="h-3.5 w-3.5" /> Reply
            </button>
          )}
          {onEdit && (
            <button role="menuitem" onClick={act(onEdit)} className="border-l border-white/10 px-3.5 py-2 first:border-l-0 hover:bg-white/10">
              <Pencil className="mr-1 inline h-3.5 w-3.5 -translate-y-px" />Edit
            </button>
          )}
          {text && (
            <button
              role="menuitem"
              onClick={() => {
                navigator.clipboard?.writeText(text).then(
                  () => {
                    setCopied(true);
                    window.setTimeout(() => {
                      setCopied(false);
                      setMenu(false);
                    }, 700);
                  },
                  () => setMenu(false),
                );
              }}
              className="border-l border-white/10 px-3.5 py-2 first:border-l-0 hover:bg-white/10"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          )}
          {onDelete && (
            <button role="menuitem" onClick={act(onDelete)} className="flex items-center gap-1.5 border-l border-white/10 px-3.5 py-2 text-[#ff8a8a] first:border-l-0 hover:bg-white/10">
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** "📷 Photo" etc. for a quoted message with no text (the marker is shown as an icon, see IconText). */
export function attachmentLabel(type: string | null) {
  if (!type) return "Message";
  if (type.startsWith("image/")) return "📷 Photo";
  if (type.startsWith("video/")) return "🎥 Video";
  if (type.startsWith("audio/")) return "🎤 Voice message";
  return "📄 File";
}

/** The quoted message at the top of a reply; tap to jump to it. */
export function QuoteBlock({ quote, name, onJump }: { quote: ReplyQuote; name: string; onJump: () => void }) {
  return (
    <button
      type="button"
      onClick={onJump}
      className="mb-1 block w-full min-w-[120px] rounded-[8px] border-l-[3px] border-[var(--accent)] bg-black/20 px-2 py-1 text-left transition hover:bg-black/30"
    >
      <span className="block truncate text-[11px] font-semibold text-[var(--accent-soft)]">{name}</span>
      <span className="line-clamp-2 block whitespace-pre-wrap break-words text-[12px] leading-[1.3] text-white/75">
        {quote.text || <IconText text={attachmentLabel(quote.fileType)} />}
      </span>
    </button>
  );
}

export type ComposerContext = { kind: "reply" | "edit"; message: Message } | null;

/** The bar above the message box while replying to or editing a message. */
export function ContextBar({ context, name, onCancel }: { context: NonNullable<ComposerContext>; name: string; onCancel: () => void }) {
  const m = context.message;
  return (
    <div className="mx-auto mb-2 flex max-w-3xl items-center gap-2.5 rounded-2xl bg-ui-raised/90 py-2 pl-3 pr-1.5 ring-1 ring-white/10 animate-[pop-in_140ms_ease-out]">
      <span className="h-8 w-[3px] shrink-0 rounded-full bg-[var(--accent)]" />
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] font-semibold text-[var(--accent-soft)]">
          {context.kind === "edit" ? "Editing message" : `Replying to ${name}`}
        </span>
        <span className="block truncate text-[12px] text-white/65">{m.text || <IconText text={attachmentLabel(m.file?.type ?? null)} />}</span>
      </span>
      <button
        type="button"
        onClick={onCancel}
        aria-label={context.kind === "edit" ? "Cancel editing" : "Cancel reply"}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/60 transition hover:bg-white/10"
      >
        <CloseIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** Scroll to a message in the open chat and flash it. */
export function jumpToMessage(container: HTMLElement | null, id: string) {
  const el = container?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(id)}"]`);
  if (!el) return false;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("msg-flash");
  void el.offsetWidth; // restart the animation
  el.classList.add("msg-flash");
  window.setTimeout(() => el.classList.remove("msg-flash"), 1600);
  return true;
}

"use client";

import { Trash2, Users, User as UserIcon, X } from "lucide-react";
import { useEffect } from "react";
import { DELETE_WINDOW_MS, type Message } from "@/lib/types";

/**
 * "Delete message?" — for everyone (my own message, within 48 hours, not yet deleted) or
 * just for me (any message; it's hidden on all my devices).
 */
export function DeleteSheet({
  message,
  mine,
  onDelete,
  onClose,
}: {
  message: Message;
  mine: boolean;
  onDelete: (scope: "me" | "everyone") => void;
  onClose: () => void;
}) {
  // Read the clock once when the sheet opens (whether "for everyone" is still allowed).
  const age = Date.now() - message.createdAt; // eslint-disable-line react-hooks/purity -- one look at the clock when the sheet opens
  const forEveryone = mine && !message.deletedAt && age < DELETE_WINDOW_MS;
  const tooLate = mine && !message.deletedAt && !forEveryone;

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const row = "flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left text-[15px] transition active:scale-[0.99]";
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 backdrop-blur-[2px] animate-[fade-in_150ms_ease-out] sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Delete message"
        className="w-full max-w-sm rounded-t-[28px] bg-ui-raised p-4 pb-[max(env(safe-area-inset-bottom),16px)] ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start gap-3 px-1">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-red-500/15 text-[#ff8a8a]">
            <Trash2 className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-semibold">Delete message?</p>
            <p className="mt-0.5 text-[12.5px] leading-snug text-white/55">
              {forEveryone
                ? "Delete for everyone removes it from the chat for all. They'll see that a message was deleted."
                : tooLate
                  ? "It's been more than 48 hours, so it can only be deleted for you."
                  : "It will be removed from this chat on your devices only."}
            </p>
          </div>
          <button onClick={onClose} aria-label="Cancel" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/50 hover:bg-white/10">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-2">
          {forEveryone && (
            <button onClick={() => onDelete("everyone")} className={`${row} bg-red-500/15 font-semibold text-[#ff8a8a] hover:bg-red-500/20`}>
              <Users className="h-5 w-5" /> Delete for everyone
            </button>
          )}
          <button onClick={() => onDelete("me")} className={`${row} bg-white/[0.06] hover:bg-white/[0.1]`}>
            <UserIcon className="h-5 w-5 text-white/70" /> Delete for me
          </button>
          <button onClick={onClose} className={`${row} justify-center text-white/60 hover:bg-white/[0.05]`}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

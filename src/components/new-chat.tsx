"use client";

import { Check } from "lucide-react";
import { guessCountry } from "@/lib/phone";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "./avatar";
import { useChat, useChatStore } from "./chat-store";
import { CloseIcon, SearchIcon } from "./icons";
import type { Person, Relation, User } from "@/lib/types";

/** Share (phones) or copy (desktop) my invite link. Returns true when it was copied. */
export async function shareInvite(username: string) {
  const url = `${window.location.origin}/?add=${encodeURIComponent(username)}`;
  const text = `Chat with me on deChat: ${url}`;
  try {
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      await navigator.share({ title: "deChat", text, url });
      return false;
    }
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Your circle: people you've agreed to talk to.
 * Anyone can be found and asked; nobody can message you until you accept.
 * `inline` renders it as the home screen's Circle tab instead of a sheet.
 */
export function NewChat({
  initialQuery = "",
  onClose,
  inline = false,
  autoFocus = !inline,
}: {
  initialQuery?: string;
  onClose: () => void;
  inline?: boolean;
  autoFocus?: boolean;
}) {
  const { me, circle, online, circleIds, openChatWith, addToCircle, removeFromCircle } = useChat();
  const [copied, setCopied] = useState(false);
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<Person[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const q = query.trim().replace(/^@/, "");

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
    if (inline) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, inline, autoFocus]);


  const shareLink = async () => {
    if (!(await shareInvite(me.username))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  useEffect(() => {
    if (!q) return;
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      // Local phone numbers ("0712…") use the country this device is in.
      fetch(`/api/users?q=${encodeURIComponent(q)}&country=${guessCountry()}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d: { users: Person[] }) => {
          setResults(d.users);
          setError("");
        })
        .catch((e) => e?.name !== "AbortError" && setError("Couldn't search right now"));
    }, 350);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  // Relation as the store knows it now, so buttons update instantly after an action.
  const relationOf = (u: User): Relation => {
    if (circle.blocked?.some((x) => x.id === u.id)) return "blocked";
    if (circleIds.has(u.id)) return "circle";
    if (circle.incoming.some((x) => x.id === u.id)) return "incoming";
    if (circle.outgoing.some((x) => x.id === u.id)) return "outgoing";
    return "none";
  };

  const run = async (id: string, action: () => Promise<unknown>) => {
    setBusy(id);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const message = (u: User) =>
    run(u.id, async () => {
      const id = await openChatWith(u.id);
      onClose();
      router.push(`/c/${id}`);
    });

  const row = (u: User, rel: Relation) => (
    <li key={u.id} className="flex items-center gap-3.5 rounded-2xl px-3 py-2.5">
      {rel === "circle" ? (
        <button
          aria-label={`${u.name}'s profile`}
          className="shrink-0 rounded-full"
          onClick={() =>
            run(u.id, async () => {
              const id = await openChatWith(u.id);
              onClose();
              router.push(`/c/${id}?profile=1`);
            })
          }
        >
          <Avatar user={u} size={42} online={online.has(u.id)} ring="border-ui-base" />
        </button>
      ) : (
        <Avatar user={u} size={42} ring="border-ui-base" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{u.name}</span>
        <span className="block truncate text-[12.5px] text-white/50">@{u.username}</span>
      </span>
      <Actions
        rel={rel}
        busy={busy === u.id}
        disabled={!!busy}
        onAdd={() => run(u.id, () => addToCircle(u.id))}
        onRemove={() => run(u.id, () => removeFromCircle(u.id))}
        onMessage={() => message(u)}
        onBlock={() => run(u.id, () => useChatStore.getState().blockUser(u.id))}
        onUnblock={() => run(u.id, () => useChatStore.getState().unblockUser(u.id))}
      />
    </li>
  );

  const empty = !circle.circle.length && !circle.incoming.length && !circle.outgoing.length;

  const content = (
    <>
    <div
      className={
        inline
          ? "gradient-home shrink-0 rounded-b-[30px] px-5 pb-5 pt-[max(env(safe-area-inset-top),20px)] lg:mx-3 lg:mt-3 lg:rounded-[28px] lg:pt-5"
          : "gradient-home px-5 pb-5 pt-5"
      }
    >
      <div className="flex items-center justify-between">
        <div>
          <h2 className={`font-semibold tracking-[-0.03em] ${inline ? "mt-4 text-[34px] leading-none" : "text-[22px]"}`}>My Circle</h2>
          <p className={`text-[12px] text-white/75 ${inline ? "mt-2" : ""}`}>Only people in your circle can message you.</p>
        </div>
        {!inline && (
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-black/15 ring-1 ring-white/15">
            <CloseIcon className="h-4 w-4" />
          </button>
        )}
      </div>
      <label className="mt-4 flex h-11 items-center gap-2 rounded-full bg-black/20 px-4 ring-1 ring-white/15 backdrop-blur-md focus-within:bg-black/30">
        <SearchIcon className="h-4 w-4 shrink-0 text-white/80" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!e.target.value.trim()) setResults(null);
          }}
          placeholder="Exact @username or phone number"
          aria-label="Search people"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="w-full bg-transparent text-[14px] placeholder:text-white/70 focus:outline-none"
        />
      </label>
      <button
        onClick={shareLink}
        className="mt-3 w-full rounded-full bg-white/90 py-2.5 text-[13px] font-semibold text-black transition hover:bg-white"
      >
        {copied ? <>Link copied<Check className="ml-1 inline h-4 w-4 -translate-y-px" /></> : "Share my link to get added"}
      </button>
    </div>

    <div
      className={`no-scrollbar flex-1 overflow-y-auto px-3 pt-2 ${
        inline ? "pb-[calc(max(env(safe-area-inset-bottom),14px)+96px)]" : "pb-6"
      }`}
    >
      {error && <p className="px-3 py-3 text-center text-sm text-red-300">{error}</p>}

      {q ? (
        <ul>
          {results?.map((u) => row(u, relationOf(u)))}
          {results && results.length === 0 && !error && (
            <li className="px-6 py-10 text-center text-sm leading-relaxed text-white/45">
              No one with that exact username or number.
              <br />
              Ask them for their @username, or share your link so they can add you.
            </li>
          )}
        </ul>
      ) : (
        <>
          <Section title="Requests" count={circle.incoming.length}>
            {circle.incoming.map((u) => row(u, "incoming"))}
          </Section>
          <Section title="In your circle" count={circle.circle.length}>
            {circle.circle.map((u) => row(u, "circle"))}
          </Section>
          <Section title="Waiting for them" count={circle.outgoing.length}>
            {circle.outgoing.map((u) => row(u, "outgoing"))}
          </Section>
          <Section title="Blocked" count={circle.blocked?.length ?? 0}>
            {circle.blocked?.map((u) => row(u, "blocked"))}
          </Section>
          {empty && (
            <div className="px-8 py-12 text-center">
              <p className="text-[15px] font-medium text-white/85">Your circle is for people you know</p>
              <p className="mt-1.5 text-sm leading-relaxed text-white/45">
                deChat doesn&apos;t list who&apos;s here. Search a friend&apos;s exact @username or phone number, or share your link so
                they can add you.
              </p>
            </div>
          )}
        </>
      )}
    </div>
    </>
  );

  if (inline) {
    return <div className="flex h-full min-h-0 flex-col">{content}</div>;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-stretch sm:justify-end sm:p-0" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="My circle"
        onClick={(e) => e.stopPropagation()}
        className="side-sheet flex h-[85dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-ui-base ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:h-[620px] sm:max-w-md sm:rounded-[28px]"
      >
        {content}
      </div>
    </div>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <section className="mt-3">
      <h3 className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/40">
        {title} · {count}
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

function Actions({
  rel,
  busy,
  disabled,
  onAdd,
  onRemove,
  onMessage,
  onBlock,
  onUnblock,
}: {
  rel: Relation;
  busy: boolean;
  disabled: boolean;
  onAdd: () => void;
  onRemove: () => void;
  onMessage: () => void;
  onBlock: () => void;
  onUnblock: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const pill = "h-8 rounded-full px-3.5 text-[12.5px] font-semibold transition disabled:opacity-50";
  const solid = `${pill} bg-white text-black hover:bg-white/90`;
  const ghost = `${pill} bg-white/[0.08] text-white/85 ring-1 ring-white/10 hover:bg-white/[0.14]`;

  if (busy) return <span className="text-xs text-white/50">…</span>;

  const block = (
    <button onClick={onBlock} disabled={disabled} className={`${pill} bg-red-500/15 text-red-300 ring-1 ring-red-400/25`}>
      Block
    </button>
  );

  switch (rel) {
    case "blocked":
      return (
        <button onClick={onUnblock} disabled={disabled} className={ghost}>
          Unblock
        </button>
      );
    case "none":
      return (
        <button onClick={onAdd} disabled={disabled} className={solid}>
          Add
        </button>
      );
    case "outgoing":
      return (
        <button onClick={onRemove} disabled={disabled} className={ghost} title="Cancel request">
          Requested · Cancel
        </button>
      );
    case "incoming":
      return confirm ? (
        <span className="flex gap-1.5">
          <button onClick={onRemove} disabled={disabled} className={ghost}>
            Just decline
          </button>
          {block}
        </span>
      ) : (
        <span className="flex gap-1.5">
          <button onClick={() => setConfirm(true)} disabled={disabled} className={ghost}>
            Decline
          </button>
          <button onClick={onAdd} disabled={disabled} className={solid}>
            Accept
          </button>
        </span>
      );
    case "circle":
      return confirm ? (
        <span className="flex gap-1.5">
          <button onClick={() => setConfirm(false)} disabled={disabled} className={ghost}>
            Keep
          </button>
          <button onClick={onRemove} disabled={disabled} className={`${pill} bg-red-400/90 text-black hover:bg-red-400`}>
            Remove
          </button>
          {block}
        </span>
      ) : (
        <span className="flex items-center gap-1.5">
          <button onClick={onMessage} disabled={disabled} className={solid}>
            Message
          </button>
          <button
            onClick={() => setConfirm(true)}
            disabled={disabled}
            aria-label="Remove from circle"
            className="grid h-8 w-8 place-items-center rounded-full text-white/45 transition hover:bg-white/[0.08] hover:text-white/80"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </span>
      );
  }
}

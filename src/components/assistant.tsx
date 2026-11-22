"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowLeft, SendIcon, SparkleIcon } from "./icons";

type Msg = { id: string; role: "user" | "assistant"; text: string };

const SUGGESTIONS = [
  "Help me write a birthday message for my friend",
  "Translate “I'll be there in 10 minutes” to Luganda",
  "Recommend a good movie for a family night",
  "Explain how Duets work in deChat",
];

/** Light formatting for replies: **bold**, `code`, and line breaks. No HTML is ever injected. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
        part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
          <code key={i} className="rounded bg-white/10 px-1 text-[0.92em]">
            {part.slice(1, -1)}
          </code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** deChat AI: a personal assistant chat, replies stream in as they're written. */
export function Assistant() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [used, setUsed] = useState(0);
  const [limit, setLimit] = useState(40);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch("/api/ai/chat")
      .then((r) => r.json())
      .then((b) => {
        setMessages(b.messages ?? []);
        setEnabled(b.enabled !== false);
        setUsed(b.used ?? 0);
        setLimit(b.limit ?? 40);
      })
      .catch(() => setNote("Couldn't load. Check your connection."))
      .finally(() => setLoaded(true));
    return () => abort.current?.abort();
  }, []);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    setDraft("");
    setNote(null);
    setBusy(true);
    const mine: Msg = { id: `u${Date.now()}`, role: "user", text };
    const theirs: Msg = { id: `a${Date.now()}`, role: "assistant", text: "" };
    setMessages((m) => [...m, mine, theirs]);
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.error ?? "Couldn't send");
      }
      setUsed((n) => n + 1);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let out = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        out += dec.decode(value, { stream: true });
        const now = out;
        setMessages((m) => m.map((x) => (x.id === theirs.id ? { ...x, text: now } : x)));
      }
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setMessages((m) => m.filter((x) => x.id !== theirs.id && x.id !== mine.id));
      setDraft(text);
      setNote(err instanceof Error ? err.message : "Couldn't send");
    } finally {
      setBusy(false);
    }
  };

  const startOver = async () => {
    if (!sure) return setSure(true);
    setSure(false);
    abort.current?.abort();
    await fetch("/api/ai/chat", { method: "DELETE" }).catch(() => {});
    setMessages([]);
  };

  const left = Math.max(0, limit - used);

  return (
    <div className="fixed inset-0 flex flex-col bg-black text-white">
      <header className="flex shrink-0 items-center gap-3 border-b border-white/10 px-3 pb-2.5 pt-[max(10px,env(safe-area-inset-top))]">
        <Link href="/" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10" aria-label="Back to chats">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--accent-strong)] text-black">
          <SparkleIcon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[16px] font-semibold leading-tight">deChat AI</h1>
          <p className="truncate text-[12px] text-white/50">{busy ? "typing…" : `${left} of ${limit} messages left today`}</p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={startOver}
            onBlur={() => setSure(false)}
            className={`shrink-0 rounded-full px-3 py-2 text-[12.5px] font-medium ${sure ? "bg-red-500" : "bg-white/10"}`}
          >
            {sure ? "Clear chat?" : "New chat"}
          </button>
        )}
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 [-webkit-overflow-scrolling:touch]">
        <div className="mx-auto flex max-w-2xl flex-col gap-2.5">
          {loaded && messages.length === 0 && (
            <div className="mt-6 text-center">
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[var(--accent-strong)] text-black">
                <SparkleIcon className="h-8 w-8" />
              </span>
              <h2 className="mt-4 text-[22px] font-semibold tracking-[-0.02em]">Hi! I&apos;m deChat AI</h2>
              <p className="mx-auto mt-1.5 max-w-xs text-[14px] text-white/60">
                {enabled
                  ? "Ask me anything: writing messages, translations, ideas, explanations. Any language is fine."
                  : "The assistant isn't switched on yet. Check back soon!"}
              </p>
              {enabled && (
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="rounded-2xl bg-white/[0.07] px-4 py-3 text-left text-[14px] text-white/85 active:bg-white/[0.12]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] px-3.5 py-2.5 text-[15px] leading-[1.45] ${
                  m.role === "user" ? "rounded-br-md bg-[var(--accent)] text-black" : "rounded-bl-md bg-white/[0.08]"
                }`}
              >
                {m.text ? <Rich text={m.text} /> : <span className="inline-block animate-pulse text-white/50">●●●</span>}
              </div>
            </div>
          ))}
          <div ref={bottom} />
        </div>
      </main>

      <footer className="shrink-0 border-t border-white/10 px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-2.5">
        {note && <p className="mx-auto mb-2 max-w-2xl text-center text-[13px] text-red-400">{note}</p>}
        <form
          className="mx-auto flex max-w-2xl items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(draft);
          }}
        >
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !("ontouchstart" in window)) {
                e.preventDefault();
                send(draft);
              }
            }}
            rows={1}
            maxLength={4000}
            disabled={!enabled || left === 0}
            placeholder={left === 0 ? "No messages left today" : "Message deChat AI"}
            className="max-h-36 min-h-11 flex-1 resize-none rounded-[22px] bg-white/10 px-4 py-2.5 text-[16px] outline-none [field-sizing:content] placeholder:text-white/40 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim() || !enabled || left === 0}
            aria-label="Send"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-black disabled:opacity-40"
          >
            <SendIcon className="h-5 w-5" />
          </button>
        </form>
      </footer>
    </div>
  );
}

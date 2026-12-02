"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { ArrowRight, Pencil, Sparkles, ThumbsUp, X } from "lucide-react";
import { createPortal } from "react-dom";
import { api, learnMyStyle, onServerEvent, useChatStore, useNow } from "./chat-store";
import { ArrowLeft } from "./icons";

type Item = { id: string; text: string };
type Person = { userId: string; name: string; text: string };
type Training = {
  rules: { dos: Item[]; donts: Item[]; people: Person[] };
  persona: string;
  facts: { id: string; text: string }[];
  examples: { id: string; them: string; me: string }[];
  style: { learnedAt: number; sampleCount: number; guide: string } | null;
  aiReady: boolean;
};
type Note = { id: string; conversationId: string; text: string; at: number; readAt: number | null; fromName: string | null };

const card = "rounded-[22px] bg-ui-raised p-4";
const label = "mb-2 mt-7 px-1 text-[15px] font-semibold text-white/55";
const field = "w-full rounded-2xl bg-ui-field px-4 py-3 text-[15px] ring-1 ring-white/10 placeholder:text-white/30 focus:outline-none focus:ring-white/30";
const pill = "h-10 rounded-full px-4 text-[14px] font-semibold disabled:opacity-40";

function ago(ts: number, now: number) {
  const m = Math.round((now - ts) / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/** A list of short lines with add / remove (facts, always, never). */
function ListEditor({ items, placeholder, onChange }: { items: Item[]; placeholder: string; onChange: (next: Item[]) => void }) {
  const [text, setText] = useState("");
  const add = () => {
    if (!text.trim()) return;
    onChange([...items, { id: crypto.randomUUID(), text: text.trim() }]);
    setText("");
  };
  return (
    <div className={card}>
      {items.map((f) => (
        <div key={f.id} className="flex items-center gap-2 border-b border-white/[0.07] py-2 last:border-b-0">
          <span className="min-w-0 flex-1 text-[14.5px]">{f.text}</span>
          <button onClick={() => onChange(items.filter((x) => x.id !== f.id))} aria-label="Remove" className="px-2 text-white/40">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
      <div className="mt-2 flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder={placeholder} className={field} />
        <button onClick={add} disabled={!text.trim()} className={`${pill} shrink-0 bg-white text-black`}>
          Add
        </button>
      </div>
    </div>
  );
}

/** Open "Your AI" from anywhere (home ✨ button, + menu, Me tab). */
export const useAiPanel = create<{ open: boolean }>(() => ({ open: false }));
export const openAiPanel = () => useAiPanel.setState({ open: true });

/** Mounted once: shows the page when asked (and when opened from a "While you were away" notification). */
export function AiPanelHost() {
  const open = useAiPanel((s) => s.open);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("ai")) {
      url.searchParams.delete("ai");
      window.history.replaceState(null, "", url.pathname + url.search);
      openAiPanel();
    }
  }, []);
  return open ? <AiTrainer onClose={() => useAiPanel.setState({ open: false })} /> : null;
}

/** The ✨ button on the home screen (only for the account that has the AI stand-in). */
export function AiButton() {
  const [unread] = useAiNotes();
  if (unread === null) return null;
  return (
    <button
      onClick={openAiPanel}
      aria-label="Your AI"
      className="relative grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full bg-black/20 text-white ring-1 ring-white/25 backdrop-blur-md transition active:scale-95"
    >
      <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
      {unread > 0 && (
        <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#ff4d5e] px-1 text-[10.5px] font-bold text-white">
          {unread}
        </span>
      )}
    </button>
  );
}

/** How many notes my AI left that I haven't seen (null: not my feature). */
export function useAiNotes() {
  const [unread, setUnread] = useState<number | null>(null);
  useEffect(() => {
    const load = () =>
      fetch("/api/me/ai/notes")
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { notes: Note[] } | null) => setUnread(d ? d.notes.filter((n) => !n.readAt).length : null))
        .catch(() => {});
    load();
    window.addEventListener("dechat:ai-notes-read", load);
    const off = onServerEvent((e) => e.type === "standinNote" && load());
    return () => {
      off();
      window.removeEventListener("dechat:ai-notes-read", load);
    };
  }, []);
  return [unread, setUnread] as const;
}

/** Me → ✨ AI stand-in: switch, what it noticed for me, and where I train it. */
export function AiTrainer({ onClose }: { onClose: () => void }) {
  const now = useNow();
  const [t, setT] = useState<Training | null>(null);
  const [all, setAll] = useState<boolean | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [msg, setMsg] = useState("");
  // Practice
  const [from, setFrom] = useState("Praise");
  const [fromId, setFromId] = useState("");
  const circle = useChatStore((st) => st.circle.circle);
  // People rules editor
  const [personId, setPersonId] = useState("");
  const [personText, setPersonText] = useState("");
  const [said, setSaid] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const [fix, setFix] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  // Facts / about me
  const [persona, setPersona] = useState("");
  const [learning, setLearning] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    api<Training>("/api/me/ai").then((d) => {
      setT(d);
      setPersona(d.persona);
    });
    api<{ all: boolean }>("/api/me/standin").then((d) => setAll(d.all)).catch(() => {});
    const loadNotes = () => api<{ notes: Note[] }>("/api/me/ai/notes").then((d) => setNotes(d.notes)).catch(() => {});
    void loadNotes()
      .then(() => api("/api/me/ai/notes", { method: "POST" }))
      .then(() => window.dispatchEvent(new Event("dechat:ai-notes-read")))
      .catch(() => {});
    return onServerEvent((e) => e.type === "standinNote" && void loadNotes());
  }, []);

  const save = async (body: Partial<Training>, done?: string) => {
    const d = await api<Training>("/api/me/ai", { method: "PUT", body: JSON.stringify(body) });
    setT(d);
    if (done) setMsg(done);
  };

  const tryIt = async () => {
    setTrying(true);
    setReply(null);
    setFix(null);
    try {
      const d = await api<{ reply: string }>("/api/me/ai/practice", { method: "POST", body: JSON.stringify({ message: said, from, fromId: fromId || undefined }) });
      setReply(d.reply);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't try it");
    } finally {
      setTrying(false);
    }
  };

  const keep = (me: string) => {
    if (!t) return;
    void save({ examples: [...t.examples, { id: crypto.randomUUID(), them: said, me }] }, "Saved. Your AI will reply like this.");
    setSaid("");
    setReply(null);
    setFix(null);
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/50" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Your AI"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full flex-col bg-ui-base text-white sm:w-[440px] sm:ring-1 sm:ring-white/10"
      >
        <div className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-[max(env(safe-area-inset-top),14px)]">
          <button onClick={onClose} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full bg-ui-raised ring-1 ring-white/10">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h2 className="flex flex-1 items-center justify-center gap-1.5 text-[17px] font-semibold"><Sparkles className="h-4 w-4" /> Your AI</h2>
          <span className="w-11" />
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-12">
          {/* Switch */}
          <button
            role="switch"
            aria-checked={!!all}
            disabled={all === null || !t?.aiReady}
            onClick={async () => {
              const d = await api<{ all: boolean }>("/api/me/standin", { method: "PUT", body: JSON.stringify({ all: !all }) });
              setAll(d.all);
            }}
            className={`${card} mt-2 flex w-full items-center gap-3 text-left`}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[16px]">Reply for me in all chats</span>
              <span className="block text-[12.5px] text-white/50">When you don&apos;t answer in time. Off for a chat in its Contact info.</span>
            </span>
            <span className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition ${all ? "bg-[#34c759]" : "bg-white/20"}`}>
              <span className={`absolute top-[2px] h-[27px] w-[27px] rounded-full bg-white shadow transition-all ${all ? "left-[22px]" : "left-[2px]"}`} />
            </span>
          </button>

          {/* What you missed */}
          <p className={label}>What you missed</p>
          <div className={`${card} !p-0`}>
            {notes.length ? (
              notes.slice(0, 30).map((n) => (
                <Link key={n.id} href={`/c/${n.conversationId}`} onClick={onClose} className="flex items-start gap-3 border-b border-white/[0.07] px-4 py-3 last:border-b-0">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-[var(--accent)]"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px]">{n.text}</span>
                    <span className="block text-[12px] text-white/45">
                      {n.fromName ? `Chat with ${n.fromName} · ` : ""}
                      {ago(n.at, now)}
                    </span>
                  </span>
                </Link>
              ))
            ) : (
              <p className="px-4 py-5 text-[13.5px] text-white/50">Nothing yet. When your AI chats for you, it notes what you should know here, like “Praise said hi”.</p>
            )}
          </div>

          {/* Practice */}
          <p className={label}>Practice</p>
          <div className={card}>
            <p className="text-[13px] text-white/55">Pretend to be a friend and see how your AI would answer. Fix it to teach it.</p>
            <div className="mt-3 flex gap-2">
              <select
                value={fromId}
                onChange={(e) => {
                  setFromId(e.target.value);
                  const u = circle.find((x) => x.id === e.target.value);
                  if (u) setFrom(u.name);
                }}
                className={`${field} !w-32 appearance-none`}
                aria-label="Pretend to be"
              >
                <option value="">Someone</option>
                {circle.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
              <input
                value={said}
                onChange={(e) => setSaid(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && said.trim() && void tryIt()}
                placeholder="What they say…"
                className={field}
              />
            </div>
            <button onClick={() => void tryIt()} disabled={!said.trim() || trying || !t?.aiReady} className={`${pill} mt-3 w-full bg-white text-black`}>
              {trying ? "Thinking…" : "See how my AI replies"}
            </button>
            {reply !== null && (
              <div className="mt-4">
                <div className="flex flex-col gap-1.5">
                  <span className="max-w-[80%] self-start rounded-[16px] bg-ui-bubble px-3.5 py-2 text-[14px]">{said}</span>
                  <span className="max-w-[80%] self-end whitespace-pre-wrap rounded-[16px] bg-ui-glass/80 px-3.5 py-2 text-[14px]">{reply}</span>
                </div>
                {fix === null ? (
                  <div className="mt-3 flex gap-2">
                    <button onClick={() => keep(reply)} className={`${pill} flex flex-1 items-center justify-center gap-1.5 bg-white/10`}><ThumbsUp className="h-4 w-4" /> Good</button>
                    <button onClick={() => setFix(reply)} className={`${pill} flex flex-1 items-center justify-center gap-1.5 bg-white/10`}><Pencil className="h-4 w-4" /> Fix it</button>
                  </div>
                ) : (
                  <div className="mt-3">
                    <textarea value={fix} onChange={(e) => setFix(e.target.value)} rows={2} className={field} placeholder="What you'd actually say" />
                    <button onClick={() => keep(fix)} disabled={!fix.trim()} className={`${pill} mt-2 w-full bg-white text-black`}>
                      Save my reply
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Rules */}
          <p className={label}>Always</p>
          {t && (
            <ListEditor
              items={t.rules.dos}
              placeholder="e.g. Reply in Luganda to elders"
              onChange={(dos) => void save({ rules: { ...t.rules, dos } } as Partial<Training>)}
            />
          )}
          <p className={label}>Never</p>
          {t && (
            <ListEditor
              items={t.rules.donts}
              placeholder="e.g. Never talk about money or where I am"
              onChange={(donts) => void save({ rules: { ...t.rules, donts } } as Partial<Training>)}
            />
          )}

          {/* People */}
          <p className={label}>People</p>
          <div className={card}>
            <p className="text-[13px] text-white/55">How to handle someone in particular: tone, language, what they can know.</p>
            {t?.rules.people.map((p) => (
              <div key={p.userId} className="mt-3 flex items-start gap-2 border-b border-white/[0.07] pb-3 last:border-b-0">
                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    setPersonId(p.userId);
                    setPersonText(p.text);
                  }}
                >
                  <span className="block text-[14.5px] font-semibold">{p.name}</span>
                  <span className="block text-[13px] text-white/65">{p.text}</span>
                </button>
                <button
                  onClick={() => void save({ rules: { ...t.rules, people: t.rules.people.filter((x) => x.userId !== p.userId) } } as Partial<Training>)}
                  aria-label="Remove"
                  className="px-2 text-white/40"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
            <select value={personId} onChange={(e) => {
              setPersonId(e.target.value);
              setPersonText(t?.rules.people.find((x) => x.userId === e.target.value)?.text ?? "");
            }} className={`${field} mt-3 appearance-none`} aria-label="Person">
              <option value="">Choose someone…</option>
              {circle.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
            {personId && (
              <>
                <textarea
                  value={personText}
                  onChange={(e) => setPersonText(e.target.value.slice(0, 600))}
                  rows={3}
                  placeholder="e.g. My mum: respectful Luganda, always say I'll call her back, never mention my girlfriend"
                  className={`${field} mt-2 resize-none`}
                />
                <button
                  disabled={!personText.trim() || !t}
                  onClick={() => {
                    if (!t) return;
                    const name = circle.find((u) => u.id === personId)?.name ?? "";
                    const people = [...t.rules.people.filter((x) => x.userId !== personId), { userId: personId, name, text: personText.trim() }];
                    void save({ rules: { ...t.rules, people } } as Partial<Training>, `Saved how to handle ${name}.`);
                    setPersonId("");
                    setPersonText("");
                  }}
                  className={`${pill} mt-2 w-full bg-white text-black`}
                >
                  Save
                </button>
              </>
            )}
          </div>

          {/* Facts */}
          <p className={label}>Things it should know</p>
          {t && <ListEditor items={t.facts} placeholder="e.g. Praise is my sister" onChange={(facts) => void save({ facts })} />}

          {/* Corrections */}
          {!!t?.examples.length && (
            <>
              <p className={label}>Replies you taught it · {t.examples.length}</p>
              <div className={card}>
                {t.examples
                  .slice()
                  .reverse()
                  .map((e) => (
                    <div key={e.id} className="flex items-start gap-2 border-b border-white/[0.07] py-2 last:border-b-0">
                      <span className="min-w-0 flex-1 text-[13.5px]">
                        <span className="text-white/50">“{e.them}”</span> <ArrowRight className="inline h-3.5 w-3.5 -translate-y-px text-white/50" /> {e.me}
                      </span>
                      <button onClick={() => void save({ examples: t.examples.filter((x) => x.id !== e.id) })} aria-label="Remove" className="px-2 text-white/40">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
              </div>
            </>
          )}

          {/* About me */}
          <p className={label}>About me</p>
          <div className={card}>
            <textarea
              value={persona}
              onChange={(e) => setPersona(e.target.value.slice(0, 2000))}
              rows={4}
              placeholder="How you text, your routine, what to avoid…"
              className={`${field} resize-none`}
            />
            <button onClick={() => void save({ persona }, "Saved.")} disabled={persona === (t?.persona ?? "")} className={`${pill} mt-2 w-full bg-white text-black`}>
              Save
            </button>
          </div>

          {/* Style */}
          <p className={label}>Your texting style</p>
          <div className={card}>
            <p className="text-[13.5px] text-white/70">
              {t?.style ? `Learned from ${t.style.sampleCount} of your messages · ${ago(t.style.learnedAt, now)} ago` : "Not learned yet."}
            </p>
            {t?.style && (
              <button onClick={() => setShowGuide((v) => !v)} className="mt-1 text-[12.5px] font-medium text-[var(--accent)]">
                {showGuide ? "Hide" : "See what it learned"}
              </button>
            )}
            {showGuide && t?.style && <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-white/60">{t.style.guide}</p>}
            <button
              onClick={async () => {
                setLearning(true);
                try {
                  const style = await learnMyStyle();
                  setT((x) => (x ? { ...x, style } : x));
                  setMsg("Learned your style.");
                } catch (e) {
                  setMsg(e instanceof Error ? e.message : "Couldn't learn your style");
                } finally {
                  setLearning(false);
                }
              }}
              disabled={learning || !t?.aiReady}
              className={`${pill} mt-3 w-full bg-white text-black`}
            >
              {learning ? "Reading your messages…" : t?.style ? "Learn again" : "Learn my style"}
            </button>
          </div>

          {msg && <p className="mt-4 text-center text-[13px] text-[var(--accent-soft)]">{msg}</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

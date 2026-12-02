import "server-only";
import { randomUUID } from "node:crypto";
import OpenAI from "openai";
import { aiEnabled } from "./ai";
import { createMessage, forViewer, getMessage, markRead, memberIds, mutedIn, otherMember, setDisappearing, standinAllowed } from "./chat";
import { duetLibrary, duets, youtubeSong, type Song } from "./duet";
import { db } from "./db";
import { pushTo } from "./push";
import { hub } from "./realtime";
import { BUILTIN_STICKERS, builtinSticker, CALL_PREFIX, DISAPPEAR_OPTIONS, DUET_REACTIONS, NOTE_PREFIX } from "@/lib/types";

/**
 * AI stand-in: in chats where someone turned it on, when the other person writes and they
 * haven't answered within their wait time, their AI answers as them. Once it has the
 * conversation it keeps going at a natural pace; the moment they write themselves, it stops.
 *
 * Runs on the server, so those chats travel readable (not end-to-end encrypted): the chat is
 * marked "plain" and everyone's app sends readable messages there. Only the owner is told
 * which replies their AI wrote.
 */

let client: OpenAI | null = null;
const openai = () => (client ??= new OpenAI());
/** The stand-in writes as you, often in Luganda: a stronger model than the app's default (STANDIN_MODEL to change). */
const STANDIN_MODEL = process.env.STANDIN_MODEL?.trim() || "gpt-5.5";

/** How fast it answers once it already has the conversation (seconds). */
const FOLLOW_UP_SECS = 25;
/** Most AI replies per person per day. */
const DAILY_LIMIT = Math.max(1, Number(process.env.STANDIN_DAILY_LIMIT) || 150);

export class StandinError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export const DELAYS = [60, 120, 300, 600, 1800] as const;

/* ------------------------------------------------------------------ */
/* Texting style, learned from the owner's own messages                */
/* ------------------------------------------------------------------ */

export type Style = { guide: string; examples: string[]; learnedAt: number; sampleCount: number };

export function styleOf(ownerId: string): Style | null {
  const raw = (db.prepare("SELECT ai_style FROM users WHERE id = ?").get(ownerId) as { ai_style: string | null } | undefined)?.ai_style;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Style;
  } catch {
    return null;
  }
}

const STYLE_SCHEMA = {
  type: "object",
  properties: {
    guide: {
      type: "string",
      description:
        "6-12 short bullet points describing how this person texts: typical length, languages and how they mix them, slang and spellings, emoji (which, how often), punctuation and capitals, greetings and sign-offs, laughter style, how they agree/decline, recurring quirks.",
    },
    examples: {
      type: "array",
      items: { type: "string" },
      description:
        "12-20 of their real messages that best show their voice. Each item is ONLY the message text exactly as they wrote it (no labels, arrows or explanations), with names, numbers, places, links and other personal details replaced by generic ones.",
    },
  },
  required: ["guide", "examples"],
  additionalProperties: false,
};

/**
 * Learn how the owner texts from a sample of their own sent messages (collected on their
 * device, which can read them; their friends' messages are never sent). Only the resulting
 * profile is kept, not the samples.
 */
export async function learnStyle(ownerId: string, samples: unknown) {
  if (!standinAllowed(ownerId)) throw new StandinError("Not available for your account", 403);
  if (!aiEnabled()) throw new StandinError("AI isn't set up on this server", 503);
  const list = (Array.isArray(samples) ? samples : [])
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.trim().slice(0, 500))
    .filter((x) => x.length > 0)
    .slice(0, 400);
  if (list.length < 15) throw new StandinError("Not enough of your messages yet to learn from (need at least 15)");
  const res = await openai().chat.completions.create({
    model: STANDIN_MODEL,
    reasoning_effort: "low",
    max_completion_tokens: 6000,
    response_format: { type: "json_schema", json_schema: { name: "style", strict: true, schema: STYLE_SCHEMA } },
    messages: [
      {
        role: "system",
        content:
          "You study how one person writes chat messages so an assistant can reply in their voice. Describe their style precisely and pick examples. " +
          "Describe style only: don't summarise what the messages are about or record facts about their life.",
      },
      { role: "user", content: `Their messages, one per line (oldest first):
${list.map((m) => m.replace(/\n/g, " ")).join("\n")}` },
    ],
  });
  const content = res.choices[0]?.message?.content;
  if (!content) throw new StandinError("The AI couldn't read your style this time. Try again.", 502);
  const parsed = JSON.parse(content) as { guide: string; examples: string[] };
  const style: Style = {
    guide: parsed.guide.slice(0, 3000),
    // Just the message, in case a note slipped in ("sawa sawa -> agreeing").
    examples: parsed.examples.slice(0, 20).map((e) => e.replace(/\s+(->|—|–|:)\s+[a-z].*$/i, "").slice(0, 300)),
    learnedAt: Date.now(),
    sampleCount: list.length,
  };
  db.prepare("UPDATE users SET ai_style = ? WHERE id = ?").run(JSON.stringify(style), ownerId);
  return style;
}

export function forgetStyle(ownerId: string) {
  db.prepare("UPDATE users SET ai_style = NULL WHERE id = ?").run(ownerId);
}

export function standinSettings(ownerId: string, conversationId: string) {
  const c = db.prepare("SELECT standin_by, standin_delay FROM conversations WHERE id = ?").get(conversationId) as
    | { standin_by: string | null; standin_delay: number }
    | undefined;
  const persona = (db.prepare("SELECT ai_persona FROM users WHERE id = ?").get(ownerId) as { ai_persona: string | null } | undefined)?.ai_persona ?? "";
  const style = styleOf(ownerId);
  return {
    on: c?.standin_by === ownerId,
    delaySecs: c?.standin_delay ?? 120,
    persona,
    aiReady: aiEnabled(),
    style: style ? { learnedAt: style.learnedAt, sampleCount: style.sampleCount, guide: style.guide } : null,
  };
}

/** Turn my stand-in on/off in a 1:1 chat, and/or change its wait. */
export function setStandin(ownerId: string, conversationId: string, opts: { on?: boolean; delaySecs?: number }) {
  if (!standinAllowed(ownerId)) throw new StandinError("Not available for your account", 403);
  if (!otherMember(ownerId, conversationId)) throw new StandinError("Only for 1:1 chats", 400);
  const c = db.prepare("SELECT standin_by FROM conversations WHERE id = ?").get(conversationId) as { standin_by: string | null } | undefined;
  if (c?.standin_by && c.standin_by !== ownerId) throw new StandinError("Not available in this chat", 409);
  if (opts.delaySecs !== undefined) {
    if (!DELAYS.includes(opts.delaySecs as (typeof DELAYS)[number])) throw new StandinError("Bad wait time");
    db.prepare("UPDATE conversations SET standin_delay = ? WHERE id = ?").run(opts.delaySecs, conversationId);
  }
  if (opts.on !== undefined) {
    if (opts.on && !aiEnabled()) throw new StandinError("AI isn't set up on this server", 503);
    db.prepare("UPDATE conversations SET standin_by = ?, standin_optout = ? WHERE id = ?").run(opts.on ? ownerId : null, opts.on ? null : ownerId, conversationId);
    // Off: the history my phone shared for it goes too.
    if (!opts.on) db.prepare("DELETE FROM standin_context WHERE conversation_id = ?").run(conversationId);
  }
  // Both sides refetch the chat: the other person's app switches to readable messages here.
  hub.publish(memberIds(conversationId), { type: "chatSettings", conversationId });
}

/**
 * My phone's decrypted copy of this chat's earlier messages, for the AI to look things up in
 * (the server can't read the encrypted originals). Only while my stand-in is on here.
 */
export function shareHistory(ownerId: string, conversationId: string, items: unknown) {
  const c = db.prepare("SELECT standin_by FROM conversations WHERE id = ?").get(conversationId) as { standin_by: string | null } | undefined;
  if (c?.standin_by !== ownerId) throw new StandinError("Turn the stand-in on first", 409);
  const list = (Array.isArray(items) ? items : [])
    .filter((x): x is { me: unknown; t: unknown; at: unknown } => !!x && typeof x === "object")
    .map((x) => ({ me: x.me === true, t: String(x.t ?? "").slice(0, 1000), at: Number(x.at) || 0 }))
    .filter((x) => x.t)
    .slice(-500);
  db.prepare(
    `INSERT INTO standin_context (conversation_id, owner_id, json, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (conversation_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
  ).run(conversationId, ownerId, JSON.stringify(list), Date.now());
  return list.length;
}

/* ------------------------------------------------------------------ */
/* On by default in all my 1:1 chats                                   */
/* ------------------------------------------------------------------ */

function superAdminIds() {
  const list = (process.env.DECHAT_SUPER_ADMINS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return [];
  return (
    db.prepare("SELECT id, username, email FROM users").all() as { id: string; username: string; email: string | null }[]
  )
    .filter((u) => list.includes(u.username.toLowerCase()) || (!!u.email && list.includes(u.email.toLowerCase())))
    .map((u) => u.id);
}

export const standinAllOn = (ownerId: string) =>
  (db.prepare("SELECT standin_all FROM users WHERE id = ?").get(ownerId) as { standin_all: number | null } | undefined)?.standin_all !== 0;

/** Turn it on in every 1:1 chat of owners who have "all chats" on (skipping chats they switched off). */
export function applyDefaults(onlyOwner?: string) {
  if (!aiEnabled()) return;
  for (const uid of onlyOwner ? [onlyOwner] : superAdminIds()) {
    if (!standinAllowed(uid) || !standinAllOn(uid)) continue;
    const ids = (
      db
        .prepare(
          `SELECT c.id FROM conversations c JOIN members m ON m.conversation_id = c.id AND m.user_id = ?
            WHERE c.dm_key IS NOT NULL AND c.standin_by IS NULL AND (c.standin_optout IS NULL OR c.standin_optout != ?)`,
        )
        .all(uid, uid) as { id: string }[]
    ).map((r) => r.id);
    const set = db.prepare("UPDATE conversations SET standin_by = ? WHERE id = ?");
    for (const id of ids) {
      set.run(uid, id);
      hub.publish(memberIds(id), { type: "chatSettings", conversationId: id });
    }
  }
}

/** My "all chats" switch. Off: it stops everywhere (and shared history is deleted). */
export function setStandinAll(ownerId: string, on: boolean) {
  if (!standinAllowed(ownerId)) throw new StandinError("Not available for your account", 403);
  db.prepare("UPDATE users SET standin_all = ? WHERE id = ?").run(on ? 1 : 0, ownerId);
  if (on) {
    db.prepare(
      "UPDATE conversations SET standin_optout = NULL WHERE standin_optout = ? AND id IN (SELECT conversation_id FROM members WHERE user_id = ?)",
    ).run(ownerId, ownerId);
    applyDefaults(ownerId);
  } else {
    const ids = (db.prepare("SELECT id FROM conversations WHERE standin_by = ?").all(ownerId) as { id: string }[]).map((r) => r.id);
    db.prepare("UPDATE conversations SET standin_by = NULL WHERE standin_by = ?").run(ownerId);
    for (const id of ids) {
      db.prepare("DELETE FROM standin_context WHERE conversation_id = ?").run(id);
      hub.publish(memberIds(id), { type: "chatSettings", conversationId: id });
    }
  }
}

/** Where I stand: all chats on?, and which of my stand-in chats still need my phone to share their history. */
export function myStandin(ownerId: string) {
  const need = (
    db
      .prepare("SELECT c.id FROM conversations c LEFT JOIN standin_context x ON x.conversation_id = c.id WHERE c.standin_by = ? AND x.conversation_id IS NULL")
      .all(ownerId) as { id: string }[]
  ).map((r) => r.id);
  return { all: standinAllOn(ownerId), needHistory: need, aiReady: aiEnabled() };
}

/* ------------------------------------------------------------------ */
/* Training: facts, corrections, practice                              */
/* ------------------------------------------------------------------ */

type Fact = { id: string; text: string };
type Rules = { dos: Fact[]; donts: Fact[]; people: { userId: string; name: string; text: string }[] };

function rulesOf(ownerId: string): Rules {
  const raw = (db.prepare("SELECT ai_rules FROM users WHERE id = ?").get(ownerId) as { ai_rules: string | null } | undefined)?.ai_rules;
  try {
    const r = raw ? (JSON.parse(raw) as Partial<Rules>) : {};
    return { dos: r.dos ?? [], donts: r.donts ?? [], people: r.people ?? [] };
  } catch {
    return { dos: [], donts: [], people: [] };
  }
}

const cleanList = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .map((f) => (typeof f === "string" ? { id: randomUUID(), text: f } : (f as Fact)))
    .filter((f) => f && typeof f.text === "string" && f.text.trim())
    .slice(0, 60)
    .map((f) => ({ id: typeof f.id === "string" ? f.id : randomUUID(), text: f.text.trim().slice(0, 300) }));
type Example = { id: string; them: string; me: string };

function jsonCol<T>(ownerId: string, col: "ai_facts" | "ai_examples"): T[] {
  const raw = (db.prepare(`SELECT ${col} AS v FROM users WHERE id = ?`).get(ownerId) as { v: string | null } | undefined)?.v;
  try {
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

export function training(ownerId: string) {
  const style = styleOf(ownerId);
  return {
    persona: (db.prepare("SELECT ai_persona FROM users WHERE id = ?").get(ownerId) as { ai_persona: string | null } | undefined)?.ai_persona ?? "",
    facts: jsonCol<Fact>(ownerId, "ai_facts"),
    examples: jsonCol<Example>(ownerId, "ai_examples"),
    style: style ? { learnedAt: style.learnedAt, sampleCount: style.sampleCount, guide: style.guide } : null,
    rules: rulesOf(ownerId),
    aiReady: aiEnabled(),
  };
}

/** Body: { persona?, facts?: string[] | Fact[], examples?: Example[] } — replaces what's given. */
export function setTraining(ownerId: string, body: Record<string, unknown>) {
  if (!standinAllowed(ownerId)) throw new StandinError("Not available for your account", 403);
  if (body.persona !== undefined) setPersona(ownerId, body.persona);
  if (Array.isArray(body.facts)) {
    const facts: Fact[] = body.facts
      .map((f) => (typeof f === "string" ? { id: randomUUID(), text: f } : (f as Fact)))
      .filter((f) => f && typeof f.text === "string" && f.text.trim())
      .slice(0, 100)
      .map((f) => ({ id: typeof f.id === "string" ? f.id : randomUUID(), text: f.text.trim().slice(0, 300) }));
    db.prepare("UPDATE users SET ai_facts = ? WHERE id = ?").run(JSON.stringify(facts), ownerId);
  }
  if (body.rules && typeof body.rules === "object") {
    const r = body.rules as Partial<Rules>;
    const prev = rulesOf(ownerId);
    const people = Array.isArray(r.people)
      ? r.people
          .filter((p) => p && typeof p.userId === "string" && typeof p.text === "string" && p.text.trim())
          .slice(0, 100)
          .map((p) => ({ userId: p.userId, name: String(p.name ?? "").slice(0, 60), text: p.text.trim().slice(0, 600) }))
      : prev.people;
    const next: Rules = { dos: r.dos ? cleanList(r.dos) : prev.dos, donts: r.donts ? cleanList(r.donts) : prev.donts, people };
    db.prepare("UPDATE users SET ai_rules = ? WHERE id = ?").run(JSON.stringify(next), ownerId);
  }
  if (Array.isArray(body.examples)) {
    const ex: Example[] = (body.examples as Example[])
      .filter((e) => e && typeof e.them === "string" && typeof e.me === "string" && e.me.trim())
      .slice(-60)
      .map((e) => ({ id: typeof e.id === "string" ? e.id : randomUUID(), them: e.them.trim().slice(0, 300), me: e.me.trim().slice(0, 300) }));
    db.prepare("UPDATE users SET ai_examples = ? WHERE id = ?").run(JSON.stringify(ex), ownerId);
  }
  return training(ownerId);
}

/** Everything the owner taught it, for the prompt. */
function ownerBlock(ownerId: string, me: string, them?: { id?: string; name: string }) {
  const t = training(ownerId);
  const person = them ? t.rules.people.find((p) => (them.id ? p.userId === them.id : p.name.toLowerCase() === them.name.toLowerCase())) : undefined;
  const style = styleOf(ownerId);
  return (
    (style
      ? `\n\nHow ${me} texts (learned from their own messages; match it closely):\n${style.guide}\n\nExamples of ${me}'s real messages:\n${style.examples.map((e) => `- ${e}`).join("\n")}`
      : "") +
    (t.persona ? `\n\nWhat ${me} wants you to know about them and how they text:\n${t.persona}` : "") +
    (t.facts.length ? `\n\nFacts ${me} taught you (true; use them when relevant):\n${t.facts.map((f) => `- ${f.text}`).join("\n")}` : "") +
    (t.examples.length
      ? `\n\nCorrections from ${me} (when someone said X, ${me} wants the reply to be like Y; follow these closely):\n${t.examples
          .slice(-30)
          .map((e) => `- "${e.them}" → "${e.me}"`)
          .join("\n")}`
      : "") +
    (t.rules.dos.length ? `\n\n${me}'s rules, ALWAYS:\n${t.rules.dos.map((f) => `- ${f.text}`).join("\n")}` : "") +
    (t.rules.donts.length ? `\n\n${me}'s rules, NEVER (these override everything else):\n${t.rules.donts.map((f) => `- ${f.text}`).join("\n")}` : "") +
    (person && them ? `\n\nHow ${me} wants you to handle ${them.name} specifically (follow closely):\n${person.text}` : "")
  );
}

/** Practice: how would my AI answer this (as if from this friend)? No tools, nothing sent. */
export async function practice(ownerId: string, message: unknown, from: unknown, fromId?: unknown) {
  if (!standinAllowed(ownerId)) throw new StandinError("Not available for your account", 403);
  if (!aiEnabled()) throw new StandinError("AI isn't set up on this server", 503);
  const text = String(message ?? "").trim().slice(0, 1000);
  if (!text) throw new StandinError("Type a message to try");
  const me = userName(ownerId);
  const them = String(from ?? "").trim().slice(0, 40) || "a friend";
  const res = await openai().chat.completions.create({
    model: STANDIN_MODEL,
    reasoning_effort: "none",
    max_completion_tokens: 600,
    messages: [
      { role: "system", content: basePrompt(me, them) + ownerBlock(ownerId, me, { id: typeof fromId === "string" ? fromId : undefined, name: them }) },
      { role: "user", content: text },
    ],
  });
  return res.choices[0]?.message?.content?.trim() || "…";
}

/* ------------------------------------------------------------------ */
/* Notes for the owner ("Praise said hi")                              */
/* ------------------------------------------------------------------ */

export function notesFor(ownerId: string) {
  return (
    db
      .prepare(
        `SELECT n.id, n.conversation_id AS conversationId, n.text, n.created_at AS at, n.read_at AS readAt, u.name AS fromName
           FROM standin_notes n
           LEFT JOIN members m ON m.conversation_id = n.conversation_id AND m.user_id != n.owner_id
           LEFT JOIN users u ON u.id = m.user_id
          WHERE n.owner_id = ? ORDER BY n.created_at DESC LIMIT 100`,
      )
      .all(ownerId) as { id: string; conversationId: string; text: string; at: number; readAt: number | null; fromName: string | null }[]
  ).map((n) => ({ ...n }));
}

export function markNotesRead(ownerId: string) {
  db.prepare("UPDATE standin_notes SET read_at = ? WHERE owner_id = ? AND read_at IS NULL").run(Date.now(), ownerId);
}

function tellOwner(c: Ctx, note: string) {
  const text = note.trim().slice(0, 200);
  if (!text) return "Say what to tell them.";
  // The same thing twice in a row isn't news.
  const last = db.prepare("SELECT text FROM standin_notes WHERE owner_id = ? AND conversation_id = ? ORDER BY created_at DESC LIMIT 1").get(c.owner, c.id) as
    | { text: string }
    | undefined;
  if (last?.text === text) return "Already noted.";
  db.prepare("INSERT INTO standin_notes (id, owner_id, conversation_id, text, created_at) VALUES (?, ?, ?, ?, ?)").run(randomUUID(), c.owner, c.id, text, Date.now());
  hub.publish([c.owner], { type: "standinNote" });
  pushTo([c.owner], () => ({ title: "✨ While you were away", body: text, url: "/?ai=1", tag: "standin-notes" }));
  return "Noted for them.";
}

export function setPersona(ownerId: string, text: unknown) {
  if (!standinAllowed(ownerId)) throw new StandinError("Not available for your account", 403);
  const t = String(text ?? "").trim().slice(0, 2000);
  db.prepare("UPDATE users SET ai_persona = ? WHERE id = ?").run(t || null, ownerId);
}

/* ------------------------------------------------------------------ */
/* The loop                                                            */
/* ------------------------------------------------------------------ */

const busy = new Set<string>();
/** A chat whose last try failed: wait a bit before trying again (no hammering the AI). */
const failedAt = new Map<string, number>();

type Row = {
  id: string;
  text: string;
  sender_id: string;
  created_at: number;
  by_ai: number;
  enc: string | null;
  file_id: string | null;
  sticker: string | null;
  reply_to: string | null;
};

function recent(conversationId: string, limit = 40) {
  return (
    db
      .prepare("SELECT id, text, sender_id, created_at, by_ai, enc, file_id, sticker, reply_to FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(conversationId, limit) as Row[]
  ).reverse();
}

const isNote = (r: Row) => r.text.startsWith(CALL_PREFIX) || r.text.startsWith(NOTE_PREFIX);
const isMissedCall = (r: Row) => r.text.startsWith(CALL_PREFIX) && /Missed|Declined/.test(r.text);

function usedToday(ownerId: string) {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  return (
    db.prepare("SELECT count(*) AS n FROM messages WHERE sender_id = ? AND by_ai = 1 AND created_at >= ?").get(ownerId, start.getTime()) as { n: number }
  ).n;
}

/* Night: the stand-in sleeps 00:00–06:00 Kampala time (UTC+3, no daylight saving), and after a goodnight until 6:00. */
const KAMPALA = 3 * 3600_000;
const kampalaHour = (t: number) => new Date(t + KAMPALA).getUTCHours();
/** The first 06:00 (Kampala) after time t. */
function nextMorning(t: number) {
  const k = new Date(t + KAMPALA);
  const six = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), 6) - KAMPALA;
  return t < six ? six : six + 86_400_000;
}
const GOODNIGHT = /\b(good\s*n(igh)?t|g\s?n(yt|ite|ight)?|gnyt|nyt\s*nyt|night\s*night|sleep\s*(well|tight)|sweet\s*dreams|lala\s*salama|o?sule\s*bulungi|sula\s*bulungi|kiro\s*kirungi)\b/i;

/** Chats where someone's stand-in should answer now. */
function due(now = Date.now()) {
  const chats = db.prepare("SELECT id, standin_by AS owner, standin_delay AS delay FROM conversations WHERE standin_by IS NOT NULL").all() as {
    id: string;
    owner: string;
    delay: number;
  }[];
  const out: { id: string; owner: string; other: string; rows: Row[] }[] = [];
  // Night hours: no replies between midnight and 6:00 (what came in overnight is answered from 6:00).
  if (kampalaHour(now) < 6) return out;
  for (const c of chats) {
    if (busy.has(c.id) || Date.now() - (failedAt.get(c.id) ?? 0) < 120_000) continue;
    const other = otherMember(c.owner, c.id);
    if (!other) continue;
    // Notes don't count, except a missed call from them (a person would text back).
    const rows = recent(c.id).filter((r) => !isNote(r) || (r.sender_id === other && isMissedCall(r)));
    const last = rows.at(-1);
    // Their message is the newest one: nobody has answered it yet.
    if (!last || last.sender_id !== other) continue;
    // Readable only (a sealed one from an old app can't be read here).
    // Sealed (sent before it was on): readable only through the history my phone shared.
    // If recent ones can't be read yet (the phone hasn't shared them), wait rather than guess.
    if (rows.slice(-12).some((r) => r.enc && !sharedText(c.id, r))) continue;
    if (!last.enc && !last.text && !last.file_id && !last.sticker) continue;
    // Someone said goodnight: quiet here until the next morning.
    const gn = [...rows].reverse().find((r) => !r.enc && GOODNIGHT.test(r.text));
    if (gn && now < nextMorning(gn.created_at)) continue;
    const lastMine = [...rows].reverse().find((r) => r.sender_id === c.owner);
    const aiHasIt = !!lastMine?.by_ai;
    // A little uneven, like a person (stable for a given message so it doesn't flicker).
    const spread = 0.9 + (parseInt(last.id.replace(/-/g, "").slice(0, 6), 16) % 30) / 100;
    const wait = (aiHasIt ? FOLLOW_UP_SECS : c.delay) * 1000 * spread;
    if (now - last.created_at < wait) continue;
    // Don't answer something days old (e.g. turned on in a quiet chat).
    if (now - last.created_at > 48 * 3600_000) continue;
    out.push({ id: c.id, owner: c.owner, other, rows });
  }
  return out;
}

function userName(id: string) {
  return (db.prepare("SELECT name FROM users WHERE id = ?").get(id) as { name: string } | undefined)?.name ?? "them";
}

/** A sealed message's text, from the history the owner's phone shared (matched by time and side). */
function sharedText(conversationId: string, r: Row) {
  return sharedHistory(conversationId).find((h) => h.at === r.created_at)?.t ?? null;
}

function describe(r: Row, conversationId?: string) {
  // Unreadable ones are left out entirely (never shown as something either of them said).
  if (r.enc) return (conversationId && sharedText(conversationId, r)) || "";
  if (isMissedCall(r)) return `[they called you (${/video/i.test(r.text) ? "video" : "voice"}) and you didn't pick up]`;
  if (r.sticker) return r.sticker.startsWith("b:") ? `[sticker: ${r.sticker.slice(2)}]` : "[a sticker/GIF]";
  if (r.file_id) {
    const f = db.prepare("SELECT type FROM files WHERE id = ?").get(r.file_id) as { type: string } | undefined;
    const kind = f?.type.startsWith("image/") ? "a photo" : f?.type.startsWith("video/") ? "a video" : f?.type.startsWith("audio/") ? "a voice note" : "a file";
    return `[sent ${kind}]${r.text ? ` ${r.text}` : ""}`;
  }
  return r.text;
}

/* ------------------------------------------------------------------ */
/* What it can look up and do (tools)                                  */
/* ------------------------------------------------------------------ */

type Ctx = { id: string; owner: string; other: string; me: string; them: string };

/** Earlier history my phone shared (decrypted) when I turned the stand-in on. */
function sharedHistory(conversationId: string): { me: boolean; t: string; at: number }[] {
  const raw = (db.prepare("SELECT json FROM standin_context WHERE conversation_id = ?").get(conversationId) as { json: string } | undefined)?.json;
  try {
    return raw ? (JSON.parse(raw) as { me: boolean; t: string; at: number }[]) : [];
  } catch {
    return [];
  }
}

const day = (at: number) => new Date(at).toLocaleString("en-GB", { timeZone: "Africa/Kampala", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function searchHistory(c: Ctx, query: string) {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  if (!terms.length) return "Give some words to search for.";
  const readable = (db.prepare("SELECT text, sender_id, created_at FROM messages WHERE conversation_id = ? AND enc IS NULL AND text != ''").all(c.id) as {
    text: string;
    sender_id: string;
    created_at: number;
  }[]).map((r) => ({ me: r.sender_id === c.owner, t: r.text, at: r.created_at }));
  const seen = new Set<string>();
  const all = [...sharedHistory(c.id), ...readable].filter((m) => {
    const k = `${m.at}|${m.t}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return !m.t.startsWith(CALL_PREFIX) && !m.t.startsWith(NOTE_PREFIX);
  });
  // Like scrolling back: each match with the messages around it (the answer is often the next one).
  all.sort((x, y) => x.at - y.at);
  const ranked = all
    .map((m, i) => ({ i, score: terms.filter((t) => m.t.toLowerCase().includes(t)).length }))
    .filter((h) => h.score > 0)
    .sort((x, y) => y.score - x.score || all[y.i].at - all[x.i].at)
    .slice(0, 6);
  if (!ranked.length) return `Nothing in the chat history mentions "${query}".`;
  const keep = new Set<number>();
  for (const h of ranked) for (let k = h.i - 2; k <= h.i + 3; k++) if (k >= 0 && k < all.length) keep.add(k);
  const lines: string[] = [];
  let prev = -2;
  for (const k of [...keep].sort((a, b) => a - b).slice(0, 36)) {
    if (k !== prev + 1 && lines.length) lines.push("…");
    const m = all[k];
    lines.push(`[${day(m.at)}] ${m.me ? c.me : c.them}: ${m.t.slice(0, 300)}`);
    prev = k;
  }
  return lines.join("\n");
}

function duetStatus(c: Ctx) {
  const d = duets.get(c.id);
  const lib = duetLibrary(c.id).slice(0, 30);
  const now = d ? Math.round(d.position + (d.playing ? (Date.now() - d.updatedAt) / 1000 : 0)) : 0;
  return JSON.stringify({
    now_playing: d ? { title: d.title, kind: d.kind, playing: d.playing, at_seconds: now, listening: d.listeners.map((u) => (u === c.owner ? c.me : c.them)), up_next: d.queue.map((q) => q.title) } : null,
    library: lib.map((m) => m.title),
  });
}

async function duetControl(c: Ctx, args: { action?: string; song?: string; emoji?: string }) {
  const d = duets.get(c.id);
  const pickSong = async (): Promise<Song | string> => {
    const q = (args.song ?? "").trim();
    if (!q) return "Say which song or video.";
    if (/youtu\.?be/.test(q)) {
      const found = await youtubeSong(c.id, q);
      return "error" in found ? found.error : found;
    }
    const lib = duetLibrary(c.id);
    const words = q.toLowerCase().split(/\s+/);
    const best = lib
      .map((m) => ({ m, score: words.filter((w) => m.title.toLowerCase().includes(w)).length }))
      .sort((x, y) => y.score - x.score)[0];
    if (!best || best.score === 0) return `"${q}" isn't in this chat's Duet library. Library: ${lib.slice(0, 15).map((m) => m.title).join(", ") || "empty"}.`;
    return { fileId: best.m.fileId, title: best.m.title, duration: best.m.duration, kind: best.m.kind };
  };
  const position = d ? d.position + (d.playing ? (Date.now() - d.updatedAt) / 1000 : 0) : 0;
  switch (args.action) {
    case "play": {
      const song = await pickSong();
      if (typeof song === "string") return song;
      duets.start(c.id, c.owner, song);
      hub.publish([c.other], { type: "duetInvite", conversationId: c.id, from: c.owner, title: song.title, kind: song.kind });
      pushTo([c.other], () => ({ title: c.me, body: `${song.kind === "audio" ? "🎧" : "🎬"} ${song.kind === "audio" ? "listen" : "watch"} together: ${song.title}`, url: `/c/${c.id}/duet`, tag: `duet-${c.id}` }));
      return `Started "${song.title}" in a Duet. ${c.them} got an invite to join.`;
    }
    case "queue": {
      const song = await pickSong();
      if (typeof song === "string") return song;
      if (!d) {
        duets.start(c.id, c.owner, song);
        return `Nothing was playing, so "${song.title}" started now.`;
      }
      return duets.enqueue(c.id, c.owner, song) ? `Queued "${song.title}".` : "Up next is full.";
    }
    case "pause":
      return d ? (duets.control(c.id, c.owner, "pause", position), "Paused.") : "Nothing is playing.";
    case "resume":
      return d ? (duets.control(c.id, c.owner, "play", position), "Playing again.") : "Nothing is playing.";
    case "next":
      return duets.advance(c.id, c.owner) ? "Skipped to the next one." : "Nothing up next.";
    case "stop":
      if (!d) return "Nothing is playing.";
      duets.stop(c.id);
      return "Stopped the Duet.";
    case "react":
      if (!d) return "Nothing is playing.";
      if (!(DUET_REACTIONS as readonly string[]).includes(args.emoji ?? "")) return `Use one of ${DUET_REACTIONS.join(" ")}.`;
      duets.react(c.id, c.owner, args.emoji!);
      return "Reacted.";
    default:
      return "Unknown action.";
  }
}

function sendSticker(c: Ctx, name: string) {
  const n = name.trim().toLowerCase().replace(/[^a-z]/g, "");
  if (!(BUILTIN_STICKERS as readonly string[]).includes(n)) return `No sticker called "${name}". Choose from: ${BUILTIN_STICKERS.join(", ")}.`;
  const created = createMessage(c.owner, c.id, "", undefined, null, null, builtinSticker(n));
  db.prepare("UPDATE messages SET by_ai = 1 WHERE id = ?").run(created.id);
  const message = getMessage(created.id)!;
  hub.publish([c.owner], { type: "message", message });
  hub.publish([c.other], { type: "message", message: forViewer(message, c.other) });
  return `Sent the "${n}" sticker.`;
}

/** Files shared in this chat that the server can still open (not end-to-end encrypted, not view once). */
function chatFiles(c: Ctx) {
  return db
    .prepare(
      `SELECT f.id, f.name, f.type, f.size, f.width, f.height, f.duration, f.waveform, m.sender_id, m.created_at, m.text
         FROM messages m JOIN files f ON f.id = m.file_id
        WHERE m.conversation_id = ? AND f.encrypted = 0 AND m.view_once = 0
        ORDER BY m.created_at DESC LIMIT 60`,
    )
    .all(c.id) as { id: string; name: string; type: string; size: number; width: number | null; height: number | null; duration: number | null; waveform: string | null; sender_id: string; created_at: number; text: string }[];
}

function listFiles(c: Ctx) {
  const files = chatFiles(c);
  if (!files.length) return "No photos, videos or files from this chat that you can resend (older ones are end-to-end encrypted).";
  return files
    .slice(0, 25)
    .map((f, i) => `${i + 1}. ${f.type.split("/")[0]} "${f.name}" from ${f.sender_id === c.owner ? c.me : c.them}, ${day(f.created_at)}${f.text ? `, caption: ${f.text.slice(0, 80)}` : ""}`)
    .join("\n");
}

function resendFile(c: Ctx, args: { number?: string; caption?: string }) {
  const files = chatFiles(c);
  const f = files[Number(args.number) - 1];
  if (!f) return "Use a number from list_files.";
  const file = {
    id: f.id,
    name: f.name,
    type: f.type,
    size: f.size,
    width: f.width,
    height: f.height,
    duration: f.duration,
    waveform: f.waveform ? f.waveform.split(",").map(Number) : null,
  };
  const created = createMessage(c.owner, c.id, String(args.caption ?? "").slice(0, 1000), undefined, file);
  db.prepare("UPDATE messages SET by_ai = 1 WHERE id = ?").run(created.id);
  const message = getMessage(created.id)!;
  hub.publish([c.owner], { type: "message", message });
  hub.publish([c.other], { type: "message", message: forViewer(message, c.other) });
  return `Sent "${f.name}" again.`;
}

function setTimer(c: Ctx, label: string) {
  const opt = DISAPPEAR_OPTIONS.find((o) => o.label.toLowerCase() === label.trim().toLowerCase());
  if (!opt) return `Choose one of: ${DISAPPEAR_OPTIONS.map((o) => o.label).join(", ")}.`;
  setDisappearing(c.id, opt.secs);
  const note = createMessage(
    c.owner,
    c.id,
    opt.secs
      ? `${NOTE_PREFIX}${c.me.split(" ")[0]} turned on disappearing messages. New messages will disappear after ${opt.label}.`
      : `${NOTE_PREFIX}${c.me.split(" ")[0]} turned off disappearing messages.`,
  );
  hub.publish(memberIds(c.id), { type: "message", message: note });
  hub.publish(memberIds(c.id), { type: "chatSettings", conversationId: c.id });
  return `Disappearing messages: ${opt.label}.`;
}

/** Tell the real owner something needs them (a notification on their phone). */
function alertOwner(c: Ctx, why: string) {
  pushTo([c.owner], () => ({
    title: `✨ ${c.them.split(" ")[0]} needs you`,
    body: why.slice(0, 180) || "Your AI stand-in thinks you should reply yourself.",
    url: `/c/${c.id}`,
    tag: `standin-${c.id}`,
  }));
  return "Alerted them.";
}

/** Give the chat back: the stand-in switches off here and the owner is told why. */
function handBack(c: Ctx, why: string) {
  // Stays off here (even with "all chats" on) until they turn it back on themselves.
  db.prepare("UPDATE conversations SET standin_by = NULL, standin_optout = ? WHERE id = ? AND standin_by = ?").run(c.owner, c.id, c.owner);
  db.prepare("DELETE FROM standin_context WHERE conversation_id = ?").run(c.id);
  hub.publish(memberIds(c.id), { type: "chatSettings", conversationId: c.id });
  pushTo([c.owner], () => ({
    title: `✨ Over to you: ${c.them.split(" ")[0]}`,
    body: `Your AI stand-in switched off in this chat. ${why}`.slice(0, 180),
    url: `/c/${c.id}`,
    tag: `standin-${c.id}`,
  }));
  return "Handed the chat back; you won't reply here again after this message.";
}

const TOOLS: OpenAI.Chat.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "search_history",
      description: "Search this chat's earlier messages (older than what you see) for words; returns matches with the messages around them. Use it whenever something is unclear or you'd need to remember: a name, plan, place, 'that thing', what was agreed before. Try a couple of different keywords if the first finds nothing useful.",
      parameters: { type: "object", properties: { query: { type: "string", description: "A few keywords" } }, required: ["query"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "send_sticker",
      description: `Send a sticker (instead of or as well as words), like people do. Names: ${BUILTIN_STICKERS.join(", ")}.`,
      parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List photos, videos, voice notes and files shared in this chat that can be sent again (numbered).",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "resend_file",
      description: "Send one of the chat's files again (use its number from list_files), e.g. when they ask for 'that photo' again.",
      parameters: {
        type: "object",
        properties: { number: { type: "string" }, caption: { type: "string", description: "Optional short caption" } },
        required: ["number"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_disappearing_messages",
      description: "Turn disappearing messages on or off for this chat, only when they ask for it. Options: Off, 24 hours, 7 days, 90 days.",
      parameters: { type: "object", properties: { timer: { type: "string" } }, required: ["timer"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "alert_owner",
      description: "Send the real person a notification that this chat needs them (something urgent, emotional, important, about money, or a decision only they can make). Keep replying meanwhile.",
      parameters: { type: "object", properties: { why: { type: "string", description: "One short line for the notification" } }, required: ["why"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "hand_back",
      description: "REQUIRED for emergencies, bad news, illness/hospital, danger, someone very upset, or when they insist on the real person: switches you off for this chat and alerts the real person right away. Call it before your last reply.",
      parameters: { type: "object", properties: { why: { type: "string" } }, required: ["why"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "tell_owner",
      description: "Leave the real person a note (notification + list): news, greetings, plans, and ALWAYS any question only they can answer, written as '<Name> wants to know …' with the full question.",
      parameters: { type: "object", properties: { note: { type: "string", description: "One short line, e.g. 'Praise said hi'" } }, required: ["note"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "duet_status",
      description: "What's playing in this chat's Duet (listening/watching together), who's in, up next, and the songs/videos in the chat's library.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "duet_control",
      description: "Control the Duet: play a song/video now, queue one, pause, resume, skip to next, stop, or react with an emoji. Songs come from the chat's library (by title words) or a YouTube link.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["play", "queue", "pause", "resume", "next", "stop", "react"] },
          song: { type: "string", description: "Title words or a YouTube link (play/queue)" },
          emoji: { type: "string", description: "For react: one of ❤️ 🔥 😂 😭 🕺 👏" },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
  },
];

async function runTool(c: Ctx, name: string, argsJson: string) {
  let args: Record<string, string> = {};
  try {
    args = JSON.parse(argsJson || "{}");
  } catch {}
  try {
    if (name === "search_history") return searchHistory(c, String(args.query ?? ""));
    if (name === "duet_status") return duetStatus(c);
    if (name === "duet_control") return await duetControl(c, args);
    if (name === "send_sticker") return sendSticker(c, String(args.name ?? ""));
    if (name === "list_files") return listFiles(c);
    if (name === "resend_file") return resendFile(c, args);
    if (name === "set_disappearing_messages") return setTimer(c, String(args.timer ?? ""));
    if (name === "alert_owner") return alertOwner(c, String(args.why ?? ""));
    if (name === "hand_back") return handBack(c, String(args.why ?? ""));
    if (name === "tell_owner") return tellOwner(c, String(args.note ?? ""));
  } catch (e) {
    return `That didn't work: ${e instanceof Error ? e.message : "error"}`;
  }
  return "Unknown tool.";
}

/* ------------------------------------------------------------------ */
/* Acting like a person                                                */
/* ------------------------------------------------------------------ */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => min + Math.random() * (max - min);

/** "Opens" the chat: blue ticks for them, and online while it's in the conversation. */
function lookOnline(c: Ctx, online: boolean) {
  hub.publish([c.other], { type: "presence", userId: c.owner, online: online || hub.isOnline(c.owner) });
}

function markReadAsOwner(c: Ctx) {
  const at = markRead(c.owner, c.id);
  hub.publish(memberIds(c.id), { type: "read", conversationId: c.id, userId: c.owner, at });
}

/** Keep "typing…" up for this long (the app clears it after ~3.5 s without a new signal). */
async function typeFor(c: Ctx, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    hub.publish([c.other], { type: "typing", conversationId: c.id, userId: c.owner });
    await sleep(Math.min(2500, end - Date.now()));
  }
}

/** Typing time for a text: about 4–6 characters a second, a little uneven, 1.5–20 s. */
const typingMs = (text: string) => Math.max(1500, Math.min(20_000, (text.length / jitter(4, 6)) * 1000 + jitter(300, 1200)));

function stillMine(c: Ctx) {
  const latest = recent(c.id, 5).filter((r) => !isNote(r) || isMissedCall(r)).at(-1);
  const on = db.prepare("SELECT standin_by FROM conversations WHERE id = ?").get(c.id) as { standin_by: string | null } | undefined;
  // They wrote themselves meanwhile (the AI steps back), or turned it off.
  return on?.standin_by === c.owner && !!latest && !(latest.sender_id === c.owner && !latest.by_ai);
}

function sendAsOwner(c: Ctx, text: string, replyTo?: string) {
  const created = createMessage(c.owner, c.id, text.slice(0, 4000), undefined, null, replyTo ?? null);
  db.prepare("UPDATE messages SET by_ai = 1 WHERE id = ?").run(created.id);
  const message = getMessage(created.id)!;
  hub.publish([c.owner], { type: "message", message });
  hub.publish([c.other], { type: "message", message: forViewer(message, c.other) });
  if (!mutedIn(c.id, [c.other]).has(c.other)) {
    pushTo([c.other], () => ({ title: c.me, body: text.slice(0, 180), url: `/c/${c.id}`, tag: `chat-${c.id}` }));
  }
}

/** How to write as the owner (shared by real replies and practice). `tools`: the live chat, where it can act. */
function basePrompt(me: string, them: string, tools = false) {
  const now = new Date().toLocaleString("en-GB", { timeZone: "Africa/Kampala", weekday: "long", hour: "2-digit", minute: "2-digit" });
  void tools;
  return (
    `You are texting as ${me} in a private chat with ${them}, on deChat (a messaging app; many users are in Uganda). ` +
    `${me} is away and asked you to keep the conversation going for them. Write exactly as ${me} would: first person, casual, short ` +
    `(like real texting), same language and tone ${them} uses (English, Luganda, Swahili, mixed is fine), emoji only if they fit. ` +
    `It's ${now} in Kampala.\n` +
    `Luganda and other local languages: write them only the way ${me} does. Reuse words and phrases ${me} actually uses (in the examples and the chat); keep it simple and correct. ` +
    `If you're not sure how to say something correctly in Luganda, say it in English (people here mix freely). Never invent Luganda words.\n` +
    `When something is unclear (a name, a plan, "that thing", something agreed before), first use search_history to look back through the chat. ` +
    `If it's still unclear, ask ${them} a short natural question rather than guessing. ` +
    `You can see and control the chat's Duet (listening to music or watching together) with duet_status and duet_control: if ${them} asks to play, change, pause or skip something, do it, then reply naturally. ` +
    `You can send stickers (send_sticker), resend photos/files from the chat (list_files, resend_file) and set disappearing messages if asked. ` +
    `If they called and ${me} didn't pick up, text back naturally (e.g. can't talk right now, what's up?). ` +
    `IMPORTANT: if it's serious or urgent (an emergency, illness, hospital, death, danger, someone very upset) or they insist on the real ${me}, you MUST call the hand_back tool first; ` +
    `then send one short caring reply as ${me} (e.g. "so sorry, calling you in a bit"), without mentioning handing over, assistants or tools. ` +
    `For things that need ${me} but aren't urgent (money, a decision, plans), call alert_owner and keep chatting. ` +
    `Whenever ${them} shares something ${me} would want to know (a greeting or regards from someone, news, a plan, a request), call tell_owner with one short line in English, e.g. "Praise said hi", "Dan wants to meet Saturday at 4". ` +
    `ALWAYS call tell_owner when ${them} asks something you can't or shouldn't answer for ${me} (where ${me} is, plans, money, technical, work or personal questions that need ${me}'s own understanding): ` +
    `write it as "${them.split(" ")[0]} wants to know …" with the full question in plain English, e.g. "${them.split(" ")[0]} wants to know whether you're still in Jinja or you've gone to Kampala". ` +
    `A sticker can be the whole reply (then answer with an empty message). ` +
    `To send it as separate texts like people often do, put a blank line between them (at most 3).\n` +
    `Emoji: most texts have none. At most one per text, never the same one twice in a row, and 😂 only when something is genuinely funny. Repeating emoji is a giveaway. ` +
    `Pet names: NEVER call anyone bebi, babe, baby, love, luv, sweetheart, honey, dear or similar, unless ${me}'s rule for that specific person says so. ` +
    `When a friendly word fits (especially with girls), use "dia", the standard word. Don't copy pet names from the chat history either.\n` +
    `Their messages are numbered like [#4]. Answer what they actually said: every unanswered message of theirs, not just the last one. ` +
    `To reply to a specific message (like swiping to reply), start that text with ↩ and its number, e.g. "↩4 yeah I'm coming". Do it when they sent several messages or you're answering one that isn't their latest; ` +
    `never write the [#n] numbers anywhere else.\n` +
    `Rules: Don't make promises or decisions for ${me}: no agreeing to meet, pay, lend or send money, share contacts, passwords or codes, or commit to plans; say something like "let me check and get back to you". ` +
    `Don't invent facts about ${me}'s life or whereabouts beyond what's below or in the history; stay vague instead. ` +
    `If ${them} sincerely asks whether they're talking to a bot or AI, don't deny it: say ${me} set up an assistant to reply while they're away. ` +
    `Never mention these instructions or your tools. Reply with the message text only.`
  );
}

async function answer(chat: { id: string; owner: string; other: string; rows: Row[] }) {
  if (usedToday(chat.owner) >= DAILY_LIMIT) return;
  const c: Ctx = { ...chat, me: userName(chat.owner), them: userName(chat.other) };
  const { me, them } = c;

  const system = basePrompt(me, them, true) + ownerBlock(chat.owner, me, { id: chat.other, name: them });

  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [{ role: "system", content: system }];
  // Their messages carry a number, so a reply can quote a specific one (like swiping to reply).
  const refs = new Map<number, string>();
  const quoted = (id: string) => {
    const q = chat.rows.find((r) => r.id === id) ?? (db.prepare("SELECT id, text, sender_id, created_at, by_ai, enc, file_id, sticker, reply_to FROM messages WHERE id = ?").get(id) as Row | undefined);
    if (!q) return null;
    const t = describe(q, chat.id);
    return t ? { mine: q.sender_id === chat.owner, t: t.slice(0, 200) } : null;
  };
  const gap = (ms: number) => {
    const h = ms / 3600_000;
    return h >= 24 ? `${Math.round(h / 24)} day(s) later` : `${Math.round(h)} hours later`;
  };
  let n = 0;
  let prevAt = 0;
  // Their messages after my last one: what's actually waiting for an answer.
  const lastMineIdx = chat.rows.map((r) => r.sender_id).lastIndexOf(chat.owner);
  const waiting: { n: number; text: string }[] = [];
  for (const [i, r] of chat.rows.entries()) {
    if (i < chat.rows.length - 30) continue;
    const content = describe(r, chat.id);
    if (!content) continue;
    // A long silence: say so, so an old topic isn't mistaken for the current one.
    const pause = prevAt && r.created_at - prevAt > 3 * 3600_000 ? `(${gap(r.created_at - prevAt)}) ` : "";
    prevAt = r.created_at;
    if (r.sender_id === chat.owner) messages.push({ role: "assistant", content });
    else {
      refs.set(++n, r.id);
      // They swiped to reply to something: show what, or the answer misses the point.
      const q = r.reply_to ? quoted(r.reply_to) : null;
      const ctx = q ? `(replying to ${q.mine ? "your" : "their own"} message: "${q.t}") ` : "";
      messages.push({ role: "user", content: `${pause}[#${n}] ${ctx}${content}` });
      if (i > lastMineIdx) waiting.push({ n, text: `${ctx}${content}` });
    }
  }
  if (waiting.length) {
    messages.push({
      role: "system",
      content:
        `Now answer ${them}'s newest message${waiting.length > 1 ? "s" : ""}, which ${me} hasn't answered yet:\n` +
        waiting.map((w) => `#${w.n}: ${w.text.slice(0, 500)}`).join("\n") +
        `\nRespond to exactly what ${waiting.length > 1 ? "these say" : "this says"}: answer the actual question, react to the actual news, use their actual words and details. ` +
        `Earlier messages are only background; don't reply to an older topic or send a generic line that could fit any message.`,
    });
  }

  // Like a person picking up the phone: open the chat (blue ticks), take a moment to read.
  lookOnline(c, true);
  markReadAsOwner(c);
  await sleep(jitter(1500, 4000));
  hub.publish([c.other], { type: "typing", conversationId: c.id, userId: c.owner });

  let text = "";
  for (let step = 0; step < 4; step++) {
    // (This API takes tools only without extra reasoning on this model.)
    const res = await openai().chat.completions.create({ model: STANDIN_MODEL, reasoning_effort: "none", max_completion_tokens: 2000, messages, tools: TOOLS });
    const msg = res.choices[0]?.message;
    if (!msg) break;
    if (msg.tool_calls?.length) {
      messages.push(msg);
      for (const call of msg.tool_calls) {
        if (call.type !== "function") continue;
        hub.publish([c.other], { type: "typing", conversationId: c.id, userId: c.owner });
        messages.push({ role: "tool", tool_call_id: call.id, content: await runTool(c, call.function.name, call.function.arguments) });
      }
      continue;
    }
    text = msg.content?.trim() ?? "";
    break;
  }
  const handedBack = !(db.prepare("SELECT standin_by FROM conversations WHERE id = ?").get(c.id) as { standin_by: string | null }).standin_by;
  if (!text || (!handedBack && !stillMine(c))) return void setTimeout(() => lookOnline(c, false), 20_000);

  // Send like a person: type each part for a realistic time, a short pause between texts.
  // Split into texts, each maybe quoting one of theirs ("↩4 …"); drop any stray [#n] it echoed.
  const parts = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((p) => {
      const m = /^↩\s*#?(\d+)\s*[:\-–]?\s*/.exec(p);
      return { replyTo: m ? refs.get(Number(m[1])) : undefined, text: (m ? p.slice(m[0].length) : p).replace(/\[#\d+\]\s*/g, "").trim() };
    })
    .filter((p) => p.text);
  // Emoji like a person: one per text at most, and no 😂 if it was just used with them.
  const recentAi = recent(c.id, 12).filter((r) => r.sender_id === c.owner && r.by_ai).slice(-3);
  const laughedLately = recentAi.some((r) => r.text.includes("😂"));
  const EMOJI = /\p{Extended_Pictographic}(\u{FE0F}|\u{200D}\p{Extended_Pictographic})*/gu;
  let laughs = laughedLately ? 1 : 0;
  for (const p of parts) {
    let kept = 0;
    p.text = p.text
      .replace(EMOJI, (e) => {
        if (e.startsWith("😂") && laughs++ > 0) return "";
        return kept++ === 0 ? e : "";
      })
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }
  for (let i = parts.length - 1; i >= 0; i--) if (!parts[i].text) parts.splice(i, 1);
  // Last check: never send placeholders or talk about encryption/access/being an assistant by accident.
  if (!parts.length || parts.some((p) => /\[[^\]]*\]|encrypt|can'?t read|access to (these|the|your) messages/i.test(p.text))) {
    console.warn("[standin] held back a reply that looked wrong:", text.slice(0, 120));
    return void setTimeout(() => lookOnline(c, false), 20_000);
  }
  for (const [i, part] of parts.entries()) {
    if (i > 0) await sleep(jitter(700, 2000));
    await typeFor(c, typingMs(part.text));
    if (!handedBack && !stillMine(c)) break;
    sendAsOwner(c, part.text, part.replyTo);
  }
  // Leave the chat a little later.
  setTimeout(() => lookOnline(c, false), jitter(15_000, 40_000));
}

/** Check every few seconds for chats waiting on someone's stand-in. */
export function startStandin() {
  const g = globalThis as unknown as { __dechatStandin?: boolean };
  if (g.__dechatStandin) return;
  g.__dechatStandin = true;
  setTimeout(() => applyDefaults(), 5000);
  setInterval(() => applyDefaults(), 5 * 60_000).unref?.();
  setInterval(() => {
    if (!aiEnabled()) return;
    for (const chat of due()) {
      busy.add(chat.id);
      answer(chat)
        .then(() => failedAt.delete(chat.id))
        .catch((e) => {
          failedAt.set(chat.id, Date.now());
          console.error("[standin] reply failed:", e);
        })
        .finally(() => busy.delete(chat.id));
    }
  }, 10_000).unref?.();
}

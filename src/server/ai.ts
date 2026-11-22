import "server-only";
import OpenAI from "openai";
import { randomUUID } from "node:crypto";
import { db } from "./db";
import type { User } from "@/lib/types";

/**
 * deChat AI, powered by OpenAI. Needs OPENAI_API_KEY in the server env
 * (OPENAI_MODEL picks the model, default gpt-5.4-mini).
 *  - Movie helper: fills in a title's details for movie admins.
 *  - Assistant: a personal chat with "deChat AI", history kept per user.
 * AI_DAILY_LIMIT caps assistant messages per user per day (default 40) to keep costs in check.
 */

export const MODEL = process.env.OPENAI_MODEL?.trim() || "gpt-5.4-mini";

let client: OpenAI | null = null;
export const aiEnabled = () => !!process.env.OPENAI_API_KEY?.trim();
const openai = () => (client ??= new OpenAI());

export const DAILY_LIMIT = Math.max(1, Number(process.env.AI_DAILY_LIMIT) || 40);

db.exec(`
  CREATE TABLE IF NOT EXISTS ai_messages (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    text       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ai_messages_user ON ai_messages(user_id, created_at);
`);

/* ------------------------------------------------------------------ */
/* Movie helper                                                        */
/* ------------------------------------------------------------------ */

const MOVIE_SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean", description: "true if you recognise this specific title" },
    title: { type: "string", description: "The title as it is usually written" },
    kind: { type: "string", enum: ["movie", "series"] },
    year: { type: ["integer", "null"] },
    genre: { type: "string", description: "1-3 genres, comma-separated, e.g. 'Action, Thriller'" },
    rating: { type: ["number", "null"], description: "Typical audience rating out of 10, one decimal, or null if unsure" },
    description: { type: "string", description: "2-4 sentence spoiler-free synopsis" },
  },
  required: ["found", "title", "kind", "year", "genre", "rating", "description"],
  additionalProperties: false,
};

export type MovieSuggestion = {
  found: boolean;
  title: string;
  kind: "movie" | "series";
  year: number | null;
  genre: string;
  rating: number | null;
  description: string;
};

export async function suggestMovie(input: { title: string; kind?: string; year?: string; notes?: string }): Promise<MovieSuggestion> {
  const ask = [
    `Title: ${input.title}`,
    input.kind ? `Type: ${input.kind}` : "",
    input.year ? `Year: ${input.year}` : "",
    input.notes ? `Admin's notes: ${input.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const res = await openai().chat.completions.create({
    model: MODEL,
    reasoning_effort: "low",
    max_completion_tokens: 4000,
    response_format: { type: "json_schema", json_schema: { name: "movie", strict: true, schema: MOVIE_SCHEMA } },
    messages: [
      {
        role: "system",
        content:
          "You help the admin of deChat, a chat app popular in Uganda, add movies and series to its library. " +
          "Given a title, return its details. Write the description in plain English for a general audience, without spoilers. " +
          "If you don't recognise the exact title, set found to false, leave year and rating null, and write a short neutral description from the notes only. Never invent cast, plot or years.",
      },
      { role: "user", content: ask },
    ],
  });
  const msg = res.choices[0]?.message;
  if (msg?.refusal) throw new Error("The AI couldn't help with this title");
  if (!msg?.content) throw new Error("No answer from the AI");
  return JSON.parse(msg.content) as MovieSuggestion;
}

/* ------------------------------------------------------------------ */
/* Assistant                                                           */
/* ------------------------------------------------------------------ */

export type AiMessage = { id: string; role: "user" | "assistant"; text: string; createdAt: number };

export function history(userId: string, limit = 100): AiMessage[] {
  const rows = db
    .prepare("SELECT id, role, text, created_at FROM ai_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT ?")
    .all(userId, limit) as { id: string; role: "user" | "assistant"; text: string; created_at: number }[];
  return rows.reverse().map((r) => ({ id: r.id, role: r.role, text: r.text, createdAt: r.created_at }));
}

export const clearHistory = (userId: string) => db.prepare("DELETE FROM ai_messages WHERE user_id = ?").run(userId);

export function usedToday(userId: string) {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  return (
    db.prepare("SELECT count(*) AS n FROM ai_messages WHERE user_id = ? AND role = 'user' AND created_at >= ?").get(userId, start.getTime()) as {
      n: number;
    }
  ).n;
}

function save(userId: string, role: "user" | "assistant", text: string): AiMessage {
  const m = { id: randomUUID(), role, text, createdAt: Date.now() };
  db.prepare("INSERT INTO ai_messages (id, user_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)").run(m.id, userId, role, text, m.createdAt);
  return m;
}

const SYSTEM =
  "You are deChat AI, the built-in assistant in deChat, a messaging app (chats, calls, Duets for listening and watching together, games, and a Movies library). " +
  "Many users are in Uganda; you can reply in Luganda, Swahili or any language the user writes in. " +
  "Be warm, clear and brief: short paragraphs, plain words, phone-friendly formatting. Use simple Markdown (bold, lists) only when it helps. " +
  "Help with questions, writing and rewriting messages, translations, ideas and explanations. " +
  "You can't see the user's chats, contacts or files, and you can't take actions in the app; if asked, say so and explain how they can do it themselves.";

/**
 * Answer the user's message, streaming the reply text through `onText`.
 * Both sides are saved once the reply is complete.
 */
export async function reply(user: User, text: string, onText: (t: string) => void, signal: AbortSignal) {
  const past = history(user.id, 40);
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: `${SYSTEM}\nThe user's name is ${user.name}.` },
  ];
  for (const m of past) messages.push({ role: m.role, content: m.text });
  // Drop an unanswered message left by a failed reply.
  if (messages.length > 1 && messages.at(-1)?.role === "user") messages.pop();
  messages.push({ role: "user", content: text });

  const userMsg = save(user.id, "user", text);
  const stream = await openai().chat.completions.create(
    { model: MODEL, reasoning_effort: "low", max_completion_tokens: 8000, stream: true, messages },
    { signal },
  );
  let out = "";
  for await (const chunk of stream) {
    const t = chunk.choices[0]?.delta?.content;
    if (t) {
      out += t;
      onText(t);
    }
  }
  if (!out) {
    out = "Sorry, I can't help with that.";
    onText(out);
  }
  const answer = save(user.id, "assistant", out || "…");
  return { userMsg, answer };
}

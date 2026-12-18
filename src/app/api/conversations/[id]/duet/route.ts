import { randomUUID } from "node:crypto";
import { isMember, isPlainChat, isRoom, memberIds, otherMember } from "@/server/chat";
import { blockReason, inCircle } from "@/server/circle";
import { db } from "@/server/db";
import { addDuetComment, duetComments, duetLibrary, duets, forgetMedia, isInLibrary, movieSong, songTitle, youtubeSong, type Song } from "@/server/duet";
import { linkSong } from "@/server/link";
import { youtubeId } from "@/lib/youtube";
import { isMovieAdmin } from "@/server/movies";
import { canAccessFile, getFile } from "@/server/files";
import { error, json, readJson, withUser } from "@/server/http";
import { pushTo } from "@/server/push";
import { hub } from "@/server/realtime";
import { DUET_REACTIONS } from "@/lib/types";
import { allHaveKeys, checkEnvelope, KeyError } from "@/server/e2e";
import { track } from "@/server/analytics";

type Ctx = RouteContext<"/api/conversations/[id]/duet">;

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const duet = duets.get(id);
    return json({ duet, library: duetLibrary(id), comments: duet ? duetComments(id) : [], serverNow: Date.now() });
  });
}

/**
 * A song or video this user may play in this chat: anything they can see in any of
 * their chats or Duets (reused files play here without uploading again).
 */
function songFor(fileId: unknown, userId: string, conversationId: string): Song | null {
  const row = typeof fileId === "string" ? getFile(fileId) : null;
  if (!row) return null;
  const kind = row.type.startsWith("audio/") ? "audio" : row.type.startsWith("video/") ? "video" : null;
  if (!kind) return null;
  if (!isInLibrary(conversationId, row.id) && !canAccessFile(userId, row.id)) return null;
  return { fileId: row.id, title: songTitle(row.name), duration: row.duration ?? null, kind };
}

/**
 * Body: { action: "start" | "queue", fileId } | { action: "start" | "queue", youtube: link or id }
 *     | { action: "start" | "queue", movie: deChat Movies video id }
 *     | { action: "duration", fileId, seconds } | { action: "unqueue", itemId } | { action: "move", itemId, to }
 *     | { action: "shuffle" } | { action: "next" } | { action: "prev" } | { action: "ended", fileId }
 *     | { action: "repeat", mode: "off" | "all" | "one" }
 *     | { action: "play" | "pause" | "seek", position } | { action: "listen", here }
 *     | { action: "react", emoji } | { action: "stop" } | { action: "forget", fileId }
 */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    // A room: everyone else in it. A 1:1 chat: the other person, who must be in my circle.
    const room = isRoom(id);
    let others: string[];
    if (room) {
      others = memberIds(id).filter((m) => m !== user.id);
    } else {
      const other = otherMember(user.id, id);
      if (!other || !inCircle(user.id, other)) return error((other && blockReason(user.id, other)) || "You can only start a Duet with people in your circle", 403);
      others = [other];
    }
    const roomName = room ? ((db.prepare("SELECT name FROM conversations WHERE id = ?").get(id) as { name: string | null } | undefined)?.name ?? "Group") : "";
    const body = await readJson(req);
    const reply = (duet = duets.get(id)) => json({ duet, serverNow: Date.now() });

    /** Tell the others who aren't in yet: an in-app banner if the app is open, a push notification otherwise. */
    const invite = (title: string, kind: Song["kind"], waiting: boolean) => {
      const listening = duets.get(id)?.listeners ?? [];
      const to = others.filter((o) => !listening.includes(o));
      if (!to.length) return;
      hub.publish(to, { type: "duetInvite", conversationId: id, from: user.id, title, kind });
      const verb = kind === "audio" ? "listen" : "watch";
      const line = waiting ? `is waiting for you to ${verb}: ${title}` : `${kind === "audio" ? "🎧" : "🎬"} ${verb} together: ${title}`;
      pushTo(to, () => ({
        title: room ? roomName : user.name,
        body: (room ? `${user.name.split(" ")[0]} ${line}` : line).slice(0, 180),
        url: `/c/${id}/duet`,
        tag: `duet-${id}`,
      }));
    };

    const begin = (song: Song) => {
      const wasPlaying = duets.get(id);
      duets.start(id, user.id, song);
      // A new Duet: let everyone who isn't in yet know.
      if (!wasPlaying || others.some((o) => !wasPlaying.listeners.includes(o))) invite(song.title, song.kind, false);
      return reply();
    };

    /** The song/video the body names: an uploaded file, a YouTube link, or a deChat Movies video. */
    const pick = async (): Promise<Song | Response> => {
      if (typeof body.movie === "string") return movieSong(body.movie, isMovieAdmin(user)) ?? error("That movie isn't available", 404);
      // A pasted link: `youtube` (legacy field) or the catch-all `link`. YouTube links keep
      // the native player; anything else becomes a direct-media or embed Song via linkSong.
      const linkInput = typeof body.link === "string" ? body.link : typeof body.youtube === "string" ? body.youtube : null;
      if (linkInput !== null) {
        const raw = linkInput.slice(0, 1000);
        if (youtubeId(raw)) {
          const found = await youtubeSong(id, raw.slice(0, 500));
          return "error" in found ? error(found.error, 400) : found;
        }
        const found = await linkSong(raw);
        return "error" in found ? error(found.error, 400) : found;
      }
      return songFor(body.fileId, user.id, id) ?? error("Song not found", 404);
    };

    switch (body.action) {
      case "start": {
        const song = await pick();
        return song instanceof Response ? song : begin(song);
      }
      case "queue": {
        const song = await pick();
        if (song instanceof Response) return song;
        if (!duets.get(id)) return begin(song); // nothing playing: this one starts now
        const duet = duets.enqueue(id, user.id, song);
        return duet ? reply(duet) : error("Up next is full", 400);
      }
      case "unqueue":
        return reply(duets.unqueue(id, String(body.itemId ?? "")));
      case "move":
        return reply(duets.move(id, String(body.itemId ?? ""), Number(body.to)));
      case "shuffle":
        return reply(duets.shuffle(id));
      case "next":
      case "ended": {
        const started = duets.advance(id, user.id, body.action === "ended" ? String(body.fileId ?? "") : undefined);
        if (!started && body.action === "next") return error("Nothing up next", 400);
        return reply();
      }
      case "repeat": {
        const mode = body.mode === "all" || body.mode === "one" ? body.mode : "off";
        return reply(duets.setRepeat(id, mode));
      }
      case "prev": {
        // Like a music player: a few seconds in, "previous" restarts the song; at the start it goes
        // back to the song played before it here (and the current one plays again next).
        const d = duets.get(id);
        if (!d) return error("No Duet is playing", 404);
        const at = d.playing ? d.position + (Date.now() - d.updatedAt) / 1000 : d.position;
        const before = duetLibrary(id).find((m) => m.fileId !== d.fileId);
        if (at > 3 || !before) return reply(duets.control(id, user.id, "play", 0));
        duets.pushFront(id, { id: randomUUID(), fileId: d.fileId, title: d.title, duration: d.duration, kind: d.kind, addedBy: d.startedBy });
        duets.start(id, user.id, { fileId: before.fileId, title: before.title, duration: before.duration, kind: before.kind });
        return reply();
      }
      case "play":
      case "pause":
      case "seek": {
        const position = Number(body.position);
        if (!Number.isFinite(position)) return error("Bad position", 400);
        const duet = duets.control(id, user.id, body.action, position);
        return duet ? reply(duet) : error("No Duet is playing", 404);
      }
      case "call": {
        const duet = duets.get(id);
        if (!duet) return error("No Duet is playing", 404);
        if (!duets.mayCall(id, user.id)) return error("You just called them. Give it a moment.", 429);
        invite(duet.title, duet.kind, true);
        return reply();
      }
      case "duration":
        return reply(duets.learnDuration(id, String(body.fileId ?? ""), Number(body.seconds)));
      case "listen":
        return reply(duets.listen(id, user.id, body.here !== false));
      case "comment": {
        // Live chat while watching: not saved with the chat's messages, gone when the Duet ends.
        if (!duets.get(id)) return error("No Duet is playing", 404);
        const members = memberIds(id);
        let enc: string | null = null;
        try {
          enc = body.enc ? checkEnvelope(body.enc, user.id, members) : null;
        } catch (e) {
          if (e instanceof KeyError) return error(e.message, e.status);
          throw e;
        }
        const text = enc ? "" : String(body.text ?? "").trim().slice(0, 500);
        if (!enc && !text) return error("Say something", 400);
        if (!enc && !isPlainChat(id) && allHaveKeys(members)) return error("This chat is end-to-end encrypted. Reload deChat to keep chatting.", 426);
        const replyTo = typeof body.replyTo === "string" && duetComments(id).some((c) => c.id === body.replyTo) ? body.replyTo : null;
        addDuetComment(id, { id: randomUUID(), userId: user.id, text, enc, replyTo, at: Date.now() });
        track(user.id, "duet", "comment");
        return reply();
      }
      case "react": {
        const emoji = String(body.emoji ?? "");
        if (!(DUET_REACTIONS as readonly string[]).includes(emoji)) return error("Unknown reaction", 400);
        if (!duets.get(id)) return error("No Duet is playing", 404);
        duets.react(id, user.id, emoji);
        track(user.id, "duet", "react");
        return reply();
      }
      case "stop":
        duets.stop(id);
        return reply(null);
      case "forget": {
        const problem = await forgetMedia(id, String(body.fileId ?? ""));
        return problem ? error(problem, 409) : json({ library: duetLibrary(id) });
      }
      default:
        return error("Unknown action", 400);
    }
  });
}

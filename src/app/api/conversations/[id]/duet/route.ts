import { isMember, isRoom, memberIds, otherMember } from "@/server/chat";
import { inCircle } from "@/server/circle";
import { db } from "@/server/db";
import { duetLibrary, duets, forgetMedia, isInLibrary, songTitle, youtubeSong, type Song } from "@/server/duet";
import { canAccessFile, getFile } from "@/server/files";
import { error, json, readJson, withUser } from "@/server/http";
import { pushTo } from "@/server/push";
import { hub } from "@/server/realtime";
import { DUET_REACTIONS } from "@/lib/types";

type Ctx = RouteContext<"/api/conversations/[id]/duet">;

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    return json({ duet: duets.get(id), library: duetLibrary(id), serverNow: Date.now() });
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
 *     | { action: "duration", fileId, seconds } | { action: "unqueue", itemId } | { action: "move", itemId, to }
 *     | { action: "shuffle" } | { action: "next" } | { action: "ended", fileId }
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
      if (!other || !inCircle(user.id, other)) return error("You can only start a Duet with people in your circle", 403);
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

    /** The song/video the body names: an uploaded file, or a YouTube link. */
    const pick = async (): Promise<Song | Response> => {
      if (typeof body.youtube === "string") {
        const found = await youtubeSong(id, body.youtube.slice(0, 500));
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
      case "react": {
        const emoji = String(body.emoji ?? "");
        if (!(DUET_REACTIONS as readonly string[]).includes(emoji)) return error("Unknown reaction", 400);
        if (!duets.get(id)) return error("No Duet is playing", 404);
        duets.react(id, user.id, emoji);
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

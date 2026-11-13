import { withUser } from "@/server/http";
import { handleUpload } from "@/server/upload";
import { LIMITS } from "@/lib/types";

const PLAYABLE = /^(audio\/[\w.+-]+|video\/(mp4|webm|quicktime|ogg))$/;

/** Upload a song or video for a Duet (bigger limit than chat attachments). Then queue it by id. */
export async function POST(req: Request, ctx: RouteContext<"/api/conversations/[id]/duet/upload">) {
  const { id } = await ctx.params;
  return withUser((user) =>
    handleUpload(req, id, user, LIMITS.duetMax, (type) =>
      PLAYABLE.test(type) ? null : "Only songs and MP4, MOV or WebM videos can play in a Duet",
    ),
  );
}

import { error, json, withUser } from "@/server/http";
import { StoryError, storyViewers } from "@/server/stories";

/** Who saw my story. */
export async function GET(_req: Request, ctx: RouteContext<"/api/stories/[id]/viewers">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    try {
      return json({ viewers: storyViewers(user, id) });
    } catch (e) {
      if (e instanceof StoryError) return error(e.message, e.status);
      throw e;
    }
  });
}

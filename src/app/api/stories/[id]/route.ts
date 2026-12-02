import { error, json, withUser } from "@/server/http";
import { deleteStory, StoryError } from "@/server/stories";

/** Take my story down early. */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/stories/[id]">) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    try {
      await deleteStory(user, id);
      return json({ ok: true });
    } catch (e) {
      if (e instanceof StoryError) return error(e.message, e.status);
      throw e;
    }
  });
}

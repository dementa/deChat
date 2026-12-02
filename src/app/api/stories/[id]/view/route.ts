import { json, withUser } from "@/server/http";
import { markViewed } from "@/server/stories";

/** I saw this story. */
export async function POST(_req: Request, ctx: RouteContext<"/api/stories/[id]/view">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    markViewed(user.id, id);
    return json({ ok: true });
  });
}

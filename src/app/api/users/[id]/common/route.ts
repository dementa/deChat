import { groupsInCommon } from "@/server/chat";
import { json, withUser } from "@/server/http";

/** Groups I'm in with this person. */
export async function GET(_req: Request, ctx: RouteContext<"/api/users/[id]/common">) {
  const { id } = await ctx.params;
  return withUser((user) => json({ groups: groupsInCommon(user.id, id) }));
}

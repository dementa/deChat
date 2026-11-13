import { withUser } from "@/server/http";
import { handleUpload } from "@/server/upload";
import { LIMITS } from "@/lib/types";

/**
 * Upload one attachment as the raw request body (see handleUpload for headers).
 * The file is attached when the message is sent with its id.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/conversations/[id]/files">) {
  const { id } = await ctx.params;
  return withUser((user) => handleUpload(req, id, user, LIMITS.fileMax));
}

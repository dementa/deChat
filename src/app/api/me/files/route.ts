import { json, withUser } from "@/server/http";
import { myFiles } from "@/server/files";

/** Files I can reuse in any chat or Duet: my uploads and everything shared with me. */
export async function GET() {
  return withUser((user) => json({ files: myFiles(user.id) }));
}

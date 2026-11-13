import { error, json, withUser } from "@/server/http";
import { ProfileError, removeAvatar, setAvatar } from "@/server/profile";
import { LIMITS } from "@/lib/types";

/** Upload my profile photo: the raw cropped JPEG as the body. */
export async function PUT(req: Request) {
  return withUser(async (user) => {
    if (Number(req.headers.get("content-length") ?? 0) > LIMITS.avatarMax) return error("Photo is too large", 413);
    const bytes = new Uint8Array(await req.arrayBuffer());
    try {
      return json({ user: await setAvatar(user.id, bytes) });
    } catch (err) {
      if (err instanceof ProfileError) return error(err.message, err.status);
      throw err;
    }
  });
}

export async function DELETE() {
  return withUser(async (user) => json({ user: await removeAvatar(user.id) }));
}

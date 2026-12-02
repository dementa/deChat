import { error, json, withUser } from "@/server/http";
import { savePhoto, WallpaperError } from "@/server/wallpapers";

/** Raw JPEG body (resized on the device). Returns { id } to use in a photo wallpaper. */
export async function POST(req: Request) {
  return withUser(async (user) => {
    try {
      return json({ id: await savePhoto(user.id, req) }, 201);
    } catch (e) {
      if (e instanceof WallpaperError) return error(e.message, e.status);
      throw e;
    }
  });
}

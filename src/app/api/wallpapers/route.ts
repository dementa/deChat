import { error, json, readJson, withUser } from "@/server/http";
import { myWallpapers, setWallpaper, WallpaperError } from "@/server/wallpapers";

export async function GET() {
  return withUser((user) => json({ wallpapers: myWallpapers(user.id) }));
}

/** Body: { chatId: "" (my default) | conversation id, wallpaper: Wallpaper | null (back to default) }. */
export async function PUT(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    try {
      return json({ wallpapers: await setWallpaper(user.id, body.chatId, body.wallpaper ?? null) });
    } catch (e) {
      if (e instanceof WallpaperError) return error(e.message, e.status);
      throw e;
    }
  });
}
